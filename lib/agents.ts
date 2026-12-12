"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getContext } from "./context";
import { supabaseAdmin, supabaseServer } from "./supabase/server";
import { ActionInput, AGENTS, Config, isKind, validTz } from "./agents/defs";
import { enqueueManual, executeAction, processRun } from "./agents/runtime";
import { isPack, PACKS, planPack } from "./agents/packs";

export type AgentState = null | { error?: string; ok?: string };
const id = z.string().uuid();

/**
 * Set up a template pack: create and switch on each agent in it with the pack's settings, approve-first.
 * An agent that is already on, or that already has your own instructions, is left exactly as it is.
 */
export async function applyPack(_: AgentState, form: FormData): Promise<AgentState> {
  const ctx = await getContext();
  if (!ctx.current || !ctx.canWrite) return { error: "Your access is read-only." };
  const pack = String(form.get("pack") ?? "");
  if (!isPack(pack)) return { error: "Pick a template." };
  const tz = String(form.get("tz") || "America/New_York").trim();
  if (!validTz(tz)) return { error: "That time zone is not recognised. Use a name like America/Chicago." };
  const link = String(form.get("booking_link") ?? "").trim();
  if (link && !/^https?:\/\/\S+$/i.test(link)) return { error: "The booking link must start with http:// or https://." };
  const start = Number(form.get("window_start") || 8), end = Number(form.get("window_end") || 20);
  if (!(end > start)) return { error: "Sending hours must end after they start." };
  const review = String(form.get("review_link") ?? "").trim();
  if (review && !/^https?:\/\/\S+$/i.test(review)) return { error: "The review link must start with http:// or https://." };
  const plan = planPack(pack, { about: String(form.get("about") ?? ""), review_link: review, sender_address: String(form.get("sender_address") ?? ""), sender_name: String(form.get("sender_name") ?? ""), booking_link: link, tz, window_start: start, window_end: end });
  const sb = await supabaseServer();
  const { data: have } = await sb.from("crm_agents").select("kind, enabled, config").eq("location_id", ctx.current.id);
  const kept: string[] = [], done: string[] = [], waiting: string[] = [];
  for (const p of plan) {
    if (p.missing) { waiting.push(`${AGENTS[p.kind].name} needs ${p.missing}`); continue; }
    const row = (have ?? []).find((a) => a.kind === p.kind);
    const custom = row && (row.enabled || String((row.config as { instructions?: string } | null)?.instructions ?? "").trim());
    if (custom) { kept.push(AGENTS[p.kind].name); continue; }
    const { error } = await sb.from("crm_agents").upsert({ agency_id: ctx.current.agency_id, location_id: ctx.current.id, kind: p.kind, enabled: true, mode: "approve", config: p.config, updated_at: new Date().toISOString() }, { onConflict: "location_id,kind" });
    if (error) return { error: `Could not set up ${AGENTS[p.kind].name}.${done.length ? ` ${done.join(", ")} did get set up.` : ""}` };
    done.push(AGENTS[p.kind].name);
  }
  revalidatePath("/agents");
  return { ok: `${PACKS[pack].name}: switched on ${done.join(", ") || "nothing new"}, asking you first.${kept.length ? ` Left ${kept.join(", ")} as you had it.` : ""}${waiting.length ? ` Not switched on: ${waiting.join("; ")}. Add it and apply again.` : ""}` };
}

/** Save one agent's switch, autonomy and settings. Creates its row the first time. */
export async function saveAgent(_: AgentState, form: FormData): Promise<AgentState> {
  const ctx = await getContext();
  if (!ctx.current || !ctx.canWrite) return { error: "Your access is read-only." };
  const kind = String(form.get("kind") ?? "");
  if (!isKind(kind)) return { error: "Unknown agent." };
  const cfg = Config.safeParse({
    instructions: form.get("instructions") ?? "", booking_link: form.get("booking_link") ?? "", tz: form.get("tz") || undefined,
    window_start: form.get("window_start") || undefined, window_end: form.get("window_end") || undefined,
    weekly: form.get("weekly") === "on", posts_per_week: form.get("posts_per_week") || undefined, videos_per_week: form.get("videos_per_week") || undefined,
    quiet_days: form.get("quiet_days") || undefined, max_touches: form.get("max_touches") || undefined, remind_hours: form.get("remind_hours") || undefined,
    dormant_days: form.get("dormant_days") || undefined, max_per_day: form.get("max_per_day") || undefined, reactivate_lost: form.get("reactivate_lost") === "on",
    review_link: form.get("review_link") ?? "", sender_name: form.get("sender_name") ?? "", sender_address: form.get("sender_address") ?? "", review_delay_hours: form.get("review_delay_hours") || undefined,
  });
  if (!cfg.success) return { error: "Check the sending hours, the numbers you entered and the length of your instructions." };
  if (!validTz(cfg.data.tz)) return { error: "That time zone is not recognised. Use a name like America/Chicago." };
  if (cfg.data.window_end <= cfg.data.window_start) return { error: "Sending hours must end after they start." };
  if (cfg.data.booking_link && !/^https?:\/\/\S+$/i.test(cfg.data.booking_link)) return { error: "The booking link must start with http:// or https://." };
  if (cfg.data.review_link && !/^https?:\/\/\S+$/i.test(cfg.data.review_link)) return { error: "The review link must start with http:// or https://." };
  // Cold email never sends itself. A person reads every one.
  const mode = form.get("mode") === "auto" && kind !== "outbound" ? "auto" : "approve";
  const sb = await supabaseServer();
  const { error } = await sb.from("crm_agents").upsert({
    agency_id: ctx.current.agency_id, location_id: ctx.current.id, kind, enabled: form.get("enabled") === "on", mode, config: cfg.data, updated_at: new Date().toISOString(),
  }, { onConflict: "location_id,kind" });
  if (error) return { error: "Could not save that." };
  revalidatePath("/agents");
  return { ok: "Saved." };
}

/**
 * A person approves or dismisses something an agent wants to do. The row is claimed first (pending to executing),
 * so a double click or two people clicking cannot send it twice. They may edit the message before approving.
 */
export async function decideAction(actionId: string, decision: "approve" | "dismiss", edit?: Record<string, unknown>): Promise<{ ok: boolean; message: string }> {
  const ctx = await getContext();
  if (!ctx.current || !ctx.canWrite || !id.safeParse(actionId).success) return { ok: false, message: "Your access is read-only." };
  const sb = await supabaseServer();
  // Read with the person's own permissions: they can only see actions in businesses they can open.
  const { data: seen } = await sb.from("crm_agent_actions").select("id, input, tool").eq("id", actionId).eq("location_id", ctx.current.id).maybeSingle();
  if (!seen) return { ok: false, message: "That action is not in this business." };
  const db = supabaseAdmin();
  const now = new Date().toISOString();

  if (decision === "dismiss") {
    const { data } = await db.from("crm_agent_actions").update({ status: "dismissed", decided_by: ctx.userId, decided_at: now }).eq("id", actionId).in("status", ["pending", "rendering"]).select("id");
    // A video nobody wants any more should not use the worker: take it out of the queue if it has not started.
    if (data?.length) await db.from("crm_render_jobs").update({ status: "failed", error: "Cancelled.", finished_at: now }).eq("action_id", actionId).eq("status", "queued");
    revalidatePath("/agents");
    return data?.length ? { ok: true, message: "Dismissed." } : { ok: false, message: "Someone already handled that one." };
  }

  // A person may reword what an agent drafted. Only the fields a person should change are taken from the edit; everything is validated again.
  let input = seen.input as Record<string, unknown>;
  const tool = seen.tool as keyof typeof ActionInput;
  if (edit && (tool === "send_message" || tool === "publish_post" || tool === "publish_video")) {
    const allowed = tool === "send_message" ? ["subject", "body"] : tool === "publish_video" ? ["variants", "schedule_at"] : ["variants", "image_url", "schedule_at"];
    const merged = { ...input, ...Object.fromEntries(Object.entries(edit).filter(([k]) => allowed.includes(k))) };
    const p = ActionInput[tool].safeParse(merged);
    if (!p.success) return { ok: false, message: tool === "send_message" ? "That message is empty or too long." : "Check the post text, the image link (it must start with https://) and the time." };
    if (tool === "send_message") {
      const m = p.data as { channel: string; subject: string | null };
      if (m.channel === "email" && !m.subject?.trim()) return { ok: false, message: "An email needs a subject." };
    } else {
      const pp = p.data as { schedule_at: string; variants: { platform: string }[] };
      // Platforms can be edited in wording, never added: a post can only go where the agent chose and a connected account exists.
      const was = new Set(((input.variants ?? []) as { platform: string }[]).map((v) => v.platform));
      if (pp.variants.some((v) => !was.has(v.platform))) return { ok: false, message: "You can reword a post but not add networks. Ask the agent for a new one." };
    }
    input = p.data as Record<string, unknown>;
  }
  if ((tool === "publish_post" || tool === "publish_video") && new Date(String(input.schedule_at)).getTime() < Date.now() - 60_000) return { ok: false, message: "That time has passed. Pick a time in the future." };
  const { data: claimed } = await db.from("crm_agent_actions").update({ status: "executing", input, decided_by: ctx.userId, decided_at: now }).eq("id", actionId).eq("status", "pending").select("*").maybeSingle();
  if (!claimed) return { ok: false, message: "Someone already handled that one." };
  const r = await executeAction(db, claimed, ctx.userId);
  await db.from("crm_agent_actions").update({ status: r.ok ? "done" : "failed", result: r.message }).eq("id", actionId);
  revalidatePath("/"); revalidatePath("/agents"); revalidatePath("/inbox"); revalidatePath("/tasks");
  return r.ok ? { ok: true, message: r.message } : { ok: false, message: r.message };
}

/** Run an agent on a chosen contact right now. Never sends on its own: the result lands in the approval queue. */
export async function testAgent(kind: string, contactId: string): Promise<{ ok: boolean; message: string }> {
  const ctx = await getContext();
  if (!ctx.current || !ctx.canWrite) return { ok: false, message: "Your access is read-only." };
  if (!isKind(kind) || AGENTS[kind].scope !== "contact" || !id.safeParse(contactId).success) return { ok: false, message: "Pick a contact first." };
  const sb = await supabaseServer();
  const { data: c } = await sb.from("crm_contacts").select("id").eq("id", contactId).eq("location_id", ctx.current.id).maybeSingle();
  if (!c) return { ok: false, message: "That contact is not in this business." };
  // Make sure the agent has a row, switched off, so a test never turns anything on.
  await sb.from("crm_agents").upsert({ agency_id: ctx.current.agency_id, location_id: ctx.current.id, kind, config: Config.parse({}) }, { onConflict: "location_id,kind", ignoreDuplicates: true });
  const { data: agent } = await sb.from("crm_agents").select("id, agency_id, location_id").eq("location_id", ctx.current.id).eq("kind", kind).maybeSingle();
  if (!agent) return { ok: false, message: "Could not set up the agent." };
  const db = supabaseAdmin();
  const runId = await enqueueManual(db, agent, contactId);
  if (!runId) return { ok: false, message: "Could not start the test." };
  await processRun(runId);
  const { data: run } = await db.from("crm_agent_runs").select("status, summary, error").eq("id", runId).maybeSingle();
  revalidatePath("/agents");
  if (!run || run.status === "failed") return { ok: false, message: run?.error ?? "The test did not finish." };
  return { ok: true, message: run.summary ?? "Done." };
}


/** Ask the social agent for posts right now. Nothing is published: each post lands in the approvals queue. */
export async function createPosts(brief: string, count: number, videos = 0): Promise<{ ok: boolean; message: string }> {
  const ctx = await getContext();
  if (!ctx.current || !ctx.canWrite) return { ok: false, message: "Your access is read-only." };
  const n = Math.min(14, Math.max(1, Math.round(Number(count) || 5)));
  const v = Math.min(n, 5, Math.max(0, Math.round(Number(videos) || 0)));
  const sb = await supabaseServer();
  await sb.from("crm_agents").upsert({ agency_id: ctx.current.agency_id, location_id: ctx.current.id, kind: "social", config: Config.parse({}) }, { onConflict: "location_id,kind", ignoreDuplicates: true });
  const { data: agent } = await sb.from("crm_agents").select("id, agency_id, location_id").eq("location_id", ctx.current.id).eq("kind", "social").maybeSingle();
  if (!agent) return { ok: false, message: "Could not set up the agent." };
  const db = supabaseAdmin();
  const runId = await enqueueManual(db, agent, null, { brief: String(brief ?? "").slice(0, 3000), count: n, videos: v });
  if (!runId) return { ok: false, message: "Could not start that." };
  await processRun(runId);
  const { data: run } = await db.from("crm_agent_runs").select("status, summary, error").eq("id", runId).maybeSingle();
  revalidatePath("/agents");
  if (!run || run.status === "failed") return { ok: false, message: run?.error ?? "That did not finish." };
  return { ok: true, message: run.summary ?? "Done." };
}
