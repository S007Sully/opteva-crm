"use client";
import { useActionState, useState } from "react";
import { useRouter } from "next/navigation";
import { addFieldDef, deleteFieldDef, type FieldDef, type FieldState } from "@/lib/fields";

export function FieldDefs({ defs }: { defs: FieldDef[] }) {
  const router = useRouter();
  const [type, setType] = useState("text");
  const [err, setErr] = useState<string | null>(null);
  const [state, act, pending] = useActionState<FieldState, FormData>(addFieldDef, null);
  const remove = async (d: FieldDef) => {
    if (!window.confirm(`Delete the “${d.label}” field? Values already saved on contacts are kept but hidden.`)) return;
    setErr(null);
    const r = await deleteFieldDef(d.id).catch(() => ({ ok: false }));
    if (!r.ok) setErr("Could not delete that field."); else router.refresh();
  };
  const typeLabel: Record<string, string> = { text: "Text", number: "Number", date: "Date", select: "Choice" };
  return (
    <>
      {defs.length > 0 && <div className="list" style={{ marginBottom: 12 }}>{defs.map((d) => (
        <div className="list-item" key={d.id}>
          <div className="body"><strong>{d.label}</strong><p>{typeLabel[d.type]}{d.type === "select" ? `: ${d.options.join(", ")}` : ""}</p></div>
          <button className="btn btn-ghost btn-sm" onClick={() => remove(d)} aria-label={`Delete ${d.label}`}>Delete</button>
        </div>))}</div>}
      <form action={act} className="form-grid">
        <div className="field"><label htmlFor="fd_label">New field name</label><input id="fd_label" name="label" className="input" maxLength={60} required placeholder="Contract length" /></div>
        <div className="field"><label htmlFor="fd_type">Type</label>
          <select id="fd_type" name="type" className="select" value={type} onChange={(e) => setType(e.target.value)}><option value="text">Text</option><option value="number">Number</option><option value="date">Date</option><option value="select">Choice</option></select></div>
        {type === "select" && <div className="field" style={{ gridColumn: "1 / -1" }}><label htmlFor="fd_opts">Options, separated by commas</label><input id="fd_opts" name="options" className="input" placeholder="Starter, Growth, Scale" /></div>}
        <div className="row" style={{ gridColumn: "1 / -1" }}><button className="btn btn-primary btn-sm" disabled={pending}>{pending ? "Adding…" : "Add field"}</button>
          {state?.error && <span role="alert" className="small err-text">{state.error}</span>}{state?.ok && <span role="status" className="small muted">{state.ok}</span>}{err && <span role="alert" className="small err-text">{err}</span>}</div>
      </form>
    </>
  );
}
