"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { aiContent, type ContentKind } from "@/lib/ai";
import { deleteContent, saveContent } from "@/lib/studio";
import { SendPiece } from "./SendPiece";

type Piece = { label: string; subject: string; body: string };
export type SavedDraft = { id: string; kind: ContentKind; title: string; brief: string | null; pieces: Piece[]; updated_at: string };

const kinds: { id: ContentKind; label: string; hint: string; platforms?: string[]; counted: boolean }[] = [
  { id: "social", label: "Social post", hint: "A new service, a client win, a behind the scenes moment…", platforms: ["Instagram", "Facebook", "LinkedIn", "TikTok", "X", "Google Business Profile"], counted: true },
  { id: "email", label: "Email", hint: "A launch, a seasonal offer, a nurture sequence for new leads…", counted: true },
  { id: "sms", label: "Text campaign", hint: "A reminder, a limited offer, a reactivation nudge…", counted: true },
  { id: "ad", label: "Ad copy", hint: "The offer, who it is for, and where the ad sends people…", platforms: ["Facebook and Instagram", "Google Search", "LinkedIn", "TikTok"], counted: true },
  { id: "blog", label: "Blog draft", hint: "The topic, the reader, and the point you want to land…", counted: false },
];
const tones = ["Brand default", "Friendly", "Professional", "Bold", "Playful", "Urgent", "Educational"];
const kindLabel = (k: string) => kinds.find((x) => x.id === k)?.label ?? k;

export function Studio({ business, hasBrand, drafts, tags, ghl }: { business: string; hasBrand: boolean; drafts: SavedDraft[]; tags: string[]; ghl: { ready: boolean; detail: string } }) {
  const router = useRouter();
  const [kind, setKind] = useState<ContentKind>("social");
  const [platform, setPlatform] = useState("Instagram");
  const [brief, setBrief] = useState("");
  const [audience, setAudience] = useState("");
  const [tone, setTone] = useState(tones[0]);
  const [count, setCount] = useState(3);
  const [doc, setDoc] = useState<{ id: string | null; kind: ContentKind; title: string; brief: string | null; pieces: Piece[] } | null>(null);
  const [dirty, setDirty] = useState(false);
  const [sending, setSending] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [generating, startGen] = useTransition();
  const [saving, startSave] = useTransition();
  const k = kinds.find((x) => x.id === kind)!;

  const pick = (id: ContentKind) => { setKind(id); const p = kinds.find((x) => x.id === id)?.platforms; if (p) setPlatform(p[0]); };
  const generate = () => {
    if (dirty && !window.confirm("Replace the current draft? Unsaved edits will be lost.")) return;
    setError(null); setStatus(null);
    startGen(async () => {
      const r = await aiContent({ kind, brief, platform: k.platforms ? platform : undefined, audience, tone: tone === tones[0] ? undefined : tone, count: k.counted ? count : 1 });
      if ("error" in r) { setError(r.error); return; }
      setDoc({ id: null, kind, title: r.title, brief, pieces: r.pieces }); setDirty(true); setSending(null);
      setStatus(r.usedBrand ? "Written from your saved brand profile. Review before using." : "No brand profile is saved for this business, so this is in a neutral voice.");
    });
  };
  const edit = (i: number, p: Partial<Piece>) => { setDoc((d) => d && { ...d, pieces: d.pieces.map((x, j) => (j === i ? { ...x, ...p } : x)) }); setDirty(true); };
  const save = () => doc && startSave(async () => {
    setError(null);
    const r = await saveContent(doc);
    if ("error" in r) { setError(r.error); return; }
    setDoc({ ...doc, id: r.id }); setDirty(false); setStatus("Saved."); router.refresh();
  });
  const copy = async (p: Piece) => {
    try { await navigator.clipboard.writeText(p.subject ? `${p.subject}\n\n${p.body}` : p.body); setStatus(`Copied “${p.label}”.`); }
    catch { setStatus("Copy was blocked by the browser. Select the text and copy it manually."); }
  };
  const open = (d: SavedDraft) => {
    if (dirty && !window.confirm("Open this draft? Unsaved edits will be lost.")) return;
    setDoc({ id: d.id, kind: d.kind, title: d.title, brief: d.brief, pieces: d.pieces }); setDirty(false); setSending(null); setStatus(null); setError(null);
    if (d.brief) setBrief(d.brief); pick(d.kind);
  };
  const remove = async (d: SavedDraft) => {
    if (!window.confirm(`Delete “${d.title}”? This cannot be undone.`)) return;
    const r = await deleteContent(d.id);
    if (!r.ok) { setError("Could not delete that draft."); return; }
    if (doc?.id === d.id) { setDoc(null); setDirty(false); }
    router.refresh();
  };

  return (
    <div className="grid studio">
      <div className="card">
        <h2>What do you need?</h2>
        <div className="row" role="group" aria-label="Content type" style={{ marginBottom: 14 }}>
          {kinds.map((x) => <button key={x.id} type="button" className={`btn btn-sm ${x.id === kind ? "btn-primary" : "btn-ghost"}`} aria-pressed={x.id === kind} onClick={() => pick(x.id)}>{x.label}</button>)}
        </div>
        <form className="stack" onSubmit={(e) => { e.preventDefault(); generate(); }}>
          <div className="field"><label htmlFor="s_brief">Brief</label>
            <textarea id="s_brief" className="textarea" style={{ minHeight: 120 }} required minLength={8} maxLength={4000} placeholder={k.hint} value={brief} onChange={(e) => setBrief(e.target.value)} />
          </div>
          <div className="form-grid">
            {k.platforms && <div className="field"><label htmlFor="s_platform">Platform</label>
              <select id="s_platform" className="select" value={platform} onChange={(e) => setPlatform(e.target.value)}>{k.platforms.map((p) => <option key={p}>{p}</option>)}</select></div>}
            <div className="field"><label htmlFor="s_tone">Tone</label>
              <select id="s_tone" className="select" value={tone} onChange={(e) => setTone(e.target.value)}>{tones.map((t) => <option key={t}>{t}</option>)}</select></div>
            {k.counted && <div className="field"><label htmlFor="s_count">{kind === "email" ? "Emails in sequence" : "Options"}</label>
              <select id="s_count" className="select" value={count} onChange={(e) => setCount(Number(e.target.value))}>{[1, 2, 3, 4, 5].map((n) => <option key={n}>{n}</option>)}</select></div>}
            <div className="field"><label htmlFor="s_aud">Audience (optional)</label>
              <input id="s_aud" className="input" maxLength={300} placeholder="Defaults to your brand profile" value={audience} onChange={(e) => setAudience(e.target.value)} /></div>
          </div>
          <div className="row">
            <button className="btn btn-primary" disabled={generating || brief.trim().length < 8}>{generating ? "Writing…" : doc ? "Write again" : "Write it"}</button>
            {!hasBrand && <span className="small muted">No brand profile saved for {business} yet. Content will use a neutral voice.</span>}
          </div>
        </form>
        {error && <div className="notice err" role="alert" style={{ marginTop: 12 }}>{error}</div>}

        <h2 style={{ marginTop: 28 }}>Saved drafts</h2>
        {drafts.length ? (
          <div className="list">
            {drafts.map((d) => (
              <div className="list-item" key={d.id}>
                <div className="body"><strong>{d.title}</strong><p>{kindLabel(d.kind)} · {d.pieces.length} {d.pieces.length === 1 ? "piece" : "pieces"} · {d.updated_at.slice(0, 10)}</p></div>
                <div className="row">
                  <button className="btn btn-ghost btn-sm" onClick={() => open(d)} aria-label={`Open ${d.title}`}>Open</button>
                  <button className="btn btn-ghost btn-sm" onClick={() => remove(d)} aria-label={`Delete ${d.title}`}>Delete</button>
                </div>
              </div>
            ))}
          </div>
        ) : <div className="empty"><strong>Nothing saved yet.</strong>Drafts you save show up here for the whole team.</div>}
      </div>

      <div className="card ai">
        {doc ? (
          <div className="stack">
            <div className="row" style={{ justifyContent: "space-between" }}>
              <span className="pill">{kindLabel(doc.kind)}</span>
              <button className="btn btn-primary btn-sm" onClick={save} disabled={saving || (!dirty && !!doc.id)}>{saving ? "Saving…" : !dirty && doc.id ? "Saved" : "Save draft"}</button>
            </div>
            <div className="field"><label htmlFor="s_title">Title</label>
              <input id="s_title" className="input" maxLength={120} value={doc.title} onChange={(e) => { setDoc({ ...doc, title: e.target.value }); setDirty(true); }} /></div>
            {status && <div className="notice" role="status">{status}</div>}
            {doc.pieces.map((p, i) => (
              <div className="piece" key={i}>
                <div className="row" style={{ justifyContent: "space-between" }}>
                  <strong>{p.label}</strong>
                  <div className="row">
                    <button className="btn btn-ghost btn-sm" onClick={() => copy(p)}>Copy</button>
                    <button className="btn btn-ghost btn-sm" aria-expanded={sending === i} onClick={() => setSending(sending === i ? null : i)}>Send…</button>
                  </div>
                </div>
                {(p.subject || doc.kind === "email" || doc.kind === "ad" || doc.kind === "blog") && (
                  <input className="input" aria-label={`${p.label}: ${doc.kind === "email" ? "subject" : "headline"}`} value={p.subject} onChange={(e) => edit(i, { subject: e.target.value })} />
                )}
                <textarea className="textarea" aria-label={`${p.label}: copy`} rows={Math.min(24, Math.max(4, Math.ceil(p.body.length / 70) + p.body.split("\n").length))} value={p.body} onChange={(e) => edit(i, { body: e.target.value })} />
                <span className="small muted">{p.body.length} characters</span>
                {sending === i && <SendPiece key={i} piece={p} kind={doc.kind} title={doc.title} tags={tags} ghl={ghl} onClose={() => setSending(null)} />}
              </div>
            ))}
          </div>
        ) : (
          <div className="empty">
            <strong>{generating ? "Writing your draft…" : "Your draft appears here."}</strong>
            Pick a format, describe what you want, and edit the result before you use it. Nothing is sent until you choose Send and confirm.
          </div>
        )}
      </div>
    </div>
  );
}
