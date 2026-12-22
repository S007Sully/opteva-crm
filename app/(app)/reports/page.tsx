import { fetchAll } from "@/lib/fetchAll";
import Link from "next/link";
import { getContext, money } from "@/lib/context";
import { icpFunnel, parseDays, PERIODS } from "@/lib/icpReport";
import { multiPipeline, stageLabel } from "@/lib/pipeline";
import { supabaseServer } from "@/lib/supabase/server";

export const maxDuration = 60;
const DAY = 86400e3;

function monday(d: Date) { const x = new Date(d); x.setHours(0, 0, 0, 0); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x; }
function Bars({ rows, fmt }: { rows: { label: string; value: number; hint?: string }[]; fmt: (n: number) => string }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <div className="list">
      {rows.map((r) => (
        <div key={r.label} className="rbar">
          <span className="rl">{r.label}</span>
          <div className="bar" aria-hidden="true"><div style={{ width: `${(r.value / max) * 100}%`, minWidth: r.value ? 4 : 0 }} /></div>
          <span className="num small"><strong>{fmt(r.value)}</strong>{r.hint ? <span className="muted"> · {r.hint}</span> : null}</span>
        </div>
      ))}
    </div>
  );
}

export default async function Reports({ searchParams }: { searchParams: Promise<{ days?: string }> }) {
  const days = parseDays((await searchParams).days);
  const ctx = await getContext();
  const loc = ctx.current!.id;
  const sb = await supabaseServer();
  const since = new Date(Date.now() - 56 * DAY).toISOString();
  const month = new Date(Date.now() - days * DAY).toISOString();
  const [stages, deals, leads, msgs, camps, icpContacts, icpMsgs] = await Promise.all([
    sb.from("crm_stages").select("id, name, position, ghl_pipeline_id, pipeline_name").eq("location_id", loc).order("pipeline_position").order("position"),
    fetchAll(() => sb.from("crm_deals").select("value, status, stage_id, contact_id, created_at, updated_at, crm_contacts(source)").eq("location_id", loc).order("id")).then((data) => ({ data })),
    fetchAll(() => sb.from("crm_contacts").select("created_at").eq("location_id", loc).gte("created_at", since).order("id")).then((data) => ({ data })),
    fetchAll(() => sb.from("crm_activities").select("direction, kind").eq("location_id", loc).in("kind", ["sms", "email"]).gte("created_at", month).order("id")).then((data) => ({ data })),
    ctx.canWrite ? sb.from("crm_campaigns").select("name, channel, status, total, sent, failed, created_at").eq("location_id", loc).order("created_at", { ascending: false }).limit(8) : Promise.resolve({ data: [] }),
    fetchAll(() => sb.from("crm_contacts").select("id, tags").eq("location_id", loc).order("id")).then((data) => ({ data })),
    fetchAll(() => sb.from("crm_activities").select("contact_id, direction").eq("location_id", loc).in("kind", ["sms", "email"]).gte("created_at", month).not("contact_id", "is", null).order("id")).then((data) => ({ data })),
  ]);
  const funnel = icpFunnel((icpContacts.data ?? []) as { id: string; tags: string[] | null }[], (icpMsgs.data ?? []) as { contact_id: string; direction: string | null }[],
    (deals.data ?? []).map((d) => ({ contact_id: d.contact_id as string | null, status: d.status, value: d.value })));
  const all = deals.data ?? [];
  const open = all.filter((d) => d.status === "open"), won = all.filter((d) => d.status === "won"), lost = all.filter((d) => d.status === "lost");
  const sum = (a: { value: unknown }[]) => a.reduce((s, d) => s + Number(d.value), 0);
  const decided = won.length + lost.length;
  const cycle = won.length ? Math.round(won.reduce((s, d) => s + (new Date(d.updated_at).getTime() - new Date(d.created_at).getTime()) / DAY, 0) / won.length) : null;

  const bySource = new Map<string, { value: number; n: number }>();
  for (const d of won) {
    const src = ((d.crm_contacts as unknown as { source: string | null } | null)?.source || "Unknown").trim() || "Unknown";
    const e = bySource.get(src) ?? { value: 0, n: 0 }; e.value += Number(d.value); e.n++; bySource.set(src, e);
  }
  const sources = [...bySource].sort((a, b) => b[1].value - a[1].value).slice(0, 8).map(([label, v]) => ({ label, value: v.value, hint: `${v.n} won` }));

  const weeks: { label: string; value: number }[] = [];
  const start = monday(new Date(Date.now() - 49 * DAY));
  for (let i = 0; i < 8; i++) {
    const a = new Date(start.getTime() + i * 7 * DAY), b = new Date(a.getTime() + 7 * DAY);
    weeks.push({ label: a.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" }), value: (leads.data ?? []).filter((c) => { const t = new Date(c.created_at).getTime(); return t >= a.getTime() && t < b.getTime(); }).length });
  }
  const multi = multiPipeline(stages.data ?? []);
  // Empty CRM-only stages are leftovers, so they are left off the chart.
  const byStage = (stages.data ?? []).map((s) => {
    const ds = open.filter((d) => d.stage_id === s.id);
    return { label: stageLabel(s, multi), value: sum(ds), hint: `${ds.length} deals`, keep: ds.length > 0 || !!s.ghl_pipeline_id };
  }).filter((s) => s.keep && s.hint !== "0 deals");
  // Most deals carry no dollar value, so every bar would be empty. Fall back to deal counts so the chart still says something.
  const stagesAllZero = byStage.length > 0 && byStage.every((s) => s.value === 0);
  const stageRows = stagesAllZero ? byStage.map((s) => ({ ...s, value: Number(s.hint.split(" ")[0]), hint: "" })) : byStage;
  const m = msgs.data ?? [];
  const inbound = m.filter((x) => x.direction === "inbound").length, outbound = m.length - inbound;

  return (
    <>
      <div className="head"><div><h1>Reports</h1><p>How {ctx.current!.name} is performing</p></div>
        <div className="row" role="tablist" aria-label="Period">{PERIODS.map((p) => <Link key={p} href={`/reports?days=${p}`} role="tab" aria-selected={days === p} className={`btn btn-sm ${days === p ? "btn-primary" : "btn-ghost"}`}>{p} days</Link>)}</div></div>
      <div className="grid kpis">
        <div className="card kpi"><div className="label">Open pipeline</div><div className="value">{money(sum(open))}</div><div className="hint">{open.length} open deals</div></div>
        <div className="card kpi"><div className="label">Won</div><div className="value">{money(sum(won))}</div><div className="hint">{won.length} deals · avg {won.length ? money(sum(won) / won.length) : "$0"}</div></div>
        <div className="card kpi"><div className="label">Win rate</div><div className="value">{decided ? Math.round((won.length / decided) * 100) : 0}%</div><div className="hint">{decided} decided deals</div></div>
        <div className="card kpi"><div className="label">Avg days to close</div><div className="value">{cycle ?? "n/a"}</div><div className="hint">created to won</div></div>
      </div>
      <div className="card" style={{ marginBottom: 14 }}>
        <h2>Outreach by ICP, last {days} days</h2>
        <div className="table-wrap"><table>
          <thead><tr><th>ICP</th><th>Leads</th><th>Messaged</th><th>Replied</th><th>Reply rate</th><th>Deals</th><th>Won</th></tr></thead>
          <tbody>{funnel.map((r) => <tr key={r.key}><td><strong>{r.label}</strong></td><td>{r.leads}</td><td>{r.contacted}</td><td>{r.replied}</td><td>{r.replyRate}%</td><td>{r.deals}</td><td>{r.won ? `${r.won} · ${money(r.wonValue)}` : "0"}</td></tr>)}</tbody>
        </table></div>
        <p className="muted small" style={{ marginBottom: 0 }}>Tag leads with <code>icp:agency</code> or <code>icp:smb</code> (the Lists import does it for you) to see which ICP answers and closes.</p>
      </div>
      <div className="grid two">
        <div className="card"><h2>Open pipeline by stage</h2>{byStage.length ? <Bars rows={stageRows} fmt={stagesAllZero ? (n) => `${n} deals` : money} /> : <div className="empty">No stages yet.</div>}</div>
        <div className="card"><h2>Revenue won by source</h2>{sources.length ? <Bars rows={sources} fmt={money} /> : <div className="empty"><strong>No won deals yet.</strong>Won deals show here grouped by where the contact came from.</div>}</div>
      </div>
      <div className="grid two">
        <div className="card"><h2>New contacts per week</h2><Bars rows={weeks} fmt={(n) => String(n)} /></div>
        <div className="card"><h2>Conversations, last {days} days</h2>
          <div className="list">
            <div className="list-item"><div className="body"><strong>{inbound}</strong><p>Received from contacts</p></div></div>
            <div className="list-item"><div className="body"><strong>{outbound}</strong><p>Sent by your team</p></div></div>
            <div className="list-item"><div className="body"><strong>{m.length ? Math.round((inbound / m.length) * 100) : 0}%</strong><p>Share that came from contacts</p></div></div>
          </div>
        </div>
      </div>
      {ctx.canWrite && (
        <div className="card"><h2>Recent campaigns</h2>
          {camps.data?.length ? (
            <div className="list">{camps.data.map((c, i) => (
              <div className="list-item" key={i}>
                <div className="body"><strong>{c.name}</strong><p>{c.channel === "sms" ? "Text" : "Email"} · {String(c.created_at).slice(0, 10)} · {c.status}</p></div>
                <span className="num small"><strong>{c.sent}</strong> sent{c.failed ? <span className="muted"> · {c.failed} failed</span> : null} of {c.total}</span>
              </div>))}
            </div>
          ) : <div className="empty"><strong>No campaigns yet.</strong>Send one from Studio → Writer.</div>}
        </div>
      )}
    </>
  );
}
