import { getContext, money } from "@/lib/context";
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

export default async function Reports() {
  const ctx = await getContext();
  const loc = ctx.current!.id;
  const sb = await supabaseServer();
  const since = new Date(Date.now() - 56 * DAY).toISOString();
  const month = new Date(Date.now() - 30 * DAY).toISOString();
  const [stages, deals, leads, msgs, camps] = await Promise.all([
    sb.from("crm_stages").select("id, name, position, ghl_pipeline_id, pipeline_name").eq("location_id", loc).order("pipeline_position").order("position"),
    sb.from("crm_deals").select("value, status, stage_id, created_at, updated_at, crm_contacts(source)").eq("location_id", loc).limit(5000),
    sb.from("crm_contacts").select("created_at").eq("location_id", loc).gte("created_at", since).limit(5000),
    sb.from("crm_activities").select("direction, kind").eq("location_id", loc).in("kind", ["sms", "email"]).gte("created_at", month).limit(10000),
    ctx.canWrite ? sb.from("crm_campaigns").select("name, channel, status, total, sent, failed, created_at").eq("location_id", loc).order("created_at", { ascending: false }).limit(8) : Promise.resolve({ data: [] }),
  ]);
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
  }).filter((s) => s.keep);
  const m = msgs.data ?? [];
  const inbound = m.filter((x) => x.direction === "inbound").length, outbound = m.length - inbound;

  return (
    <>
      <div className="head"><div><h1>Reports</h1><p>How {ctx.current!.name} is performing</p></div></div>
      <div className="grid kpis">
        <div className="card kpi"><div className="label">Open pipeline</div><div className="value">{money(sum(open))}</div><div className="hint">{open.length} open deals</div></div>
        <div className="card kpi"><div className="label">Won</div><div className="value">{money(sum(won))}</div><div className="hint">{won.length} deals · avg {won.length ? money(sum(won) / won.length) : "$0"}</div></div>
        <div className="card kpi"><div className="label">Win rate</div><div className="value">{decided ? Math.round((won.length / decided) * 100) : 0}%</div><div className="hint">{decided} decided deals</div></div>
        <div className="card kpi"><div className="label">Avg days to close</div><div className="value">{cycle ?? "n/a"}</div><div className="hint">created to won</div></div>
      </div>
      <div className="grid two">
        <div className="card"><h2>Open pipeline by stage</h2>{byStage.length ? <Bars rows={byStage} fmt={money} /> : <div className="empty">No stages yet.</div>}</div>
        <div className="card"><h2>Revenue won by source</h2>{sources.length ? <Bars rows={sources} fmt={money} /> : <div className="empty"><strong>No won deals yet.</strong>Won deals show here grouped by where the contact came from.</div>}</div>
      </div>
      <div className="grid two">
        <div className="card"><h2>New contacts per week</h2><Bars rows={weeks} fmt={(n) => String(n)} /></div>
        <div className="card"><h2>Conversations, last 30 days</h2>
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
