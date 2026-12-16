"use server";
import { revalidatePath } from "next/cache";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { fullName, getContext } from "./context";
import { ghlStatus } from "./ghl";
import { sendPending, settle, tally } from "./send";
import { applySafety, type RecentSend } from "./campaignSafety";
import { supabaseServer } from "./supabase/server";

/**
 * Campaigns: one message to a segment of contacts, sent through GHL one contact at a time.
 * The browser drives it in small steps (campaignStep) so no request runs long, and a
 * recipient row is claimed before each send so nobody can receive a campaign twice.
 */
const MAX_RECIPIENTS = 500;
const STEP = 5;

const Audience = z.object({ status: z.enum(["lead", "active", "customer", "lost"]).nullable(), tag: z.string().max(100).nullable() });
const Channel = z.enum(["sms", "email"]);
export type AudienceInput = z.infer<typeof Audience>;

async function team() {
  const ctx = await getContext();
  if (!ctx.current || !ctx.canWrite) return null;
  return { ctx, sb: await supabaseServer(), loc: ctx.current.id, base: { agency_id: ctx.current.agency_id, location_id: ctx.current.id } };
}

function matching(sb: SupabaseClient, loc: string, a: AudienceInput, columns: string, head: boolean) {
  let q = sb.from("crm_contacts").select(columns, { count: "exact", head }).eq("location_id", loc);
  if (a.status) q = q.eq("status", a.status);
  if (a.tag) q = q.contains("tags", [a.tag]);
  return q;
}
const reachable = <T extends { not: (c: string, o: string, v: null) => T; eq: (c: string, v: boolean) => T }>(q: T, channel: "sms" | "email") =>
  q.not("ghl_contact_id", "is", null).not(channel === "sms" ? "phone" : "email", "is", null).eq(channel === "sms" ? "sms_opt_out" : "email_opt_out", false);

/** Campaign sends from the last 3 days that count toward the daily cap and the "already messaged" rule. */
async function recentSends(sb: SupabaseClient, loc: string): Promise<RecentSend[]> {
  const since = new Date(Date.now() - 3 * 86400_000).toISOString();
  const { data } = await sb.from("crm_campaign_sends").select("contact_id, crm_campaigns!inner(channel, created_at, status)")
    .eq("location_id", loc).in("status", ["sent", "sending", "pending"]).gte("crm_campaigns.created_at", since).limit(5000);
  return ((data ?? []) as unknown as { contact_id: string; crm_campaigns: { channel: string; created_at: string; status: string } | { channel: string; created_at: string; status: string }[] }[])
    .map((r) => ({ contact_id: r.contact_id, c: Array.isArray(r.crm_campaigns) ? r.crm_campaigns[0] : r.crm_campaigns }))
    .filter((r) => r.c && r.c.status !== "stopped")
    .map((r) => ({ contact_id: r.contact_id, channel: r.c.channel, campaign_created_at: r.c.created_at }));
}

export type ContactHit = { id: string; name: string; hasPhone: boolean; hasEmail: boolean; linked: boolean };

export async function searchContacts(query: string): Promise<ContactHit[]> {
  const t = await team();
  const q = String(query ?? "").replace(/[,()%*\\]/g, " ").trim().slice(0, 60);
  if (!t || q.length < 2) return [];
  const like = `%${q}%`;
  const { data } = await t.sb.from("crm_contacts").select("id, first_name, last_name, email, phone, ghl_contact_id")
    .eq("location_id", t.loc).or(`first_name.ilike.${like},last_name.ilike.${like},email.ilike.${like},company.ilike.${like}`)
    .order("last_activity_at", { ascending: false, nullsFirst: false }).limit(8);
  return (data ?? []).map((c) => ({ id: c.id, name: fullName(c), hasPhone: !!c.phone, hasEmail: !!c.email, linked: !!c.ghl_contact_id }));
}

export type AudiencePreview = { matching: number; reachable: number; capped: boolean; suppressed: number; dailyLeft: number; sample: string[] } | { error: string };

export async function audiencePreview(audience: AudienceInput, channel: "sms" | "email"): Promise<AudiencePreview> {
  const t = await team();
  const a = Audience.safeParse(audience); const ch = Channel.safeParse(channel);
  if (!t || !a.success || !ch.success) return { error: "Your access is read-only." };
  const [all, can, sample, recent] = await Promise.all([
    matching(t.sb, t.loc, a.data, "id", true),
    reachable(matching(t.sb, t.loc, a.data, "id", false), ch.data).order("created_at").limit(MAX_RECIPIENTS),
    reachable(matching(t.sb, t.loc, a.data, "first_name, last_name, email", false), ch.data).limit(5),
    recentSends(t.sb, t.loc),
  ]);
  if (all.error || can.error) return { error: "Could not count that audience." };
  const ids = ((can.data ?? []) as unknown as { id: string }[]).map((r) => r.id);
  const safe = applySafety(ids, recent, ch.data);
  return { matching: all.count ?? 0, reachable: safe.recipients.length, capped: ids.length >= MAX_RECIPIENTS || safe.cappedByDaily, suppressed: safe.suppressed, dailyLeft: safe.capLeft, sample: ((sample.data ?? []) as unknown as Parameters<typeof fullName>[0][]).map(fullName) };
}

const NewCampaign = z.object({
  name: z.string().trim().min(1).max(120), channel: Channel,
  subject: z.string().trim().max(400).nullable(), body: z.string().trim().min(1).max(5000),
  audience: Audience, expected: z.number().int().min(1),
  scheduledAt: z.string().datetime().nullable().optional(),
});
export type CampaignProgress = { id: string; total: number; sent: number; failed: number; pending: number; done: boolean; note?: string | null } | { error: string };

/** Create a campaign and its recipient list. Nothing is sent until campaignStep runs. */
export async function createCampaign(input: z.infer<typeof NewCampaign>): Promise<CampaignProgress> {
  const t = await team();
  if (!t) return { error: "Your access is read-only." };
  const p = NewCampaign.safeParse(input);
  if (!p.success) return { error: "Add a name and a message first." };
  const c = p.data;
  if (c.channel === "email" && !c.subject) return { error: "Add a subject for the email." };
  const status = await ghlStatus(t.loc);
  if (status.state !== "ready") return { error: `Not sent. ${status.detail}` };
  const { data: ids, error } = await reachable(matching(t.sb, t.loc, c.audience, "id", false), c.channel).order("created_at").limit(MAX_RECIPIENTS);
  const safe = applySafety(((ids ?? []) as unknown as { id: string }[]).map((r) => r.id), await recentSends(t.sb, t.loc), c.channel);
  const recipients = safe.recipients;
  if (error || !recipients.length) return { error: safe.capLeft === 0 ? `Daily send limit reached (${safe.cap} in 24 hours). Try again later.` : safe.suppressed ? "Everyone in that audience already got a campaign from you in the last 3 days." : "Nobody in that audience can receive this." };
  // The person confirmed a specific number. If the audience moved since, make them look again.
  if (recipients.length !== c.expected) return { error: `The audience changed to ${recipients.length} contacts. Check it and confirm again.` };
  let when: string | null = null;
  if (c.scheduledAt) {
    const at = new Date(c.scheduledAt).getTime();
    if (at < Date.now() + 60_000) return { error: "Pick a time at least a minute from now, or leave it blank to send now." };
    if (at > Date.now() + 90 * 86400_000) return { error: "Campaigns can be scheduled up to 90 days ahead." };
    when = new Date(at).toISOString();
  }
  // Created as 'scheduled' so the background sender ignores it until every recipient row exists.
  const { data: camp, error: e2 } = await t.sb.from("crm_campaigns").insert({
    ...t.base, status: "scheduled", scheduled_at: when ?? new Date().toISOString(), name: c.name, channel: c.channel, subject: c.channel === "email" ? c.subject : null, body: c.body,
    audience: c.audience, total: recipients.length, author_id: t.ctx.userId,
  }).select("id").single();
  if (e2 || !camp) return { error: "Could not create the campaign." };
  const { error: e3 } = await t.sb.from("crm_campaign_sends").insert(recipients.map((contact_id) => ({ ...t.base, campaign_id: camp.id, contact_id })));
  if (e3) { await t.sb.from("crm_campaigns").update({ status: "stopped", total: 0 }).eq("id", camp.id); return { error: "Could not build the recipient list. Nothing was sent." }; }
  // Sending now: start it. Scheduled: the background sender starts it at that time.
  if (!when) await t.sb.from("crm_campaigns").update({ status: "sending" }).eq("id", camp.id).eq("status", "scheduled");
  revalidatePath("/studio");
  return { id: camp.id, total: recipients.length, sent: 0, failed: 0, pending: recipients.length, done: false, note: when ? "scheduled" : null };
}

/** Counts for a campaign, for the progress bar. Read only. */
export async function campaignProgress(id: string): Promise<CampaignProgress> {
  const t = await team();
  if (!t || !z.string().uuid().safeParse(id).success) return { error: "Your access is read-only." };
  const { data: camp } = await t.sb.from("crm_campaigns").select("total, status, note").eq("id", id).eq("location_id", t.loc).maybeSingle();
  if (!camp) return { error: "Campaign not found." };
  const c = await tally(t.sb, id);
  return { id, total: camp.total, sent: c.sent, failed: c.failed, pending: c.pending + c.sending, done: camp.status !== "sending", note: camp.note ?? null };
}

/** Send the next few messages from the browser. The background sender does the same on a schedule. */
export async function campaignStep(id: string): Promise<CampaignProgress> {
  const t = await team();
  if (!t || !z.string().uuid().safeParse(id).success) return { error: "Your access is read-only." };
  const { data: camp } = await t.sb.from("crm_campaigns").select("id, agency_id, location_id, channel, subject, body, author_id, status, total").eq("id", id).eq("location_id", t.loc).maybeSingle();
  if (!camp) return { error: "Campaign not found." };
  if (camp.status === "sending") await sendPending({ sb: t.sb, campaign: camp, limit: STEP, deadline: Date.now() + 40_000 });
  const c = camp.status === "sending" ? await settle(t.sb, id) : await tally(t.sb, id);
  const done = camp.status !== "sending" || (c.pending === 0 && c.sending === 0);
  if (done) { revalidatePath("/studio"); revalidatePath("/inbox"); }
  return { id, total: camp.total, sent: c.sent, failed: c.failed, pending: c.pending + c.sending, done, note: null };
}

/** Stop a campaign. Messages already sent stay sent; the rest are skipped for good. */
export async function stopCampaign(id: string): Promise<CampaignProgress> {
  const t = await team();
  if (!t || !z.string().uuid().safeParse(id).success) return { error: "Your access is read-only." };
  const { data: camp } = await t.sb.from("crm_campaigns").update({ status: "stopped" }).eq("id", id).eq("location_id", t.loc).in("status", ["sending", "scheduled"]).select("id, total").maybeSingle();
  if (!camp) return { error: "That campaign is not running or scheduled." };
  await t.sb.from("crm_campaign_sends").update({ status: "skipped" }).eq("campaign_id", id).eq("status", "pending");
  const c = await tally(t.sb, id);
  await t.sb.from("crm_campaigns").update({ sent: c.sent, failed: c.failed }).eq("id", id);
  revalidatePath("/studio");
  return { id, total: camp.total, sent: c.sent, failed: c.failed, pending: c.sending, done: true, note: null };
}
