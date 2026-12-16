import { ago, getContext } from "@/lib/context";
import { ghl, ghlStatus } from "@/lib/ghl";
import { supabaseAdmin, supabaseServer } from "@/lib/supabase/server";
import { SyncPipeline } from "@/components/SyncPipeline";
import { multiPipeline, stageLabel } from "@/lib/pipeline";
import { Backfill } from "@/components/Backfill";
import { Rules, type RuleRow } from "@/components/Rules";
import { FieldDefs } from "@/components/FieldDefs";
import type { FieldDef } from "@/lib/fields";
import { SettingsTabs } from "@/components/SettingsTabs";
import { SyncActions } from "@/components/SyncActions";
import { lastHeartbeat } from "@/lib/heartbeat";
import { beatHealth, latest, objectHealth, overallSync, parseTab, type SyncRow } from "@/lib/settingsView";

// The import runs one page of GHL data per request; allow headroom for a slow page.
export const maxDuration = 60;

const label: Record<string, string> = {
  ready: "Connected", not_configured: "Server key missing", no_location: "No GHL location", no_token: "Not connected", expired: "Token expired",
};

const ready0 = (st: string) => st === "ready";

export default async function Settings({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const tab = parseTab((await searchParams).tab);
  const ctx = await getContext();
  if (!ctx.canWrite) return <div className="card empty"><strong>Settings are for the team.</strong>Ask your opteva contact if something needs changing.</div>;
  const loc = ctx.current!.id;
  const sb = await supabaseServer();
  const [status, stages, defs, rules] = await Promise.all([
    ghlStatus(loc),
    sb.from("crm_stages").select("id, name, ghl_stage_id, ghl_pipeline_id, pipeline_name").eq("location_id", loc).order("pipeline_position").order("position"),
    sb.from("crm_field_defs").select("id, key, label, type, options").eq("location_id", loc).order("position"),
    sb.from("crm_rules").select("id, trigger, stage_id, task_title, due_days, enabled").eq("location_id", loc).order("created_at"),
  ]);
  // integration_log is service-role only. ctx.current is already limited to locations this user can see.
  const log = status.state === "not_configured" ? [] : (await supabaseAdmin().from("integration_log")
    .select("id, method, endpoint, status_code, response_body, created_at").eq("location_id", loc).eq("provider", "gohighlevel")
    .order("created_at", { ascending: false }).limit(15)).data ?? [];
  // Read-only list of the GHL workflows. The API gives names and status only, never the steps.
  type Wf = { id: string; name: string; status?: string };
  const wf = ready0(status.state) ? await ghl<{ workflows?: Wf[] }>(loc, "GET", (g) => `/workflows/?locationId=${g}`) : null;
  const flows = wf?.ok ? [...(wf.data?.workflows ?? [])].sort((a, b) => Number(b.status === "published") - Number(a.status === "published") || a.name.localeCompare(b.name)) : [];
  const ghlLoc = (await supabaseAdmin().from("locations").select("ghl_location_id").eq("id", loc).maybeSingle()).data?.ghl_location_id;
  // Last sync per object: the newest row that came from GHL. Contacts and deals arrive by webhook, messages by webhook and the 10 minute catch-up.
  const newest = async (table: string, col: string, ghlCol: string) => {
    const q = (h: boolean) => supabaseAdmin().from(table).select(col, h ? { count: "exact", head: true } : undefined).eq("location_id", loc).not(ghlCol, "is", null);
    const [{ data }, { count }] = await Promise.all([q(false).order(col, { ascending: false }).limit(1), q(true)]);
    return { last: ((data as unknown as Record<string, string>[] | null)?.[0]?.[col]) ?? null, count: count ?? 0 };
  };
  const [c, d, m] = tab === "integrations" && status.state !== "not_configured"
    ? await Promise.all([newest("crm_contacts", "updated_at", "ghl_contact_id"), newest("crm_deals", "updated_at", "ghl_opportunity_id"), newest("crm_activities", "created_at", "ghl_message_id")])
    : [{ last: null, count: 0 }, { last: null, count: 0 }, { last: null, count: 0 }];
  const syncRows: SyncRow[] = [
    { key: "contacts", label: "Contacts", ...c }, { key: "deals", label: "Opportunities", ...d }, { key: "messages", label: "Conversations", ...m },
  ].map((r) => ({ ...r, health: objectHealth(r.last) }));
  const beat = beatHealth(status.state === "not_configured" ? null : await lastHeartbeat(loc));
  const overall = overallSync(status.state === "ready", syncRows);
  const lastSync = latest(...syncRows.map((r) => r.last));
  const lastPush = log[0]?.created_at ?? null;
  const rows = stages.data ?? [];
  const unmapped = rows.filter((s) => !s.ghl_stage_id).length;
  // Stages grouped by pipeline, in the order GHL lists them. CRM-only stages come last.
  const groups = [...rows.reduce((m, s) => {
    const k = s.ghl_stage_id ? s.pipeline_name ?? "Pipeline" : "CRM only";
    return m.set(k, [...(m.get(k) ?? []), s]);
  }, new Map<string, typeof rows>())];
  const multi = multiPipeline(rows);
  const ready = status.state === "ready";

  return (
    <>
      <div className="head"><div><h1>Settings</h1><p>Manage your connections and workspace for {ctx.current!.name}</p></div></div>
      <SettingsTabs tab={tab} />

      {tab === "integrations" && (
        <div className="sgrid">
          <div className="card">
            <h2><span>GoHighLevel connection</span><span className={`pill ${ready ? "customer" : "overdue"}`}>{label[status.state]}</span></h2>
            <p className="muted" style={{ margin: "0 0 10px" }}>{ctx.current!.name}{ghlLoc ? ` · Location ID ending ${ghlLoc.slice(-4)}` : ""}</p>
            <div className="kv"><span>Last sync</span><strong>{ago(lastSync)}</strong></div>
            <div className="kv"><span>Last push to GHL</span><strong>{ago(lastPush)}</strong></div>
            <div className="kv"><span>Background sync</span><strong className={`tone-${beat.state === "ok" ? "ok" : beat.state === "never" ? "warn" : "bad"}`}>{beat.text}</strong></div>
            <div className="kv"><span>Sync status</span><strong className={`tone-${overall.tone}`}>{overall.text}</strong></div>
            {!ready && <p className="muted small" style={{ margin: "8px 0 0" }}>{status.detail}</p>}
            <SyncActions ready={ready} />
          </div>

          <div className="card">
            <h2><span>Sync activity</span><span className="pill">Every 10 min</span></h2>
            {syncRows.map((r) => (
              <div className="taskrow" key={r.key}>
                <span className={`signal sig-${r.health}`} aria-hidden />
                <span><strong>{r.label}</strong><span className="muted small"> · {r.count.toLocaleString("en-US")} from GHL</span></span>
                <span className="small muted">{r.health === "never" ? "Not yet" : `${r.health === "stale" ? "Quiet · " : ""}${ago(r.last)}`}</span>
              </div>
            ))}
            <p className="muted small" style={{ margin: "10px 0 0" }}>Last activity per object. Contacts and deals arrive from GHL workflows as they change; conversations are also caught up every 10 minutes.</p>
          </div>

          <div className="card">
            <h2><span>Pipeline stages</span><span className={`pill ${unmapped ? "today" : "customer"}`}>{unmapped ? `${unmapped} not linked` : "All linked"}</span></h2>
            <p className="muted" style={{ margin: "0 0 12px" }}>Every GHL pipeline is synced. A stage must be linked to a GHL stage before deals in it sync both ways.</p>
            {groups.map(([name, list]) => (
              <div key={name} style={{ marginBottom: 12 }}>
                {groups.length > 1 && <h3 className="small muted" style={{ margin: "0 0 6px", textTransform: "uppercase", letterSpacing: ".04em" }}>{name}</h3>}
                <div className="list">
                  {list.map((s) => (
                    <div className="list-item" key={s.id}>
                      <div className="body"><strong>{s.name}</strong></div>
                      <span className={`pill ${s.ghl_stage_id ? "customer" : "lead"}`}>{s.ghl_stage_id ? "Linked" : "CRM only"}</span>
                    </div>
                  ))}
                </div>
              </div>
            ))}
            <SyncPipeline disabled={!ready} />
          </div>

          <div className="card">
            <h2>Import existing GHL data</h2>
            <p className="muted" style={{ margin: "0 0 12px" }}>Brings in every contact, the deals in every pipeline, and the 500 most recent conversations. Safe to run more than once: nothing is duplicated.</p>
            <Backfill disabled={!ready} />
          </div>

          <div className="card" style={{ gridColumn: "1 / -1" }}>
            <h2>Recent pushes to GHL</h2>
            {log.length ? (
              <div className="table-wrap">
                <table>
                  <thead><tr><th>When</th><th>Action</th><th>Result</th></tr></thead>
                  <tbody>
                    {log.map((l) => {
                      const ok = !!l.status_code && l.status_code < 300;
                      const err = (l.response_body as { error?: string } | null)?.error;
                      return (
                        <tr key={l.id}>
                          <td className="small muted">{ago(l.created_at)}</td>
                          <td className="small">{l.method} {l.endpoint}</td>
                          <td><span className={`pill ${ok ? "customer" : "overdue"}`}>{ok ? "Sent" : "Failed"}</span>{err && <span className="small muted" style={{ marginLeft: 8 }}>{err}</span>}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : <div className="empty"><strong>Nothing pushed yet.</strong>Each change sent to GHL is listed here with its result.</div>}
          </div>
        </div>
      )}

      {tab === "automations" && (
        <>
          <div className="card">
            <h2>Workflow rules</h2>
            <p className="muted" style={{ margin: "0 0 12px" }}>Automatic follow-up tasks. When something happens, a task is created for you. Rules never send messages. They run when a contact is added or a deal is moved here in the CRM.</p>
            <Rules rules={(rules.data ?? []) as RuleRow[]} stages={rows.map((s) => ({ id: s.id, name: stageLabel(s, multi) }))} />
          </div>
          <div className="card">
            <h2><span>GHL automations</span>{wf?.ok && <span className="pill customer">{flows.filter((f) => f.status === "published").length} running</span>}</h2>
            <p className="muted" style={{ margin: "0 0 12px" }}>These keep running in GHL. They are listed here so you can see everything in one place. Open one to change it.</p>
            {!wf ? <div className="empty"><strong>GHL is not connected.</strong>Connect it to see your automations.</div>
              : !wf.ok ? <div className="empty"><strong>Could not read your automations.</strong>{wf.reason}. The GHL connection may not allow reading workflows. Nothing is broken.</div>
              : flows.length ? (
                <div className="list">
                  {flows.map((f) => (
                    <div className="list-item" key={f.id}>
                      <div className="body"><strong>{f.name}</strong></div>
                      <span className={`pill ${f.status === "published" ? "customer" : "lead"}`}>{f.status === "published" ? "Running" : "Draft"}</span>
                      {ghlLoc && <a className="small" href={`https://app.gohighlevel.com/v2/location/${ghlLoc}/automation/workflows/${f.id}`} target="_blank" rel="noreferrer" style={{ marginLeft: 8 }}>Open</a>}
                    </div>
                  ))}
                </div>
              ) : <div className="empty"><strong>No automations found.</strong>Workflows you build in GHL will show here.</div>}
          </div>
        </>
      )}

      {tab === "fields" && (
        <div className="card">
          <h2>Custom fields</h2>
          <p className="muted" style={{ margin: "0 0 12px" }}>Track anything on a contact (offer, MRR, renewal date). They show on each contact page, in CSV exports, and the AI can see them. Kept in the CRM, not sent to GHL.</p>
          <FieldDefs defs={(defs.data ?? []) as FieldDef[]} />
        </div>
      )}

      {tab === "team" && (
        <div className="card">
          <h2><span>Locations you can see</span><span className="pill">{ctx.locations.length}</span></h2>
          <p className="muted" style={{ margin: "0 0 12px" }}>Switch business from the picker in the sidebar. Access is set per business, so someone only sees the locations they have been added to.</p>
          <div className="list">
            {ctx.locations.map((l) => (
              <div className="list-item" key={l.id}>
                <div className="body"><strong>{l.name}</strong></div>
                {l.id === ctx.current!.id && <span className="pill customer">Current</span>}
              </div>
            ))}
          </div>
          <p className="muted small" style={{ margin: "12px 0 0" }}>Signed in as {ctx.email}. Adding teammates and changing roles is not available here yet.</p>
        </div>
      )}
    </>
  );
}
