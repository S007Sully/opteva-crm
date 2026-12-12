import Anthropic from "@anthropic-ai/sdk";
import type { SupabaseClient } from "@supabase/supabase-js";
import { freeSlots } from "../calendar";
import { buildDossier, clip, day } from "../dossier";
import { fullName } from "../context";
import { ghl } from "../ghl";
import { BETAS, MODEL } from "../model";
import { deliver } from "../send";
import { listAccounts, normPlatform, publishPost } from "../social";
import { supabaseAdmin } from "../supabase/server";
import { brandFromProfile } from "../../motion/brand";
import { enqueueRender } from "../render/jobs";
import { planVideoSpec } from "./videoPlanner";
import { ActionInput, AGENTS, outboundFooter, apptStage, lastTouch, reviewDue, REVIEW_COOLDOWN_DAYS, REVIEW_WINDOW_H, LOOKBACK_DAYS, NOSHOW_WINDOW_H, CANCEL_WINDOW_H, openTimesOn, whenIn, type ApptFacts, type ApptStage, canEmail, canText, Config, defaultConfig, inSendWindow, isKind, isMondayMorning, localParts, OUTBOUND, outboundText, TOOLS, VideoRequest, weekKey, type ActionTool, type AgentConfig, type AgentEvent, type AgentDef, type Facts } from "./defs";

/**
 * The agent runtime: queue a run, let the model decide, then either wait for a person or act.
 *
 *   enqueueAgents  called by the GHL webhook. Cheap checks only, then one queued row per contact agent. A unique key stops duplicates.
 *   sweepAgentRuns called by cron. Finishes leftovers and starts each business agent's weekly plan.
 *   processRun     claims one queued run, asks the model for its decision, records every action it asked for.
 *   executeAction  does one recorded action. Used by auto mode here and by a person's Approve button.
 *
 * Two kinds of agent. A "contact" agent (Speed to lead) reacts to one person and can only act on that person.
 * A "business" agent (Social) works on the whole business and has no contact.
 *
 * Guardrails live here, not in the prompt:
 *   - Internal actions (tasks, notes) run at once. Anything that reaches the outside world (a message, a post) waits for approval unless the agent is in auto mode.
 *   - Even in auto mode it waits if the text has a [placeholder], if a message falls outside sending hours, or if the team contacted that person since.
 *   - A run a person started from the screen never auto-sends.
 *   - Opt-outs are enforced in deliver(), the same path every other send uses.
 */
type Db = SupabaseClient;
type Base = { agency_id: string; location_id: string };
type Row = Record<string, any>;
const cfgOf = (raw: unknown): AgentConfig => Config.safeParse(raw ?? {}).data ?? defaultConfig();

export async function loadFacts(db: Db, contactId: string): Promise<(Facts & { id: string; location_id: string; agency_id: string; first_name: string | null; last_name: string | null; ghl_contact_id: string | null }) | null> {
  const touch = (dir: "inbound" | "outbound") => db.from("crm_activities").select("created_at, kind", { count: "exact" }).eq("contact_id", contactId).eq("direction", dir).in("kind", ["sms", "email", "call"]).order("created_at", { ascending: false }).limit(1);
  const [{ data: c }, out, inn] = await Promise.all([
    db.from("crm_contacts").select("id, agency_id, location_id, first_name, last_name, email, phone, status, source, created_at, sms_opt_out, email_opt_out, ghl_contact_id, last_activity_at, tags").eq("id", contactId).maybeSingle(),
    touch("outbound"), touch("inbound"),
  ]);
  if (!c) return null;
  const lastIn = inn.data?.[0]?.created_at ?? null;
  // Messages and calls from us since they last wrote. Zero when they wrote last.
  const since = lastIn ? await db.from("crm_activities").select("id", { count: "exact", head: true }).eq("contact_id", contactId).eq("direction", "outbound").in("kind", ["sms", "email", "call"]).gt("created_at", lastIn) : null;
  return { ...c, lastActivityAt: c.last_activity_at ?? null, outbound: out.count ?? 0, inbound: inn.count ?? 0, lastOutboundAt: out.data?.[0]?.created_at ?? null, lastOutboundKind: out.data?.[0]?.kind ?? null, lastInboundAt: lastIn, lastInboundKind: inn.data?.[0]?.kind ?? null, unanswered: since ? since.count ?? 0 : out.count ?? 0 };
}

/** Called from the webhook. Queues a run for each switched-on contact agent that wants this contact. Returns the new run ids. */
export async function enqueueAgents(db: Db, base: Base, contactId: string | null, events: AgentEvent[] = ["contact"]): Promise<string[]> {
  if (!contactId) return [];
  const { data: agents } = await db.from("crm_agents").select("id, kind, config").eq("location_id", base.location_id).eq("enabled", true);
  const mine = (agents ?? []).filter((a) => isKind(a.kind) && AGENTS[a.kind].scope === "contact" && !AGENTS[a.kind].sweep && (AGENTS[a.kind].events ?? ["contact"]).some((e) => events.includes(e)));
  if (!mine.length) return [];
  const facts = await loadFacts(db, contactId);
  if (!facts) return [];
  const ids: string[] = [];
  for (const a of mine) {
    const def = AGENTS[a.kind as keyof typeof AGENTS];
    if (def.eligible(facts, false, new Date(), cfgOf(a.config))) continue;
    // One agent at a time per person: another agent started on them a moment ago, or something of theirs is already waiting.
    const recent = new Date(Date.now() - 15 * 60_000).toISOString();
    const [other, waiting] = await Promise.all([
      db.from("crm_agent_runs").select("id", { count: "exact", head: true }).eq("contact_id", contactId).neq("agent_id", a.id).in("status", ["queued", "running", "done"]).gte("created_at", recent),
      db.from("crm_agent_actions").select("id", { count: "exact", head: true }).eq("contact_id", contactId).in("status", ["pending", "executing"]),
    ]);
    if (other.count || waiting.count) continue;
    // ignoreDuplicates: a second webhook for the same lead inserts nothing and returns nothing.
    const { data } = await db.from("crm_agent_runs").upsert(
      { ...base, agent_id: a.id, contact_id: contactId, trigger: "webhook", dedupe_key: def.dedupe(contactId) },
      { onConflict: "agent_id,dedupe_key", ignoreDuplicates: true }).select("id");
    for (const r of data ?? []) ids.push(r.id);
  }
  return ids;
}

/** Queue a run a person asked for. Always gets its own key, ignores freshness, and never auto-sends. `input` carries a business agent's brief. */
export async function enqueueManual(db: Db, agent: { id: string; agency_id: string; location_id: string }, contactId: string | null, input?: Row): Promise<string | null> {
  const { data } = await db.from("crm_agent_runs").insert({
    agency_id: agent.agency_id, location_id: agent.location_id, agent_id: agent.id, contact_id: contactId,
    trigger: "manual", dedupe_key: `manual:${contactId ?? "business"}:${Date.now()}`, input: input ?? null,
  }).select("id").single();
  return data?.id ?? null;
}

export async function processRuns(ids: string[]) { for (const id of ids) await processRun(id).catch((e) => console.warn("[agents] run crashed", id, e instanceof Error ? e.message : "unknown")); }

/** Monday morning, in each business's own time zone: queue the weekly plan for every business agent that has it switched on. One per week. */
async function startWeeklyPlans(db: Db, now = new Date()): Promise<string[]> {
  const { data: agents } = await db.from("crm_agents").select("id, agency_id, location_id, kind, config").eq("enabled", true);
  const ids: string[] = [];
  for (const a of agents ?? []) {
    if (!isKind(a.kind) || AGENTS[a.kind].scope !== "business") continue;
    const cfg = Config.safeParse(a.config ?? {}).data ?? defaultConfig();
    if (!cfg.weekly || !isMondayMorning(now, cfg.tz)) continue;
    const { data } = await db.from("crm_agent_runs").upsert(
      { agency_id: a.agency_id, location_id: a.location_id, agent_id: a.id, trigger: "schedule", dedupe_key: weekKey(now, cfg.tz), input: { brief: "", count: cfg.posts_per_week } },
      { onConflict: "agent_id,dedupe_key", ignoreDuplicates: true }).select("id");
    for (const r of data ?? []) ids.push(r.id);
  }
  return ids;
}

export type Touch = { contact_id: string; created_at: string };
/**
 * Who has gone quiet: contacts whose latest message or call from us is at least `quietDays` old (and not older than the lookback),
 * with nothing from them since. Most recently quiet first. Pure, so the rule can be tested without a database.
 */
export function pickQuiet(outbound: Touch[], inbound: Touch[], now: Date, quietDays: number, lookbackDays = LOOKBACK_DAYS): string[] {
  const last = new Map<string, string>();
  for (const o of outbound) { const t = last.get(o.contact_id); if (!t || o.created_at > t) last.set(o.contact_id, o.created_at); }
  const replied = new Map<string, string>();
  for (const i of inbound) { const t = replied.get(i.contact_id); if (!t || i.created_at > t) replied.set(i.contact_id, i.created_at); }
  const quiet = now.getTime() - quietDays * 86400e3, oldest = now.getTime() - lookbackDays * 86400e3;
  return [...last.entries()]
    .filter(([id, at]) => { const t = new Date(at).getTime(); return t <= quiet && t >= oldest && !((replied.get(id) ?? "") > at); })
    .sort((a, b) => (a[1] < b[1] ? 1 : -1)).map(([id]) => id);
}

/** Queue a follow-up run for each quiet contact of every switched-on follow-up agent, inside that business's sending hours. One run per unanswered message. */
async function startFollowUps(db: Db, now = new Date()): Promise<string[]> {
  const { data: agents } = await db.from("crm_agents").select("id, agency_id, location_id, kind, config").eq("enabled", true).eq("kind", "follow_up");
  const ids: string[] = [];
  for (const a of agents ?? []) {
    const cfg = Config.safeParse(a.config ?? {}).data ?? defaultConfig();
    // Queue only in sending hours, so drafts are fresh when someone opens them and auto mode is never held for the clock.
    if (!inSendWindow(cfg, now)) continue;
    const from = new Date(now.getTime() - LOOKBACK_DAYS * 86400e3).toISOString();
    const out = await db.from("crm_activities").select("contact_id, created_at").eq("location_id", a.location_id).eq("direction", "outbound").in("kind", ["sms", "email", "call"]).not("contact_id", "is", null).gte("created_at", from).order("created_at", { ascending: false }).limit(3000);
    const inn = await db.from("crm_activities").select("contact_id, created_at").eq("location_id", a.location_id).eq("direction", "inbound").in("kind", ["sms", "email", "call"]).not("contact_id", "is", null).gte("created_at", from).order("created_at", { ascending: false }).limit(3000);
    const quiet = pickQuiet((out.data ?? []) as Touch[], (inn.data ?? []) as Touch[], now, cfg.quiet_days);
    let room = BACKLOG_MAX - (await backlog(db, a.id));
    let queued = 0, looked = 0;
    // Someone with an appointment coming up is not "gone quiet"; the appointment agent has them.
    const booked = await haveUpcoming(db, a.location_id, quiet.slice(0, 200), now);
    for (const contactId of quiet) {
      if (booked.has(contactId)) continue;
      // A few per pass: the cron runs every minute, and dedupe keeps a contact from being queued twice.
      if (queued >= 5 || queued >= room || looked++ >= 25) break;
      const facts = await loadFacts(db, contactId);
      if (!facts || facts.location_id !== a.location_id || AGENTS.follow_up.eligible(facts, false, now, cfg)) continue;
      // Nothing already waiting on this person from any agent.
      const { count } = await db.from("crm_agent_actions").select("id", { count: "exact", head: true }).eq("contact_id", contactId).in("status", ["pending", "executing"]);
      if (count) continue;
      const { data } = await db.from("crm_agent_runs").upsert(
        { agency_id: a.agency_id, location_id: a.location_id, agent_id: a.id, contact_id: contactId, trigger: "schedule", dedupe_key: `followup:${contactId}:${facts.lastOutboundAt}` },
        { onConflict: "agent_id,dedupe_key", ignoreDuplicates: true }).select("id");
      for (const r of data ?? []) { ids.push(r.id); queued++; }
    }
  }
  return ids;
}

const APPT_COLS = "id, contact_id, status, start_at, end_at, created_at, updated_at, title, calendar_name, ghl_calendar_id";
type Appt = ApptFacts & { contact_id: string | null };

/** Drafts waiting on a person from one agent. A sweep agent stops queuing more once this many pile up, so switching it on never floods the approvals list. */
const BACKLOG_MAX = 15;
const backlog = async (db: Db, agentId: string) => (await db.from("crm_agent_actions").select("id", { count: "exact", head: true }).eq("agent_id", agentId).eq("status", "pending")).count ?? 0;

/** Contacts (of those given) who already have another active appointment ahead. */
async function haveUpcoming(db: Db, loc: string, contactIds: string[], now: Date, exceptId?: string): Promise<Set<string>> {
  if (!contactIds.length) return new Set();
  const { data } = await db.from("crm_appointments").select("id, contact_id").eq("location_id", loc).in("contact_id", contactIds).in("status", ["booked", "confirmed"]).gt("start_at", now.toISOString());
  return new Set((data ?? []).filter((r) => r.id !== exceptId).map((r) => r.contact_id as string));
}

/**
 * Queue appointment messages for every switched-on appointment agent, inside that business's sending hours:
 * a reminder for each appointment about to start, a rebooking message after a no-show or a cancellation.
 * One run per appointment per stage per start time, so moving an appointment earns a fresh reminder and nothing is sent twice.
 */
export async function startAppointments(db: Db, now = new Date()): Promise<string[]> {
  const { data: agents } = await db.from("crm_agents").select("id, agency_id, location_id, kind, config").eq("enabled", true).eq("kind", "appointment");
  const ids: string[] = [];
  const iso = (ms: number) => new Date(ms).toISOString(), t = now.getTime();
  for (const a of agents ?? []) {
    const cfg = Config.safeParse(a.config ?? {}).data ?? defaultConfig();
    if (!inSendWindow(cfg, now)) continue;
    const q = () => db.from("crm_appointments").select(APPT_COLS).eq("location_id", a.location_id).not("contact_id", "is", null);
    const [soon, missed, cancelled] = await Promise.all([
      q().in("status", ["booked", "confirmed"]).gt("start_at", iso(t)).lte("start_at", iso(t + cfg.remind_hours * 3600e3)).order("start_at").limit(60),
      q().eq("status", "noshow").gte("end_at", iso(t - NOSHOW_WINDOW_H * 3600e3)).lte("end_at", iso(t)).limit(30),
      q().eq("status", "cancelled").gte("updated_at", iso(t - CANCEL_WINDOW_H * 3600e3)).gte("start_at", iso(t - CANCEL_WINDOW_H * 3600e3)).limit(30),
    ]);
    const all = [...(soon.data ?? []), ...(missed.data ?? []), ...(cancelled.data ?? [])] as Appt[];
    const upcoming = await haveUpcoming(db, a.location_id, [...new Set(all.map((x) => x.contact_id as string))], now);
    const room = BACKLOG_MAX - (await backlog(db, a.id));
    let queued = 0;
    for (const ap of all) {
      if (queued >= 10 || queued >= room) break;
      const stage = apptStage(ap, now, cfg, upcoming.has(ap.contact_id as string));
      if (!stage) continue;
      const facts = await loadFacts(db, ap.contact_id as string);
      if (!facts || facts.location_id !== a.location_id || AGENTS.appointment.eligible(facts, false, now, cfg)) continue;
      const { count } = await db.from("crm_agent_actions").select("id", { count: "exact", head: true }).eq("contact_id", ap.contact_id).in("status", ["pending", "executing"]);
      if (count) continue;
      const { data } = await db.from("crm_agent_runs").upsert(
        { agency_id: a.agency_id, location_id: a.location_id, agent_id: a.id, contact_id: ap.contact_id, trigger: "schedule", dedupe_key: `appt:${ap.id}:${stage}:${ap.start_at}`, input: { appointment_id: ap.id, stage } },
        { onConflict: "agent_id,dedupe_key", ignoreDuplicates: true }).select("id");
      for (const r of data ?? []) { ids.push(r.id); queued++; }
    }
  }
  return ids;
}

/** The appointment a run is about, and what to do about it. A test run with none named takes the contact's next one, or their latest no-show or cancellation. */
export async function pickAppointment(db: Db, run: Row, manual: boolean, cfg: AgentConfig, now = new Date()): Promise<{ appt: Appt; stage: ApptStage } | { skip: string }> {
  const input = (run.input ?? {}) as { appointment_id?: string; stage?: string };
  let appt: Appt | null = null;
  if (input.appointment_id) appt = ((await db.from("crm_appointments").select(APPT_COLS).eq("id", input.appointment_id).eq("location_id", run.location_id).maybeSingle()).data ?? null) as Appt | null;
  else if (manual) {
    const base = () => db.from("crm_appointments").select(APPT_COLS).eq("location_id", run.location_id).eq("contact_id", run.contact_id);
    appt = ((await base().in("status", ["booked", "confirmed"]).gt("start_at", now.toISOString()).order("start_at").limit(1).maybeSingle()).data ?? (await base().in("status", ["noshow", "cancelled"]).order("start_at", { ascending: false }).limit(1).maybeSingle()).data ?? null) as Appt | null;
  }
  if (!appt || appt.contact_id !== run.contact_id) return { skip: manual ? "This contact has no appointment to work from. Book one in Calendar first." : "The appointment is gone." };
  const has = (await haveUpcoming(db, run.location_id, [run.contact_id], now, appt.id)).has(run.contact_id);
  const stage = apptStage(appt, now, cfg, has, manual);
  if (!stage || (!manual && stage !== input.stage)) return { skip: "The appointment changed before this ran, so nothing was sent." };
  return { appt, stage };
}

/**
 * Queue win-back messages for every switched-on reactivation agent, inside that business's sending hours.
 * Past customers (and lost leads if the owner asked) with no contact for `dormant_days`. Slow on purpose:
 * at most `max_per_day` runs per business per day, so a big old list is worked through gently and auto mode can never blast it.
 */
export async function startReactivations(db: Db, now = new Date()): Promise<string[]> {
  const { data: agents } = await db.from("crm_agents").select("id, agency_id, location_id, kind, config").eq("enabled", true).eq("kind", "reactivation");
  const ids: string[] = [];
  for (const a of agents ?? []) {
    const cfg = Config.safeParse(a.config ?? {}).data ?? defaultConfig();
    if (!inSendWindow(cfg, now)) continue;
    const today = await db.from("crm_agent_runs").select("id", { count: "exact", head: true }).eq("agent_id", a.id).eq("trigger", "schedule").gte("created_at", new Date(now.getTime() - 86400e3).toISOString());
    const room = Math.min(cfg.max_per_day - (today.count ?? 0), BACKLOG_MAX - (await backlog(db, a.id)), 3);
    if (room <= 0) continue;
    const cutoff = new Date(now.getTime() - cfg.dormant_days * 86400e3).toISOString();
    const { data: found } = await db.from("crm_contacts").select("id").eq("location_id", a.location_id).in("status", cfg.reactivate_lost ? ["customer", "lost"] : ["customer"])
      .or(`last_activity_at.is.null,last_activity_at.lt.${cutoff}`).order("last_activity_at", { ascending: false, nullsFirst: false }).limit(60);
    const candidates = (found ?? []).map((c) => c.id as string);
    const booked = await haveUpcoming(db, a.location_id, candidates, now);
    let queued = 0, looked = 0;
    for (const contactId of candidates) {
      if (queued >= room || looked++ >= 30) break;
      if (booked.has(contactId)) continue;
      const facts = await loadFacts(db, contactId);
      if (!facts || facts.location_id !== a.location_id || AGENTS.reactivation.eligible(facts, false, now, cfg)) continue;
      // Nothing waiting on this person, and no other agent working on them lately.
      const recent = new Date(now.getTime() - 15 * 60_000).toISOString();
      const [waiting, other] = await Promise.all([
        db.from("crm_agent_actions").select("id", { count: "exact", head: true }).eq("contact_id", contactId).in("status", ["pending", "executing"]),
        db.from("crm_agent_runs").select("id", { count: "exact", head: true }).eq("contact_id", contactId).neq("agent_id", a.id).in("status", ["queued", "running", "done"]).gte("created_at", recent),
      ]);
      if (waiting.count || other.count) continue;
      const { data } = await db.from("crm_agent_runs").upsert(
        { agency_id: a.agency_id, location_id: a.location_id, agent_id: a.id, contact_id: contactId, trigger: "schedule", dedupe_key: AGENTS.reactivation.dedupe(contactId, now) },
        { onConflict: "agent_id,dedupe_key", ignoreDuplicates: true }).select("id");
      for (const r of data ?? []) { ids.push(r.id); queued++; }
    }
  }
  return ids;
}

/**
 * Queue a review request for each visit marked "showed up" that is a few hours old, for every switched-on reviews agent.
 * One per person per 90 days, at most `max_per_day` a day, inside sending hours, and nothing without a review link.
 */
export async function startReviews(db: Db, now = new Date()): Promise<string[]> {
  const { data: agents } = await db.from("crm_agents").select("id, agency_id, location_id, kind, config").eq("enabled", true).eq("kind", "reviews");
  const ids: string[] = [];
  const iso = (ms: number) => new Date(ms).toISOString(), t = now.getTime();
  for (const a of agents ?? []) {
    const cfg = Config.safeParse(a.config ?? {}).data ?? defaultConfig();
    if (!cfg.review_link || !inSendWindow(cfg, now)) continue;
    const today = await db.from("crm_agent_runs").select("id", { count: "exact", head: true }).eq("agent_id", a.id).eq("trigger", "schedule").gte("created_at", iso(t - 86400e3));
    const room = Math.min(cfg.max_per_day - (today.count ?? 0), BACKLOG_MAX - (await backlog(db, a.id)), 5);
    if (room <= 0) continue;
    const { data: visits } = await db.from("crm_appointments").select(APPT_COLS).eq("location_id", a.location_id).eq("status", "showed").not("contact_id", "is", null)
      .gte("end_at", iso(t - REVIEW_WINDOW_H * 3600e3)).lte("end_at", iso(t - cfg.review_delay_hours * 3600e3)).order("end_at", { ascending: false }).limit(40);
    let queued = 0;
    const seen = new Set<string>();
    for (const v of (visits ?? []) as Appt[]) {
      if (queued >= room) break;
      const cid = v.contact_id as string;
      if (seen.has(cid) || !reviewDue(v, now, cfg)) continue;
      seen.add(cid);
      const facts = await loadFacts(db, cid);
      if (!facts || facts.location_id !== a.location_id || AGENTS.reviews.eligible(facts, false, now, cfg)) continue;
      // Not twice in three months, and nothing already waiting on them or another agent on them right now.
      const recent = iso(t - 15 * 60_000);
      const [asked, waiting, other] = await Promise.all([
        db.from("crm_agent_runs").select("id", { count: "exact", head: true }).eq("agent_id", a.id).eq("contact_id", cid).in("status", ["queued", "running", "done"]).gte("created_at", iso(t - REVIEW_COOLDOWN_DAYS * 86400e3)),
        db.from("crm_agent_actions").select("id", { count: "exact", head: true }).eq("contact_id", cid).in("status", ["pending", "executing"]),
        db.from("crm_agent_runs").select("id", { count: "exact", head: true }).eq("contact_id", cid).neq("agent_id", a.id).in("status", ["queued", "running", "done"]).gte("created_at", recent),
      ]);
      if (asked.count || waiting.count || other.count) continue;
      const { data } = await db.from("crm_agent_runs").upsert(
        { agency_id: a.agency_id, location_id: a.location_id, agent_id: a.id, contact_id: cid, trigger: "schedule", dedupe_key: `review:${v.id}`, input: { appointment_id: v.id } },
        { onConflict: "agent_id,dedupe_key", ignoreDuplicates: true }).select("id");
      for (const r of data ?? []) { ids.push(r.id); queued++; }
    }
  }
  return ids;
}

/**
 * Queue outbound emails for every switched-on outbound agent: weekdays, inside sending hours, a few at a time.
 * Prospects are contacts tagged "outbound" that are still open leads with an email. Which email in the sequence is next
 * comes from how many we have already sent them, so a dismissed draft is not asked for again.
 */
export async function startOutbound(db: Db, now = new Date()): Promise<string[]> {
  const { data: agents } = await db.from("crm_agents").select("id, agency_id, location_id, kind, config").eq("enabled", true).eq("kind", "outbound");
  const ids: string[] = [];
  for (const a of agents ?? []) {
    const cfg = Config.safeParse(a.config ?? {}).data ?? defaultConfig();
    const wd = localParts(now, cfg.tz).weekday;
    if (!cfg.sender_address || wd === "Sat" || wd === "Sun" || !inSendWindow(cfg, now)) continue;
    const today = await db.from("crm_agent_runs").select("id", { count: "exact", head: true }).eq("agent_id", a.id).eq("trigger", "schedule").gte("created_at", new Date(now.getTime() - 86400e3).toISOString());
    const room = Math.min(cfg.max_per_day - (today.count ?? 0), BACKLOG_MAX - (await backlog(db, a.id)), 5);
    if (room <= 0) continue;
    const { data: found } = await db.from("crm_contacts").select("id").eq("location_id", a.location_id).eq("status", "lead").eq("email_opt_out", false).not("email", "is", null).contains("tags", ["outbound"]).order("created_at").limit(80);
    let queued = 0, looked = 0;
    for (const c of found ?? []) {
      if (queued >= room || looked++ >= 40) break;
      const facts = await loadFacts(db, c.id as string);
      if (!facts || facts.location_id !== a.location_id || AGENTS.outbound.eligible(facts, false, now, cfg)) continue;
      const { count } = await db.from("crm_agent_actions").select("id", { count: "exact", head: true }).eq("contact_id", c.id).in("status", ["pending", "executing"]);
      if (count) continue;
      const { data } = await db.from("crm_agent_runs").upsert(
        { agency_id: a.agency_id, location_id: a.location_id, agent_id: a.id, contact_id: c.id, trigger: "schedule", dedupe_key: `outbound:${c.id}:${facts.outbound}`, input: { step: facts.outbound + 1 } },
        { onConflict: "agent_id,dedupe_key", ignoreDuplicates: true }).select("id");
      for (const r of data ?? []) { ids.push(r.id); queued++; }
    }
  }
  return ids;
}

/** Cron safety net: finish runs the webhook queued but did not complete, start weekly plans, and close out runs that died mid-flight. */
export async function sweepAgentRuns(budgetMs = 30_000) {
  const db = supabaseAdmin();
  const deadline = Date.now() + budgetMs;
  // A run still "running" after five minutes died. Whatever it already did is in crm_agent_actions; it is not retried.
  const dead = await db.from("crm_agent_runs").update({ status: "failed", error: "Interrupted. Check what it already did before trying again.", finished_at: new Date().toISOString() })
    .eq("status", "running").lt("started_at", new Date(Date.now() - 8 * 60_000).toISOString()).select("id");
  const planned = [...(await startWeeklyPlans(db).catch(() => [] as string[])), ...(await startFollowUps(db).catch(() => [] as string[])), ...(await startAppointments(db).catch(() => [] as string[])), ...(await startReactivations(db).catch(() => [] as string[])), ...(await startReviews(db).catch(() => [] as string[])), ...(await startOutbound(db).catch(() => [] as string[]))];
  // Queued for 20 seconds or more means the webhook's own pass did not pick it up. Weekly plans start right away.
  const { data: due } = await db.from("crm_agent_runs").select("id").eq("status", "queued").lt("created_at", new Date(Date.now() - 20_000).toISOString()).order("created_at").limit(10);
  const todo = [...new Set([...planned, ...(due ?? []).map((r) => r.id)])];
  let processed = 0;
  for (const id of todo) {
    if (Date.now() > deadline) break;
    await processRun(id).catch(() => null); processed++;
  }
  return { processed, planned: planned.length, closed: dead.data?.length ?? 0 };
}

const finish = (db: Db, id: string, status: "done" | "skipped" | "failed", text: string) =>
  db.from("crm_agent_runs").update({ status, ...(status === "failed" ? { error: text.slice(0, 500) } : { summary: text.slice(0, 500) }), finished_at: new Date().toISOString() }).eq("id", id);

const hour = (h: number) => `${((h + 11) % 12) + 1}${h % 24 < 12 ? "am" : "pm"}`;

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
    const cfg: AgentConfig = cfgOf(agent.config);
    const base: Base = { agency_id: run.agency_id, location_id: run.location_id };
    if (!process.env.ANTHROPIC_API_KEY) return void await finish(db, runId, "failed", "AI is not switched on. Add ANTHROPIC_API_KEY in Vercel and redeploy.");

    const { data: loc } = await db.from("locations").select("clinic_name").eq("id", run.location_id).maybeSingle();
    const biz = loc?.clinic_name ?? "the business";
    const ai = new Anthropic();
    const turn = (system: string, messages: Anthropic.Beta.BetaMessageParam[], maxTokens: number, effort: "low" | "medium", omit: string[] = []) => ai.beta.messages.create({
      model: MODEL, max_tokens: maxTokens, betas: BETAS, fallbacks: "default", system, messages,
      tools: [...def.tools, ...(def.reads ?? [])].filter((t) => !omit.includes(t)).map((t) => TOOLS[t]), tool_choice: { type: "any" }, output_config: { effort },
    });
    const ask = (system: string, user: string, maxTokens: number, effort: "low" | "medium", omit: string[] = []) => turn(system, [{ role: "user", content: user }], maxTokens, effort, omit);
    const create = (p: Record<string, unknown>) => ai.beta.messages.create({ model: MODEL, betas: BETAS, fallbacks: "default", ...p } as never) as Promise<Anthropic.Beta.BetaMessage>;

    let wanted: { tool: ActionTool; input: Row }[] = [];
    let nothing = "";
    let extra = "";
    let outboundBefore = 0, inboundBefore = 0;
    let name = biz;
    const reason = (b: Anthropic.Beta.BetaContentBlock) => clip(String((b as { input?: Row }).input?.reason ?? ""), 300) || "No action needed.";

    if (def.scope === "contact") {
      const facts = run.contact_id ? await loadFacts(db, run.contact_id) : null;
      if (!facts || facts.location_id !== run.location_id) return void await finish(db, runId, "skipped", "The contact is gone.");
      const why = def.eligible(facts, manual, new Date(), cfg);
      if (why) return void await finish(db, runId, "skipped", why);
      const [dossier, brand] = await Promise.all([buildDossier(db, run.contact_id, def.reads?.length ? { messages: 15 } : {}), db.from("brand_profiles").select("voice_json, banned_phrases").eq("location_id", run.location_id).limit(1).maybeSingle()]);
      if (!dossier) return void await finish(db, runId, "skipped", "The contact is gone.");
      const v = (brand.data?.voice_json ?? {}) as Record<string, unknown>;
      const voice = [typeof v.brandVoice === "string" ? clip(v.brandVoice, 1200) : "", (brand.data?.banned_phrases ?? []).length ? `Never use: ${(brand.data!.banned_phrases as string[]).join("; ")}` : ""].filter(Boolean).join("\n");
      outboundBefore = facts.outbound; inboundBefore = facts.inbound ?? 0;
      // Reviews: the visit must still be marked "showed up" and still be due. A test run may have none.
      let visit: Appt | null = null;
      if (def.kind === "reviews") {
        const id = (run.input as { appointment_id?: string } | null)?.appointment_id;
        if (id) visit = ((await db.from("crm_appointments").select(APPT_COLS).eq("id", id).eq("location_id", run.location_id).eq("contact_id", run.contact_id).maybeSingle()).data ?? null) as Appt | null;
        else if (manual) visit = ((await db.from("crm_appointments").select(APPT_COLS).eq("location_id", run.location_id).eq("contact_id", run.contact_id).in("status", ["showed", "confirmed", "booked"]).lte("end_at", new Date().toISOString()).order("end_at", { ascending: false }).limit(1).maybeSingle()).data ?? null) as Appt | null;
        if (!manual && (!visit || !reviewDue(visit, new Date(), cfg))) return void await finish(db, runId, "skipped", "The visit changed before this ran, so nothing was sent.");
      }
      let pick: { appt: Appt; stage: ApptStage } | null = null;
      if (def.kind === "appointment") {
        const r = await pickAppointment(db, run, manual, cfg);
        if ("skip" in r) return void await finish(db, runId, "skipped", r.skip);
        pick = r;
      }
      const intro = pick
        ? `Now: ${new Date().toISOString()}. Business time zone: ${cfg.tz}. This message is a ${pick.stage === "remind" ? "REMINDER" : pick.stage === "noshow" ? "NO-SHOW RECOVERY" : "CANCELLATION RECOVERY"}.\n<appointment>\nTitle: ${clip(pick.appt.title, 200)}\nCalendar: ${pick.appt.calendar_name ?? "unknown"}\nWhen: ${whenIn(pick.appt.start_at, cfg.tz)} (${cfg.tz})\nStatus: ${pick.appt.status}\n</appointment>${manual ? "\n(A team member is running you on this record; behave exactly as you would for a real one.)" : ""}`
        : def.kind === "follow_up"
        ? `Now: ${new Date().toISOString()}. ${manual && !facts.lastOutboundAt ? "A team member is testing you on this record; there has been no outreach yet, so write the first nudge as if there had." : `This is follow-up attempt ${Math.max(1, facts.unanswered ?? 1)} of ${cfg.max_touches}. Our last ${facts.lastOutboundKind ?? "message"} to them was ${day(facts.lastOutboundAt)}${facts.lastInboundAt ? `; they last wrote ${day(facts.lastInboundAt)}` : "; they have not written back"}.`}${manual ? " (A team member is running you on this record; behave exactly as you would for a real one.)" : ""}`
        : def.kind === "outbound"
        ? `Now: ${new Date().toISOString()}. This is email ${Math.min(cfg.max_touches, facts.outbound + 1)} of up to ${cfg.max_touches} in the sequence${facts.outbound ? `. We emailed them last on ${day(facts.lastOutboundAt)} and they have not replied` : ". We have not emailed them before"}.${manual ? " (A team member is testing you on this record; behave exactly as you would for a real prospect.)" : ""}`
        : def.kind === "reviews"
        ? `Now: ${new Date().toISOString()}. ${visit ? `They visited for: ${clip(visit.title, 160)}${visit.calendar_name ? ` (${visit.calendar_name})` : ""}, on ${whenIn(visit.start_at, cfg.tz)} (${cfg.tz}).` : "A team member is testing you on this record; write the request as if they had just had a visit."}${manual ? " (A team member is running you on this record; behave exactly as you would for a real one.)" : ""}`
        : def.kind === "reactivation"
        ? `Now: ${new Date().toISOString()}. ${facts.status === "customer" ? "They are a past customer." : `Their status is ${facts.status}.`} We last had any contact with them about ${Math.round((Date.now() - new Date(lastTouch(facts)).getTime()) / 86400e3 / 7)} weeks ago (${day(lastTouch(facts))}).${facts.lastInboundAt ? ` They last wrote ${day(facts.lastInboundAt)}.` : ""}${manual ? " (A team member is testing you on this record; behave exactly as you would for a real win-back.)" : ""}`
        : def.kind === "missed_call"
        ? `Now: ${new Date().toISOString()}. ${facts.lastInboundAt ? `They called at ${facts.lastInboundAt} and nobody answered.` : "A team member is testing you on this record; write the text as if they had just called and nobody answered."}${manual ? " (A team member is running you on this record; behave exactly as you would for a real call.)" : ""}`
        : `Now: ${new Date().toISOString()}. The lead just arrived${manual ? " (a team member is testing you on this record; behave exactly as you would for a real lead)" : ""}.`;
      const reads: Record<string, (i: Row) => Promise<string>> = {
        read_thread: async (i) => {
          const skip = Math.max(0, Math.min(500, Math.round(Number(i?.skip) || 0))), limit = Math.max(1, Math.min(30, Math.round(Number(i?.limit) || 20)));
          const { data } = await db.from("crm_activities").select("kind, direction, body, created_at").eq("contact_id", run.contact_id).order("created_at", { ascending: false }).range(skip, skip + limit - 1);
          if (!data?.length) return "No more messages.";
          return `<thread>\n${[...data].reverse().map((a) => `[${day(a.created_at)}] ${a.kind}${a.direction ? " " + a.direction : ""}: ${clip(a.body, 600)}`).join("\n")}\n</thread>`;
        },
      };
      reads.get_open_times = async (i) => {
        if (pick?.stage === "remind") return "Not needed for a reminder.";
        if (!pick?.appt.ghl_calendar_id) return "Open times are not available for this appointment.";
        const d = String(i?.day ?? "");
        const lo = new Date(), hi = new Date(Date.now() + 21 * 86400e3);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || Number.isNaN(new Date(`${d}T12:00:00Z`).getTime()) || d < lo.toISOString().slice(0, 10) || d > hi.toISOString().slice(0, 10)) return "Give a date from today to three weeks ahead as YYYY-MM-DD.";
        const noon = new Date(`${d}T12:00:00Z`).getTime();
        const r = await freeSlots(run.location_id, pick.appt.ghl_calendar_id, noon - 36 * 3600e3, noon + 36 * 3600e3, cfg.tz);
        if (!r.ok) return "Open times could not be loaded right now.";
        const times = openTimesOn(r.slots, d, cfg.tz);
        return times.length ? `Open on ${d}: ${times.join("; ")}` : `No open times on ${d}.`;
      };
      const user = `${intro}\n\n<lead_record>\n${dossier.text}\n</lead_record>\n\nDecide what to do. Use your tools.`;
      const res = await converse(turn, def.system(biz, cfg, voice), user, reads, def.reads ?? [], 4000);
      if (res.refusal) return void await finish(db, runId, "skipped", "The AI declined to handle this contact.");
      if (res.exhausted) return void await finish(db, runId, "failed", "The agent kept reading and never decided. Try again.");
      name = fullName(facts);
      let sends = 0;
      for (const b of res.actions) {
        if (b.name === "do_nothing") { nothing = reason(b); continue; }
        if (!(b.name in ActionInput) || !def.tools.includes(b.name)) continue;
        const tool = b.name as ActionTool;
        const p = ActionInput[tool].safeParse(b.input);
        if (!p.success) continue;
        if (tool === "send_message") {
          const m = p.data as { channel: "sms" | "email"; subject: string | null; body: string };
          // One message only, and only on a channel this contact can actually receive.
          // The review link is the whole point: make sure it is in the message, whatever the model wrote.
          if (def.kind === "reviews" && cfg.review_link && !m.body.includes(cfg.review_link)) { m.body = `${m.body.trim()}\n${cfg.review_link}`; p.data = m as never; }
          // Cold outreach is email only, and every email carries the sender, a mailing address and the way out. Added here so it can not be left out.
          if (def.kind === "outbound") { if (m.channel !== "email") continue; m.body = `${m.body.trim()}${outboundFooter(biz, cfg)}`; p.data = m as never; }
          if (sends++ > 0 || (m.channel === "sms" ? !canText(facts) : !canEmail(facts)) || (m.channel === "email" && !m.subject?.trim())) continue;
        }
        wanted.push({ tool, input: p.data as Row });
      }
    } else {
      const r = await planPosts({ db, run, cfg, def, biz, ask, create, nothing: (t) => { nothing = t; } });
      if ("fail" in r) throw new Failure(r.fail);
      wanted = r.wanted;
      if (r.notes.length) nothing = [nothing, ...r.notes].filter(Boolean).join(" ");
      extra = r.notes.join(" ");
    }
    if (!wanted.length) return void await finish(db, runId, "done", nothing ? `No action: ${nothing}` : "The agent chose not to act.");
    await commit({ db, run, agent, cfg, base, wanted, auto: agent.mode === "auto" && !manual && kind !== "outbound", name, extra, outboundBefore, inboundBefore });
  } catch (e) {
    await finish(db, runId, "failed", e instanceof Failure ? e.message : explain(e));
  }
}

/**
 * One conversation with the model that may take several turns. Read tools are answered here and the model is asked to continue;
 * the first time it asks for an action (or do_nothing) those are returned for the caller to record. Capped at `maxTurns`.
 */
type Turn = (system: string, messages: Anthropic.Beta.BetaMessageParam[], maxTokens: number, effort: "low" | "medium") => Promise<Anthropic.Beta.BetaMessage>;
export async function converse(turn: Turn, system: string, user: string, reads: Record<string, (i: Row) => Promise<string>>, readNames: string[], maxTokens: number, maxTurns = 4): Promise<{ actions: Anthropic.Beta.BetaToolUseBlock[]; refusal: boolean; exhausted: boolean }> {
  const messages: Anthropic.Beta.BetaMessageParam[] = [{ role: "user", content: user }];
  for (let t = 0; t < maxTurns; t++) {
    const res = await turn(system, messages, maxTokens, "low");
    if (res.stop_reason === "refusal") return { actions: [], refusal: true, exhausted: false };
    const uses = res.content.filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === "tool_use");
    const actions = uses.filter((b) => !readNames.includes(b.name));
    if (actions.length || !uses.length) return { actions, refusal: false, exhausted: false };
    messages.push({ role: "assistant", content: res.content as Anthropic.Beta.BetaContentBlockParam[] });
    const results: Anthropic.Beta.BetaToolResultBlockParam[] = [];
    for (const u of uses) {
      const fn = reads[u.name] as ((i: Row) => Promise<string>) | undefined;
      results.push({ type: "tool_result", tool_use_id: u.id, content: fn ? await fn((u.input ?? {}) as Row).catch(() => "That could not be read.") : "Unknown tool.", ...(fn ? {} : { is_error: true }) });
    }
    messages.push({ role: "user", content: results });
  }
  return { actions: [], refusal: false, exhausted: true };
}

class Failure extends Error {}

/** The social agent's thinking: what is connected, what was posted lately, what the brand sounds like. Returns the posts to propose. */
async function planPosts(a: { db: Db; run: Row; cfg: AgentConfig; def: AgentDef; biz: string; ask: (system: string, user: string, maxTokens: number, effort: "low" | "medium", omit?: string[]) => Promise<Anthropic.Beta.BetaMessage>; create: (p: Record<string, unknown>) => Promise<Anthropic.Beta.BetaMessage>; nothing: (t: string) => void }): Promise<{ wanted: { tool: ActionTool; input: Row }[]; notes: string[] } | { fail: string }> {
  const { db, run, cfg, def, biz } = a;
  const acc = await listAccounts(run.location_id);
  if (!acc.ok) return { fail: acc.error };
  if (!acc.accounts.length) return { fail: "No social accounts are connected in GHL for this business. Connect them in GHL's Social Planner first." };
  const platforms = [...new Set(acc.accounts.map((x) => x.platform))];

  const [brandRow, recent] = await Promise.all([
    db.from("brand_profiles").select("voice_json, pillars, banned_phrases, goals, notes").eq("location_id", run.location_id).limit(1).maybeSingle(),
    db.from("crm_agent_actions").select("input, created_at").eq("location_id", run.location_id).eq("tool", "publish_post").in("status", ["done", "pending"]).order("created_at", { ascending: false }).limit(15),
  ]);
  const b = brandRow.data; const v = (b?.voice_json ?? {}) as Record<string, unknown>;
  const line = (label: string, val: unknown, max = 600) => { const t = typeof val === "string" ? val : val == null ? "" : JSON.stringify(val); return t && t !== "[]" && t !== "{}" ? `${label}: ${clip(t, max)}` : null; };
  const brand = [line("Industry", v.industry), line("Audience", v.audience), line("Brand voice", v.brandVoice, 1500), line("Goals", b?.goals ?? v.goals), line("Website", v.website),
    line("Content pillars", b?.pillars, 1200), line("Never use these phrases", (b?.banned_phrases ?? []).join("; ")), line("Notes", b?.notes, 4000)].filter(Boolean).join("\n");

  const input = (run.input ?? {}) as { brief?: string; count?: number; videos?: number };
  const count = Math.min(14, Math.max(1, Math.round(Number(input.count) || cfg.posts_per_week)));
  const vids = Math.max(0, Math.min(count, Math.round(Number(input.videos ?? cfg.videos_per_week) || 0)));
  const lp = localParts(new Date(), cfg.tz);
  const seen = (recent.data ?? []).map((r) => `- ${clip(((r.input as Row)?.variants?.[0]?.text as string) ?? "", 140)}`).join("\n");
  const user = [
    `Business time zone: ${cfg.tz}. Right now it is ${lp.weekday} ${lp.y}-${String(lp.m).padStart(2, "0")}-${String(lp.d).padStart(2, "0")}, hour ${lp.hour}. Today is ${new Date().toISOString()}.`,
    `Connected platforms: ${platforms.join(", ")}.`,
    `Make ${count} post${count === 1 ? "" : "s"}, spread over the next ${count <= 7 ? 7 : 14} days.${vids ? ` ${vids} of them are videos: use video_post for those and publish_post for the other ${count - vids}.` : ""}`,
    `<brief>\n${clip(input.brief, 3000) || "No specific brief. Draw on the brand profile and the owner's instructions."}\n</brief>`,
    `<recent_posts>\n${seen || "(none yet)"}\n</recent_posts>`,
    vids ? "Plan the posts. Use publish_post or video_post once per post." : "Plan the posts. Use publish_post once per post.",
  ].join("\n\n");
  const res = await a.ask(def.system(biz, cfg, brand), user, 12000, "medium", vids ? [] : ["video_post"]);
  if (res.stop_reason === "refusal") return { fail: "The AI declined to write these posts." };

  const wanted: { tool: ActionTool; input: Row }[] = [];
  const notes: string[] = [];
  const have = new Set(platforms);
  const soon = Date.now() + 10 * 60_000;
  const clean = (variants: { platform: string; text: string }[]) => {
    // Only networks that are actually connected, and one version each.
    const seenP = new Set<string>();
    return variants.filter((x) => { const n = normPlatform(x.platform); if (!have.has(n) || seenP.has(n)) return false; seenP.add(n); return true; });
  };
  const videoJobs: { brief: string; schedule_at: string; variants: { platform: string; text: string }[] }[] = [];
  for (const blk of res.content) {
    if (blk.type !== "tool_use") continue;
    if (blk.name === "do_nothing") { a.nothing(clip(String((blk.input as Row)?.reason ?? ""), 300) || "No posts needed."); continue; }
    if (blk.name === "video_post") {
      if (!vids || videoJobs.length >= vids || wanted.length + videoJobs.length >= count) continue;
      const p = VideoRequest.safeParse(blk.input);
      if (!p.success || new Date(p.data.schedule_at).getTime() < soon) continue;
      const variants = clean(p.data.variants);
      if (variants.length) videoJobs.push({ brief: p.data.video_brief, schedule_at: p.data.schedule_at, variants });
      continue;
    }
    if (blk.name !== "publish_post" || wanted.length + videoJobs.length >= count) continue;
    const p = ActionInput.publish_post.safeParse(blk.input);
    if (!p.success || new Date(p.data.schedule_at).getTime() < soon) continue;
    const variants = clean(p.data.variants);
    if (variants.length) wanted.push({ tool: "publish_post", input: { ...p.data, variants } });
  }
  if (videoJobs.length) {
    const brand = brandFromProfile(biz, v);
    // Each video is its own small planning loop; run them side by side.
    const plans = await Promise.all(videoJobs.map((j) => planVideoSpec({ create: a.create, biz, brief: j.brief, brand, instructions: cfg.instructions }).catch(() => ({ ok: false as const, error: "The video planner hit an error." }))));
    plans.forEach((pl, i) => {
      const j = videoJobs[i];
      if (pl.ok) wanted.push({ tool: "publish_video", input: { video_brief: j.brief, schedule_at: j.schedule_at, variants: j.variants, spec: pl.spec, video_url: null, poster_url: null } });
      else notes.push(`Skipped a video: ${pl.error}`);
    });
  }
  return { wanted, notes };
}

/** Record what the agent wants to do. Internal things happen now; anything outward waits for a person unless auto mode allows it. */
async function commit(a: { db: Db; run: Row; agent: Row; cfg: AgentConfig; base: Base; wanted: { tool: ActionTool; input: Row }[]; auto: boolean; name: string; extra?: string; outboundBefore?: number; inboundBefore?: number }) {
  const { db, run, agent, cfg, base, auto, name } = a;
  // Internal actions first, so a task exists even if the message is still waiting.
  const wanted = [...a.wanted].sort((x, y) => Number(OUTBOUND.includes(x.tool)) - Number(OUTBOUND.includes(y.tool)));
  const summary: string[] = [];
  for (const w of wanted) {
    const [title, detail] = describe(w.tool, w.input, name);
    const outbound = OUTBOUND.includes(w.tool);
    // Auto mode only: why this one still waits. The reason is kept so the screen can say it.
    let hold: string | null = null;
    if (outbound && auto) {
      if (/\[[^\]\n]{1,40}\]/.test(outboundText(w.tool, w.input))) hold = "It has a [placeholder] a person needs to fill in.";
      else if (w.tool === "send_message" && !inSendWindow(cfg)) hold = `Outside sending hours (${hour(cfg.window_start)} to ${hour(cfg.window_end)}). Approve to send now.`;
      else if (w.tool === "send_message" && run.contact_id) {
        // Something happened between the agent reading the record and now: the team reached out, or they wrote back.
        const now = await loadFacts(db, run.contact_id);
        if (now && now.outbound > (a.outboundBefore ?? 0)) hold = "The team contacted them while the agent was thinking.";
        else if (now && (now.inbound ?? 0) > (a.inboundBefore ?? 0)) hold = "They wrote back while the agent was thinking.";
      }
    }
    // A video always waits for a person: nobody has watched it yet. It is not ready to approve until the worker has rendered it.
    if (w.tool === "publish_video") {
      const { data: act } = await db.from("crm_agent_actions").insert({
        ...base, run_id: run.id, agent_id: agent.id, contact_id: null, tool: w.tool, input: w.input, title, detail, status: "rendering", auto: false, note: "Rendering the video.",
      }).select("*").single();
      if (!act) continue;
      const job = await enqueueRender(db, { ...base, action_id: act.id, spec: (w.input as Row).spec });
      if (!job) { await db.from("crm_agent_actions").update({ status: "failed", result: "Could not queue the render.", note: null }).eq("id", act.id); summary.push(`${title} failed to queue`); }
      else summary.push(`${title} (rendering)`);
      continue;
    }
    const goNow = !outbound || (auto && !hold);
    const { data: act } = await db.from("crm_agent_actions").insert({
      ...base, run_id: run.id, agent_id: agent.id, contact_id: run.contact_id, tool: w.tool, input: w.input, title, detail,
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
  await finish(db, run.id, "done", [...summary, a.extra ?? ""].filter(Boolean).join(". "));
}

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
    case "publish_post": {
      const v = (i.variants ?? []) as { platform: string; text: string }[];
      return [`Post to ${v.map((x) => x.platform).join(", ")}`, `${v.map((x) => `${x.platform}: ${x.text}`).join("\n\n")}${i.image_idea ? `\n\nImage idea: ${i.image_idea}` : ""}\n\nScheduled ${i.schedule_at}`];
    }
    case "publish_video": {
      const v = (i.variants ?? []) as { platform: string; text: string }[];
      return [`Video post to ${v.map((x) => x.platform).join(", ")}`, `${v.map((x) => `${x.platform}: ${x.text}`).join("\n\n")}\n\nVideo: ${i.video_brief}\n\nScheduled ${i.schedule_at}`];
    }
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
  // The one action that is about the business, not a contact.
  if (tool === "publish_video") {
    if (!i.video_url) return { ok: false, message: "The video is not ready yet." };
    if (new Date(i.schedule_at).getTime() < Date.now() - 60_000) return { ok: false, message: "The scheduled time has passed. Pick a time in the future." };
    return publishPost(a.location_id, { image_url: null, video_url: i.video_url, schedule_at: i.schedule_at, variants: i.variants }).catch(() => ({ ok: false, message: "That did not go through." }));
  }
  if (tool === "publish_post") {
    if (new Date(i.schedule_at).getTime() < Date.now() - 60_000) return { ok: false, message: "The scheduled time has passed. Pick a time in the future." };
    return publishPost(a.location_id, { image_url: i.image_url, schedule_at: i.schedule_at, variants: i.variants }).catch(() => ({ ok: false, message: "That did not go through." }));
  }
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
