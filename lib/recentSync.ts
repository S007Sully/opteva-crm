import { ghl, V_CONVERSATIONS } from "./ghl";
import { dropEchoes, mapMessage } from "./messages";
import { supabaseAdmin } from "./supabase/server";

/**
 * Background catch-up. GHL workflows only call the CRM when a contact, deal or reply event fires,
 * so mail GHL sends by itself (a sequence, a drip) never arrives on its own. This reads the
 * most recently active conversations and saves any message the CRM does not have yet.
 * Keyed on the GHL message id, so running it again adds nothing.
 */
// A sequence releases a batch at once, so look at up to 100 threads but only open the ones that changed in the last 45 minutes.
export async function syncRecentMessages(locationId: string, threads = 100, perThread = 10, windowMinutes = 45, maxOpen = 60) {
  const db = supabaseAdmin();
  const { data: loc } = await db.from("locations").select("agency_id").eq("id", locationId).maybeSingle();
  if (!loc) return { threads: 0, added: 0, fixed: 0, note: "unknown location" };
  const base = { agency_id: loc.agency_id as string, location_id: locationId };

  const found = await ghl(locationId, "GET", (g) => `/conversations/search?locationId=${encodeURIComponent(g)}&limit=${threads}&sortBy=last_message_date&sort=desc`, undefined, V_CONVERSATIONS);
  if (!found.ok) return { threads: 0, added: 0, fixed: 0, note: found.reason };
  const all: any[] = found.data?.conversations ?? [];
  const cutoff = Date.now() - windowMinutes * 60_000;
  const when = (c: any) => { const v = c.lastMessageDate; const t = typeof v === "number" ? v : Date.parse(String(v ?? "")); return Number.isFinite(t) ? t : null; };
  const convs = all.filter((c) => { const t = when(c); return t === null || t >= cutoff; }).slice(0, maxOpen);

  const pulled: { c: any; list: any[] }[] = [];
  for (let i = 0; i < convs.length; i += 10) {
    const batch = await Promise.all(convs.slice(i, i + 10).map((c) =>
      ghl(locationId, "GET", `/conversations/${c.id}/messages?limit=${perThread}`, undefined, V_CONVERSATIONS).then((m) => ({ c, m }))));
    for (const { c, m } of batch) {
      if (!m.ok) continue;
      pulled.push({ c, list: m.data?.messages?.messages ?? (Array.isArray(m.data?.messages) ? m.data.messages : []) });
    }
  }

  const ghlContacts = [...new Set(pulled.flatMap(({ c, list }) => [c.contactId, ...list.map((m) => m.contactId)]).filter(Boolean))] as string[];
  if (!ghlContacts.length) return { threads: convs.length, added: 0, fixed: 0 };
  await db.from("crm_contacts").upsert(ghlContacts.map((id) => ({ ...base, ghl_contact_id: id })), { onConflict: "location_id,ghl_contact_id", ignoreDuplicates: true });
  const { data: crm } = await db.from("crm_contacts").select("id, ghl_contact_id").eq("location_id", locationId).in("ghl_contact_id", ghlContacts);
  const contactOf = new Map((crm ?? []).map((c) => [c.ghl_contact_id as string, c.id as string]));

  const rows: Record<string, unknown>[] = [];
  const ownEmail: string[] = [];
  for (const { c, list } of pulled) {
    for (const msg of list) {
      const m = mapMessage(msg);
      if (!m) continue;
      if (m.kind === "email" && m.direction === "outbound") ownEmail.push(msg.id);
      rows.push({
        ...base, ghl_message_id: msg.id, contact_id: contactOf.get(msg.contactId ?? c.contactId) ?? null,
        kind: m.kind, direction: m.direction, body: m.body, ...(msg.dateAdded ? { created_at: msg.dateAdded } : {}),
      });
    }
  }
  let added = 0;
  const fresh = await dropEchoes(db, locationId, rows);
  if (fresh.length) {
    const { data } = await db.from("crm_activities").upsert(fresh, { onConflict: "location_id,ghl_message_id", ignoreDuplicates: true }).select("id");
    added = data?.length ?? 0;
  }
  // Repair emails that were saved earlier as inbound but are ours.
  let fixed = 0;
  if (ownEmail.length) {
    const { data } = await db.from("crm_activities").update({ direction: "outbound" })
      .eq("location_id", locationId).eq("kind", "email").eq("direction", "inbound").in("ghl_message_id", ownEmail).select("id");
    fixed = data?.length ?? 0;
  }
  return { threads: convs.length, added, fixed };
}
