import type { SupabaseClient } from "@supabase/supabase-js";
import { fullName } from "./context";

export const day = (iso?: string | null) => (iso ? iso.slice(0, 10) : "unknown");
export const clip = (s: string | null | undefined, n: number) => { const t = (s ?? "").replace(/\s+/g, " ").trim(); return t.length > n ? t.slice(0, n) + "…" : t; };

/**
 * Everything the AI is told about one contact: profile, deals, tasks and the last 60 messages.
 * Takes the client as an argument so it works for a signed-in person (their own permissions)
 * and for the background agents (service role, no one signed in).
 */
export async function buildDossier(sb: SupabaseClient, contactId: string, opts: { messages?: number } = {}) {
  const n = Math.max(1, Math.min(60, opts.messages ?? 60));
  const [{ data: c }, acts, deals, tasks] = await Promise.all([
    sb.from("crm_contacts").select("*").eq("id", contactId).maybeSingle(),
    sb.from("crm_activities").select("kind, direction, body, created_at").eq("contact_id", contactId).order("created_at", { ascending: false }).limit(n),
    sb.from("crm_deals").select("title, value, status, created_at, crm_stages(name, pipeline_name)").eq("contact_id", contactId),
    sb.from("crm_tasks").select("title, due_at, done").eq("contact_id", contactId).order("due_at"),
  ]);
  if (!c) return null;
  const defs = await sb.from("crm_field_defs").select("key, label").eq("location_id", c.location_id).order("position");
  const lines = [
    `CONTACT: ${fullName(c)}`,
    `Status: ${c.status}. Source: ${c.source ?? "unknown"}. Company: ${c.company ?? "none"}. Tags: ${(c.tags ?? []).join(", ") || "none"}.`,
    `Has email: ${c.email ? "yes" : "no"}. Has phone: ${c.phone ? "yes" : "no"}. Added: ${day(c.created_at)}. Last activity: ${day(c.last_activity_at)}.`,
    ...((defs.data ?? []).filter((d) => (c.custom ?? {})[d.key] != null).map((d) => `${d.label}: ${(c.custom as Record<string, unknown>)[d.key]}`)),
    "", "DEALS:",
    ...((deals.data ?? []).map((d) => `- ${d.title}, $${Number(d.value)}, ${d.status}, stage ${(() => { const st = d.crm_stages as unknown as { name: string; pipeline_name: string | null } | null; return st ? (st.pipeline_name ? `${st.pipeline_name} · ${st.name}` : st.name) : "none"; })()}, created ${day(d.created_at)}`)),
    ...(deals.data?.length ? [] : ["(none)"]),
    "", "TASKS:",
    ...((tasks.data ?? []).map((t) => `- ${t.title}, due ${day(t.due_at)}, ${t.done ? "done" : "open"}`)),
    ...(tasks.data?.length ? [] : ["(none)"]),
    "", n < 60 ? `HISTORY (the latest ${n}, oldest first):` : "HISTORY (oldest first):",
    ...((acts.data ?? []).reverse().map((a) => `[${day(a.created_at)}] ${a.kind}${a.direction ? " " + a.direction : ""}: ${clip(a.body, 600)}`)),
    ...(acts.data?.length ? [] : ["(no messages, calls or notes yet)"]),
  ];
  return { contact: c, text: lines.join("\n") };
}
