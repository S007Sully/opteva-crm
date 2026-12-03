import type { SupabaseClient } from "@supabase/supabase-js";
import { ghl, V_CONVERSATIONS } from "./ghl";

export type Delivery = { ok: true } | { ok: false; error: string };

/** {{first_name}} is the one merge field. Falls back to "there". */
export const personalize = (text: string, firstName: string | null | undefined) =>
  text.replace(/\{\{\s*first_name\s*\}\}/gi, firstName?.trim() || "there");

/**
 * Send one text or email to one contact through GHL. The message is only recorded
 * in the CRM if GHL accepts it. Shared by the inbox, the assistant and campaigns.
 */
export async function deliver(a: {
  sb: SupabaseClient; loc: string; base: { agency_id: string; location_id: string }; userId: string;
  contactId: string; channel: "sms" | "email"; subject: string | null; body: string;
}): Promise<Delivery> {
  const { sb, loc, base, contactId, channel } = a;
  const { data: c } = await sb.from("crm_contacts").select("ghl_contact_id, first_name, email, phone").eq("id", contactId).eq("location_id", loc).maybeSingle();
  if (!c?.ghl_contact_id) return { ok: false, error: "This contact is not linked to GHL yet, so there is nowhere to send from." };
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
