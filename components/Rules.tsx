"use client";
import { useActionState, useState } from "react";
import { useRouter } from "next/navigation";
import { addRule, setRule, type RuleState } from "@/lib/rules";

export type RuleRow = { id: string; trigger: string; stage_id: string | null; task_title: string; due_days: number; enabled: boolean };

export function Rules({ rules, stages }: { rules: RuleRow[]; stages: { id: string; name: string }[] }) {
  const router = useRouter();
  const [trigger, setTrigger] = useState("deal_stage");
  const [err, setErr] = useState<string | null>(null);
  const [state, act, pending] = useActionState<RuleState, FormData>(addRule, null);
  const stageName = (id: string | null) => stages.find((s) => s.id === id)?.name ?? "a stage";
  const change = async (id: string, enabled: boolean | null) => {
    if (enabled === null && !window.confirm("Delete this rule?")) return;
    setErr(null);
    const r = await setRule(id, enabled).catch(() => ({ ok: false }));
    if (!r.ok) setErr("Could not update that rule."); else router.refresh();
  };
  return (
    <>
      {rules.length > 0 && <div className="list" style={{ marginBottom: 12 }}>{rules.map((r) => (
        <div className="list-item" key={r.id} style={{ opacity: r.enabled ? 1 : 0.55 }}>
          <div className="body"><strong>{r.trigger === "contact_created" ? "New contact" : `Deal moves to ${stageName(r.stage_id)}`}</strong>
            <p>Create task “{r.task_title}”, due in {r.due_days} day{r.due_days === 1 ? "" : "s"}</p></div>
          <button className="btn btn-ghost btn-sm" onClick={() => change(r.id, !r.enabled)}>{r.enabled ? "Pause" : "Resume"}</button>
          <button className="btn btn-ghost btn-sm" onClick={() => change(r.id, null)} aria-label="Delete rule">Delete</button>
        </div>))}</div>}
      <form action={act} className="form-grid">
        <div className="field"><label htmlFor="r_trigger">When</label>
          <select id="r_trigger" name="trigger" className="select" value={trigger} onChange={(e) => setTrigger(e.target.value)}><option value="deal_stage">A deal moves to a stage</option><option value="contact_created">A contact is created</option></select></div>
        {trigger === "deal_stage" && <div className="field"><label htmlFor="r_stage">Stage</label>
          <select id="r_stage" name="stage_id" className="select" required>{stages.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></div>}
        <div className="field"><label htmlFor="r_title">Create task</label><input id="r_title" name="title" className="input" maxLength={200} required placeholder="Reply to new lead" /></div>
        <div className="field"><label htmlFor="r_days">Due in (days)</label><input id="r_days" name="days" type="number" min={0} max={365} defaultValue={1} className="input" /></div>
        <div className="row" style={{ gridColumn: "1 / -1" }}><button className="btn btn-primary btn-sm" disabled={pending}>{pending ? "Adding…" : "Add rule"}</button>
          {state?.error && <span role="alert" className="small err-text">{state.error}</span>}{state?.ok && <span role="status" className="small muted">{state.ok}</span>}{err && <span role="alert" className="small err-text">{err}</span>}</div>
      </form>
    </>
  );
}
