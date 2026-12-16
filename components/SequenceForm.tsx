"use client";
import { useActionState } from "react";
import { createSequence, enrollTag, type SeqState } from "@/lib/sequences";

export function NewSequence() {
  const [state, action, pending] = useActionState<SeqState, FormData>(createSequence, null);
  return (
    <form action={action} className="card" style={{ marginBottom: 14 }}>
      <h2>New sequence</h2>
      <p className="muted small" style={{ marginTop: 0 }}>Each step is a text or email sent N days after someone is enrolled. It stops by itself when they reply or opt out. Leave unused steps blank. Use {"{{first_name}}"} to greet by name.</p>
      {state?.error && <div className="notice err" role="alert">{state.error}</div>}
      {state?.ok && <div className="notice" role="status">{state.ok}</div>}
      <div className="field"><label htmlFor="sq_name">Name</label><input id="sq_name" name="name" className="input" placeholder="Agency intro, 4 touches" required /></div>
      {[0, 1, 2, 3].map((i) => (
        <div key={i} className="row" style={{ alignItems: "flex-start", flexWrap: "wrap", marginTop: 10 }}>
          <div className="field" style={{ width: 80 }}><label htmlFor={`d${i}`}>Day</label><input id={`d${i}`} name={`day${i}`} type="number" min={0} max={90} defaultValue={[0, 2, 5, 10][i]} className="input" /></div>
          <div className="field" style={{ width: 110 }}><label htmlFor={`c${i}`}>Step {i + 1}</label><select id={`c${i}`} name={`channel${i}`} className="select" defaultValue={i === 0 ? "email" : "sms"}><option value="email">Email</option><option value="sms">Text</option></select></div>
          <div className="field" style={{ flex: 1, minWidth: 220 }}><label htmlFor={`s${i}`}>Subject (email)</label><input id={`s${i}`} name={`subject${i}`} className="input" /></div>
          <div className="field" style={{ flex: "1 1 100%" }}><textarea name={`body${i}`} aria-label={`Step ${i + 1} message`} className="textarea" style={{ minHeight: 60 }} placeholder={i === 0 ? "Hi {{first_name}}, …" : "Leave blank to skip this step"} /></div>
        </div>
      ))}
      <div className="row" style={{ marginTop: 12 }}><button className="btn btn-primary" disabled={pending}>{pending ? "Saving…" : "Save sequence"}</button></div>
    </form>
  );
}

export function EnrollForm({ sequences, tags }: { sequences: { id: string; name: string }[]; tags: string[] }) {
  const [state, action, pending] = useActionState<SeqState, FormData>(enrollTag, null);
  return (
    <form action={action} className="card" style={{ marginBottom: 14 }}>
      <h2>Enroll a list</h2>
      {state?.error && <div className="notice err" role="alert">{state.error}</div>}
      {state?.ok && <div className="notice" role="status">{state.ok}</div>}
      <div className="row" style={{ flexWrap: "wrap" }}>
        <select name="sequence" className="select" aria-label="Sequence" style={{ minWidth: 200 }}>{sequences.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
        <select name="tag" className="select" aria-label="Who" style={{ minWidth: 200 }}>{tags.map((t) => <option key={t} value={t}>{t.startsWith("icp:") ? `ICP: ${t.slice(4)}` : t.startsWith("list:") ? `List: ${t.slice(5)}` : t}</option>)}</select>
        <button className="btn btn-primary" disabled={pending || !sequences.length || !tags.length} onClick={(e) => { if (!window.confirm("Enroll everyone with this tag? The first step sends within a minute.")) e.preventDefault(); }}>{pending ? "Enrolling…" : "Enroll"}</button>
      </div>
    </form>
  );
}
