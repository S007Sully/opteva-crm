/**
 * New-lead response alert. A "new lead" is a contact still in status "lead" that arrived in the last day
 * from somewhere other than a bulk import or manual entry (forms, ads, DMs, GHL), and nobody has contacted yet.
 * Pure helpers here so the rules can be tested without a database.
 */
export const SLA_MINUTES = 15;
export const WINDOW_MS = 24 * 3600_000;

export type NewLead = { id: string; name: string; source: string | null; created_at: string; minutes: number; overdue: boolean };
type C = { id: string; first_name: string | null; last_name: string | null; email: string | null; phone?: string | null; source: string | null; created_at: string };

/** Lists you upload and contacts you type in are outreach targets, not people who came to you. */
export const isInbound = (source: string | null | undefined) => !/^(import:|manual$)/i.test((source ?? "").trim());

export function needsResponse(contacts: C[], contactedIds: Set<string>, now = Date.now(), sla = SLA_MINUTES): NewLead[] {
  return contacts
    // Webhook events can leave a bare stub (no name, email or phone) before the contact details arrive. Nothing to respond to yet.
    .filter((c) => isInbound(c.source) && !!(c.first_name || c.last_name || c.email || c.phone) && !contactedIds.has(c.id) && now - new Date(c.created_at).getTime() < WINDOW_MS)
    .map((c) => {
      const minutes = Math.max(0, Math.floor((now - new Date(c.created_at).getTime()) / 60_000));
      return { id: c.id, name: [c.first_name, c.last_name].filter(Boolean).join(" ") || c.email || "New lead", source: c.source, created_at: c.created_at, minutes, overdue: minutes >= sla };
    })
    .sort((a, b) => b.minutes - a.minutes);
}

export const waited = (m: number) => (m < 1 ? "just now" : m < 60 ? `${m}m` : m < 1440 ? `${Math.floor(m / 60)}h` : `${Math.floor(m / 1440)}d`);

/** Pulls unanswered new leads for a business. Anyone with an outbound text, email or call since they arrived counts as answered. */
export async function loadNewLeads(sb: { from: (t: string) => any }, locationId: string): Promise<NewLead[]> {
  const since = new Date(Date.now() - WINDOW_MS).toISOString();
  const { data: cs } = await sb.from("crm_contacts").select("id, first_name, last_name, email, phone, source, created_at")
    .eq("location_id", locationId).eq("status", "lead").gte("created_at", since).order("created_at", { ascending: true }).limit(60);
  const contacts = ((cs ?? []) as C[]).filter((c) => isInbound(c.source));
  if (!contacts.length) return [];
  const { data: acts } = await sb.from("crm_activities").select("contact_id")
    .eq("location_id", locationId).eq("direction", "outbound").in("kind", ["sms", "email", "call"]).gte("created_at", since).in("contact_id", contacts.map((c) => c.id));
  return needsResponse(contacts, new Set(((acts ?? []) as { contact_id: string }[]).map((a) => a.contact_id)));
}
