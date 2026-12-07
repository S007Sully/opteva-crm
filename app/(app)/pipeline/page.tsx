import Link from "next/link";
import { fullName, getContext, money } from "@/lib/context";
import { supabaseServer } from "@/lib/supabase/server";
import { createDeal } from "@/lib/actions";
import { Board, type Deal } from "@/components/Board";

export default async function Pipeline({ searchParams }: { searchParams: Promise<{ new?: string; p?: string }> }) {
  const sp = await searchParams;
  const ctx = await getContext();
  const loc = ctx.current!.id;
  const sb = await supabaseServer();
  const [stages, deals, contacts] = await Promise.all([
    sb.from("crm_stages").select("id, name, color, ghl_pipeline_id, pipeline_name").eq("location_id", loc).order("pipeline_position").order("position"),
    sb.from("crm_deals").select("id, title, value, stage_id, status, crm_contacts(id, first_name, last_name, email)").eq("location_id", loc).neq("status", "lost").order("created_at", { ascending: false }),
    sp.new ? sb.from("crm_contacts").select("id, first_name, last_name, email").eq("location_id", loc).order("first_name").limit(500) : Promise.resolve({ data: [] as { id: string; first_name: string | null; last_name: string | null; email: string | null }[] }),
  ]);
  const allStages = stages.data ?? [];
  const allDeals = deals.data ?? [];
  // One tab per GHL pipeline, in GHL's order. CRM-only stages get their own tab, but only if a deal sits in one.
  const tabsMap = new Map<string, string>();
  for (const st of allStages) if (st.ghl_pipeline_id && !tabsMap.has(st.ghl_pipeline_id)) tabsMap.set(st.ghl_pipeline_id, st.pipeline_name ?? "Pipeline");
  const crmOnly = allStages.filter((st) => !st.ghl_pipeline_id);
  if (crmOnly.some((st) => allDeals.some((d) => d.stage_id === st.id))) tabsMap.set("crm", "CRM only");
  const tabs = [...tabsMap];
  // Before the first sync nothing is linked, so show every stage on one board, as before.
  const active = tabs.length ? (tabsMap.has(sp.p ?? "") ? sp.p! : tabs[0][0]) : null;
  const boardStages = active === null ? allStages : allStages.filter((st) => (active === "crm" ? !st.ghl_pipeline_id : st.ghl_pipeline_id === active));
  const ids = new Set(boardStages.map((st) => st.id));
  const noStage = allDeals.filter((d) => !d.stage_id).length;
  const list: Deal[] = allDeals.filter((d) => d.stage_id && ids.has(d.stage_id)).map((d) => {
    const c = d.crm_contacts as unknown as { id: string; first_name: string | null; last_name: string | null; email: string | null } | null;
    return { id: d.id, title: d.title, value: Number(d.value), stage_id: d.stage_id, contact: c ? { id: c.id, name: fullName(c) } : null };
  });
  const total = list.reduce((a, d) => a + d.value, 0);

  return (
    <>
      <div className="head">
        <div><h1>Pipeline</h1><p>{list.length} deals · {money(total)}{ctx.canWrite ? " · drag a card to move it" : ""}</p></div>
        {ctx.canWrite && <Link href={`/pipeline?${active ? `p=${active}&` : ""}${sp.new ? "" : "new=1"}`} className="btn btn-primary">{sp.new ? "Close" : "New deal"}</Link>}
      </div>
      {tabs.length > 1 && (
        <div className="row" style={{ marginBottom: 12, flexWrap: "wrap" }} role="tablist" aria-label="Pipelines">
          {tabs.map(([id, name]) => {
            const n = allDeals.filter((d) => d.stage_id && allStages.find((st) => st.id === d.stage_id && (id === "crm" ? !st.ghl_pipeline_id : st.ghl_pipeline_id === id))).length;
            return <Link key={id} href={`/pipeline?p=${id}`} role="tab" aria-selected={active === id} className={`btn btn-sm ${active === id ? "btn-primary" : "btn-ghost"}`}>{name} {n}</Link>;
          })}
        </div>
      )}
      {noStage > 0 && <p className="muted small" style={{ margin: "0 0 12px" }}>{noStage === 1 ? "1 deal is" : `${noStage} deals are`} in a stage the CRM doesn’t know yet. In Settings, run Sync stages from GHL, then Import existing GHL data.</p>}
      {sp.new && ctx.canWrite && (
        <form action={createDeal} className="card">
          <h2>New deal</h2>
          <div className="form-grid">
            <div className="field"><label htmlFor="title">Deal name</label><input id="title" name="title" className="input" required /></div>
            <div className="field"><label htmlFor="value">Value (USD)</label><input id="value" name="value" type="number" min="0" step="1" className="input" /></div>
            <div className="field"><label htmlFor="contact_id">Contact</label><select id="contact_id" name="contact_id" className="select"><option value="">None</option>{(contacts.data ?? []).map((c) => <option key={c.id} value={c.id}>{fullName(c)}</option>)}</select></div>
            <div className="field"><label htmlFor="stage_id">Stage</label><select id="stage_id" name="stage_id" className="select">{boardStages.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></div>
          </div>
          <div className="row" style={{ marginTop: 14 }}><button className="btn btn-primary">Create deal</button></div>
        </form>
      )}
      <Board key={active ?? "all"} stages={boardStages} deals={list} canWrite={ctx.canWrite} />
    </>
  );
}
