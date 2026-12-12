import type { SupabaseClient } from "@supabase/supabase-js";
import { ghl } from "./ghl";
import { OUTBOUND_TAG, sortRows, type Imported, type Prospect } from "./prospects";

/**
 * Add prospects to one business. Never touches anyone already in the CRM (by email), so a customer can not be cold-emailed.
 * Each new prospect is created in GHL first (a message can only be sent from a GHL contact), then here, tagged "outbound".
 * Takes a service-role client: callers have already checked who is asking.
 */
export async function importProspects(db: SupabaseClient, base: { agency_id: string; location_id: string }, rows: Record<string, unknown>[], source: string): Promise<Imported> {
  const emails = rows.slice(0, 600).map((r) => String(Object.entries(r).find(([k]) => /e-?mail/i.test(k))?.[1] ?? "").trim().toLowerCase()).filter(Boolean);
  const known = new Set<string>();
  for (let i = 0; i < emails.length; i += 100) {
    const { data } = await db.from("crm_contacts").select("email").eq("location_id", base.location_id).in("email", emails.slice(i, i + 100));
    for (const c of data ?? []) if (c.email) known.add(String(c.email).toLowerCase());
  }
  // Rows the generic email lookup above could not see (nested sources) are caught again by the unique check below.
  const { fresh, tally } = sortRows(rows, known);
  let added = 0, failed = 0;
  const label = `Outbound: ${source}`;
  for (const p of fresh) {
    const r = await addOne(db, base, p, label).catch(() => false);
    if (r) added++; else failed++;
  }
  return { added, failed, ...tally };
}

async function addOne(db: SupabaseClient, base: { agency_id: string; location_id: string }, p: Prospect, source: string): Promise<boolean> {
  const dupe = await db.from("crm_contacts").select("id", { count: "exact", head: true }).eq("location_id", base.location_id).ilike("email", p.email);
  if (dupe.count) return true;
  const pushed = await ghl(base.location_id, "POST", "/contacts/upsert", (locationId) => Object.fromEntries(Object.entries({
    locationId, firstName: p.first_name, lastName: p.last_name, email: p.email, companyName: p.company, source, tags: [OUTBOUND_TAG],
  }).filter(([, v]) => v !== null && v !== undefined && v !== "")));
  // No GHL contact means nothing can be sent to them. Do not create a half contact.
  const ghlId: string | null = pushed.ok ? pushed.data?.contact?.id ?? null : null;
  if (!ghlId) return false;
  const { data, error } = await db.from("crm_contacts").upsert({ ...base, ghl_contact_id: ghlId, first_name: p.first_name, last_name: p.last_name, email: p.email, company: p.company, source, tags: [OUTBOUND_TAG], status: "lead" }, { onConflict: "location_id,ghl_contact_id" }).select("id").single();
  if (error || !data) return false;
  const bits = [p.title && `Title: ${p.title}`, p.company && `Company: ${p.company}`, p.website && `Website: ${p.website}`, p.notes && `Notes: ${p.notes}`].filter(Boolean);
  if (bits.length) await db.from("crm_activities").insert({ ...base, contact_id: data.id, kind: "note", body: `Prospect details (${source}). ${bits.join(". ")}.` });
  return true;
}
