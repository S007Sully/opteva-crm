"use server";
import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getContext } from "./context";
import { supabaseServer } from "./supabase/server";

/**
 * Video Studio, script-first. The AI writes and edits the script and shot list; a person reviews every
 * change before it is saved. Rendering to a finished video file is not wired up yet.
 */
const MODEL = "claude-opus-5-5";
const BETAS = ["server-side-fallback-2026-07-01"];

const Scene = z.object({
  line: z.string().max(600).describe("What is said aloud in this scene, as voiceover. Plain spoken language."),
  visual: z.string().max(400).describe("What the viewer sees: the shot, text on screen or footage to use."),
  seconds: z.number().int().min(2).max(20),
});
const Script = z.object({ title: z.string().describe("Short internal name, five words or fewer."), scenes: z.array(Scene).min(1).max(12) });
const Edit = z.object({ summary: z.string().describe("One sentence on what changed and why."), scenes: z.array(Scene).min(1).max(12) });
export type VideoScene = z.infer<typeof Scene>;
export type VideoError = { error: string };

const VOICE = "Plain, direct, warm language. No em dashes. Use only facts from the brief and brand profile; never invent prices, statistics, names or claims. Each scene is 3 to 8 seconds.";
const clip = (s: string | null | undefined, n: number) => { const t = (s ?? "").replace(/\s+/g, " ").trim(); return t.length > n ? t.slice(0, n) + "…" : t; };

function client() { return process.env.ANTHROPIC_API_KEY ? new Anthropic() : null; }
function explain(e: unknown): VideoError {
  if (e instanceof Anthropic.AuthenticationError) return { error: "The Anthropic API key was rejected. Check ANTHROPIC_API_KEY." };
  if (e instanceof Anthropic.RateLimitError) return { error: "The AI is busy right now. Try again in a minute." };
  if (e instanceof Anthropic.APIError) return { error: `The AI service returned an error (${e.status ?? "unknown"}).` };
  return { error: "Something went wrong. Try again." };
}
async function run(ai: Anthropic, system: string, user: string, format: ReturnType<typeof zodOutputFormat>) {
  const res = await ai.beta.messages.create({
    model: MODEL, max_tokens: 8000, betas: BETAS, fallbacks: "default", system,
    messages: [{ role: "user", content: user }], output_config: { effort: "low", format },
  });
  if (res.stop_reason === "refusal") return null;
  const text = res.content.filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text").map((b) => b.text).join("").trim();
  return JSON.parse(text) as unknown;
}
async function brandText(locationId: string) {
  const sb = await supabaseServer();
  const { data: b } = await sb.from("brand_profiles").select("voice_json, pillars, banned_phrases, notes").eq("location_id", locationId).limit(1).maybeSingle();
  const v = (b?.voice_json ?? {}) as Record<string, unknown>;
  const s = (x: unknown) => (typeof x === "string" ? x : x == null ? "" : JSON.stringify(x));
  return [v.industry && `Industry: ${clip(s(v.industry), 200)}`, v.audience && `Audience: ${clip(s(v.audience), 300)}`, v.brandVoice && `Brand voice: ${clip(s(v.brandVoice), 1200)}`,
    b?.banned_phrases?.length && `Never use: ${b.banned_phrases.join("; ")}`, b?.notes && `Notes: ${clip(b.notes, 2000)}`].filter(Boolean).join("\n");
}
async function gate() {
  const ctx = await getContext();
  if (!ctx.current || !ctx.canWrite) return null;
  return ctx;
}

export async function createVideo(brief: string): Promise<{ id: string } | VideoError> {
  const ctx = await gate(); if (!ctx) return { error: "Your access is read-only." };
  const text = (brief ?? "").trim().slice(0, 3000);
  if (text.length < 8) return { error: "Describe the video you want, for example who it is for and what it should say." };
  const ai = client(); if (!ai) return { error: "AI is not switched on yet. Add ANTHROPIC_API_KEY and redeploy." };
  try {
    const out = await run(ai, `You write short marketing video scripts for ${ctx.current!.name}. ${VOICE} Aim for 20 to 40 seconds in total.`,
      `<brand_profile>\n${(await brandText(ctx.current!.id)) || "(none saved)"}\n</brand_profile>\n\n<brief>\n${text}\n</brief>`, zodOutputFormat(Script));
    if (!out) return { error: "The AI declined to write that." };
    const parsed = Script.safeParse(out);
    if (!parsed.success) return { error: "The AI returned something unreadable. Try again." };
    const sb = await supabaseServer();
    const { data, error } = await sb.from("crm_videos").insert({
      agency_id: ctx.current!.agency_id, location_id: ctx.current!.id, title: parsed.data.title, brief: text,
      scenes: parsed.data.scenes, original_scenes: parsed.data.scenes, author_id: ctx.userId,
    }).select("id").maybeSingle();
    if (error || !data) return { error: error?.message.includes("crm_videos") ? "Video Studio needs its database table. Run migration 0011_video_projects.sql." : (error?.message ?? "Could not save.") };
    revalidatePath("/video");
    return { id: data.id };
  } catch (e) { return e instanceof SyntaxError ? { error: "The AI returned something unreadable. Try again." } : explain(e); }
}

/** Propose an edit. Nothing is saved until the person applies it. */
export async function proposeEdit(id: string, instruction: string, scope: string[]): Promise<{ summary: string; scenes: VideoScene[] } | VideoError> {
  const ctx = await gate(); if (!ctx) return { error: "Your access is read-only." };
  const ask = (instruction ?? "").trim().slice(0, 1000);
  if (ask.length < 4) return { error: "Describe the change you want." };
  const ai = client(); if (!ai) return { error: "AI is not switched on yet. Add ANTHROPIC_API_KEY and redeploy." };
  const sb = await supabaseServer();
  const { data: v } = await sb.from("crm_videos").select("scenes, brief").eq("id", id).eq("location_id", ctx.current!.id).maybeSingle();
  if (!v) return { error: "That video no longer exists." };
  try {
    const out = await run(ai, `You edit a short marketing video script for ${ctx.current!.name}. ${VOICE} Change only what the request asks for and keep everything else as written. Focus: ${scope.join(", ") || "script"}.`,
      `<brand_profile>\n${(await brandText(ctx.current!.id)) || "(none saved)"}\n</brand_profile>\n\n<original_brief>\n${v.brief ?? ""}\n</original_brief>\n\n<current_script>\n${JSON.stringify(v.scenes)}\n</current_script>\n\n<request>\n${ask}\n</request>`, zodOutputFormat(Edit));
    if (!out) return { error: "The AI declined to make that change." };
    const parsed = Edit.safeParse(out);
    return parsed.success ? parsed.data : { error: "The AI returned something unreadable. Try again." };
  } catch (e) { return e instanceof SyntaxError ? { error: "The AI returned something unreadable. Try again." } : explain(e); }
}

const Patch = z.object({
  title: z.string().trim().min(1).max(120).optional(), scenes: z.array(Scene).min(1).max(12).optional(),
  captions: z.boolean().optional(), voice: z.enum(["warm", "clear", "energetic"]).optional(), brand_style: z.boolean().optional(), status: z.enum(["draft", "ready"]).optional(),
});
export async function saveVideo(id: string, patch: z.infer<typeof Patch>): Promise<{ ok: boolean; error?: string }> {
  const ctx = await gate(); const p = Patch.safeParse(patch);
  if (!ctx || !p.success || !z.string().uuid().safeParse(id).success) return { ok: false, error: "Could not save that change." };
  const sb = await supabaseServer();
  const { error } = await sb.from("crm_videos").update({ ...p.data, updated_at: new Date().toISOString() }).eq("id", id).eq("location_id", ctx.current!.id);
  revalidatePath("/video");
  return error ? { ok: false, error: error.message } : { ok: true };
}
export async function revertVideo(id: string): Promise<{ ok: boolean }> {
  const ctx = await gate(); if (!ctx || !z.string().uuid().safeParse(id).success) return { ok: false };
  const sb = await supabaseServer();
  const { data } = await sb.from("crm_videos").select("original_scenes").eq("id", id).eq("location_id", ctx.current!.id).maybeSingle();
  if (!data) return { ok: false };
  const { error } = await sb.from("crm_videos").update({ scenes: data.original_scenes, updated_at: new Date().toISOString() }).eq("id", id).eq("location_id", ctx.current!.id);
  revalidatePath("/video");
  return { ok: !error };
}
export async function deleteVideo(id: string): Promise<{ ok: boolean }> {
  const ctx = await gate(); if (!ctx || !z.string().uuid().safeParse(id).success) return { ok: false };
  const sb = await supabaseServer();
  const { error } = await sb.from("crm_videos").delete().eq("id", id).eq("location_id", ctx.current!.id);
  revalidatePath("/video");
  return { ok: !error };
}
