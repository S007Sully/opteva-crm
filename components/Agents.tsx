"use client";
import Link from "next/link";
import { useActionState, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { decideAction, saveAgent, testAgent, type AgentState } from "@/lib/agents";

export type ActionRow = { id: string; tool: string; title: string; detail: string | null; note: string | null; input: Record<string, unknown>; created_at: string; contactId: string | null; contactName: string; agentName: string; ago: string };
export type AgentView = {
  kind: string; name: string; blurb: string; trigger: string; enabled: boolean; mode: "approve" | "auto";
  config: { instructions: string; booking_link: string; tz: string; window_start: number; window_end: number };
};
export type RunRow = { id: string; agentName: string; contactId: string | null; contactName: string; status: string; text: string | null; ago: string; trigger: string };

/** Something an agent wants to do, waiting for a yes. A message can be edited first. */
export function Approval({ a }: { a: ActionRow }) {
  const router = useRouter();
  const isMsg = a.tool === "send_message";
  const [body, setBody] = useState(String(a.input.body ?? ""));
  const [subject, setSubject] = useState(String(a.input.subject ?? ""));
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const email = a.input.channel === "email";
  const decide = (d: "approve" | "dismiss") => start(async () => {
    setMsg(null);
    const r = await decideAction(a.id, d, d === "approve" && isMsg ? { body, subject: email ? subject : null } : undefined).catch(() => ({ ok: false, message: "That did not go through." }));
    if (!r.ok) setMsg(r.message); else router.refresh();
  });
  return (
    <div className="list-item" style={{ flexDirection: "column", gap: 8 }}>
      <div className="row" style={{ justifyContent: "space-between", width: "100%" }}>
        <strong>{a.title}{a.contactId && <> · <Link href={`/contacts/${a.contactId}`}>{a.contactName}</Link></>}</strong>
        <span className="muted small">{a.agentName} · {a.ago}</span>
      </div>
      {isMsg ? <>
        {email && <input className="input" aria-label="Subject" value={subject} onChange={(e) => setSubject(e.target.value)} />}
        <textarea className="textarea" aria-label="Message" value={body} onChange={(e) => setBody(e.target.value)} style={{ minHeight: email ? 130 : 70 }} />
      </> : <p className="muted" style={{ margin: 0 }}>{a.detail}</p>}
      {a.note && <span className="pill today" style={{ whiteSpace: "normal" }}>{a.note}</span>}
      <div className="row">
        <button className="btn btn-primary btn-sm" disabled={busy || (isMsg && !body.trim())} onClick={() => decide("approve")}>{busy ? "Working…" : isMsg ? (email ? "Approve and send email" : "Approve and send text") : "Approve"}</button>
        <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => decide("dismiss")}>Dismiss</button>
        {msg && <span role="alert" className="small err-text">{msg}</span>}
      </div>
    </div>
  );
}

const hours = Array.from({ length: 25 }, (_, h) => h);
const label = (h: number) => (h === 0 || h === 24 ? "12 am" : h < 12 ? `${h} am` : h === 12 ? "12 pm" : `${h - 12} pm`);

export function AgentCard({ v, contacts }: { v: AgentView; contacts: { id: string; name: string }[] }) {
  const router = useRouter();
  const [state, act, pending] = useActionState<AgentState, FormData>(saveAgent, null);
  const [mode, setMode] = useState(v.mode);
  const [contact, setContact] = useState("");
  const [testMsg, setTestMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [testing, startTest] = useTransition();
  const test = () => startTest(async () => {
    setTestMsg(null);
    const r = await testAgent(v.kind, contact).catch(() => ({ ok: false, message: "The test did not finish." }));
    setTestMsg({ ok: r.ok, text: r.message });
    router.refresh();
  });
  return (
    <div className="card">
      <h2><span>{v.name}</span><span className={`pill ${v.enabled ? "customer" : "lead"}`}>{v.enabled ? (v.mode === "auto" ? "On · sends by itself" : "On · asks first") : "Off"}</span></h2>
      <p className="muted" style={{ marginTop: 0 }}>{v.blurb}</p>
      <p className="small muted" style={{ marginTop: -6 }}><strong>Runs when:</strong> {v.trigger}</p>
      <form action={act} className="form-grid">
        <input type="hidden" name="kind" value={v.kind} />
        <div className="field"><label htmlFor={`${v.kind}_on`}>Status</label>
          <label className="row" style={{ fontWeight: 400, color: "var(--ink)" }}><input id={`${v.kind}_on`} type="checkbox" name="enabled" defaultChecked={v.enabled} /> Switched on</label></div>
        <div className="field"><label htmlFor={`${v.kind}_mode`}>Autonomy</label>
          <select id={`${v.kind}_mode`} name="mode" className="select" value={mode} onChange={(e) => setMode(e.target.value as "approve" | "auto")}>
            <option value="approve">Ask me first (recommended)</option><option value="auto">Send by itself</option></select></div>
        {mode === "auto" && <div className="notice" style={{ gridColumn: "1 / -1" }}>It will text and email new leads without anyone looking, in your business name. Anything with a [placeholder], anything outside the sending hours, and anyone the team already contacted still waits for you.</div>}
        <div className="field" style={{ gridColumn: "1 / -1" }}><label htmlFor={`${v.kind}_book`}>Booking link</label>
          <input id={`${v.kind}_book`} name="booking_link" className="input" inputMode="url" placeholder="https://… (optional)" defaultValue={v.config.booking_link} maxLength={300} /></div>
        <div className="field" style={{ gridColumn: "1 / -1" }}><label htmlFor={`${v.kind}_ins`}>Your instructions</label>
          <textarea id={`${v.kind}_ins`} name="instructions" className="textarea" maxLength={2000} defaultValue={v.config.instructions}
            placeholder="What you sell, how you want to sound, what to offer first, what never to say. For example: Free 15 minute consult. Friendly, not pushy. Never mention pricing." /></div>
        <div className="field"><label htmlFor={`${v.kind}_from`}>Send between</label>
          <div className="row"><select id={`${v.kind}_from`} name="window_start" className="select" defaultValue={v.config.window_start} style={{ width: "auto" }}>{hours.slice(0, 24).map((h) => <option key={h} value={h}>{label(h)}</option>)}</select>
            <span className="muted">and</span>
            <select name="window_end" aria-label="Send until" className="select" defaultValue={v.config.window_end} style={{ width: "auto" }}>{hours.slice(1).map((h) => <option key={h} value={h}>{label(h)}</option>)}</select></div></div>
        <div className="field"><label htmlFor={`${v.kind}_tz`}>Time zone</label>
          <input id={`${v.kind}_tz`} name="tz" className="input" defaultValue={v.config.tz} placeholder="America/New_York" maxLength={60} /></div>
        <div className="row" style={{ gridColumn: "1 / -1" }}>
          <button className="btn btn-primary btn-sm" disabled={pending}>{pending ? "Saving…" : "Save"}</button>
          {state?.error && <span role="alert" className="small err-text">{state.error}</span>}{state?.ok && <span role="status" className="small muted">{state.ok}</span>}
        </div>
      </form>
      <div className="row" style={{ marginTop: 14, paddingTop: 14, borderTop: "1px solid var(--line)" }}>
        <select className="select" aria-label="Try it on a contact" value={contact} onChange={(e) => setContact(e.target.value)} style={{ flex: 1, minWidth: 180 }}>
          <option value="">Try it on a contact…</option>{contacts.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
        <button type="button" className="btn btn-ghost btn-sm" disabled={!contact || testing} onClick={test}>{testing ? "Thinking…" : "Run a test"}</button>
        <span className="muted small" style={{ flexBasis: "100%" }}>A test never sends. It lands in the approvals above for you to read.</span>
        {testMsg && <span role={testMsg.ok ? "status" : "alert"} className={`small ${testMsg.ok ? "muted" : "err-text"}`} style={{ flexBasis: "100%" }}>{testMsg.text}</span>}
      </div>
    </div>
  );
}
