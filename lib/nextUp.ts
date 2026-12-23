import { fullName } from "./context";
import { loadNewLeads, waited } from "./newLeads";
import { smsKeyword } from "./optout";
import { supabaseServer } from "./supabase/server";

/** One person who needs something from you today, with the single thing to do about it. */
export type NextUp = { key: string; contactId: string; name: string; why: string; waitMs: number; action: "Reply" | "Text" | "Follow up"; href: string; rank: number };

const MIN = 60_000, DAY = 86_400_000;
export const humanWait = (ms: number) => (ms < DAY ? waited(Math.floor(ms / MIN)) : `${Math.floor(ms / DAY)}d`);

/** New leads first (speed is the point), then people who texted or emailed, then tasks. One row per person, longest wait first within a kind. */
export function rankNextUp(items: NextUp[], max = 6): { shown: NextUp[]; more: number } {
  const seen = new Set<string>();
  const sorted = [...items].sort((a, b) => a.rank - b.rank || b.waitMs - a.waitMs);
  const unique = sorted.filter((i) => (seen.has(i.contactId) ? false : (seen.add(i.contactId), true)));
  return { shown: unique.slice(0, max), more: Math.max(0, unique.length - max) };
}

const clip = (s: string, n = 70) => s.replace(/\s+/g, " ").trim().slice(0, n);

export async function nextUp(loc: string): Promise<{ shown: NextUp[]; more: number }> {
  const sb = await supabaseServer();
  const now = Date.now();
  const [leads, acts, tasks] = await Promise.all([
    loadNewLeads(sb, loc).catch(() => []),
    sb.from("crm_activities").select("contact_id, direction, body, created_at").eq("location_id", loc).in("kind", ["sms", "email"]).not("contact_id", "is", null).order("created_at", { ascending: false }).limit(600),
    sb.from("crm_tasks").select("title, due_at, contact_id, crm_contacts(id, first_name, last_name, email, phone)").eq("location_id", loc).eq("done", false).not("contact_id", "is", null).lt("due_at", new Date(now + DAY).toISOString()).order("due_at").limit(8),
  ]);
  const items: NextUp[] = leads.map((l) => ({ key: `lead-${l.id}`, contactId: l.id, name: l.name, why: `New lead${l.source ? ` from ${l.source}` : ""}, nobody has contacted them`, waitMs: l.minutes * MIN, action: "Text", href: `/inbox?c=${l.id}`, rank: 0 }));

  const seen = new Set<string>(); const waiting: { id: string; at: string; body: string }[] = [];
  for (const a of acts.data ?? []) {
    if (seen.has(a.contact_id)) continue;
    seen.add(a.contact_id);
    if (a.direction === "inbound" && (a.body ?? "").trim() && !smsKeyword(a.body)) waiting.push({ id: a.contact_id, at: a.created_at, body: a.body });
  }
  const top = waiting.slice(0, 12);
  if (top.length) {
    const { data } = await sb.from("crm_contacts").select("id, first_name, last_name, email, phone").in("id", top.map((w) => w.id));
    const by = new Map((data ?? []).map((c) => [c.id, c]));
    for (const w of top) {
      const c = by.get(w.id); if (!c) continue;
      items.push({ key: `reply-${w.id}`, contactId: w.id, name: fullName(c), why: `Wrote: “${clip(w.body)}”`, waitMs: now - new Date(w.at).getTime(), action: "Reply", href: `/inbox?c=${w.id}`, rank: 1 });
    }
  }
  for (const t of tasks.data ?? []) {
    const c = t.crm_contacts as unknown as { id: string; first_name: string | null; last_name: string | null; email: string | null; phone: string | null } | null;
    if (!c || !t.due_at) continue;
    items.push({ key: `task-${t.contact_id}-${t.title}`, contactId: c.id, name: fullName(c), why: clip(t.title, 80), waitMs: Math.max(0, now - new Date(t.due_at).getTime()), action: "Follow up", href: `/contacts/${c.id}`, rank: 2 });
  }
  return rankNextUp(items);
}
