import { getContext } from "@/lib/context";
import { supabaseServer } from "@/lib/supabase/server";
import { NewSequence, EnrollForm } from "@/components/SequenceForm";
import { setSequenceEnabled, stopEnrollments } from "@/lib/sequences";
import type { Step } from "@/lib/sequenceRules";

export default async function Sequences() {
  const ctx = await getContext();
  if (!ctx.canWrite) return <div className="card empty"><strong>Sequences are for the team.</strong></div>;
  const sb = await supabaseServer();
  const loc = ctx.current!.id;
  const [seqs, enr, tagRows] = await Promise.all([
    sb.from("crm_sequences").select("id, name, steps, enabled").eq("location_id", loc).order("created_at", { ascending: false }),
    sb.from("crm_sequence_enrollments").select("sequence_id, status").eq("location_id", loc).limit(5000),
    sb.from("crm_contacts").select("tags").eq("location_id", loc).limit(5000),
  ]);
  const missing = !!seqs.error;
  const rows = seqs.data ?? [];
  const count = (id: string, st: string) => (enr.data ?? []).filter((e) => e.sequence_id === id && e.status === st).length;
  const tagCounts = new Map<string, number>();
  for (const r of tagRows.data ?? []) for (const t of (r.tags ?? []) as string[]) tagCounts.set(t, (tagCounts.get(t) ?? 0) + 1);
  const tags = [...tagCounts.keys()].sort((a, b) => Number(b.startsWith("icp:")) - Number(a.startsWith("icp:")) || a.localeCompare(b));

  return (
    <>
      <div className="head"><div><h1>Sequences</h1><p>Automatic follow-ups that stop when someone replies</p></div></div>
      {missing && <div className="banner" style={{ marginBottom: 14 }}><span><strong>Sequences are not switched on yet.</strong> The database setup is pending approval.</span></div>}
      {!missing && <NewSequence />}
      {!missing && rows.length > 0 && <EnrollForm sequences={rows.filter((r) => r.enabled).map((r) => ({ id: r.id, name: r.name }))} tags={tags} />}
      {rows.map((s) => {
        const steps = (s.steps ?? []) as Step[];
        return (
          <div className="card" key={s.id} style={{ marginBottom: 12 }}>
            <div className="row" style={{ justifyContent: "space-between", flexWrap: "wrap" }}>
              <div><strong>{s.name}</strong> <span className={`pill ${s.enabled ? "customer" : "lead"}`}>{s.enabled ? "On" : "Paused"}</span>
                <div className="small muted">{count(s.id, "active")} active · {count(s.id, "done")} finished · {count(s.id, "replied")} replied · {count(s.id, "stopped")} stopped</div></div>
              <div className="row">
                <form action={setSequenceEnabled.bind(null, s.id, !s.enabled)}><button className="btn btn-ghost btn-sm">{s.enabled ? "Pause" : "Turn on"}</button></form>
                <form action={stopEnrollments.bind(null, s.id)}><button className="btn btn-ghost btn-sm">Stop everyone</button></form>
              </div>
            </div>
            <ol className="small" style={{ margin: "10px 0 0", paddingLeft: 18 }}>
              {steps.map((st, i) => <li key={i}>Day {st.day}, {st.channel === "email" ? `email “${st.subject}”` : "text"}: <span className="muted">{st.body.slice(0, 90)}{st.body.length > 90 ? "…" : ""}</span></li>)}
            </ol>
          </div>
        );
      })}
      {!missing && !rows.length && <div className="card empty"><strong>No sequences yet.</strong>Create one above, then enroll an ICP or a list.</div>}
    </>
  );
}
