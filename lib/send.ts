import type { SupabaseClient } from "@supabase/supabase-js";
import { ghl, V_CONVERSATIONS } from "./ghl";

export type Delivery = { ok: true } | { ok: false; error: string; skip?: boolean };

/** {{first_name}} is the one merge field. Falls back to "there". */
export const personalize = (text: string, firstName: string | null | undefined) =>
  text.replace(/\{\{\s*first_name\s*\}\}/gi, firstName?.trim() || "there");

/**
 * Send one text or email to one contact through GHL. The message is only recorded
 * in the CRM if GHL accepts it. Shared by the inbox, the assistant and campaigns.
 */
export async function deliver(a: {
  sb: SupabaseClient; loc: string; base: { agency_id: string; location_id: string }; userId: string | null;
  contactId: string; channel: "sms" | "email"; subject: string | null; body: string;
}): Promise<Delivery> {
  const { sb, loc, base, contactId, channel } = a;
  const { data: c } = await sb.from("crm_contacts").select("ghl_contact_id, first_name, email, phone, sms_opt_out, email_opt_out").eq("id", contactId).eq("location_id", loc).maybeSingle();
  if (!c?.ghl_contact_id) return { ok: false, error: "This contact is not linked to GHL yet, so there is nowhere to send from." };
  if (channel === "sms" && c.sms_opt_out) return { ok: false, skip: true, error: "Opted out of texts. They replied STOP." };
  if (channel === "email" && c.email_opt_out) return { ok: false, skip: true, error: "Opted out of emails." };
  if (channel === "sms" && !c.phone) return { ok: false, error: "This contact has no phone number." };
  if (channel === "email" && !c.email) return { ok: false, error: "This contact has no email address." };
  const body = personalize(a.body, c.first_name);
  const subject = a.subject ? personalize(a.subject, c.first_name) : null;

  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const pushed = await ghl(loc, "POST", "/conversations/messages", channel === "sms"
    ? { type: "SMS", contactId: c.ghl_contact_id, message: body }
    : { type: "Email", contactId: c.ghl_contact_id, subject, html: esc(body).replace(/\n/g, "<br>") }, V_CONVERSATIONS);
  if (!pushed.ok) return { ok: false, error: pushed.skipped ? `Not sent. ${pushed.reason}` : `GHL did not send this: ${pushed.reason}` };

  // Keyed on the GHL message id, so the OutboundMessage webhook for this send is a no-op.
  await sb.from("crm_activities").upsert({
    ...base, contact_id: contactId, kind: channel, direction: "outbound", author_id: a.userId,
    body: channel === "email" ? `${subject}\n\n${body}` : body, ghl_message_id: pushed.data?.messageId ?? null,
  }, { onConflict: "location_id,ghl_message_id", ignoreDuplicates: true });
  return { ok: true };
}

export type Tally = { pending: number; sending: number; sent: number; failed: number };

export async function tally(sb: SupabaseClient, campaignId: string): Promise<Tally> {
  const n = async (status: string) => (await sb.from("crm_campaign_sends").select("contact_id", { count: "exact", head: true }).eq("campaign_id", campaignId).eq("status", status)).count ?? 0;
  const [pending, sending, sent, failed] = await Promise.all([n("pending"), n("sending"), n("sent"), n("failed")]);
  return { pending, sending, sent, failed };
}

/**
 * Send pending recipients of one campaign until `limit` or `deadline`. Each recipient is claimed
 * before sending, so the browser and the background sender can run together and nobody is sent twice.
 */
export async function sendPending(a: {
  sb: SupabaseClient; campaign: { id: string; agency_id: string; location_id: string; channel: "sms" | "email"; subject: string | null; body: string; author_id: string | null };
  limit: number; deadline: number;
}): Promise<number> {
  const { sb, campaign: c } = a;
  const { data: next } = await sb.from("crm_campaign_sends").select("contact_id").eq("campaign_id", c.id).eq("status", "pending").limit(a.limit);
  let done = 0;
  for (const row of next ?? []) {
    if (Date.now() > a.deadline) break;
    const { data: claimed } = await sb.from("crm_campaign_sends").update({ status: "sending", claimed_at: new Date().toISOString() })
      .eq("campaign_id", c.id).eq("contact_id", row.contact_id).eq("status", "pending").select("contact_id");
    if (!claimed?.length) continue;
    const r = await deliver({ sb, loc: c.location_id, base: { agency_id: c.agency_id, location_id: c.location_id }, userId: c.author_id, contactId: row.contact_id, channel: c.channel, subject: c.subject, body: c.body });
    await sb.from("crm_campaign_sends").update(r.ok ? { status: "sent", sent_at: new Date().toISOString() } : { status: r.skip ? "skipped" : "failed", error: r.error.slice(0, 300) })
      .eq("campaign_id", c.id).eq("contact_id", row.contact_id);
    done++;
  }
  return done;
}

/** Refresh a campaign's counts, and close it once nothing is left to send. */
export async function settle(sb: SupabaseClient, campaignId: string): Promise<Tally> {
  const t = await tally(sb, campaignId);
  const finished = t.pending === 0 && t.sending === 0;
  await sb.from("crm_campaigns").update({ sent: t.sent, failed: t.failed, note: null, ...(finished ? { status: "done" } : {}) }).eq("id", campaignId).eq("status", "sending");
  await sb.from("crm_campaigns").update({ sent: t.sent, failed: t.failed }).eq("id", campaignId);
  return t;
}
