import { smsKeyword } from "./optout";
import { fullName } from "./context";
import { supabaseServer } from "./supabase/server";

export type FocusItem = { contactId: string | null; label: string; detail: string };
export type Focus = {
  overdue: FocusItem[]; overdueTotal: number; today: FocusItem[]; todayTotal: number;
  stale: FocusItem[]; staleTotal: number; unanswered: FocusItem[]; unansweredTotal: number;
  fresh: FocusItem[]; freshTotal: number;
};

const DAY = 86400e3;
const days = (iso: string) => Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / DAY));
type Who = { id: string; first_name: string | null; last_name: string | null; email: string | null; phone?: string | null } | null;

/** What needs a person today, worked out from the data. No AI involved, so it is instant and free. */
export async function todaysFocus(loc: string): Promise<Focus> {
  const sb = await supabaseServer();
  const startToday = new Date(); startToday.setHours(0, 0, 0, 0);
  const endToday = new Date(); endToday.setHours(23, 59, 59, 999);
  const [overdue, today, stale, acts, fresh] = await Promise.all([
    sb.from("crm_tasks").select("title, due_at, crm_contacts(id, first_name, last_name, email, phone)", { count: "exact" }).eq("location_id", loc).eq("done", false).lt("due_at", startToday.toISOString()).order("due_at").limit(3),
    sb.from("crm_tasks").select("title, due_at, crm_contacts(id, first_name, last_name, email, phone)", { count: "exact" }).eq("location_id", loc).eq("done", false).gte("due_at", startToday.toISOString()).lte("due_at", endToday.toISOString()).order("due_at").limit(3),
    sb.from("crm_deals").select("title, value, updated_at, contact_id, crm_contacts(id, first_name, last_name, email, phone)", { count: "exact" }).eq("location_id", loc).eq("status", "open").lt("updated_at", new Date(Date.now() - 7 * DAY).toISOString()).order("value", { ascending: false }).limit(3),
    sb.from("crm_activities").select("contact_id, direction, kind, body, created_at").eq("location_id", loc).in("kind", ["sms", "email"]).not("contact_id", "is", null).order("created_at", { ascending: false }).limit(600),
    sb.from("crm_contacts").select("id, first_name, last_name, email, source, created_at", { count: "exact" }).eq("location_id", loc).eq("status", "lead").is("last_activity_at", null).gte("created_at", new Date(Date.now() - 14 * DAY).toISOString()).order("created_at", { ascending: false }).limit(3),
  ]);
  const who = (c: unknown) => (c ? fullName(c as NonNullable<Who>) : "No contact");
  const cid = (c: unknown) => (c as Who)?.id ?? null;

  // A conversation is waiting on us when its latest text or email came in, not went out.
  const seen = new Set<string>(); const waiting: { id: string; at: string; body: string }[] = [];
  for (const a of acts.data ?? []) {
    if (seen.has(a.contact_id)) continue;
    seen.add(a.contact_id);
    if (a.direction === "inbound" && !smsKeyword(a.body) && (a.body ?? "").trim()) waiting.push({ id: a.contact_id, at: a.created_at, body: a.body ?? "" });
  }
  const names = new Map<string, string>();
  const top = waiting.slice(0, 3);
  if (top.length) {
    const { data } = await sb.from("crm_contacts").select("id, first_name, last_name, email, phone").in("id", top.map((w) => w.id));
    for (const c of data ?? []) names.set(c.id, fullName(c));
  }
  return {
    overdue: (overdue.data ?? []).map((t) => ({ contactId: cid(t.crm_contacts), label: t.title, detail: `${who(t.crm_contacts)} · ${days(t.due_at!)}d overdue` })), overdueTotal: overdue.count ?? 0,
    today: (today.data ?? []).map((t) => ({ contactId: cid(t.crm_contacts), label: t.title, detail: who(t.crm_contacts) })), todayTotal: today.count ?? 0,
    stale: (stale.data ?? []).map((d) => ({ contactId: cid(d.crm_contacts), label: d.title, detail: `$${Math.round(Number(d.value)).toLocaleString("en-US")} · no movement in ${days(d.updated_at)}d` })), staleTotal: stale.count ?? 0,
    unanswered: top.map((w) => ({ contactId: w.id, label: names.get(w.id) ?? "Contact", detail: `${days(w.at)}d waiting · “${w.body.replace(/\s+/g, " ").slice(0, 70)}”` })), unansweredTotal: waiting.length,
    fresh: (fresh.data ?? []).map((c) => ({ contactId: c.id, label: fullName(c), detail: `${c.source ?? "Unknown source"} · added ${days(c.created_at)}d ago, not contacted` })), freshTotal: fresh.count ?? 0,
  };
}
