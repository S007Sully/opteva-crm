"use server";
import { revalidatePath } from "next/cache";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { fullName, getContext } from "./context";
import { ghlStatus } from "./ghl";
import { deliver } from "./send";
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
const reachable = <T extends { not: (c: string, o: string, v: null) => T }>(q: T, channel: "sms" | "email") =>
  q.not("ghl_contact_id", "is", null).not(channel === "sms" ? "phone" : "email", "is", null);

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

export type AudiencePreview = { matching: number; reachable: number; capped: boolean; sample: string[] } | { error: string };

export async function audiencePreview(audience: AudienceInput, channel: "sms" | "email"): Promise<AudiencePreview> {
  const t = await team();
  const a = Audience.safeParse(audience); const ch = Channel.safeParse(channel);
  if (!t || !a.success || !ch.success) return { error: "Your access is read-only." };
  const [all, can, sample] = await Promise.all([
    matching(t.sb, t.loc, a.data, "id", true),
    reachable(matching(t.sb, t.loc, a.data, "id", true), ch.data),
    reachable(matching(t.sb, t.loc, a.data, "first_name, last_name, email", false), ch.data).limit(5),
  ]);
  if (all.error || can.error) return { error: "Could not count that audience." };
  const n = can.count ?? 0;
  return { matching: all.count ?? 0, reachable: Math.min(n, MAX_RECIPIENTS), capped: n > MAX_RECIPIENTS, sample: ((sample.data ?? []) as unknown as Parameters<typeof fullName>[0][]).map(fullName) };
}

const NewCampaign = z.object({
  name: z.string().trim().min(1).max(120), channel: Channel,
  subject: z.string().trim().max(400).nullable(), body: z.string().trim().min(1).max(5000),
  audience: Audience, expected: z.number().int().min(1),
});
export type CampaignProgress = { id: string; total: number; sent: number; failed: number; pending: number; done: boolean } | { error: string };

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
  const recipients = ((ids ?? []) as unknown as { id: string }[]).map((r) => r.id);
  if (error || !recipients.length) return { error: "Nobody in that audience can receive this." };
  // The person confirmed a specific number. If the audience moved since, make them look again.
  if (recipients.length !== c.expected) return { error: `The audience changed to ${recipients.length} contacts. Check it and confirm again.` };
  const { data: camp, error: e2 } = await t.sb.from("crm_campaigns").insert({
    ...t.base, name: c.name, channel: c.channel, subject: c.channel === "email" ? c.subject : null, body: c.body,
    audience: c.audience, total: recipients.length, author_id: t.ctx.userId,
  }).select("id").single();
  if (e2 || !camp) return { error: "Could not create the campaign." };
  const { error: e3 } = await t.sb.from("crm_campaign_sends").insert(recipients.map((contact_id) => ({ ...t.base, campaign_id: camp.id, contact_id })));
  if (e3) { await t.sb.from("crm_campaigns").update({ status: "stopped", total: 0 }).eq("id", camp.id); return { error: "Could not build the recipient list. Nothing was sent." }; }
  revalidatePath("/studio");
  return { id: camp.id, total: recipients.length, sent: 0, failed: 0, pending: recipients.length, done: false };
}

async function tally(sb: SupabaseClient, id: string) {
  const n = async (status: string) => (await sb.from("crm_campaign_sends").select("contact_id", { count: "exact", head: true }).eq("campaign_id", id).eq("status", status)).count ?? 0;
  const [pending, sent, failed] = await Promise.all([n("pending"), n("sent"), n("failed")]);
  return { pending, sent, failed };
}

/** Send the next few messages of a campaign. Call repeatedly until done. */
export async function campaignStep(id: string): Promise<CampaignProgress> {
  const t = await team();
  if (!t || !z.string().uuid().safeParse(id).success) return { error: "Your access is read-only." };
  const { data: camp } = await t.sb.from("crm_campaigns").select("id, channel, subject, body, status, total").eq("id", id).eq("location_id", t.loc).maybeSingle();
  if (!camp) return { error: "Campaign not found." };
  if (camp.status === "sending") {
    const started = Date.now();
    const { data: next } = await t.sb.from("crm_campaign_sends").select("contact_id").eq("campaign_id", id).eq("status", "pending").limit(STEP);
    for (const row of next ?? []) {
      if (Date.now() - started > 40_000) break;
      // Claim first. If two tabs run the same campaign, only one of them gets the row.
      const { data: claimed } = await t.sb.from("crm_campaign_sends").update({ status: "sending" })
        .eq("campaign_id", id).eq("contact_id", row.contact_id).eq("status", "pending").select("contact_id");
      if (!claimed?.length) continue;
      const r = await deliver({ sb: t.sb, loc: t.loc, base: t.base, userId: t.ctx.userId, contactId: row.contact_id, channel: camp.channel, subject: camp.subject, body: camp.body });
      await t.sb.from("crm_campaign_sends").update(r.ok ? { status: "sent", sent_at: new Date().toISOString() } : { status: "failed", error: r.error.slice(0, 300) })
        .eq("campaign_id", id).eq("contact_id", row.contact_id);
    }
  }
  const c = await tally(t.sb, id);
  const done = camp.status !== "sending" || c.pending === 0;
  await t.sb.from("crm_campaigns").update({ sent: c.sent, failed: c.failed, ...(camp.status === "sending" && c.pending === 0 ? { status: "done" } : {}) }).eq("id", id);
  if (done) { revalidatePath("/studio"); revalidatePath("/inbox"); }
  return { id, total: camp.total, ...c, done };
}

/** Stop a campaign. Messages already sent stay sent; the rest are skipped for good. */
export async function stopCampaign(id: string): Promise<CampaignProgress> {
  const t = await team();
  if (!t || !z.string().uuid().safeParse(id).success) return { error: "Your access is read-only." };
  const { data: camp } = await t.sb.from("crm_campaigns").update({ status: "stopped" }).eq("id", id).eq("location_id", t.loc).eq("status", "sending").select("id, total").maybeSingle();
  if (!camp) return { error: "That campaign is not running." };
  await t.sb.from("crm_campaign_sends").update({ status: "skipped" }).eq("campaign_id", id).eq("status", "pending");
  const c = await tally(t.sb, id);
  await t.sb.from("crm_campaigns").update({ sent: c.sent, failed: c.failed }).eq("id", id);
  revalidatePath("/studio");
  return { id, total: camp.total, ...c, done: true };
}
