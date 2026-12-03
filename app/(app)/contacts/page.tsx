import Link from "next/link";
import { ago, fullName, getContext } from "@/lib/context";
import { supabaseServer } from "@/lib/supabase/server";
import { createContact } from "@/lib/actions";

const initials = (n: string) => n.split(" ").map((p) => p[0]).slice(0, 2).join("").toUpperCase();

export default async function Contacts({ searchParams }: { searchParams: Promise<{ q?: string; status?: string; new?: string }> }) {
  const sp = await searchParams;
  const ctx = await getContext();
  const sb = await supabaseServer();
  let q = sb.from("crm_contacts").select("id, first_name, last_name, email, phone, company, source, tags, status, last_activity_at")
    .eq("location_id", ctx.current!.id).order("last_activity_at", { ascending: false, nullsFirst: false }).limit(200);
  if (sp.status) q = q.eq("status", sp.status);
  if (sp.q) {
    const s = sp.q.replace(/[%,()]/g, " ").trim();
    if (s) q = q.or(`first_name.ilike.%${s}%,last_name.ilike.%${s}%,email.ilike.%${s}%,company.ilike.%${s}%,phone.ilike.%${s}%`);
  }
  const { data } = await q;
  const rows = data ?? [];

  return (
    <>
      <div className="head">
        <div><h1>Contacts</h1><p>{rows.length} {rows.length === 1 ? "person" : "people"}{sp.q ? ` matching “${sp.q}”` : ""}</p></div>
        <div className="row">
        {ctx.canWrite && <a href="/api/contacts/export" className="btn btn-ghost" download>Export CSV</a>}
        {ctx.canWrite && <Link href={sp.new ? "/contacts" : "/contacts?new=1"} className="btn btn-primary">{sp.new ? "Close" : "Add contact"}</Link>}
        </div>
      </div>

      {sp.new && ctx.canWrite && (
        <form action={createContact} className="card">
          <h2>New contact</h2>
          <div className="form-grid">
            <div className="field"><label htmlFor="first_name">First name</label><input id="first_name" name="first_name" className="input" required /></div>
            <div className="field"><label htmlFor="last_name">Last name</label><input id="last_name" name="last_name" className="input" /></div>
            <div className="field"><label htmlFor="c_email">Email</label><input id="c_email" name="email" type="email" className="input" /></div>
            <div className="field"><label htmlFor="phone">Phone</label><input id="phone" name="phone" className="input" /></div>
            <div className="field"><label htmlFor="company">Company</label><input id="company" name="company" className="input" /></div>
            <div className="field"><label htmlFor="source">Source</label><input id="source" name="source" className="input" placeholder="Referral, Website, Instagram…" /></div>
            <div className="field" style={{ gridColumn: "1 / -1" }}><label htmlFor="tags">Tags</label><input id="tags" name="tags" className="input" placeholder="Comma separated" /></div>
          </div>
          <div className="row" style={{ marginTop: 14 }}><button className="btn btn-primary">Save contact</button></div>
        </form>
      )}

      <div className="card">
        <form className="row" style={{ marginBottom: 14 }}>
          <input name="q" defaultValue={sp.q} className="input" placeholder="Search name, email, company or phone" aria-label="Search contacts" style={{ flex: 1, minWidth: 200 }} />
          <select name="status" defaultValue={sp.status ?? ""} className="select" aria-label="Status" style={{ width: 150 }}>
            <option value="">All statuses</option><option value="lead">Lead</option><option value="active">Active</option><option value="customer">Customer</option><option value="lost">Lost</option>
          </select>
          <button className="btn btn-ghost">Filter</button>
        </form>
        {rows.length ? (
          <div className="table-wrap">
            <table>
              <thead><tr><th>Name</th><th>Contact</th><th>Source</th><th>Tags</th><th>Status</th><th>Last activity</th></tr></thead>
              <tbody>
                {rows.map((c) => {
                  const name = fullName(c);
                  return (
                    <tr key={c.id}>
                      <td><Link href={`/contacts/${c.id}`} className="person"><span className="avatar">{initials(name)}</span><span>{name}{c.company && <span className="muted small" style={{ display: "block", fontWeight: 400 }}>{c.company}</span>}</span></Link></td>
                      <td className="small">{c.email}<span className="muted" style={{ display: "block" }}>{c.phone}</span></td>
                      <td className="small muted">{c.source}</td>
                      <td>{(c.tags ?? []).slice(0, 3).map((t: string) => <span className="tag" key={t}>{t}</span>)}</td>
                      <td><span className={`pill ${c.status}`}>{c.status}</span></td>
                      <td className="small muted">{ago(c.last_activity_at)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : <div className="empty"><strong>No contacts yet.</strong>Add one here, or connect GHL and they’ll sync in automatically.</div>}
      </div>
    </>
  );
}
