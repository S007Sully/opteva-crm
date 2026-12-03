"use client";
import { useState, useTransition } from "react";
import { setCustomValues, type FieldDef } from "@/lib/fields";

export function CustomFields({ contactId, defs, values, canWrite }: { contactId: string; defs: FieldDef[]; values: Record<string, string | number>; canWrite: boolean }) {
  const [vals, setVals] = useState<Record<string, string>>(() => Object.fromEntries(defs.map((d) => [d.key, values[d.key] == null ? "" : String(values[d.key])])));
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  if (!defs.length) return null;
  const save = () => start(async () => {
    setMsg(null);
    try { const r = await setCustomValues(contactId, vals); setMsg("error" in r ? { ok: false, text: r.error } : { ok: true, text: "Saved." }); }
    catch { setMsg({ ok: false, text: "Could not save. Try again." }); }
  });
  return (
    <div className="card">
      <h2>Custom fields</h2>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); save(); }}>
        {defs.map((d) => (
          <div className="field" key={d.key}>
            <label htmlFor={`cf_${d.key}`}>{d.label}</label>
            {d.type === "select"
              ? <select id={`cf_${d.key}`} className="select" disabled={!canWrite} value={vals[d.key]} onChange={(e) => setVals({ ...vals, [d.key]: e.target.value })}><option value="">Not set</option>{d.options.map((o) => <option key={o}>{o}</option>)}</select>
              : <input id={`cf_${d.key}`} className="input" disabled={!canWrite} type={d.type === "number" ? "number" : d.type === "date" ? "date" : "text"} step={d.type === "number" ? "any" : undefined} maxLength={500} value={vals[d.key]} onChange={(e) => setVals({ ...vals, [d.key]: e.target.value })} />}
          </div>
        ))}
        {canWrite && <div className="row"><button className="btn btn-primary btn-sm" disabled={pending}>{pending ? "Saving…" : "Save details"}</button>{msg && <span role="status" className={`small ${msg.ok ? "muted" : "err-text"}`}>{msg.text}</span>}</div>}
      </form>
    </div>
  );
}
