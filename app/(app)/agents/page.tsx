import Link from "next/link";
import { Approval, AgentCard, PackPicker, ProspectImport, Rendering, type AgentView, type RunRow } from "@/components/Agents";
import { ago, fullName, getContext } from "@/lib/context";
import { AGENT_KINDS, AGENTS, Config, defaultConfig } from "@/lib/agents/defs";
import { PACK_IDS, PACKS } from "@/lib/agents/packs";
import { loadQueue } from "@/lib/agents/queue";
import { supabaseServer } from "@/lib/supabase/server";

// Running a test makes one AI call from this page; allow for a slow one.
export const maxDuration = 300;

type P = { id: string; first_name: string | null; last_name: string | null; email: string | null } | null;
const who = (p: unknown) => (p ? fullName(p as NonNullable<P>) : "Unknown contact");
const pillFor: Record<string, string> = { done: "customer", skipped: "lead", failed: "overdue", running: "today", queued: "today" };

export default async function AgentsPage() {
  const ctx = await getContext();
  if (!ctx.canWrite) return <div className="card empty"><strong>Agents are for the team.</strong>Ask your opteva contact if something needs changing.</div>;
  const loc = ctx.current!.id;
  const sb = await supabaseServer();
  const prospects = await sb.from("crm_contacts").select("id", { count: "exact", head: true }).eq("location_id", loc).contains("tags", ["outbound"]);
  const [agents, qd, runs, contacts] = await Promise.all([
    sb.from("crm_agents").select("kind, enabled, mode, config").eq("location_id", loc),
    loadQueue(sb, loc),
    sb.from("crm_agent_runs").select("id, status, summary, error, trigger, created_at, crm_agents(kind), crm_contacts(id, first_name, last_name, email)").eq("location_id", loc).order("created_at", { ascending: false }).limit(25),
    sb.from("crm_contacts").select("id, first_name, last_name, email").eq("location_id", loc).order("created_at", { ascending: false }).limit(40),
  ]);
  const nameOf = (rel: unknown) => { const k = (rel as { kind?: string } | null)?.kind; return k && k in AGENTS ? AGENTS[k as keyof typeof AGENTS].name : "Agent"; };

  const views: AgentView[] = AGENT_KINDS.map((kind) => {
    const row = (agents.data ?? []).find((a) => a.kind === kind);
    const d = AGENTS[kind];
    return { kind, scope: d.scope, name: d.name, blurb: d.blurb, trigger: d.trigger, enabled: !!row?.enabled, mode: row?.mode === "auto" ? "auto" : "approve",
      config: row ? Config.safeParse(row.config ?? {}).data ?? defaultConfig() : defaultConfig() };
  });
  const { queue, rendering } = qd;
  const log: RunRow[] = (runs.data ?? []).map((r) => ({
    id: r.id, agentName: nameOf(r.crm_agents), contactId: (r.crm_contacts as unknown as P)?.id ?? null, contactName: who(r.crm_contacts),
    status: r.status, text: r.error ?? r.summary, ago: ago(r.created_at), trigger: r.trigger,
  }));
  const on = views.filter((v) => v.enabled).length;

  return (
    <>
      <div className="head"><div><h1>Agents</h1><p>Each one does a single job well. {on ? `${on} switched on.` : "None switched on yet."} Nothing reaches a customer without your say-so until you turn on auto.</p></div></div>

      <PackPicker open={on === 0} tz={views.find((v) => v.enabled)?.config.tz ?? "America/New_York"}
        packs={PACK_IDS.map((id) => ({ id, name: PACKS[id].name, who: PACKS[id].who, blurb: PACKS[id].blurb, agents: PACKS[id].parts.map((p) => AGENTS[p.kind].name), later: PACKS[id].later }))} />

      <ProspectImport total={prospects.count ?? 0} />

      <div className="card ai">
        <h2><span>Waiting for you</span><span className={`pill ${queue.length ? "today" : "customer"}`}>{queue.length ? `${queue.length} to review` : "All clear"}</span></h2>
        {queue.length ? <div className="list">{queue.map((a) => <Approval key={a.id} a={a} />)}</div>
          : <div className="empty"><strong>Nothing to approve.</strong>When an agent drafts a message, it appears here for you to read, edit and send.</div>}
      </div>

      <Rendering rows={rendering} />

      {views.map((v) => <AgentCard key={v.kind} v={v} contacts={(contacts.data ?? []).map((c) => ({ id: c.id, name: fullName(c) }))} />)}

      <div className="card">
        <h2>Recent runs</h2>
        {log.length ? <div className="list">{log.map((r) => (
          <div className="list-item" key={r.id}>
            <div className="body"><strong>{r.agentName}{r.contactId ? <> · <Link href={`/contacts/${r.contactId}`}>{r.contactName}</Link></> : null}</strong>
              <p>{r.text ?? "Working…"}{r.trigger === "manual" ? " (test)" : ""}</p></div>
            <span className="muted small">{r.ago}</span>
            <span className={`pill ${pillFor[r.status] ?? "lead"}`}>{r.status}</span>
          </div>))}</div>
          : <div className="empty"><strong>No runs yet.</strong>Switch an agent on and the next new lead will show up here, or run a test above.</div>}
      </div>
    </>
  );
}
