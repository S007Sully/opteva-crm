import Link from "next/link";
import { fullName, getContext, money } from "@/lib/context";
import { supabaseServer } from "@/lib/supabase/server";
import { createDeal } from "@/lib/actions";
import { Board, type Deal } from "@/components/Board";

export default async function Pipeline({ searchParams }: { searchParams: Promise<{ new?: string }> }) {
  const sp = await searchParams;
  const ctx = await getContext();
  const loc = ctx.current!.id;
  const sb = await supabaseServer();
  const [stages, deals, contacts] = await Promise.all([
    sb.from("crm_stages").select("id, name, color").eq("location_id", loc).order("position"),
    sb.from("crm_deals").select("id, title, value, stage_id, status, crm_contacts(id, first_name, last_name, email)").eq("location_id", loc).neq("status", "lost").order("created_at", { ascending: false }),
    sp.new ? sb.from("crm_contacts").select("id, first_name, last_name, email").eq("location_id", loc).order("first_name").limit(500) : Promise.resolve({ data: [] as { id: string; first_name: string | null; last_name: string | null; email: string | null }[] }),
  ]);
  const list: Deal[] = (deals.data ?? []).map((d) => {
    const c = d.crm_contacts as unknown as { id: string; first_name: string | null; last_name: string | null; email: string | null } | null;
    return { id: d.id, title: d.title, value: Number(d.value), stage_id: d.stage_id, contact: c ? { id: c.id, name: fullName(c) } : null };
  });
  const total = list.reduce((a, d) => a + d.value, 0);

  return (
    <>
      <div className="head">
        <div><h1>Pipeline</h1><p>{list.length} deals · {money(total)}{ctx.canWrite ? " · drag a card to move it" : ""}</p></div>
        {ctx.canWrite && <Link href={sp.new ? "/pipeline" : "/pipeline?new=1"} className="btn btn-primary">{sp.new ? "Close" : "New deal"}</Link>}
      </div>
      {sp.new && ctx.canWrite && (
        <form action={createDeal} className="card">
          <h2>New deal</h2>
          <div className="form-grid">
            <div className="field"><label htmlFor="title">Deal name</label><input id="title" name="title" className="input" required /></div>
            <div className="field"><label htmlFor="value">Value (USD)</label><input id="value" name="value" type="number" min="0" step="1" className="input" /></div>
            <div className="field"><label htmlFor="contact_id">Contact</label><select id="contact_id" name="contact_id" className="select"><option value="">None</option>{(contacts.data ?? []).map((c) => <option key={c.id} value={c.id}>{fullName(c)}</option>)}</select></div>
            <div className="field"><label htmlFor="stage_id">Stage</label><select id="stage_id" name="stage_id" className="select">{(stages.data ?? []).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></div>
          </div>
          <div className="row" style={{ marginTop: 14 }}><button className="btn btn-primary">Create deal</button></div>
        </form>
      )}
      <Board stages={stages.data ?? []} deals={list} canWrite={ctx.canWrite} />
    </>
  );
}
