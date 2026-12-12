"use client";
import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { createVideo, deleteVideo, retryVideo, sendVideoToApprovals } from "@/lib/videos";

export type VideoRow = {
  id: string; title: string; status: string; progress: number; error: string | null; videoUrl: string | null; posterUrl: string | null;
  format: "9:16" | "1:1" | "16:9"; seconds: number; segments: { label: string; seconds: number }[]; brief: string; ago: string; waitedMin: number;
};
const ASPECT = { "9:16": "9 / 16", "1:1": "1 / 1", "16:9": "16 / 9" } as const;
const SHAPES = [["9:16", "Vertical · Reels, TikTok, Shorts"], ["1:1", "Square · Feed"], ["16:9", "Landscape · YouTube, web"]] as const;
const pad = (n: number) => String(n).padStart(2, "0");
const tomorrow10 = () => { const d = new Date(Date.now() + 86400e3); d.setHours(10, 0, 0, 0); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`; };

/** Write a brief, get a planned and rendered video. Everything already made is listed below it. */
export function VideoStudio({ rows, connected }: { rows: VideoRow[]; connected: boolean }) {
  const router = useRouter();
  const [brief, setBrief] = useState("");
  const [format, setFormat] = useState<string>("9:16");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, start] = useTransition();
  const active = rows.some((r) => r.status === "queued" || r.status === "rendering");
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => router.refresh(), 4000);
    return () => clearInterval(t);
  }, [active, router]);
  const make = () => start(async () => {
    setMsg(null);
    const r = await createVideo(brief, format).catch(() => ({ ok: false, message: "That did not finish. Try again." }));
    setMsg({ ok: r.ok, text: r.message });
    if (r.ok) { setBrief(""); router.refresh(); }
  });
  return (
    <>
      <div className="card ai">
        <h2>New video</h2>
        <p className="muted" style={{ marginTop: 0 }}>Say what the video should cover. opteva plans the scenes, writes the on-screen text from your brief only, and renders it in your brand colors. It uses only facts you give it.</p>
        <textarea className="textarea" aria-label="What should the video cover?" maxLength={1500} style={{ minHeight: 96 }} value={brief} onChange={(e) => setBrief(e.target.value)}
          placeholder="For example: A 20 second video for new customers. Hook: you lose leads when you reply late. Three steps: we answer in under a minute, follow up until they book, and remind them the day before. End with: book a free demo." />
        <div className="row" style={{ marginTop: 10 }}>
          <select className="select" aria-label="Shape" value={format} onChange={(e) => setFormat(e.target.value)} style={{ width: "auto" }}>{SHAPES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
          <button className="btn btn-primary" disabled={busy || brief.trim().length < 8} onClick={make}>{busy ? "Planning… about 30 seconds" : "Plan and render"}</button>
          {msg && <span role={msg.ok ? "status" : "alert"} className={`small ${msg.ok ? "muted" : "err-text"}`}>{msg.text}</span>}
        </div>
        <p className="small muted" style={{ marginBottom: 0 }}>Graphics and text for now. Voiceover, your own footage and music come later.</p>
      </div>

      <div className="card">
        <h2><span>Your videos</span><span className="pill lead">{rows.length}</span></h2>
        {rows.length ? <div className="list">{rows.map((r) => <Video key={r.id} r={r} connected={connected} />)}</div>
          : <div className="empty"><strong>No videos yet.</strong>Write a brief above and the first one will appear here.</div>}
      </div>
    </>
  );
}

function Video({ r, connected }: { r: VideoRow; connected: boolean }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [caption, setCaption] = useState("");
  const [when, setWhen] = useState(tomorrow10);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, start] = useTransition();
  const run = (fn: () => Promise<{ ok: boolean; message: string }>, after?: () => void) => start(async () => {
    setMsg(null);
    const x = await fn().catch(() => ({ ok: false, message: "That did not go through." }));
    setMsg({ ok: x.ok, text: x.message });
    if (x.ok) { after?.(); router.refresh(); }
  });
  const total = r.segments.reduce((a, s) => a + s.seconds, 0) || 1;
  const wide = r.format === "16:9";
  const status = r.status === "done" ? null : r.status === "failed" ? "Failed" : r.status === "queued" ? (r.waitedMin > 3 ? "Waiting for a render worker. Is it running?" : "In the queue") : `Rendering… ${r.progress}%`;
  return (
    <div className="list-item" style={{ alignItems: "flex-start", gap: 16, flexWrap: "wrap" }}>
      <div style={{ width: wide ? 280 : r.format === "1:1" ? 200 : 150, maxWidth: "100%", flex: "none" }}>
        {r.status === "done" && r.videoUrl
          // eslint-disable-next-line jsx-a11y/media-has-caption
          ? <video controls playsInline preload="metadata" poster={r.posterUrl ?? undefined} src={r.videoUrl} style={{ width: "100%", aspectRatio: ASPECT[r.format], borderRadius: 10, background: "#000" }} />
          : <div style={{ width: "100%", aspectRatio: ASPECT[r.format], borderRadius: 10, background: "linear-gradient(145deg,#182b63,#185c8d)", color: "#fff", display: "grid", placeItems: "center", textAlign: "center", padding: 10, fontSize: 12 }}>{status}</div>}
      </div>
      <div className="body" style={{ flex: 1, minWidth: 240 }}>
        <strong>{r.title}</strong> <span className="muted small">· {r.seconds}s · {r.format} · {r.ago}</span>
        <p className="muted small" style={{ margin: "4px 0 8px" }}>{r.brief}</p>
        <div role="img" aria-label={`Scenes: ${r.segments.map((s) => `${s.label} ${s.seconds} seconds`).join(", ")}`} style={{ display: "flex", gap: 2, height: 26, marginBottom: 10 }}>
          {r.segments.map((s, i) => <div key={i} title={`${s.label} · ${s.seconds}s`} style={{ flex: s.seconds / total, minWidth: 0, background: i % 2 ? "var(--aqua)" : "var(--steel)", color: "#fff", borderRadius: 4, fontSize: 10, display: "grid", placeItems: "center", overflow: "hidden", whiteSpace: "nowrap" }}>{s.label}</div>)}
        </div>
        {r.status === "rendering" && <div style={{ height: 6, background: "#eef2f6", borderRadius: 3, overflow: "hidden", marginBottom: 8 }}><div style={{ width: `${r.progress}%`, height: "100%", background: "var(--aqua)" }} /></div>}
        {r.status === "failed" && <p className="small err-text" style={{ margin: "0 0 8px" }}>{r.error ?? "The render failed."}</p>}
        <div className="row">
          {r.status === "done" && <button className="btn btn-primary btn-sm" disabled={!connected || busy} onClick={() => setOpen((o) => !o)}>{open ? "Hide" : "Make a post"}</button>}
          {r.status === "done" && !connected && <span className="small muted">Connect GHL to post.</span>}
          {r.status === "failed" && <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => run(() => retryVideo(r.id))}>Retry</button>}
          <button className="btn btn-ghost btn-sm" disabled={busy || r.status === "rendering"} onClick={() => { if (confirm("Delete this video?")) run(() => deleteVideo(r.id)); }}>Delete</button>
          {msg && <span role={msg.ok ? "status" : "alert"} className={`small ${msg.ok ? "muted" : "err-text"}`}>{msg.text}</span>}
        </div>
        {open && r.status === "done" && (
          <div style={{ marginTop: 12 }}>
            <div className="field"><label htmlFor={`${r.id}_cap`}>Caption</label>
              <textarea id={`${r.id}_cap`} className="textarea" maxLength={3000} value={caption} onChange={(e) => setCaption(e.target.value)} style={{ minHeight: 80 }} placeholder="What goes with the video. You can reword it per network when you approve." /></div>
            <div className="field"><label htmlFor={`${r.id}_when`}>Post at (your time)</label><input id={`${r.id}_when`} type="datetime-local" className="input" value={when} onChange={(e) => setWhen(e.target.value)} /></div>
            <button className="btn btn-primary btn-sm" disabled={busy || !caption.trim()} onClick={() => run(() => sendVideoToApprovals(r.id, caption, Number.isNaN(new Date(when).getTime()) ? "" : new Date(when).toISOString()), () => { setOpen(false); setCaption(""); })}>{busy ? "Working…" : "Send to approvals"}</button>
            <span className="small muted"> Nothing is posted until you approve it on Today.</span>
          </div>
        )}
      </div>
    </div>
  );
}
