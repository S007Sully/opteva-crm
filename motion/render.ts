import { spawn, type ChildProcess } from "node:child_process";
import { mkdtemp, rm, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, type Browser, type Page } from "playwright-core";
import { fontCss } from "./fonts";
import { stageHtml } from "./stage";
import { TEMPLATES, templateIds, type Template } from "./templates";
import { validateSpec, type Segment, type Spec, type ValidateOpts } from "./spec";
import { DIMS, type Format } from "./types";

/**
 * Renders a VideoSpec to an MP4. Node only; needs Chromium and ffmpeg on the machine.
 * Not for Vercel functions: a render takes minutes. Run it on a worker.
 *
 *   per segment: open its page in Chromium, freeze every animation, seek to each frame, screenshot, pipe into ffmpeg
 *   footage segments: ffmpeg lays the (transparent) graphics over the trimmed footage
 *   at the end: join the segments, add the music bed
 */
export type RenderOpts = ValidateOpts & {
  /** 1 = full size. 0.5 = half size, about 4x faster. For previews. */
  scale?: number;
  chromiumPath?: string;
  onProgress?: (doneFrames: number, totalFrames: number) => void;
};

const even = (x: number) => Math.max(2, Math.round(x / 2) * 2);
const lastLines = (s: string) => s.trim().split("\n").slice(-4).join(" | ").slice(0, 400);
const WHITELIST = ["-protocol_whitelist", "file,http,https,tcp,tls,crypto"];

async function launch(o: RenderOpts): Promise<Browser> {
  return chromium.launch({ executablePath: o.chromiumPath ?? process.env.CHROMIUM_PATH, args: ["--no-sandbox", "--disable-dev-shm-usage", "--force-color-profile=srgb"] });
}

/** Freeze every CSS animation on the page at `ms`. Deterministic: the same ms always draws the same frame. */
const seek = (page: Page, ms: number) => page.evaluate((t) => { for (const a of document.getAnimations()) { a.pause(); a.currentTime = t; } }, ms);

function ffmpeg(args: string[]): { proc: ChildProcess; done: Promise<void> } {
  const proc = spawn("ffmpeg", ["-y", "-loglevel", "error", "-nostdin", ...args], { stdio: ["pipe", "ignore", "pipe"] });
  let err = "";
  proc.stderr!.on("data", (d) => { err += d; });
  const done = new Promise<void>((res, rej) => { proc.on("error", (e) => rej(new Error(`ffmpeg would not start: ${e.message}`))); proc.on("close", (code) => (code === 0 ? res() : rej(new Error(`ffmpeg failed: ${lastLines(err)}`)))); });
  done.catch(() => null);
  return { proc, done };
}
const write = (proc: ChildProcess, buf: Buffer) => new Promise<void>((res, rej) => {
  if (!proc.stdin || proc.stdin.destroyed) return rej(new Error("ffmpeg stopped early"));
  proc.stdin.write(buf, (e) => (e ? rej(e) : res()));
});

async function renderSegment(browser: Browser, spec: Spec, seg: Segment, i: number, out: string, o: RenderOpts, tick: (n: number) => void) {
  const { w, h } = DIMS[spec.format];
  const scale = o.scale ?? 1;
  const ow = even(w * scale), oh = even(h * scale);
  const transparent = !!seg.footage;
  const html = stageHtml({ seg, format: spec.format, brand: spec.brand, fontCss: fontCss(), transparent, segIndex: i });
  const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: scale });
  try {
    await page.setContent(html, { waitUntil: "load" });
    await page.evaluate(() => document.fonts.ready);
    const frames = Math.round(seg.duration * spec.fps);
    const fade = seg.transition === "fade" ? `,fade=t=in:st=0:d=0.25,fade=t=out:st=${Math.max(0, seg.duration - 0.25)}:d=0.25` : "";
    const enc = ["-c:v", "libx264", "-preset", "veryfast", "-crf", "18", "-pix_fmt", "yuv420p", "-r", String(spec.fps), "-an", "-movflags", "+faststart", out];
    const inFrames = ["-f", "image2pipe", "-framerate", String(spec.fps), "-c:v", transparent ? "png" : "mjpeg", "-i", "-"];
    const args = transparent
      ? [...WHITELIST, "-ss", String(seg.footage!.start), "-i", seg.footage!.src, ...inFrames, "-filter_complex",
        `[0:v]scale=${ow}:${oh}:force_original_aspect_ratio=increase,crop=${ow}:${oh},fps=${spec.fps},setsar=1,tpad=stop_mode=clone:stop_duration=${seg.duration}[bg];[bg][1:v]overlay=format=auto${fade}[v]`,
        "-map", "[v]", "-t", String(seg.duration), ...enc]
      : [...inFrames, "-vf", `scale=${ow}:${oh}:flags=lanczos,setsar=1${fade}`, ...enc];
    const ff = ffmpeg(args);
    try {
      for (let f = 0; f < frames; f++) {
        await seek(page, (f / spec.fps) * 1000);
        const buf = transparent ? await page.screenshot({ type: "png", omitBackground: true }) : await page.screenshot({ type: "jpeg", quality: 93 });
        await write(ff.proc, buf);
        tick(1);
      }
    } finally { ff.proc.stdin?.end(); }
    await ff.done;
  } finally { await page.close(); }
}

export async function renderVideo(raw: unknown, outPath: string, o: RenderOpts = {}): Promise<{ file: string; seconds: number; frames: number }> {
  const v = validateSpec(raw, o);
  if (!v.ok) throw new Error(`The video spec is not valid: ${v.errors.join("; ")}`);
  const spec = v.spec;
  const work = await mkdtemp(join(tmpdir(), "motion-"));
  const total = Math.round(spec.seconds * spec.fps);
  let done = 0;
  const tick = (n: number) => { done += n; o.onProgress?.(done, total); };
  const browser = await launch(o);
  try {
    const parts: string[] = [];
    for (let i = 0; i < spec.segments.length; i++) {
      const part = join(work, `seg${i}.mp4`);
      await renderSegment(browser, spec, spec.segments[i], i, part, o, tick);
      parts.push(part);
    }
    const list = join(work, "list.txt");
    await writeFile(list, parts.map((p) => `file '${p}'`).join("\n"));
    const m = spec.music;
    const fin = m
      ? [...WHITELIST, "-f", "concat", "-safe", "0", "-i", list, "-stream_loop", "-1", ...WHITELIST, "-i", m.src, "-map", "0:v", "-map", "1:a", "-c:v", "copy",
        "-af", `volume=${m.volume},afade=t=out:st=${Math.max(0, spec.seconds - 1)}:d=1`, "-c:a", "aac", "-b:a", "160k", "-t", String(spec.seconds), "-movflags", "+faststart", outPath]
      : ["-f", "concat", "-safe", "0", "-i", list, "-c", "copy", "-movflags", "+faststart", outPath];
    const ff = ffmpeg(fin); ff.proc.stdin?.end(); await ff.done;
    return { file: outPath, seconds: spec.seconds, frames: total };
  } finally { await browser.close(); await rm(work, { recursive: true, force: true }); }
}

/** One frame as a PNG, for checking a design without waiting for a render. Footage is not shown; its place is the plain background. */
export async function renderStill(raw: unknown, atSeconds: number, outPng: string, o: RenderOpts = {}): Promise<void> {
  const v = validateSpec(raw, o);
  if (!v.ok) throw new Error(`The video spec is not valid: ${v.errors.join("; ")}`);
  const spec = v.spec;
  let t = Math.max(0, atSeconds); let idx = 0;
  while (idx < spec.segments.length - 1 && t >= spec.segments[idx].duration) { t -= spec.segments[idx].duration; idx++; }
  const seg = { ...spec.segments[idx], footage: undefined };
  const { w, h } = DIMS[spec.format];
  const browser = await launch(o);
  try {
    const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: o.scale ?? 1 });
    await page.setContent(stageHtml({ seg, format: spec.format, brand: spec.brand, fontCss: fontCss(), transparent: false, segIndex: idx }), { waitUntil: "load" });
    await page.evaluate(() => document.fonts.ready);
    await seek(page, Math.min(t, seg.duration - 0.01) * 1000);
    await page.screenshot({ path: outPng, type: "png" });
  } finally { await browser.close(); }
}

/** A still of every template, using its own example, so the library can be looked at. */
export async function renderGallery(dir: string, format: Format = "9:16", o: RenderOpts = {}): Promise<string[]> {
  await mkdir(dir, { recursive: true });
  const files: string[] = [];
  for (const id of templateIds) {
    const t = TEMPLATES[id] as unknown as Template;
    const dur = Math.max(t.defaultSeconds, t.minSeconds);
    const spec = { format, segments: [{ duration: dur, background: t.kind === "scene" ? "dark" : "brand", elements: [{ template: id, props: t.example }] }] };
    const file = join(dir, `${id}-${format.replace(":", "x")}.png`);
    await renderStill(spec, t.previewAt ?? dur * 0.8, file, o);
    files.push(file);
  }
  return files;
}
