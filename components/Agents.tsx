"use client";
import Link from "next/link";
import { useActionState, useEffect, useLayoutEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { importProspectsCsv } from "@/lib/prospectActions";
import { applyPack, fillFromSpeech, createPosts, decideAction, saveAgent, testAgent, type AgentState } from "@/lib/agents";

export type ActionRow = { id: string; tool: string; title: string; detail: string | null; note: string | null; input: Record<string, unknown>; created_at: string; contactId: string | null; contactName: string; agentName: string; ago: string };
export type AgentView = {
  kind: string; scope: "contact" | "business"; name: string; blurb: string; trigger: string; enabled: boolean; mode: "approve" | "auto";
  config: { instructions: string; booking_link: string; tz: string; window_start: number; window_end: number; weekly: boolean; posts_per_week: number; videos_per_week: number; quiet_days: number; max_touches: number; remind_hours: number; dormant_days: number; max_per_day: number; reactivate_lost: boolean; review_link: string; review_delay_hours: number; sender_name: string; sender_address: string };
};
export type RenderRow = { id: string; title: string; progress: number; queuedFor: number; status: string; ago: string };
export type RunRow = { id: string; agentName: string; contactId: string | null; contactName: string; status: string; text: string | null; ago: string; trigger: string };

const pad = (n: number) => String(n).padStart(2, "0");
/** An ISO time as the browser's datetime-local value, and back. Shown in the viewer's own time zone. */
const toLocal = (iso: string) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? "" : `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const fromLocal = (v: string) => { const d = new Date(v); return Number.isNaN(d.getTime()) ? null : d.toISOString(); };

/** A textarea that grows to fit what is in it, so a phone never shows a message cut off behind a scroll. */
function Grow(props: React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => { const el = ref.current; if (el) { el.style.height = "auto"; el.style.height = `${el.scrollHeight + 2}px`; } }, [props.value]);
  return <textarea ref={ref} rows={2} {...props} style={{ ...props.style, resize: "none", overflow: "hidden" }} />;
}

/** Something an agent wants to do, waiting for a yes. A message or post can be reworded first. */
export function Approval({ a }: { a: ActionRow }) {
  const router = useRouter();
  const isMsg = a.tool === "send_message";
  const isVideo = a.tool === "publish_video";
  const isPost = a.tool === "publish_post" || isVideo;
  const [body, setBody] = useState(String(a.input.body ?? ""));
  const [subject, setSubject] = useState(String(a.input.subject ?? ""));
  const [variants, setVariants] = useState((a.input.variants ?? []) as { platform: string; text: string }[]);
  const [image, setImage] = useState(String(a.input.image_url ?? ""));
  const [when, setWhen] = useState(toLocal(String(a.input.schedule_at ?? "")));
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const email = a.input.channel === "email";
  const decide = (d: "approve" | "dismiss") => start(async () => {
    setMsg(null);
    let edit: Record<string, unknown> | undefined;
    if (d === "approve" && isMsg) edit = { body, subject: email ? subject : null };
    if (d === "approve" && isPost) {
      const iso = fromLocal(when);
      if (!iso) { setMsg("Pick a date and time."); return; }
      edit = isVideo ? { variants, schedule_at: iso } : { variants, image_url: image.trim() || null, schedule_at: iso };
    }
    const r = await decideAction(a.id, d, edit).catch(() => ({ ok: false, message: "That did not go through." }));
    if (!r.ok) setMsg(r.message); else router.refresh();
  });
  const empty = (isMsg && !body.trim()) || (isPost && variants.some((v) => !v.text.trim()));
  return (
    <div className="list-item approval" style={{ flexDirection: "column", gap: 10, alignItems: "stretch" }}>
      <div>
        <strong>{a.title}</strong>
        <div className="muted small">{a.contactId && <><Link href={`/contacts/${a.contactId}`}>{a.contactName}</Link> · </>}{a.agentName} · {a.ago}</div>
      </div>
      {isMsg && <>
        {email && <input className="input" aria-label="Subject" value={subject} onChange={(e) => setSubject(e.target.value)} />}
        <Grow className="textarea" aria-label="Message" value={body} onChange={(e) => setBody(e.target.value)} />
      </>}
      {isVideo && !!a.input.video_url && (
        // eslint-disable-next-line jsx-a11y/media-has-caption
        <video controls playsInline preload="metadata" poster={a.input.poster_url ? String(a.input.poster_url) : undefined} src={String(a.input.video_url)} className="approval-video" style={{ borderRadius: 10, background: "#000", aspectRatio: String(a.input.format ?? "9:16").replace(":", " / ") }} />
      )}
      {isPost && <>
        {variants.map((v, i) => (
          <div className="field" key={v.platform}>
            <label htmlFor={`${a.id}_${i}`} style={{ textTransform: "capitalize" }}>{v.platform}</label>
            <Grow id={`${a.id}_${i}`} className="textarea" value={v.text} onChange={(e) => setVariants(variants.map((x, j) => (j === i ? { ...x, text: e.target.value } : x)))} />
          </div>))}
        {!isVideo && !!a.input.image_idea && <p className="muted small" style={{ margin: 0 }}><strong>Image idea:</strong> {String(a.input.image_idea)}</p>}
        <div className="form-grid" style={{ width: "100%" }}>
          {!isVideo && <div className="field"><label htmlFor={`${a.id}_img`}>Image link (optional, https://)</label><input id={`${a.id}_img`} className="input" inputMode="url" placeholder="https://…" value={image} onChange={(e) => setImage(e.target.value)} /></div>}
          <div className="field"><label htmlFor={`${a.id}_when`}>Post at (your time)</label><input id={`${a.id}_when`} type="datetime-local" className="input" value={when} onChange={(e) => setWhen(e.target.value)} /></div>
        </div>
      </>}
      {!isMsg && !isPost && <p className="muted" style={{ margin: 0 }}>{a.detail}</p>}
      {a.note && <span className="pill today" style={{ whiteSpace: "normal" }}>{a.note}</span>}
      <div className="row approval-actions">
        <button className="btn btn-primary btn-sm" disabled={busy || empty} onClick={() => decide("approve")}>{busy ? "Working…" : isVideo ? "Approve video and schedule" : isPost ? "Approve and schedule" : isMsg ? (email ? "Approve and send email" : "Approve and send text") : "Approve"}</button>
        <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => decide("dismiss")}>Dismiss</button>
        {msg && <span role="alert" className="small err-text">{msg}</span>}
      </div>
    </div>
  );
}

/** The review list on Today: the first few things waiting, the same cards as the Agents page, and a link to the rest. */
export function ApprovalsPanel({ queue, total, rendering }: { queue: ActionRow[]; total: number; rendering: RenderRow[] }) {
  if (!queue.length && !rendering.length) return null;
  return (
    <>
      {!!queue.length && (
        <div className="card ai" id="waiting">
          <h2><span>Waiting for you</span><span className="pill today">{total} to review</span></h2>
          <div className="list">{queue.map((a) => <Approval key={a.id} a={a} />)}</div>
          {total > queue.length && <p style={{ margin: "10px 0 0" }}><Link href="/agents">See all {total} on the Agents page</Link></p>}
        </div>
      )}
      <Rendering rows={rendering} />
    </>
  );
}

/** Videos being made. Refreshes itself until they are ready, so the card appears without a reload. */
export function Rendering({ rows }: { rows: RenderRow[] }) {
  const router = useRouter();
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, start] = useTransition();
  useEffect(() => {
    if (!rows.length) return;
    const t = setInterval(() => router.refresh(), 5000);
    return () => clearInterval(t);
  }, [rows.length, router]);
  if (!rows.length) return null;
  const say = (r: RenderRow) => r.status === "failed" ? "Failed" : r.status === "queued" ? (r.queuedFor > 3 ? "Waiting for a render worker. Is it running?" : "In the queue") : `Rendering… ${r.progress}%`;
  return (
    <div className="card">
      <h2><span>Making videos</span><span className="pill today">{rows.length}</span></h2>
      <div className="list">{rows.map((r) => (
        <div className="list-item" key={r.id}>
          <div className="body"><strong>{r.title}</strong><p className="muted small" style={{ margin: 0 }}>{say(r)} · started {r.ago}</p></div>
          <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => start(async () => { const x = await decideAction(r.id, "dismiss").catch(() => ({ ok: false, message: "That did not go through." })); if (!x.ok) setMsg(x.message); else router.refresh(); })}>Cancel</button>
        </div>))}</div>
      {msg && <span role="alert" className="small err-text">{msg}</span>}
    </div>
  );
}

/** Bring prospects in for the Outbound agent: paste or upload a CSV. Apollo and Clay can also post to the import address. */
export function ProspectImport({ total }: { total: number }) {
  const router = useRouter();
  const [csv, setCsv] = useState("");
  const [source, setSource] = useState("CSV");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, start] = useTransition();
  return (
    <details className="card">
      <summary style={{ cursor: "pointer", fontWeight: 600 }}>Outbound prospects <span className="muted small" style={{ fontWeight: 400 }}>· {total} imported</span></summary>
      <p className="muted" style={{ marginTop: 8 }}>Paste or upload a list from Apollo, Clay or any spreadsheet. The first row is the column names; the columns it understands are email, first name, last name, company, title, website and notes. Up to 500 rows at a time. People already in your CRM are skipped, so a customer is never cold-emailed.</p>
      <div className="form-grid">
        <div className="field"><label htmlFor="pi_src">Where it is from</label>
          <select id="pi_src" className="select" value={source} onChange={(e) => setSource(e.target.value)}><option>CSV</option><option>Apollo</option><option>Clay</option></select></div>
        <div className="field"><label htmlFor="pi_file">Upload a CSV file</label>
          <input id="pi_file" type="file" accept=".csv,text/csv" className="input" onChange={async (e) => { const f = e.target.files?.[0]; if (f) setCsv(await f.text()); }} /></div>
        <div className="field" style={{ gridColumn: "1 / -1" }}><label htmlFor="pi_csv">Or paste it</label>
          <textarea id="pi_csv" className="textarea" value={csv} onChange={(e) => setCsv(e.target.value)} placeholder={"email,first_name,last_name,company,title\njane@acme.com,Jane,Doe,Acme,Owner"} style={{ minHeight: 110 }} /></div>
        <div className="row" style={{ gridColumn: "1 / -1" }}>
          <button className="btn btn-primary btn-sm" disabled={busy || !csv.trim()} onClick={() => start(async () => { const r = await importProspectsCsv(csv, source).catch(() => ({ ok: false, message: "That did not finish. Try a smaller file." })); setMsg({ ok: r.ok, text: r.message }); if (r.ok) setCsv(""); router.refresh(); })}>{busy ? "Importing…" : "Import prospects"}</button>
          {msg && <span role={msg.ok ? "status" : "alert"} className={`small ${msg.ok ? "muted" : "err-text"}`}>{msg.text}</span>}
        </div>
      </div>
      <p className="muted small" style={{ marginBottom: 0 }}>From Clay or Apollo automatically: POST rows as JSON to <code>/api/leads/import?secret=…&amp;location=&lt;your GHL location id&gt;&amp;source=clay</code> (secret is <code>LEADS_IMPORT_SECRET</code> in Vercel).</p>
    </details>
  );
}

export type PackView = { id: string; name: string; who: string; blurb: string; agents: string[]; later: string[] };
/** Hold-to-talk recorder. Sends the audio to be transcribed and hands the words back. Stops itself after 90 seconds. */
function VoiceButton({ onText, disabled }: { onText: (text: string) => void; disabled?: boolean }) {
  const [state, setState] = useState<"idle" | "recording" | "working">("idle");
  const [err, setErr] = useState("");
  const rec = useRef<MediaRecorder | null>(null);
  const chunks = useRef<Blob[]>([]);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const supported = typeof window !== "undefined" && !!navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== "undefined";
  useEffect(() => () => { clearTimeout(timer.current); rec.current?.stream.getTracks().forEach((t) => t.stop()); }, []);
  async function begin() {
    setErr("");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const type = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg"].find((t) => MediaRecorder.isTypeSupported(t));
      const r = new MediaRecorder(stream, type ? { mimeType: type } : undefined);
      chunks.current = [];
      r.ondataavailable = (e) => { if (e.data.size) chunks.current.push(e.data); };
      r.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(chunks.current, { type: r.mimeType || type || "audio/webm" });
        setState("working");
        try {
          const fd = new FormData(); fd.append("audio", blob, "voice");
          const res = await fetch("/api/voice/transcribe", { method: "POST", body: fd });
          const j = await res.json().catch(() => null) as { ok?: boolean; text?: string; error?: string } | null;
          if (j?.ok && j.text) onText(j.text); else setErr(j?.error ?? "That did not work. Try again.");
        } catch { setErr("Could not reach the server. Check your connection."); }
        setState("idle");
      };
      rec.current = r; r.start(); setState("recording");
      timer.current = setTimeout(() => { if (r.state === "recording") r.stop(); }, 90_000);
    } catch { setErr("The microphone is blocked. Allow it in your browser, or type instead."); setState("idle"); }
  }
  const stop = () => { clearTimeout(timer.current); if (rec.current?.state === "recording") rec.current.stop(); };
  if (!supported) return null;
  return (
    <div className="row" style={{ flexWrap: "wrap" }}>
      <button type="button" className={`btn btn-sm ${state === "recording" ? "btn-primary" : "btn-ghost"}`} disabled={disabled || state === "working"} onClick={() => (state === "recording" ? stop() : void begin())} aria-pressed={state === "recording"}>
        {state === "recording" ? "● Stop and fill in" : state === "working" ? "Listening…" : "🎙 Set up by voice"}
      </button>
      {err && <span role="alert" className="small err-text">{err}</span>}
    </div>
  );
}

/** One-click setup: pick a business type, add a few details, and the right agents are switched on asking first. Voice can fill the details in. */
export function PackPicker({ packs, tz, open }: { packs: PackView[]; tz: string; open: boolean }) {
  const [state, act, pending] = useActionState<AgentState, FormData>(applyPack, null);
  const [f, setF] = useState({ pack: packs[0]?.id ?? "", about: "", booking_link: "", review_link: "", sender_name: "", sender_address: "", tz, window_start: 8, window_end: 20 });
  const [heard, setHeard] = useState<{ ok: boolean; text: string } | null>(null);
  const [filling, startFill] = useTransition();
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }));
  const sel = packs.find((p) => p.id === f.pack);
  const fromVoice = (said: string) => startFill(async () => {
    const r = await fillFromSpeech(said).catch(() => ({ ok: false, message: "That did not finish. Try again.", fields: undefined }));
    if (!r.ok || !r.fields) { setHeard({ ok: false, text: r.message ?? "Nothing to fill in." }); return; }
    const g = r.fields;
    setF((x) => ({ ...x, ...(g.pack && packs.some((p) => p.id === g.pack) ? { pack: g.pack } : {}), ...(g.about ? { about: g.about } : {}), ...(g.booking_link ? { booking_link: g.booking_link } : {}), ...(g.review_link ? { review_link: g.review_link } : {}), ...(g.sender_name ? { sender_name: g.sender_name } : {}), ...(g.sender_address ? { sender_address: g.sender_address } : {}), ...(g.tz ? { tz: g.tz } : {}), ...(g.window_start != null && g.window_end != null ? { window_start: g.window_start, window_end: g.window_end } : {}) }));
    setHeard({ ok: true, text: `Filled in ${Object.keys(g).length} thing${Object.keys(g).length === 1 ? "" : "s"} from what you said. Check them, then set up.` });
  });
  return (
    <details className="card" open={open}>
      <summary style={{ cursor: "pointer", fontWeight: 600 }}>Start from a template</summary>
      <p className="muted" style={{ marginTop: 8 }}>Pick your kind of business and the right agents are switched on with sensible settings. They ask you first. Anything you have already set up stays as it is.</p>
      <div style={{ marginBottom: 12 }}>
        <VoiceButton onText={fromVoice} disabled={filling} />
        <p className="small muted" style={{ margin: "6px 0 0" }}>Say what you sell, how you sound, and your booking or review link if you have one. Your recording is sent to OpenAI to be turned into text and is not kept.</p>
        {filling && <p className="small muted" style={{ margin: "6px 0 0" }}>Filling in the form…</p>}
        {heard && <p role={heard.ok ? "status" : "alert"} className={`small ${heard.ok ? "" : "err-text"}`} style={{ margin: "6px 0 0" }}>{heard.text}</p>}
      </div>
      <form action={act} className="form-grid">
        <div className="field" style={{ gridColumn: "1 / -1" }}>
          <label htmlFor="pack_pick">Your business</label>
          <select id="pack_pick" name="pack" className="select" value={f.pack} onChange={(e) => set("pack", e.target.value)}>{packs.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
          {sel && <p className="small muted" style={{ margin: "6px 0 0" }}>{sel.who}<br /><strong>{sel.blurb}</strong><br />Switches on: {sel.agents.join(", ")}.{sel.later.length ? ` Coming next: ${sel.later.join("; ")}.` : ""}</p>}
        </div>
        <div className="field" style={{ gridColumn: "1 / -1" }}><label htmlFor="pack_about">What you sell and how you sound</label>
          <textarea id="pack_about" name="about" className="textarea" maxLength={600} value={f.about} onChange={(e) => set("about", e.target.value)} placeholder="For example: Family-run plumbing in Austin. Same-day callouts, free quotes. Friendly and straight-talking." /></div>
        <div className="field" style={{ gridColumn: "1 / -1" }}><label htmlFor="pack_book">Booking link</label>
          <input id="pack_book" name="booking_link" className="input" inputMode="url" placeholder="https://… (optional)" maxLength={300} value={f.booking_link} onChange={(e) => set("booking_link", e.target.value)} /></div>
        <div className="field" style={{ gridColumn: "1 / -1" }}><label htmlFor="pack_review">Review link</label>
          <input id="pack_review" name="review_link" className="input" inputMode="url" placeholder="https://g.page/r/… (needed to switch on Reviews)" maxLength={300} value={f.review_link} onChange={(e) => set("review_link", e.target.value)} /></div>
        <div className="field"><label htmlFor="pack_sn">Emails are signed by</label>
          <input id="pack_sn" name="sender_name" className="input" placeholder="Jane Doe (for Outbound)" maxLength={80} value={f.sender_name} onChange={(e) => set("sender_name", e.target.value)} /></div>
        <div className="field"><label htmlFor="pack_addr">Business mailing address</label>
          <input id="pack_addr" name="sender_address" className="input" placeholder="Needed to switch on Outbound" maxLength={240} value={f.sender_address} onChange={(e) => set("sender_address", e.target.value)} /></div>
        <div className="field"><label htmlFor="pack_from">Send between</label>
          <div className="row"><select id="pack_from" name="window_start" className="select" value={f.window_start} onChange={(e) => set("window_start", Number(e.target.value))} style={{ width: "auto" }}>{hours.slice(0, 24).map((h) => <option key={h} value={h}>{label(h)}</option>)}</select>
            <span className="muted">and</span>
            <select name="window_end" aria-label="Send until" className="select" value={f.window_end} onChange={(e) => set("window_end", Number(e.target.value))} style={{ width: "auto" }}>{hours.slice(1).map((h) => <option key={h} value={h}>{label(h)}</option>)}</select></div></div>
        <div className="field"><label htmlFor="pack_tz">Time zone</label>
          <input id="pack_tz" name="tz" className="input" placeholder="America/New_York" maxLength={60} value={f.tz} onChange={(e) => set("tz", e.target.value)} /></div>
        <div className="row" style={{ gridColumn: "1 / -1" }}>
          <button className="btn btn-primary btn-sm" disabled={pending}>{pending ? "Setting up…" : "Set up these agents"}</button>
          {state?.error && <span role="alert" className="small err-text">{state.error}</span>}{state?.ok && <span role="status" className="small muted">{state.ok}</span>}
        </div>
      </form>
    </details>
  );
}

const hours = Array.from({ length: 25 }, (_, h) => h);
const label = (h: number) => (h === 0 || h === 24 ? "12 am" : h < 12 ? `${h} am` : h === 12 ? "12 pm" : `${h - 12} pm`);

export function AgentCard({ v, contacts }: { v: AgentView; contacts: { id: string; name: string }[] }) {
  const router = useRouter();
  const [state, act, pending] = useActionState<AgentState, FormData>(saveAgent, null);
  const [mode, setMode] = useState(v.mode);
  const [contact, setContact] = useState("");
  const [brief, setBrief] = useState("");
  const [count, setCount] = useState(v.config.posts_per_week);
  const [vids, setVids] = useState(v.config.videos_per_week);
  const [testMsg, setTestMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [testing, startTest] = useTransition();
  const biz = v.scope === "business";
  const test = () => startTest(async () => {
    setTestMsg(null);
    const r = await (biz ? createPosts(brief, count, vids) : testAgent(v.kind, contact)).catch(() => ({ ok: false, message: "That did not finish." }));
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
          <select id={`${v.kind}_mode`} name="mode" className="select" value={v.kind === "outbound" ? "approve" : mode} disabled={v.kind === "outbound"} onChange={(e) => setMode(e.target.value as "approve" | "auto")}>
            <option value="approve">Ask me first{v.kind === "outbound" ? " (always)" : " (recommended)"}</option>{v.kind !== "outbound" && <option value="auto">Send by itself</option>}</select></div>
        {v.kind === "outbound" && <div className="notice" style={{ gridColumn: "1 / -1" }}>Cold email always asks you first. Every email carries your name, your mailing address and an unsubscribe line, and anyone who replies or unsubscribes is never emailed again. Send it from a separate domain in GHL so your main domain is protected.</div>}
        {mode === "auto" && v.kind !== "outbound" && <div className="notice" style={{ gridColumn: "1 / -1" }}>{biz ? "It will schedule posts to your live accounts without anyone looking, in your business name. Anything with a [placeholder] still waits for you." : (v.kind === "reviews" ? "It will text and email customers asking for reviews without anyone looking, in your business name, up to your daily limit. Anything with a [placeholder], anything outside the sending hours, and anyone who wrote back or was contacted by the team in the meantime still waits for you." : v.kind === "reactivation" ? "It will text and email past customers without anyone looking, in your business name, up to your daily limit. Anything with a [placeholder], anything outside the sending hours, and anyone who wrote back or was contacted by the team in the meantime still waits for you." : v.kind === "appointment" ? "It will text and email people about their appointments without anyone looking, in your business name. Anything with a [placeholder], anything outside the sending hours, and anyone who wrote back or was contacted by the team in the meantime still waits for you." : v.kind === "follow_up" ? "It will text and email people who went quiet without anyone looking, in your business name. Anything with a [placeholder], anything outside the sending hours, and anyone who wrote back or was contacted by the team in the meantime still waits for you." : "It will text and email new leads without anyone looking, in your business name. Anything with a [placeholder], anything outside the sending hours, and anyone the team already contacted still waits for you.")}</div>}
        {!biz && v.kind !== "reviews" && <div className="field" style={{ gridColumn: "1 / -1" }}><label htmlFor={`${v.kind}_book`}>Booking link</label>
          <input id={`${v.kind}_book`} name="booking_link" className="input" inputMode="url" placeholder="https://… (optional)" defaultValue={v.config.booking_link} maxLength={300} /></div>}
        {v.kind === "follow_up" && <>
          <div className="field"><label htmlFor={`${v.kind}_qd`}>Wait this many days of silence</label>
            <input id={`${v.kind}_qd`} name="quiet_days" type="number" min={1} max={14} className="input" defaultValue={v.config.quiet_days} /></div>
          <div className="field"><label htmlFor={`${v.kind}_mt`}>Follow up at most</label>
            <input id={`${v.kind}_mt`} name="max_touches" type="number" min={1} max={5} className="input" defaultValue={v.config.max_touches} /></div>
        </>}
        {v.kind === "outbound" && <>
          <div className="field"><label htmlFor={`${v.kind}_sn`}>Emails are signed by</label>
            <input id={`${v.kind}_sn`} name="sender_name" className="input" placeholder="Jane Doe" defaultValue={v.config.sender_name} maxLength={80} /></div>
          <div className="field"><label htmlFor={`${v.kind}_sa`}>Business mailing address (required)</label>
            <input id={`${v.kind}_sa`} name="sender_address" className="input" placeholder="123 Main St, Austin TX 78701" defaultValue={v.config.sender_address} maxLength={240} /></div>
          <div className="field"><label htmlFor={`${v.kind}_qd2`}>Days between emails</label>
            <input id={`${v.kind}_qd2`} name="quiet_days" type="number" min={1} max={14} className="input" defaultValue={v.config.quiet_days} /></div>
          <div className="field"><label htmlFor={`${v.kind}_mt2`}>Emails in the sequence (1 to 5)</label>
            <input id={`${v.kind}_mt2`} name="max_touches" type="number" min={1} max={5} className="input" defaultValue={v.config.max_touches} /></div>
          <div className="field"><label htmlFor={`${v.kind}_mpd2`}>Write at most this many a day</label>
            <input id={`${v.kind}_mpd2`} name="max_per_day" type="number" min={1} max={50} className="input" defaultValue={v.config.max_per_day} /></div>
        </>}
        {v.kind === "reviews" && <>
          <div className="field" style={{ gridColumn: "1 / -1" }}><label htmlFor={`${v.kind}_rl`}>Your review link</label>
            <input id={`${v.kind}_rl`} name="review_link" className="input" inputMode="url" placeholder="https://g.page/r/… (your Google review link)" defaultValue={v.config.review_link} maxLength={300} /></div>
          <div className="field"><label htmlFor={`${v.kind}_rd`}>Ask this many hours after the visit</label>
            <input id={`${v.kind}_rd`} name="review_delay_hours" type="number" min={1} max={72} className="input" defaultValue={v.config.review_delay_hours} /></div>
          <div className="field"><label htmlFor={`${v.kind}_rpd`}>Ask at most this many people a day</label>
            <input id={`${v.kind}_rpd`} name="max_per_day" type="number" min={1} max={50} className="input" defaultValue={v.config.max_per_day} /></div>
        </>}
        {v.kind === "reactivation" && <>
          <div className="field"><label htmlFor={`${v.kind}_dd`}>Quiet for this many days</label>
            <input id={`${v.kind}_dd`} name="dormant_days" type="number" min={30} max={730} className="input" defaultValue={v.config.dormant_days} /></div>
          <div className="field"><label htmlFor={`${v.kind}_mpd`}>Write to at most this many people a day</label>
            <input id={`${v.kind}_mpd`} name="max_per_day" type="number" min={1} max={50} className="input" defaultValue={v.config.max_per_day} /></div>
          <div className="field" style={{ gridColumn: "1 / -1" }}><label htmlFor={`${v.kind}_lost`}>Also include</label>
            <label className="row" style={{ fontWeight: 400, color: "var(--ink)" }}><input id={`${v.kind}_lost`} type="checkbox" name="reactivate_lost" defaultChecked={v.config.reactivate_lost} /> Leads marked lost, not just past customers</label></div>
        </>}
        {v.kind === "appointment" && <div className="field"><label htmlFor={`${v.kind}_rh`}>Remind them this many hours before</label>
          <input id={`${v.kind}_rh`} name="remind_hours" type="number" min={1} max={72} className="input" defaultValue={v.config.remind_hours} /></div>}
        {biz && <>
          <div className="field"><label htmlFor={`${v.kind}_wk`}>Every Monday</label>
            <label className="row" style={{ fontWeight: 400, color: "var(--ink)" }}><input id={`${v.kind}_wk`} type="checkbox" name="weekly" defaultChecked={v.config.weekly} /> Plan the week's posts on its own</label></div>
          <div className="field"><label htmlFor={`${v.kind}_ppw`}>Posts per week</label>
            <input id={`${v.kind}_ppw`} name="posts_per_week" type="number" min={1} max={14} className="input" defaultValue={v.config.posts_per_week} /></div>
          <div className="field"><label htmlFor={`${v.kind}_vpw`}>Videos per week (0 = none)</label>
            <input id={`${v.kind}_vpw`} name="videos_per_week" type="number" min={0} max={5} className="input" defaultValue={v.config.videos_per_week} /></div>
        </>}
        <div className="field" style={{ gridColumn: "1 / -1" }}><label htmlFor={`${v.kind}_ins`}>Your instructions</label>
          <textarea id={`${v.kind}_ins`} name="instructions" className="textarea" maxLength={2000} defaultValue={v.config.instructions}
            placeholder={biz ? "Topics to cover, offers to push, things to avoid. For example: Lean on before-and-after stories. Promote the December booking special. Never post about pricing." : "What you sell, how you want to sound, what to offer first, what never to say. For example: Free 15 minute consult. Friendly, not pushy. Never mention pricing."} /></div>
        {!biz && <div className="field"><label htmlFor={`${v.kind}_from`}>Send between</label>
          <div className="row"><select id={`${v.kind}_from`} name="window_start" className="select" defaultValue={v.config.window_start} style={{ width: "auto" }}>{hours.slice(0, 24).map((h) => <option key={h} value={h}>{label(h)}</option>)}</select>
            <span className="muted">and</span>
            <select name="window_end" aria-label="Send until" className="select" defaultValue={v.config.window_end} style={{ width: "auto" }}>{hours.slice(1).map((h) => <option key={h} value={h}>{label(h)}</option>)}</select></div></div>}
        <div className="field"><label htmlFor={`${v.kind}_tz`}>Time zone</label>
          <input id={`${v.kind}_tz`} name="tz" className="input" defaultValue={v.config.tz} placeholder="America/New_York" maxLength={60} /></div>
        <div className="row" style={{ gridColumn: "1 / -1" }}>
          <button className="btn btn-primary btn-sm" disabled={pending}>{pending ? "Saving…" : "Save"}</button>
          {state?.error && <span role="alert" className="small err-text">{state.error}</span>}{state?.ok && <span role="status" className="small muted">{state.ok}</span>}
        </div>
      </form>
      <div className="row" style={{ marginTop: 14, paddingTop: 14, borderTop: "1px solid var(--line)" }}>
        {biz ? <>
          <textarea className="textarea" aria-label="What should the posts be about?" placeholder="What should the posts be about? Leave it empty to use your brand profile and instructions." value={brief} onChange={(e) => setBrief(e.target.value)} maxLength={3000} style={{ flexBasis: "100%", minHeight: 64 }} />
          <label className="row small muted">Posts <input type="number" min={1} max={14} className="input" value={count} onChange={(e) => setCount(Number(e.target.value) || 1)} style={{ width: 70 }} /></label>
          <label className="row small muted">of which videos <input type="number" min={0} max={5} className="input" value={vids} onChange={(e) => setVids(Math.max(0, Number(e.target.value) || 0))} style={{ width: 70 }} /></label>
          <button type="button" className="btn btn-primary btn-sm" disabled={testing} onClick={test}>{testing ? "Writing…" : "Create posts now"}</button>
          <span className="muted small" style={{ flexBasis: "100%" }}>Nothing is published. Each post appears above for you to read, reword and schedule. Videos take a few minutes to render and always need your approval. It writes for the accounts you have connected in GHL.</span>
        </> : <>
          <select className="select" aria-label="Try it on a contact" value={contact} onChange={(e) => setContact(e.target.value)} style={{ flex: 1, minWidth: 180 }}>
            <option value="">Try it on a contact…</option>{contacts.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
          <button type="button" className="btn btn-ghost btn-sm" disabled={!contact || testing} onClick={test}>{testing ? "Thinking…" : "Run a test"}</button>
          <span className="muted small" style={{ flexBasis: "100%" }}>A test never sends. It lands in the approvals above for you to read.</span>
        </>}
        {testMsg && <span role={testMsg.ok ? "status" : "alert"} className={`small ${testMsg.ok ? "muted" : "err-text"}`} style={{ flexBasis: "100%" }}>{testMsg.text}</span>}
      </div>
    </div>
  );
}
