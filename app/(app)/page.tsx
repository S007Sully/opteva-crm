import Link from "next/link";
import { ago, fullName, getContext, money } from "@/lib/context";
import { multiPipeline, stageLabel } from "@/lib/pipeline";
import { supabaseServer } from "@/lib/supabase/server";
import { kindIcon } from "@/components/Icons";
import { TaskCheck } from "@/components/TaskCheck";
import { TodaysFocus } from "@/components/Focus";
import { todaysFocus } from "@/lib/digest";
import { conversationStats, trend, waitLabel } from "@/lib/kpis";

export default async function Dashboard() {
  const ctx = await getContext();
  const loc = ctx.current!.id;
  const sb = await supabaseServer();
  const DAY = 86400e3;
  const weekAgo = new Date(Date.now() - 7 * DAY).toISOString();
  const twoWeeksAgo = new Date(Date.now() - 14 * DAY).toISOString();
  const startOfToday = new Date(); startOfToday.setHours(0, 0, 0, 0);
  const endOfToday = new Date(); endOfToday.setHours(23, 59, 59, 999);

  const [deals, stages, newLeads, prevLeads, tasks, activity, convos, dueToday, overdueTasks] = await Promise.all([
    sb.from("crm_deals").select("value, status, stage_id, created_at").eq("location_id", loc),
    sb.from("crm_stages").select("id, name, position, color, ghl_pipeline_id, pipeline_name").eq("location_id", loc).order("pipeline_position").order("position"),
    sb.from("crm_contacts").select("id", { count: "exact", head: true }).eq("location_id", loc).gte("created_at", weekAgo),
    sb.from("crm_contacts").select("id", { count: "exact", head: true }).eq("location_id", loc).gte("created_at", twoWeeksAgo).lt("created_at", weekAgo),
    sb.from("crm_tasks").select("id, title, due_at, done, crm_contacts(id, first_name, last_name, email)").eq("location_id", loc).eq("done", false).lte("due_at", endOfToday.toISOString()).order("due_at").limit(6),
    sb.from("crm_activities").select("id, kind, body, created_at, direction, crm_contacts(id, first_name, last_name, email)").eq("location_id", loc).order("created_at", { ascending: false }).limit(8),
    sb.from("crm_activities").select("contact_id, direction, created_at").eq("location_id", loc).in("kind", ["sms", "email"]).not("contact_id", "is", null).gte("created_at", weekAgo).order("created_at", { ascending: false }).limit(2000),
    sb.from("crm_tasks").select("id", { count: "exact", head: true }).eq("location_id", loc).eq("done", false).gte("due_at", startOfToday.toISOString()).lte("due_at", endOfToday.toISOString()),
    sb.from("crm_tasks").select("id", { count: "exact", head: true }).eq("location_id", loc).eq("done", false).lt("due_at", startOfToday.toISOString()),
  ]);

  const all = deals.data ?? [];
  const open = all.filter((d) => d.status === "open");
  const won = all.filter((d) => d.status === "won");
  const closed = won.length + all.filter((d) => d.status === "lost").length;
  const pipelineValue = open.reduce((s, d) => s + Number(d.value), 0);
  const since = (from: number, to: number) => all.filter((d) => { const t = Date.now() - new Date(d.created_at).getTime(); return t >= from && t < to; }).reduce((a, d) => a + Number(d.value), 0);
  const pipelineTrend = trend(since(0, 30 * DAY), since(30 * DAY, 60 * DAY), "new pipeline vs prior 30d", money);
  const leadsTrend = trend(newLeads.count ?? 0, prevLeads.count ?? 0, "vs prior week");
  const conv = conversationStats((convos.data ?? []) as { contact_id: string; direction: string | null; created_at: string }[]);
  const dueCount = dueToday.count ?? 0;
  const overdueCount = overdueTasks.count ?? 0;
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

      {focus && <TodaysFocus f={focus} />}

      <div className="grid kpis">
        <div className="card kpi"><div className="label">Open opportunities</div><div className="value">{money(pipelineValue)}</div><div className={`trend ${pipelineTrend.dir}`}>{pipelineTrend.text}</div><div className="hint">{open.length} open deals</div></div>
        <div className="card kpi"><div className="label">New leads</div><div className="value">{newLeads.count ?? 0}</div><div className={`trend ${leadsTrend.dir}`}>{leadsTrend.text}</div><div className="hint">Last 7 days</div></div>
        <Link href="/inbox" className="card kpi"><div className="label">Conversations</div><div className="value">{conv.total}</div>{conv.needReply ? <span className="pill today">{conv.needReply} need reply</span> : <span className="pill customer">All replied</span>}<div className="hint">{conv.oldestWaitingMs !== null ? `Oldest waiting ${waitLabel(conv.oldestWaitingMs)}` : "Last 7 days"}</div></Link>
        <Link href="/tasks" className="card kpi"><div className="label">Tasks due today</div><div className="value">{dueCount}</div>{overdueCount ? <span className="pill overdue">{overdueCount} overdue</span> : <span className="pill customer">None overdue</span>}<div className="hint">{closed ? `${Math.round((won.length / closed) * 100)}% win rate · ${money(won.reduce((s, d) => s + Number(d.value), 0))} won` : "No decided deals yet"}</div></Link>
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
