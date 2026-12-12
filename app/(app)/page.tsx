import Link from "next/link";
import { ago, fullName, getContext, money } from "@/lib/context";
import { multiPipeline, stageLabel } from "@/lib/pipeline";
import { supabaseServer } from "@/lib/supabase/server";
import { kindIcon } from "@/components/Icons";
import { TaskCheck } from "@/components/TaskCheck";
import { TodaysFocus } from "@/components/Focus";
import { todaysFocus } from "@/lib/digest";
import { ApprovalsPanel } from "@/components/Agents";
import { loadQueue } from "@/lib/agents/queue";
import { LocalTime } from "@/components/LocalTime";
import { PastAppointments } from "@/components/PastAppointments";
import { TriageChip, type TriageView } from "@/components/Triage";
import { needsReply } from "@/lib/triageDefs";

export default async function Dashboard() {
  const ctx = await getContext();
  const loc = ctx.current!.id;
  const sb = await supabaseServer();
  const weekAgo = new Date(Date.now() - 7 * 86400e3).toISOString();
  const endOfToday = new Date(); endOfToday.setHours(23, 59, 59, 999);

  const [deals, stages, newLeads, tasks, activity, waiting, coming] = await Promise.all([
    sb.from("crm_deals").select("value, status, stage_id").eq("location_id", loc),
    sb.from("crm_stages").select("id, name, position, color, ghl_pipeline_id, pipeline_name").eq("location_id", loc).order("pipeline_position").order("position"),
    sb.from("crm_contacts").select("id", { count: "exact", head: true }).eq("location_id", loc).gte("created_at", weekAgo),
    sb.from("crm_tasks").select("id, title, due_at, done, crm_contacts(id, first_name, last_name, email)").eq("location_id", loc).eq("done", false).lte("due_at", endOfToday.toISOString()).order("due_at").limit(6),
    sb.from("crm_activities").select("id, kind, body, created_at, direction, crm_contacts(id, first_name, last_name, email)").eq("location_id", loc).order("created_at", { ascending: false }).limit(8),
    ctx.canWrite ? loadQueue(sb, loc, 3).catch(() => null) : Promise.resolve(null),
    sb.from("crm_appointments").select("id, title, start_at, status, contact_id, crm_contacts(id, first_name, last_name, email)").eq("location_id", loc).in("status", ["booked", "confirmed"]).gte("end_at", new Date().toISOString()).lte("start_at", new Date(Date.now() + 36 * 3600e3).toISOString()).order("start_at").limit(6),
  ]);

  // Urgent messages nobody has answered yet: the newest urgent read per contact, with no outbound message after it.
  const urgentRows = ctx.canWrite ? ((await sb.from("crm_triage").select("contact_id, label, urgency, summary, suggestion, created_at, crm_contacts(id, first_name, last_name, email)").eq("location_id", loc).eq("urgency", "urgent").gte("created_at", new Date(Date.now() - 3 * 86400e3).toISOString()).order("created_at", { ascending: false }).limit(12)).data ?? []) : [];
  const urgentIds = [...new Set(urgentRows.map((r) => r.contact_id as string))];
  const replied = urgentIds.length ? ((await sb.from("crm_activities").select("contact_id, created_at").eq("location_id", loc).eq("direction", "outbound").in("kind", ["sms", "email"]).in("contact_id", urgentIds).gte("created_at", new Date(Date.now() - 3 * 86400e3).toISOString())).data ?? []) : [];
  const seenU = new Set<string>();
  const urgent = urgentRows.filter((r) => {
    if (seenU.has(r.contact_id as string) || !needsReply(r.label as never)) return false;
    seenU.add(r.contact_id as string);
    return !replied.some((o) => o.contact_id === r.contact_id && o.created_at > r.created_at);
  }).slice(0, 4);

  // Appointments that are over (an hour ago or more, within a week) and still marked booked or confirmed.
  const past = ctx.canWrite ? ((await sb.from("crm_appointments").select("id, title, end_at, contact_id, crm_contacts(id, first_name, last_name, email)").eq("location_id", loc).in("status", ["booked", "confirmed"]).lte("end_at", new Date(Date.now() - 3600e3).toISOString()).gte("end_at", new Date(Date.now() - 7 * 86400e3).toISOString()).order("end_at", { ascending: false }).limit(6)).data ?? []) : [];

  const all = deals.data ?? [];
  const open = all.filter((d) => d.status === "open");
  const won = all.filter((d) => d.status === "won");
  const closed = won.length + all.filter((d) => d.status === "lost").length;
  const pipelineValue = open.reduce((s, d) => s + Number(d.value), 0);
  const multi = multiPipeline(stages.data ?? []);
  const byStage = (stages.data ?? []).map((s) => {
    const ds = all.filter((d) => d.stage_id === s.id && d.status !== "lost");
    return { ...s, name: stageLabel(s, multi), count: ds.length, value: ds.reduce((a, d) => a + Number(d.value), 0) };
  }).filter((s) => s.count || s.ghl_pipeline_id);
  const maxVal = Math.max(1, ...byStage.map((s) => s.value));
  const firstName = ctx.email.split("@")[0];
  const focus = ctx.canWrite ? await todaysFocus(loc).catch(() => null) : null;

  return (
    <>
      <div className="head">
        <div>
          <h1>{ctx.current!.name}</h1>
          <p>Welcome back, {firstName}. Here’s where things stand.</p>
        </div>
        {ctx.canWrite && <div className="row"><Link href="/contacts?new=1" className="btn btn-ghost">Add contact</Link><Link href="/pipeline?new=1" className="btn btn-primary">New deal</Link></div>}
      </div>

      {waiting && <ApprovalsPanel queue={waiting.queue} total={waiting.total} rendering={waiting.rendering} />}

      {urgent.length > 0 && (
        <div className="card ai">
          <h2><span>Needs a person now</span><Link href="/inbox?g=needs">Inbox</Link></h2>
          <div className="list">{urgent.map((r) => {
            const c = r.crm_contacts as unknown as { id: string; first_name: string | null; last_name: string | null; email: string | null } | null;
            return (
              <div className="list-item" key={r.contact_id as string}>
                <div className="body"><strong>{c ? <Link href={`/inbox?c=${c.id}`}>{fullName(c)}</Link> : "Unknown contact"}</strong><p className="muted small" style={{ margin: 0 }}>{r.summary}{r.suggestion ? ` Next: ${r.suggestion}` : ""}</p></div>
                <span className="muted small">{ago(r.created_at)}</span>
                <TriageChip t={r as unknown as TriageView} />
              </div>);
          })}</div>
        </div>
      )}

      <PastAppointments rows={past.map((a) => ({ id: a.id, title: a.title, end: a.end_at, contactId: a.contact_id, contactName: a.crm_contacts ? fullName(a.crm_contacts as unknown as { first_name: string | null; last_name: string | null; email: string | null }) : "No contact" }))} />

      {!!coming.data?.length && (
        <div className="card">
          <h2>Coming up <Link href="/calendar">Calendar</Link></h2>
          <div className="list">{coming.data.map((a) => {
            const c = a.crm_contacts as unknown as { id: string; first_name: string | null; last_name: string | null; email: string | null } | null;
            return (
              <div className="list-item" key={a.id}>
                <div style={{ width: 130, flex: "none", fontWeight: 600 }}><LocalTime iso={a.start_at} /></div>
                <div className="body"><strong>{a.title}</strong>{c && <p><Link href={`/contacts/${c.id}`}>{fullName(c)}</Link></p>}</div>
                <span className={`pill ${a.status === "confirmed" ? "customer" : "today"}`}>{a.status === "confirmed" ? "Confirmed" : "Booked"}</span>
              </div>
            );
          })}</div>
        </div>
      )}

      {focus && <TodaysFocus f={focus} />}

      <div className="grid kpis">
        <div className="card kpi"><div className="label">Open pipeline</div><div className="value">{money(pipelineValue)}</div><div className="hint">{open.length} open deals</div></div>
        <div className="card kpi"><div className="label">Won</div><div className="value">{money(won.reduce((s, d) => s + Number(d.value), 0))}</div><div className="hint">{won.length} deals closed</div></div>
        <div className="card kpi"><div className="label">New leads</div><div className="value">{newLeads.count ?? 0}</div><div className="hint">Last 7 days</div></div>
        <div className="card kpi"><div className="label">Win rate</div><div className="value">{closed ? Math.round((won.length / closed) * 100) : 0}%</div><div className="hint">{closed} decided deals</div></div>
      </div>

      <div className="grid two">
        <div className="card">
          <h2>Pipeline by stage <Link href="/pipeline">Open board</Link></h2>
          <div className="list">
            {byStage.map((s) => (
              <div key={s.id} style={{ display: "grid", gridTemplateColumns: "110px minmax(0,1fr) 90px", gap: 12, alignItems: "center", padding: "8px 0" }}>
                <span style={{ fontWeight: 600 }}>{s.name}</span>
                <div style={{ background: "#eef2f6", borderRadius: 999, height: 10, overflow: "hidden" }}>
                  <div style={{ width: `${(s.value / maxVal) * 100}%`, minWidth: s.value ? 6 : 0, height: "100%", borderRadius: 999, background: s.color ?? "var(--teal)" }} />
                </div>
                <span className="num small"><strong>{money(s.value)}</strong> <span className="muted">· {s.count}</span></span>
              </div>
            ))}
          </div>
        </div>

        <div className="card">
          <h2>Due today <Link href="/tasks">All tasks</Link></h2>
          {tasks.data?.length ? (
            <div className="list">
              {tasks.data.map((t) => {
                const c = t.crm_contacts as unknown as { id: string; first_name: string | null; last_name: string | null; email: string | null } | null;
                const overdue = t.due_at && new Date(t.due_at) < new Date(new Date().setHours(0, 0, 0, 0));
                return (
                  <div className="list-item" key={t.id}>
                    <TaskCheck id={t.id} done={t.done} disabled={!ctx.canWrite} />
                    <div className="body"><strong>{t.title}</strong>{c && <p><Link href={`/contacts/${c.id}`}>{fullName(c)}</Link></p>}</div>
                    <span className={`pill ${overdue ? "overdue" : "today"}`}>{overdue ? "Overdue" : "Today"}</span>
                  </div>
                );
              })}
            </div>
          ) : <div className="empty"><strong>Nothing due today.</strong>Follow-ups you schedule show up here.</div>}
        </div>
      </div>

      <div className="card">
        <h2>Recent activity <Link href="/inbox">Inbox</Link></h2>
        {activity.data?.length ? (
          <div className="list">
            {activity.data.map((a) => {
              const c = a.crm_contacts as unknown as { id: string; first_name: string | null; last_name: string | null; email: string | null } | null;
              return (
                <div className="list-item" key={a.id}>
                  <span className="kind">{kindIcon(a.kind)}</span>
                  <div className="body">
                    <strong>{c ? <Link href={`/contacts/${c.id}`}>{fullName(c)}</Link> : "System"}</strong>
                    <p>{a.body}</p>
                  </div>
                  <span className="muted small">{ago(a.created_at)}</span>
                </div>
              );
            })}
          </div>
        ) : <div className="empty"><strong>No activity yet.</strong>Messages, calls and notes from GHL land here as they happen.</div>}
      </div>
    </>
  );
}
