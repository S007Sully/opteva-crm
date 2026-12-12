import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FileStore, JobStore, RenderJob } from "../lib/render/jobs";
import { renderVideo } from "./render";
import { validateSpec } from "./spec";

/**
 * The render worker. A long-running process (not a Vercel function): it asks the queue for a job, renders it, uploads the MP4 and a poster, and hands the result back.
 * The CRM never waits for it. The approval card shows "Rendering" until the job is done.
 *
 *   npx tsx motion/worker.ts
 *   env: NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, MOTION_BUCKET (default "motion"), CHROMIUM_PATH, MOTION_POLL_MS (default 5000)
 *
 * processJob is separate from the loop so it can be tested with in-memory stores.
 */
export class PermanentError extends Error {}

export type Deps = { jobs: JobStore; files: FileStore; allowedHosts: string[]; chromiumPath?: string; scale?: number; log?: (m: string) => void };

const run = (cmd: string, args: string[]) => new Promise<void>((res, rej) => {
  const p = spawn(cmd, args, { stdio: ["ignore", "ignore", "pipe"] });
  let err = ""; p.stderr.on("data", (d) => (err += d));
  p.on("error", rej);
  p.on("close", (c) => (c === 0 ? res() : rej(new Error(`${cmd} failed: ${err.trim().split("\n").slice(-3).join(" | ").slice(0, 300)}`))));
});

export async function processJob(d: Deps, job: RenderJob): Promise<void> {
  const log = d.log ?? (() => {});
  const dir = await mkdtemp(join(tmpdir(), "render-"));
  try {
    // The spec came from a database row, which came from a model. Check it again here, with the narrowest rules.
    const v = validateSpec(job.spec, { allowLocal: false, allowedHosts: d.allowedHosts });
    if (!v.ok) throw new PermanentError(`The video plan is not valid: ${v.errors.slice(0, 3).join("; ")}`);
    let last = 0;
    const out = join(dir, "out.mp4"), poster = join(dir, "poster.jpg");
    await renderVideo(job.spec, out, {
      allowLocal: false, allowedHosts: d.allowedHosts, chromiumPath: d.chromiumPath, scale: d.scale ?? 1,
      onProgress: (done, total) => {
        // Tell the queue we are alive, but not on every frame.
        if (Date.now() - last < 3000) return;
        last = Date.now();
        void d.jobs.heartbeat(job.id, (done / total) * 90).catch(() => {});
      },
    });
    await run("ffmpeg", ["-y", "-loglevel", "error", "-nostdin", "-ss", String(Math.min(1.2, Math.max(0, v.spec.seconds - 0.5))), "-i", out, "-frames:v", "1", "-q:v", "3", poster]);
    const videoUrl = await d.files.put(`${job.location_id}/${job.id}.mp4`, out, "video/mp4");
    const posterUrl = await d.files.put(`${job.location_id}/${job.id}.jpg`, poster, "image/jpeg").catch(() => null);
    await d.jobs.complete(job, { videoUrl, posterUrl });
    log(`job ${job.id} done`);
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Render failed.";
    log(`job ${job.id} failed: ${msg}`);
    await d.jobs.fail(job, msg, !(e instanceof PermanentError));
  } finally { await rm(dir, { recursive: true, force: true }); }
}

export async function runLoop(d: Deps, o: { pollMs?: number; signal?: { stopped: boolean } } = {}) {
  const poll = o.pollMs ?? 5000;
  let errors = 0;
  while (!o.signal?.stopped) {
    try {
      const job = await d.jobs.claim();
      errors = 0;
      if (job) { await processJob(d, job); continue; }
    } catch (e) {
      errors++;
      d.log?.(`queue error: ${e instanceof Error ? e.message : e}`);
    }
    await new Promise((r) => setTimeout(r, Math.min(60_000, poll * 2 ** Math.min(errors, 4))));
  }
}

async function main() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL, key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("Set NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.");
  const { createClient } = await import("@supabase/supabase-js");
  const { supabaseJobStore } = await import("../lib/render/jobs");
  const db = createClient(url, key, { auth: { persistSession: false } });
  const bucket = process.env.MOTION_BUCKET || "motion";
  const files: FileStore = {
    async put(path, local, type) {
      const { error } = await db.storage.from(bucket).upload(path, await readFile(local), { contentType: type, upsert: true });
      if (error) throw new Error(`Upload failed: ${error.message}`);
      return db.storage.from(bucket).getPublicUrl(path).data.publicUrl;
    },
  };
  const stop = { stopped: false };
  for (const s of ["SIGTERM", "SIGINT"] as const) process.on(s, () => { stop.stopped = true; });
  const log = (m: string) => console.log(`${new Date().toISOString()} ${m}`);
  log("render worker started");
  await runLoop({ jobs: supabaseJobStore(db), files, allowedHosts: [new URL(url).hostname], chromiumPath: process.env.CHROMIUM_PATH, log }, { pollMs: Number(process.env.MOTION_POLL_MS) || 5000, signal: stop });
}

if (process.argv[1]?.endsWith("worker.ts") || process.argv[1]?.endsWith("worker.js")) main().catch((e) => { console.error(e); process.exit(1); });
