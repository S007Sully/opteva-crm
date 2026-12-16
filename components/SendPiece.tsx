"use client";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { sendMessage } from "@/lib/actions";
import { audiencePreview, campaignProgress, campaignStep, createCampaign, searchContacts, stopCampaign, type AudiencePreview, type CampaignProgress, type ContactHit } from "@/lib/campaigns";

type Progress = Exclude<CampaignProgress, { error: string }>;

/** Drive a campaign to the end, a few sends per request. Stops when `halt()` says so. */
export async function runCampaign(id: string, onProgress: (p: Progress) => void, halt: () => boolean): Promise<string | null> {
  for (;;) {
    if (halt()) return null;
    let p: CampaignProgress;
    try { p = await campaignStep(id); } catch { return "Lost the connection. Sending is paused; resume it from the campaign list."; }
    if ("error" in p) return p.error;
    onProgress(p);
    if (p.done) return null;
  }
}

export function ProgressLine({ p }: { p: Progress }) {
  const pct = p.total ? Math.round(((p.sent + p.failed) / p.total) * 100) : 0;
  return (
    <div role="status">
      <div className="bar" aria-hidden="true"><div style={{ width: `${pct}%` }} /></div>
      <span className="small muted">{p.sent} sent{p.failed ? `, ${p.failed} failed` : ""}{p.pending ? `, ${p.pending} to go` : ""} of {p.total}</span>
    </div>
  );
}

export function SendPiece({ piece, kind, title, tags, ghl, onClose }: {
  piece: { label: string; subject: string; body: string }; kind: string; title: string; tags: string[];
  ghl: { ready: boolean; detail: string }; onClose: () => void;
}) {
  const router = useRouter();
  const [mode, setMode] = useState<"one" | "many">("one");
  const [channel, setChannel] = useState<"sms" | "email">(kind === "email" || kind === "blog" ? "email" : "sms");
  const [subject, setSubject] = useState(piece.subject);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // one contact
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<ContactHit[]>([]);
  const [who, setWho] = useState<ContactHit | null>(null);
  // campaign
  const [status, setStatus] = useState("");
  const [tag, setTag] = useState("");
  const [name, setName] = useState(title);
  const [preview, setPreview] = useState<AudiencePreview | null>(null);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [running, setRunning] = useState<string | null>(null);
  const [at, setAt] = useState("");
  const [paused, setPaused] = useState<string | null>(null);

  useEffect(() => {
    if (who || q.trim().length < 2) { setHits([]); return; }
    let live = true;
    const t = setTimeout(() => { searchContacts(q).then((r) => { if (live) setHits(r); }, () => {}); }, 250);
    return () => { live = false; clearTimeout(t); };
  }, [q, who]);

  useEffect(() => {
    if (mode !== "many") return;
    let live = true; setPreview(null);
    audiencePreview({ status: (status || null) as "lead" | null, tag: tag || null }, channel)
      .then((r) => { if (live) setPreview(r); }, () => { if (live) setPreview({ error: "Could not count that audience." }); });
    return () => { live = false; };
  }, [mode, status, tag, channel]);

  const tooLong = channel === "sms" && piece.body.length > 1500;
  const canReach = who && who.linked && (channel === "sms" ? who.hasPhone : who.hasEmail);

  const sendOne = async () => {
    if (!who || busy) return;
    setBusy(true); setError(null); setNote(null);
    const f = new FormData(); f.set("channel", channel); f.set("body", piece.body); if (channel === "email") f.set("subject", subject);
    try {
      const r = await sendMessage(who.id, null, f);
      if (r?.sent) { setNote(`Sent to ${who.name}.`); setWho(null); setQ(""); router.refresh(); }
      else setError(r?.error ?? "Not sent.");
    } catch { setError("Lost the connection mid-send. Check the inbox before sending again."); }
    setBusy(false);
  };

  const sendMany = async () => {
    if (busy || !preview || "error" in preview || !preview.reachable) return;
    const n = preview.reachable;
    if (!window.confirm(`Send this ${channel === "sms" ? "text" : "email"} to ${n} ${n === 1 ? "contact" : "contacts"} now? This cannot be undone.`)) return;
    setBusy(true); setError(null); setNote(null);
    let made: CampaignProgress;
    try { made = await createCampaign({ name, channel, subject: channel === "email" ? subject : null, body: piece.body, audience: { status: (status || null) as "lead" | null, tag: tag || null }, expected: n, scheduledAt: at ? new Date(at).toISOString() : null }); }
    catch { setError("Could not start the campaign. Nothing was sent."); setBusy(false); return; }
    if ("error" in made) { setError(made.error); setBusy(false); return; }
    if (at) {
      setNote(`Scheduled for ${new Date(at).toLocaleString()}. It sends in the background at that time; recipients are locked in now.`);
      setBusy(false); setAt(""); router.refresh(); return;
    }
    setProgress(made);
    setNote("Sending in the background. You can close this page; it keeps going.");
    setBusy(false); setRunning(made.id); router.refresh();
  };

  // Watch a running campaign. The background sender does the work; this only reads the counts.
  useEffect(() => {
    if (!running) return;
    let live = true;
    const tick = async () => {
      try {
        const p = await campaignProgress(running);
        if (!live || "error" in p) return;
        setProgress(p); setPaused(p.note ?? null);
        if (p.done) { setRunning(null); setNote("Campaign finished."); router.refresh(); }
      } catch { /* keep watching */ }
    };
    const t = setInterval(tick, 3000); tick();
    return () => { live = false; clearInterval(t); };
  }, [running, router]);

  const cancelRun = async () => {
    if (!running || !window.confirm("Cancel the rest of this campaign? Messages already sent stay sent.")) return;
    const s = await stopCampaign(running).catch(() => null);
    if (s && !("error" in s)) setProgress(s);
    setRunning(null); setNote("Stopped. Messages already sent stay sent; the rest were cancelled."); router.refresh();
  };

  if (!ghl.ready) return <div className="sendbox"><div className="notice" role="status">Sending is off for this business. {ghl.detail}</div><button className="btn btn-ghost btn-sm" onClick={onClose}>Close</button></div>;

  return (
    <div className="sendbox">
      <div className="row" style={{ justifyContent: "space-between" }}>
        <div className="row" role="group" aria-label="Who to send to">
          <button type="button" className={`btn btn-sm ${mode === "one" ? "btn-primary" : "btn-ghost"}`} aria-pressed={mode === "one"} disabled={busy} onClick={() => setMode("one")}>One contact</button>
          <button type="button" className={`btn btn-sm ${mode === "many" ? "btn-primary" : "btn-ghost"}`} aria-pressed={mode === "many"} disabled={busy} onClick={() => setMode("many")}>Campaign</button>
        </div>
        <button className="btn btn-ghost btn-sm" disabled={busy} onClick={onClose}>Close</button>
      </div>
      <div className="form-grid">
        <div className="field"><label htmlFor="sp_ch">Send as</label>
          <select id="sp_ch" className="select" value={channel} disabled={busy} onChange={(e) => setChannel(e.target.value as "sms" | "email")}><option value="sms">Text message</option><option value="email">Email</option></select></div>
        {channel === "email" && <div className="field"><label htmlFor="sp_sub">Subject</label><input id="sp_sub" className="input" maxLength={400} value={subject} disabled={busy} onChange={(e) => setSubject(e.target.value)} /></div>}
      </div>
      {tooLong && <div className="notice err">This is long for a text ({piece.body.length} characters). Shorten it or send it as an email.</div>}

      {mode === "one" ? (
        <>
          {who ? (
            <div className="row"><span className="pill">{who.name}</span><button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => setWho(null)}>Change</button></div>
          ) : (
            <div className="field"><label htmlFor="sp_q">Contact</label>
              <input id="sp_q" className="input" placeholder="Search by name, email or company" value={q} onChange={(e) => setQ(e.target.value)} autoComplete="off" />
              {hits.length > 0 && <div className="list">{hits.map((h) => (
                <button key={h.id} type="button" className="hit" onClick={() => { setWho(h); setHits([]); }}>
                  <strong>{h.name}</strong><span className="small muted">{!h.linked ? "Not linked to GHL" : [h.hasPhone && "phone", h.hasEmail && "email"].filter(Boolean).join(" · ") || "no phone or email"}</span>
                </button>))}</div>}
              {q.trim().length >= 2 && !hits.length && <span className="small muted">No contacts match yet.</span>}
            </div>
          )}
          {who && !canReach && <div className="notice err">{!who.linked ? "This contact is not linked to GHL yet." : `This contact has no ${channel === "sms" ? "phone number" : "email address"}.`}</div>}
          <div className="row"><button className="btn btn-primary btn-sm" disabled={busy || !canReach || tooLong || (channel === "email" && !subject.trim())} onClick={sendOne}>{busy ? "Sending…" : who ? `Send to ${who.name}` : "Send"}</button></div>
        </>
      ) : (
        <>
          <div className="form-grid">
            <div className="field"><label htmlFor="sp_name">Campaign name</label><input id="sp_name" className="input" maxLength={120} value={name} disabled={busy} onChange={(e) => setName(e.target.value)} /></div>
            <div className="field"><label htmlFor="sp_status">Status</label>
              <select id="sp_status" className="select" value={status} disabled={busy} onChange={(e) => setStatus(e.target.value)}><option value="">Any status</option><option value="lead">Leads</option><option value="active">Active</option><option value="customer">Customers</option><option value="lost">Lost</option></select></div>
            <div className="field"><label htmlFor="sp_at">Send at (optional)</label>
              <input id="sp_at" type="datetime-local" className="input" value={at} disabled={busy || !!running} onChange={(e) => setAt(e.target.value)} /></div>
            <div className="field"><label htmlFor="sp_tag">Tag</label>
              <select id="sp_tag" className="select" value={tag} disabled={busy} onChange={(e) => setTag(e.target.value)}><option value="">Any tag</option>{tags.map((t) => <option key={t}>{t}</option>)}</select></div>
          </div>
          <div className="notice" role="status">
            {!preview ? "Counting the audience…" : "error" in preview ? preview.error
              : preview.reachable === 0 ? `Nobody here can receive this. ${preview.matching} match, but none are linked to GHL with ${channel === "sms" ? "a phone number" : "an email address"}.`
              : `${preview.reachable} of ${preview.matching} matching contacts can receive this${preview.capped ? " (capped by the 500 per send and daily limits)" : ""}. ${preview.suppressed ? ` ${preview.suppressed} left out: already messaged by a campaign in the last 3 days.` : ""} Includes ${preview.sample.join(", ")}${preview.reachable > preview.sample.length ? " and others" : ""}.`}
          </div>
          <span className="small muted">Use {"{{first_name}}"} in the message to greet each person by name. People who replied STOP are left out automatically. GHL also applies its own do-not-contact rules; those show as failed.</span>
          {progress && <ProgressLine p={progress} />}
          {paused && <div className="notice err" role="status">{paused}</div>}
          <div className="row">
            {!running
              ? <button className="btn btn-primary btn-sm" disabled={busy || !!progress || !preview || "error" in preview || !preview.reachable || tooLong || !name.trim() || (channel === "email" && !subject.trim())} onClick={sendMany}>{preview && !("error" in preview) && preview.reachable ? `${at ? "Schedule for" : "Send to"} ${preview.reachable} contacts` : "Send campaign"}</button>
              : <button className="btn btn-ghost btn-sm" onClick={cancelRun}>Cancel the rest</button>}
          </div>
        </>
      )}
      {error && <div className="notice err" role="alert">{error}</div>}
      {note && <div className="notice" role="status">{note}</div>}
    </div>
  );
}

export type CampaignRow = { id: string; name: string; channel: string; status: string; note?: string | null; scheduled_at?: string | null; total: number; sent: number; failed: number; created_at: string };

export function Campaigns({ rows }: { rows: CampaignRow[] }) {
  const router = useRouter();
  const [live, setLive] = useState<Progress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const stop = useRef(false);
  const resume = async (id: string) => {
    setError(null); stop.current = false; setLive({ id, total: 0, sent: 0, failed: 0, pending: 1, done: false });
    const err = await runCampaign(id, setLive, () => stop.current);
    if (err) setError(err);
    setLive(null); router.refresh();
  };
  const cancel = async (c: CampaignRow) => {
    if (!window.confirm(c.status === "scheduled" ? `Cancel “${c.name}”? Nothing will be sent.` : `Cancel the rest of “${c.name}”? Messages already sent stay sent.`)) return;
    const r = await stopCampaign(c.id).catch(() => null);
    if (!r || "error" in r) setError(r && "error" in r ? r.error : "Could not cancel that campaign.");
    router.refresh();
  };
  if (!rows.length) return null;
  return (
    <div className="card">
      <h2>Campaigns</h2>
      {error && <div className="notice err" role="alert" style={{ marginBottom: 12 }}>{error}</div>}
      <div className="list">
        {rows.map((c) => (
          <div className="list-item" key={c.id}>
            <div className="body">
              <strong>{c.name}</strong>
              <p>{c.channel === "sms" ? "Text" : "Email"} · {c.status === "scheduled" && c.scheduled_at ? <>Scheduled for <time suppressHydrationWarning dateTime={c.scheduled_at}>{new Date(c.scheduled_at).toLocaleString()}</time> · {c.total} recipients</> : <>{c.created_at.slice(0, 10)} · {c.sent} sent{c.failed ? `, ${c.failed} failed` : ""} of {c.total}</>}</p>
              {c.status === "sending" && c.note && <span className="small err-text">{c.note}</span>}
              {live?.id === c.id && live.total > 0 && <ProgressLine p={live} />}
            </div>
            {c.status === "sending" ? (
              live?.id === c.id
                ? <button className="btn btn-ghost btn-sm" onClick={() => { stop.current = true; }}>Stop sending now</button>
                : <div className="row"><button className="btn btn-primary btn-sm" disabled={!!live} onClick={() => resume(c.id)} title="Sends from this page right now. The background sender also keeps going.">Send now</button><button className="btn btn-ghost btn-sm" disabled={!!live} onClick={() => cancel(c)}>Cancel rest</button></div>
            ) : c.status === "scheduled" ? (
              <button className="btn btn-ghost btn-sm" disabled={!!live} onClick={() => cancel(c)}>Cancel</button>
            ) : <span className={`pill ${c.status === "done" ? "customer" : "lead"}`}>{c.status === "done" ? "Finished" : "Stopped"}</span>}
          </div>
        ))}
      </div>
    </div>
  );
}
