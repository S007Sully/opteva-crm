"use server";
import Anthropic from "@anthropic-ai/sdk";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getContext } from "./context";
import { clip } from "./dossier";
import { BETAS, MODEL } from "./model";
import { listAccounts } from "./social";
import { supabaseAdmin, supabaseServer } from "./supabase/server";
import { planVideoSpec } from "./agents/videoPlanner";
import { brandFromProfile } from "../motion/brand";
import { Format } from "../motion/types";

type R = { ok: boolean; message: string };
const id = z.string().uuid();
const BUCKET = process.env.MOTION_BUCKET || "motion";

/** Find a job in the current business, with the person's own permissions. */
async function mine(jobId: string) {
  const ctx = await getContext();
  if (!ctx.current || !ctx.canWrite || !id.safeParse(jobId).success) return null;
  const sb = await supabaseServer();
  const { data } = await sb.from("crm_render_jobs").select("id, agency_id, location_id, status, spec, brief, title, video_url, poster_url").eq("id", jobId).eq("location_id", ctx.current.id).maybeSingle();
  return data ? { ctx, sb, job: data } : null;
}

/** Plan a video from a brief and put it in the render queue. Planning is one AI call (or a few, if the plan needs fixing); the render happens on the worker. */
export async function createVideo(brief: string, format: string): Promise<R> {
  const ctx = await getContext();
  if (!ctx.current || !ctx.canWrite) return { ok: false, message: "Your access is read-only." };
  const f = Format.safeParse(format);
  const b = String(brief ?? "").trim();
  if (!f.success) return { ok: false, message: "Pick a shape for the video." };
  if (b.length < 8) return { ok: false, message: "Say a little more about what the video should cover." };
  if (!process.env.ANTHROPIC_API_KEY) return { ok: false, message: "AI is not switched on. Add ANTHROPIC_API_KEY in Vercel and redeploy." };
  const sb = await supabaseServer();
  // A cap, so a stuck worker cannot build an unbounded backlog.
  const { count } = await sb.from("crm_render_jobs").select("id", { count: "exact", head: true }).eq("location_id", ctx.current.id).in("status", ["queued", "rendering"]);
  if ((count ?? 0) >= 5) return { ok: false, message: "Five videos are already in the queue. Wait for some to finish." };
  const { data: bp } = await sb.from("brand_profiles").select("voice_json").eq("location_id", ctx.current.id).limit(1).maybeSingle();
  const ai = new Anthropic();
  const create = (p: Record<string, unknown>) => ai.beta.messages.create({ model: MODEL, betas: BETAS, fallbacks: "default", ...p } as never) as Promise<Anthropic.Beta.BetaMessage>;
  const plan = await planVideoSpec({ create, biz: ctx.current.name, brief: clip(b, 1500), brand: brandFromProfile(ctx.current.name, bp?.voice_json), format: f.data })
    .catch((e) => ({ ok: false as const, error: e instanceof Anthropic.RateLimitError ? "The AI was busy. Try again." : "The video planner hit an error. Try again." }));
  if (!plan.ok) return { ok: false, message: plan.error };
  const first = (plan.spec as { segments: { elements: { props?: { text?: unknown } }[] }[] }).segments[0]?.elements?.[0]?.props?.text;
  const title = clip(typeof first === "string" ? first.replace(/\*/g, "") : "", 60) || "Untitled video";
  const { error } = await supabaseAdmin().from("crm_render_jobs").insert({ agency_id: ctx.current.agency_id, location_id: ctx.current.id, spec: plan.spec, brief: clip(b, 1500), title, created_by: ctx.userId });
  if (error) return { ok: false, message: "Could not queue the video." };
  revalidatePath("/studio");
  return { ok: true, message: `Planned a ${plan.seconds} second video. It is rendering now.` };
}

/** Put a failed video back in the queue. */
export async function retryVideo(jobId: string): Promise<R> {
  const m = await mine(jobId);
  if (!m || m.job.status !== "failed") return { ok: false, message: "That video cannot be retried." };
  const { data } = await supabaseAdmin().from("crm_render_jobs").update({ status: "queued", attempts: 0, error: null, progress: 0, finished_at: null }).eq("id", jobId).eq("status", "failed").select("id");
  revalidatePath("/studio");
  return data?.length ? { ok: true, message: "Back in the queue." } : { ok: false, message: "That video cannot be retried." };
}

/** Delete a video and its files. A video that is mid-render cannot be deleted; let it finish or fail first. */
export async function deleteVideo(jobId: string): Promise<R> {
  const m = await mine(jobId);
  if (!m) return { ok: false, message: "That video is not in this business." };
  if (m.job.status === "rendering") return { ok: false, message: "It is rendering right now. Try again when it finishes." };
  const db = supabaseAdmin();
  await db.storage.from(BUCKET).remove([`${m.job.location_id}/${m.job.id}.mp4`, `${m.job.location_id}/${m.job.id}.jpg`]).catch(() => {});
  await db.from("crm_render_jobs").delete().eq("id", jobId).neq("status", "rendering");
  revalidatePath("/studio");
  return { ok: true, message: "Deleted." };
}

/** Turn a finished video into a post waiting in the approvals queue. Nothing is published until a person approves it there. */
export async function sendVideoToApprovals(jobId: string, caption: string, whenIso: string): Promise<R> {
  const m = await mine(jobId);
  if (!m || m.job.status !== "done" || !m.job.video_url) return { ok: false, message: "That video is not ready yet." };
  const text = String(caption ?? "").trim();
  if (!text) return { ok: false, message: "Write a caption." };
  if (text.length > 3000) return { ok: false, message: "That caption is too long." };
  const when = new Date(whenIso);
  if (Number.isNaN(when.getTime()) || when.getTime() < Date.now() + 5 * 60_000) return { ok: false, message: "Pick a time at least a few minutes from now." };
  const acc = await listAccounts(m.job.location_id);
  if (!acc.ok) return { ok: false, message: acc.error };
  const platforms = [...new Set(acc.accounts.map((a) => a.platform))];
  if (!platforms.length) return { ok: false, message: "No social accounts are connected in GHL for this business." };
  const base = { agency_id: m.job.agency_id, location_id: m.job.location_id };
  // The approvals queue hangs off an agent run; a run made by hand records where this one came from.
  await m.sb.from("crm_agents").upsert({ ...base, kind: "social", config: {} }, { onConflict: "location_id,kind", ignoreDuplicates: true });
  const db = supabaseAdmin();
  const { data: agent } = await db.from("crm_agents").select("id").eq("location_id", base.location_id).eq("kind", "social").maybeSingle();
  if (!agent) return { ok: false, message: "Could not set up the agent." };
  const { data: run } = await db.from("crm_agent_runs").insert({ ...base, agent_id: agent.id, trigger: "manual", status: "done", dedupe_key: `studio:${jobId}:${Date.now()}`, summary: "Video sent from the Studio.", finished_at: new Date().toISOString(), started_at: new Date().toISOString() }).select("id").single();
  if (!run) return { ok: false, message: "Could not queue the post." };
  const input = { video_brief: m.job.brief ?? m.job.title ?? "Studio video", schedule_at: when.toISOString(), variants: platforms.map((p) => ({ platform: p, text: text })), spec: m.job.spec, video_url: m.job.video_url, poster_url: m.job.poster_url };
  const { error } = await db.from("crm_agent_actions").insert({ ...base, run_id: run.id, agent_id: agent.id, contact_id: null, tool: "publish_video", input, title: `Video post to ${platforms.join(", ")}`, detail: text, status: "pending", auto: false, decided_by: null });
  if (error) return { ok: false, message: "Could not queue the post." };
  revalidatePath("/"); revalidatePath("/agents"); revalidatePath("/studio");
  return { ok: true, message: "Sent to your approvals. Review it on Today." };
}
