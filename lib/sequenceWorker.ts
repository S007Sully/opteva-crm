import { deliver } from "./send";
import { planNext, hasReplied, type Step } from "./sequenceRules";
import { supabaseAdmin } from "./supabase/server";
import { ghlStatus } from "./ghl";

/**
 * Sends due sequence steps. Called every minute by the cron route, with no one signed in.
 * Each enrolment is claimed before sending, a reply or opt-out stops it, and a GHL outage leaves it waiting.
 */
export async function runDueSequences(budgetMs = 40_000, max = 40) {
  const sb = supabaseAdmin();
  const deadline = Date.now() + budgetMs;
  const now = new Date().toISOString();
  const stale = new Date(Date.now() - 5 * 60_000).toISOString();
  const { data: due } = await sb.from("crm_sequence_enrollments")
    .select("id, agency_id, location_id, sequence_id, contact_id, step, enrolled_at")
    .eq("status", "active").lte("next_at", now).or(`claimed_at.is.null,claimed_at.lt.${stale}`).order("next_at").limit(max);
  let sent = 0, stopped = 0, failed = 0;
  const ready = new Map<string, boolean>();
  for (const e of due ?? []) {
    if (Date.now() > deadline) break;
    if (!ready.has(e.location_id)) ready.set(e.location_id, (await ghlStatus(e.location_id)).state === "ready");
    if (!ready.get(e.location_id)) continue; // GHL is down: leave it waiting, never burn through steps
    const { data: claimed } = await sb.from("crm_sequence_enrollments").update({ claimed_at: new Date().toISOString() }).eq("id", e.id).eq("status", "active").or(`claimed_at.is.null,claimed_at.lt.${stale}`).select("id");
    if (!claimed?.length) continue;
    const { data: seq } = await sb.from("crm_sequences").select("steps, enabled").eq("id", e.sequence_id).maybeSingle();
    if (!seq?.enabled) { await sb.from("crm_sequence_enrollments").update({ claimed_at: null, next_at: new Date(Date.now() + 3600_000).toISOString() }).eq("id", e.id); continue; }
    const steps = (seq.steps ?? []) as Step[];
    const step = steps[e.step];
    const { data: inbound } = await sb.from("crm_activities").select("created_at").eq("contact_id", e.contact_id).eq("direction", "inbound").gt("created_at", e.enrolled_at).limit(1);
    if (!step || hasReplied((inbound ?? []).map((r) => r.created_at), e.enrolled_at)) {
      await sb.from("crm_sequence_enrollments").update({ status: step ? "replied" : "done", claimed_at: null }).eq("id", e.id); stopped++; continue;
    }
    const r = await deliver({ sb, loc: e.location_id, base: { agency_id: e.agency_id, location_id: e.location_id }, userId: null, contactId: e.contact_id, channel: step.channel, subject: step.subject, body: step.body });
    // An opt-out or a missing phone/email skips this step and moves on. A real failure is recorded and the step moves on too, so one bad send cannot loop.
    if (r.ok) sent++; else if (!r.skip) failed++;
    const next = planNext(steps, e.step, e.enrolled_at);
    await sb.from("crm_sequence_enrollments").update({ claimed_at: null, last_error: r.ok ? null : r.error.slice(0, 200), ...(next.done ? { status: "done" } : { step: next.step, next_at: next.nextAt }) }).eq("id", e.id);
  }
  return { due: due?.length ?? 0, sent, stopped, failed };
}
