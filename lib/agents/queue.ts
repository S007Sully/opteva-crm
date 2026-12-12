import type { SupabaseClient } from "@supabase/supabase-js";
import type { ActionRow, RenderRow } from "@/components/Agents";
import { ago, fullName } from "../context";
import { AGENTS } from "./defs";

/** What is waiting for a person, and what is still being made. Shared by Today and the Agents page. Reads with the person's own permissions. */
type P = { id: string; first_name: string | null; last_name: string | null; email: string | null } | null;
const nameOf = (rel: unknown) => { const k = (rel as { kind?: string } | null)?.kind; return k && k in AGENTS ? AGENTS[k as keyof typeof AGENTS].name : "Agent"; };

export async function loadQueue(sb: SupabaseClient, loc: string, limit = 50): Promise<{ queue: ActionRow[]; total: number; rendering: RenderRow[] }> {
  const [pending, making] = await Promise.all([
    sb.from("crm_agent_actions").select("id, tool, title, detail, note, input, created_at, contact_id, crm_agents(kind), crm_contacts(id, first_name, last_name, email)", { count: "exact" }).eq("location_id", loc).eq("status", "pending").order("created_at").limit(limit),
    sb.from("crm_agent_actions").select("id, title, created_at, crm_render_jobs(status, progress, created_at)").eq("location_id", loc).eq("status", "rendering").order("created_at").limit(20),
  ]);
  const queue: ActionRow[] = (pending.data ?? []).map((a) => ({
    id: a.id, tool: a.tool, title: a.title, detail: a.detail, note: a.note, input: a.input as Record<string, unknown>, created_at: a.created_at,
    contactId: a.contact_id, contactName: a.crm_contacts ? fullName(a.crm_contacts as unknown as NonNullable<P>) : "Unknown contact", agentName: nameOf(a.crm_agents), ago: ago(a.created_at),
  }));
  const rendering: RenderRow[] = (making.data ?? []).map((a) => {
    const j = ((a.crm_render_jobs as unknown as { status: string; progress: number; created_at: string }[] | null) ?? [])[0];
    return { id: a.id, title: a.title, status: j?.status ?? "queued", progress: j?.progress ?? 0, queuedFor: Math.floor((Date.now() - new Date(j?.created_at ?? a.created_at).getTime()) / 60000), ago: ago(a.created_at) };
  });
  return { queue, total: pending.count ?? queue.length, rendering };
}
