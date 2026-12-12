import Anthropic from "@anthropic-ai/sdk";
import type { SupabaseClient } from "@supabase/supabase-js";
import { buildDossier, clip } from "../dossier";
import { fullName } from "../context";
import { ghl } from "../ghl";
import { BETAS, MODEL } from "../model";
import { deliver } from "../send";
import { supabaseAdmin } from "../supabase/server";
import { ActionInput, AGENTS, canEmail, canText, Config, defaultConfig, inSendWindow, isKind, OUTBOUND, TOOLS, type ActionTool, type AgentConfig, type Facts } from "./defs";

/**
 * The agent runtime: queue a run, let the model decide, then either wait for a person or act.
 *
 *   enqueueAgents  called by the GHL webhook. Cheap checks only, then one queued row per agent. A unique key stops duplicates.
 *   processRun     claims one queued run, asks the model for ONE decision, records every action it asked for.
 *   executeAction  does one recorded action. Used by auto mode here and by a person's Approve button.
 *
 * Guardrails live here, not in the prompt:
 *   - The model can only act on the contact the run is about.
 *   - Internal actions (tasks, notes) run at once. Anything that reaches a person waits for approval unless the agent is in auto mode.
 *   - Even in auto mode a message waits if it has a [placeholder], falls outside sending hours, or someone from the team has contacted them since.
 *   - A test run from the screen never auto-sends.
 *   - Opt-outs are enforced in deliver(), the same path every other send uses.
 */
type Db = SupabaseClient;
type Base = { agency_id: string; location_id: string };
type Row = Record<string, any>;

export async function loadFacts(db: Db, contactId: string): Promise<(Facts & { id: string; location_id: string; agency_id: string; first_name: string | null; last_name: string | null; ghl_contact_id: string | null }) | null> {
  const [{ data: c }, out] = await Promise.all([
    db.from("crm_contacts").select("id, agency_id, location_id, first_name, last_name, email, phone, status, source, created_at, sms_opt_out, email_opt_out, ghl_contact_id").eq("id", contactId).maybeSingle(),
    db.from("crm_activities").select("id", { count: "exact", head: true }).eq("contact_id", contactId).eq("direction", "outbound").in("kind", ["sms", "email", "call"]),
  ]);
  return c ? { ...c, outbound: out.count ?? 0 } : null;
}

/** Called from the webhook. Queues a run for each switched-on agent that wants this contact. Returns the new run ids. */
export async function enqueueAgents(db: Db, base: Base, contactId: string | null): Promise<string[]> {
  if (!contactId) return [];
  const { data: agents } = await db.from("crm_agents").select("id, kind").eq("location_id", base.location_id).eq("enabled", true);
  if (!agents?.length) return [];
  const facts = await loadFacts(db, contactId);
  if (!facts) return [];
  const ids: string[] = [];
  for (const a of agents) {
    if (!isKind(a.kind) || AGENTS[a.kind].eligible(facts, false)) continue;
    // ignoreDuplicates: a second webhook for the same lead inserts nothing and returns nothing.
    const { data } = await db.from("crm_agent_runs").upsert(
      { ...base, agent_id: a.id, contact_id: contactId, trigger: "webhook", dedupe_key: AGENTS[a.kind].dedupe(contactId) },
      { onConflict: "agent_id,dedupe_key", ignoreDuplicates: true }).select("id");
    for (const r of data ?? []) ids.push(r.id);
  }
  return ids;
}

/** Queue a run a person asked for. Always gets its own key, ignores freshness, and never auto-sends. */
export async function enqueueManual(db: Db, agent: { id: string; agency_id: string; location_id: string }, contactId: string): Promise<string | null> {
  const { data } = await db.from("crm_agent_runs").insert({
    agency_id: agent.agency_id, location_id: agent.location_id, agent_id: agent.id, contact_id: contactId,
    trigger: "manual", dedupe_key: `manual:${contactId}:${Date.now()}`,
  }).select("id").single();
  return data?.id ?? null;
}

export async function processRuns(ids: string[]) { for (const id of ids) await processRun(id).catch((e) => console.warn("[agents] run crashed", id, e instanceof Error ? e.message : "unknown")); }

/** Cron safety net: finish runs the webhook queued but did not complete, and close out runs that died mid-flight. */
export async function sweepAgentRuns(budgetMs = 50_000) {
  const db = supabaseAdmin();
  const deadline = Date.now() + budgetMs;
  // A run still "running" after five minutes died. Whatever it already did is in crm_agent_actions; it is not retried.
  const dead = await db.from("crm_agent_runs").update({ status: "failed", error: "Interrupted. Check this contact's timeline before trying again.", finished_at: new Date().toISOString() })
    .eq("status", "running").lt("started_at", new Date(Date.now() - 5 * 60_000).toISOString()).select("id");
  // Queued for 20 seconds or more means the webhook's own pass did not pick it up.
  const { data: due } = await db.from("crm_agent_runs").select("id").eq("status", "queued").lt("created_at", new Date(Date.now() - 20_000).toISOString()).order("created_at").limit(10);
  let processed = 0;
  for (const r of due ?? []) {
    if (Date.now() > deadline) break;
    await processRun(r.id).catch(() => null); processed++;
  }
  return { processed, closed: dead.data?.length ?? 0 };
}

const finish = (db: Db, id: string, status: "done" | "skipped" | "failed", text: string) =>
  db.from("crm_agent_runs").update({ status, ...(status === "failed" ? { error: text.slice(0, 500) } : { summary: text.slice(0, 500) }), finished_at: new Date().toISOString() }).eq("id", id);

export async function processRun(runId: string): Promise<void> {
  const db = supabaseAdmin();
  // Claim it. Two workers can race; only one gets the row.
  const { data: run } = await db.from("crm_agent_runs").update({ status: "running", started_at: new Date().toISOString() }).eq("id", runId).eq("status", "queued").select("*").maybeSingle();
  if (!run) return;
  const manual = run.trigger === "manual";
  try {
    const { data: agent } = await db.from("crm_agents").select("*").eq("id", run.agent_id).maybeSingle();
    const kind: unknown = agent?.kind;
    if (!agent || !isKind(kind)) return void await finish(db, runId, "failed", "This agent no longer exists.");
    if (!agent.enabled && !manual) return void await finish(db, runId, "skipped", "The agent was switched off before this ran.");
    const def = AGENTS[kind];
    const cfg: AgentConfig = Config.safeParse(agent.config ?? {}).data ?? defaultConfig();
    const base: Base = { agency_id: run.agency_id, location_id: run.location_id };

    const facts = run.contact_id ? await loadFacts(db, run.contact_id) : null;
    if (!facts || facts.location_id !== run.location_id) return void await finish(db, runId, "skipped", "The contact is gone.");
    const why = def.eligible(facts, manual);
    if (why) return void await finish(db, runId, "skipped", why);
    if (!process.env.ANTHROPIC_API_KEY) return void await finish(db, runId, "failed", "AI is not switched on. Add ANTHROPIC_API_KEY in Vercel and redeploy.");

    const [dossier, loc, brand] = await Promise.all([
      buildDossier(db, run.contact_id),
      db.from("locations").select("clinic_name").eq("id", run.location_id).maybeSingle(),
      db.from("brand_profiles").select("voice_json, banned_phrases").eq("location_id", run.location_id).limit(1).maybeSingle(),
    ]);
    if (!dossier) return void await finish(db, runId, "skipped", "The contact is gone.");
    const biz = loc.data?.clinic_name ?? "the business";
    const v = (brand.data?.voice_json ?? {}) as Record<string, unknown>;
    const voice = [typeof v.brandVoice === "string" ? clip(v.brandVoice, 1200) : "", (brand.data?.banned_phrases ?? []).length ? `Never use: ${(brand.data!.banned_phrases as string[]).join("; ")}` : ""].filter(Boolean).join("\n");

    const ai = new Anthropic();
    const res = await ai.beta.messages.create({
      model: MODEL, max_tokens: 4000, betas: BETAS, fallbacks: "default",
      system: def.system(biz, cfg, voice),
      messages: [{ role: "user", content: `Now: ${new Date().toISOString()}. The lead just arrived${manual ? " (a team member is testing you on this record; behave exactly as you would for a real lead)" : ""}.\n\n<lead_record>\n${dossier.text}\n</lead_record>\n\nDecide what to do. Use your tools.` }],
      tools: def.tools.map((t) => TOOLS[t]), tool_choice: { type: "any" }, output_config: { effort: "low" },
    });
    if (res.stop_reason === "refusal") return void await finish(db, runId, "skipped", "The AI declined to handle this contact.");

    const name = fullName(facts);
    const wanted: { tool: ActionTool; input: Row }[] = [];
    let nothing = "";
    let sends = 0;
    for (const b of res.content) {
      if (b.type !== "tool_use") continue;
      if (b.name === "do_nothing") { nothing = clip(String((b.input as Row)?.reason ?? ""), 300) || "No action needed."; continue; }
      if (!(b.name in ActionInput) || !def.tools.includes(b.name)) continue;
      const tool = b.name as ActionTool;
      const p = ActionInput[tool].safeParse(b.input);
      if (!p.success) continue;
      if (tool === "send_message") {
        const m = p.data as { channel: "sms" | "email"; subject: string | null; body: string };
        // One message only, and only on a channel this contact can actually receive.
        if (sends++ > 0 || (m.channel === "sms" ? !canText(facts) : !canEmail(facts)) || (m.channel === "email" && !m.subject?.trim())) continue;
      }
      wanted.push({ tool, input: p.data as Row });
    }
    if (!wanted.length) return void await finish(db, runId, "done", nothing ? `No action: ${nothing}` : "The agent chose not to act.");

    // Internal actions first, so a task exists even if the message is still waiting.
    wanted.sort((a, b) => Number(OUTBOUND.includes(a.tool)) - Number(OUTBOUND.includes(b.tool)));
    const auto = agent.mode === "auto" && !manual;
    const summary: string[] = [];
    for (const w of wanted) {
      const [title, detail] = describe(w.tool, w.input, name);
      const outbound = OUTBOUND.includes(w.tool);
      // Decide whether this goes now or waits, and keep the reason so the screen can say why.
      let hold: string | null = null;
      if (outbound) {
        if (!auto) hold = manual ? "Test run: waits for you." : null;
        else if (/\[[^\]\n]{1,40}\]/.test(String(w.input.body))) hold = "It has a [placeholder] a person needs to fill in.";
        else if (!inSendWindow(cfg)) hold = `Outside sending hours (${hour(cfg.window_start)} to ${hour(cfg.window_end)}). Approve to send now.`;
        else if ((await loadFacts(db, run.contact_id))!.outbound > 0) hold = "The team contacted them while the agent was thinking.";
      }
      const goNow = !outbound || (auto && !hold);
      const { data: act } = await db.from("crm_agent_actions").insert({
        ...base, run_id: runId, agent_id: agent.id, contact_id: run.contact_id, tool: w.tool, input: w.input, title, detail,
        status: goNow ? "executing" : "pending", auto: goNow && outbound, note: hold,
        ...(goNow ? { decided_at: new Date().toISOString() } : {}),
      }).select("*").single();
      if (!act) continue;
      if (goNow) {
        const r = await executeAction(db, act, null);
        await db.from("crm_agent_actions").update({ status: r.ok ? "done" : "failed", result: r.message }).eq("id", act.id);
        summary.push(r.ok ? title : `${title} failed: ${r.message}`);
      } else summary.push(`${title} (waiting for approval)`);
    }
    await finish(db, runId, "done", summary.join(". "));
  } catch (e) {
    await finish(db, runId, "failed", explain(e));
  }
}

const hour = (h: number) => `${((h + 11) % 12) + 1}${h % 24 < 12 ? "am" : "pm"}`;
function explain(e: unknown) {
  if (e instanceof Anthropic.AuthenticationError) return "The Anthropic API key was rejected.";
  if (e instanceof Anthropic.RateLimitError) return "The AI was busy. Try this one again.";
  if (e instanceof Anthropic.APIError) return `The AI service returned an error (${e.status ?? "unknown"}).`;
  return "Something went wrong running this agent.";
}

export function describe(tool: ActionTool, i: Row, name: string): [string, string] {
  switch (tool) {
    case "send_message": return [`${i.channel === "sms" ? "Text" : "Email"} ${name}`, `${i.subject ? i.subject + "\n\n" : ""}${i.body}`];
    case "create_task": return ["Add follow-up task", `${i.title}, due in ${i.due_in_days} day${i.due_in_days === 1 ? "" : "s"}`];
    case "add_note": return ["Add note", String(i.body)];
  }
}

/** Do one recorded action. Inputs are validated again. `userId` is the person who approved it, or null for an agent acting alone. */
export async function executeAction(db: Db, a: Row, userId: string | null): Promise<{ ok: boolean; message: string }> {
  if (!(a.tool in ActionInput)) return { ok: false, message: "Unknown action." };
  const tool = a.tool as ActionTool;
  const p = ActionInput[tool].safeParse(a.input);
  if (!p.success) return { ok: false, message: "That action was not valid." };
  const i = p.data as Row;
  const base: Base = { agency_id: a.agency_id, location_id: a.location_id };
  if (!a.contact_id) return { ok: false, message: "No contact." };
  const { data: c } = await db.from("crm_contacts").select("id, ghl_contact_id").eq("id", a.contact_id).eq("location_id", a.location_id).maybeSingle();
  if (!c) return { ok: false, message: "The contact is gone." };
  try {
    switch (tool) {
      case "send_message": {
        const r = await deliver({ sb: db, loc: a.location_id, base, userId, contactId: a.contact_id, channel: i.channel, subject: i.subject, body: i.body });
        return r.ok ? { ok: true, message: "Sent." } : { ok: false, message: r.error };
      }
      case "create_task": {
        const due = new Date(Date.now() + i.due_in_days * 86400e3); due.setHours(17, 0, 0, 0);
        const { error } = await db.from("crm_tasks").insert({ ...base, title: i.title, contact_id: a.contact_id, due_at: due.toISOString(), assignee_id: userId });
        return error ? { ok: false, message: "Could not add the task." } : { ok: true, message: "Task added." };
      }
      case "add_note": {
        const { error } = await db.from("crm_activities").insert({ ...base, contact_id: a.contact_id, kind: "note", body: `Agent note: ${i.body}`, author_id: userId });
        if (error) return { ok: false, message: "Could not add the note." };
        if (c.ghl_contact_id) await ghl(a.location_id, "POST", `/contacts/${c.ghl_contact_id}/notes`, { body: `Agent note: ${i.body}` });
        return { ok: true, message: "Note added." };
      }
    }
  } catch { return { ok: false, message: "That did not go through." }; }
}
