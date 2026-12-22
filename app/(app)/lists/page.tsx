import { fetchAll } from "@/lib/fetchAll";
import Link from "next/link";
import { SavedViews } from "@/components/SavedViews";
import { ago, fullName, getContext } from "@/lib/context";
import { supabaseServer } from "@/lib/supabase/server";
import { ImportLeads } from "@/components/ImportLeads";
import { ICP_TAGS, icpOf, listsOf, listTag } from "@/lib/leadImport";

// Imports run as a server action on this page: up to 300 leads, one GHL call each.
export const maxDuration = 60;

const TABS = [["all", "All leads"], ["agency", "Agencies"], ["smb", "SMBs"], ["none", "Untagged"]] as const;

export default async function Lists({ searchParams }: { searchParams: Promise<{ icp?: string; list?: string; new?: string }> }) {
  const sp = await searchParams;
  const ctx = await getContext();
  const sb = await supabaseServer();
  const loc = ctx.current!.id;
  const tagRows = await fetchAll(() => sb.from("crm_contacts").select("tags").eq("location_id", loc).order("id"));
  const counts = { all: tagRows?.length ?? 0, agency: 0, smb: 0, none: 0 };
  const lists = new Map<string, number>();
  for (const r of tagRows ?? []) {
    const i = icpOf(r.tags); counts[i ?? "none"]++;
    for (const l of listsOf(r.tags)) lists.set(l, (lists.get(l) ?? 0) + 1);
  }
  const icp = TABS.some(([k]) => k === sp.icp) ? sp.icp! : "all";
  const list = sp.list && lists.has(sp.list) ? sp.list : "";
  let q = sb.from("crm_contacts").select("id, first_name, last_name, email, phone, company, tags, status, last_activity_at, created_at").eq("location_id", loc).order("created_at", { ascending: false }).limit(200);
  if (icp === "agency" || icp === "smb") q = q.contains("tags", [ICP_TAGS[icp]]);
  if (icp === "none") q = q.not("tags", "cs", `{"${ICP_TAGS.agency}"}`).not("tags", "cs", `{"${ICP_TAGS.smb}"}`);
  if (list) q = q.contains("tags", [listTag(list)]);
  const { data } = await q;
  const rows = data ?? [];
  const href = (o: { icp?: string; list?: string }) => { const p = new URLSearchParams(); const i = o.icp ?? icp; const l = o.list ?? list; if (i !== "all") p.set("icp", i); if (l) p.set("list", l); const s = p.toString(); return `/lists${s ? `?${s}` : ""}`; };

  return (
    <>
      <div className="head">
        <div><h1>Lead lists</h1><p>{counts.agency} agencies · {counts.smb} SMBs · {counts.none} untagged</p></div>
        {ctx.canWrite && <Link href={sp.new ? href({}) : `${href({})}${href({}).includes("?") ? "&" : "?"}new=1`} className="btn btn-primary">{sp.new ? "Close" : "Import leads"}</Link>}
      </div>
      {sp.new && ctx.canWrite && <ImportLeads />}
      <SavedViews path="/lists" />
      <div className="row" style={{ marginBottom: 12, flexWrap: "wrap" }} role="tablist" aria-label="ICP">
        {TABS.map(([k, label]) => <Link key={k} href={href({ icp: k })} role="tab" aria-selected={icp === k} className={`btn btn-sm ${icp === k ? "btn-primary" : "btn-ghost"}`}>{label} {counts[k]}</Link>)}
      </div>
      {lists.size > 0 && (
        <div className="row" style={{ marginBottom: 12, flexWrap: "wrap" }} aria-label="Lists">
          <Link href={href({ list: "" })} className={`tag ${!list ? "on" : ""}`}>Every list</Link>
          {[...lists.entries()].sort((a, b) => b[1] - a[1]).map(([l, n]) => <Link key={l} href={href({ list: l })} className={`tag ${list === l ? "on" : ""}`}>{l} · {n}</Link>)}
        </div>
      )}
      <div className="card">
        {rows.length ? (
          <div className="table-wrap"><table>
            <thead><tr><th>Name</th><th>Contact</th><th>ICP</th><th>Lists</th><th>Status</th><th>Added</th></tr></thead>
            <tbody>{rows.map((c) => {
              const i = icpOf(c.tags);
              return (
                <tr key={c.id}>
                  <td><Link href={`/contacts/${c.id}`}>{fullName(c)}</Link>{c.company && <span className="muted small" style={{ display: "block" }}>{c.company}</span>}</td>
                  <td className="small">{c.email}<span className="muted" style={{ display: "block" }}>{c.phone}</span></td>
                  <td>{i ? <span className={`pill ${i === "agency" ? "active" : "lead"}`}>{i === "agency" ? "Agency" : "SMB"}</span> : <span className="muted small">None</span>}</td>
                  <td>{listsOf(c.tags).slice(0, 2).map((l) => <span className="tag" key={l}>{l}</span>)}</td>
                  <td><span className={`pill ${c.status}`}>{c.status}</span></td>
                  <td className="small muted">{ago(c.created_at)}</td>
                </tr>
              );
            })}</tbody>
          </table></div>
        ) : <div className="empty"><strong>No leads here yet.</strong>{ctx.canWrite ? "Import a CSV from Apollo to start your first list." : "Nothing matches this view."}</div>}
      </div>
    </>
  );
}
