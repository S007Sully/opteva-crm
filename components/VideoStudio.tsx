"use client";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { createVideo, deleteVideo, proposeEdit, revertVideo, saveVideo, type VideoScene } from "@/lib/video";

export type VideoRow = {
  id: string; title: string; brief: string | null; scenes: VideoScene[]; original_scenes: VideoScene[];
  captions: boolean; voice: "warm" | "clear" | "energetic"; brand_style: boolean; status: "draft" | "ready"; updated_at: string;
};
const total = (s: VideoScene[]) => s.reduce((a, x) => a + x.seconds, 0);
const mmss = (n: number) => `00:${String(n).padStart(2, "0")}`;
const SCOPES = ["Script", "Captions", "Voiceover", "Brand style"] as const;

export function NewVideo({ first }: { first: boolean }) {
  const router = useRouter();
  const [brief, setBrief] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <div className="card">
      <h2>{first ? "Make your first video" : "New video"}</h2>
      <p className="muted">Who is it for, and what should they do after watching? A sentence or two is enough.</p>
      <textarea className="textarea" value={brief} onChange={(e) => setBrief(e.target.value)} placeholder="Try: A 25-second welcome for new patients, friendly, ending with a prompt to book their first visit." aria-label="Video brief" />
      {err && <p role="alert" className="notice err">{err}</p>}
      <div className="row" style={{ marginTop: 12 }}>
        <button className="btn btn-primary" disabled={pending} onClick={() => start(async () => {
          setErr(null); const r = await createVideo(brief);
          if ("error" in r) setErr(r.error); else router.push(`/video?id=${r.id}`);
        })}>{pending ? "Writing the script…" : "Write the script"}</button>
      </div>
    </div>
  );
}

export function VideoEditor({ v }: { v: VideoRow }) {
  const router = useRouter();
  const [scenes, setScenes] = useState(v.scenes);
  const [captions, setCaptions] = useState(v.captions);
  const [voice, setVoice] = useState(v.voice);
  const [brandStyle, setBrandStyle] = useState(v.brand_style);
  const [ask, setAsk] = useState("");
  const [scope, setScope] = useState<string[]>(["Script"]);
  const [proposal, setProposal] = useState<{ summary: string; scenes: VideoScene[] } | null>(null);
  const [preview, setPreview] = useState<number | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const say = (m: string) => { setMsg(m); setTimeout(() => setMsg(null), 2500); };
  const save = (patch: Parameters<typeof saveVideo>[1], ok = "Saved") => start(async () => { const r = await saveVideo(v.id, patch); if (r.ok) say(ok); else setErr(r.error ?? "Could not save."); });
  const shown = proposal?.scenes ?? scenes;
  const len = total(shown);
  const scene = preview !== null ? shown[preview] : null;
  const copy = () => navigator.clipboard.writeText(`${v.title}\n\n${shown.map((s, i) => `Scene ${i + 1} (${s.seconds}s)\nSay: ${s.line}\nShow: ${s.visual}`).join("\n\n")}`).then(() => say("Script copied"));

  return (
    <>
      <div className="grid two">
        <div className="card">
          <h2><span>{v.title}</span><span className="pill">{v.status === "ready" ? "Ready" : "Draft"} · {mmss(len)}</span></h2>
          <div className="vprev" aria-live="polite">
            {scene ? <><small>Scene {preview! + 1} · {scene.seconds}s</small><strong>{scene.line}</strong>{captions && <span className="vcap">{scene.line}</span>}<em>{scene.visual}</em></>
              : <button type="button" className="vplay" aria-label="Preview the first scene" onClick={() => setPreview(0)}>▶</button>}
          </div>
          <div className="row" style={{ marginTop: 12 }}>
            <button className="btn btn-ghost btn-sm" onClick={() => setPreview((p) => (p === null ? 0 : (p + 1) % shown.length))}>{preview === null ? "▶ Preview" : "Next scene →"}</button>
            <button className="btn btn-ghost btn-sm" onClick={copy}>Copy script</button>
            <button className="btn btn-ghost btn-sm" onClick={() => save({ status: v.status === "ready" ? "draft" : "ready" }, "Status updated")}>{v.status === "ready" ? "Back to draft" : "Mark ready"}</button>
            <button className="btn btn-primary btn-sm" disabled title="Rendering a finished video file is not connected yet">Export video</button>
          </div>
          <p className="small muted" style={{ marginTop: 8 }}>The script, shot list and timing are saved. Rendering to a video file is not connected yet.</p>
        </div>

        <div className="card ai">
          <h2><span>Edit with AI</span><span className="pill active">✧ Copilot</span></h2>
          <p className="muted">Describe a change in plain language. Your original draft stays available.</p>
          <textarea className="textarea" value={ask} onChange={(e) => setAsk(e.target.value)} aria-label="What to change" placeholder="Try: Make the intro shorter and add a warm call to book." />
          <div className="row" style={{ margin: "10px 0" }}>
            {SCOPES.map((s) => <button key={s} type="button" aria-pressed={scope.includes(s)} className={`tchip ${scope.includes(s) ? "on" : ""}`} onClick={() => setScope((c) => c.includes(s) ? c.filter((x) => x !== s) : [...c, s])}>{s}</button>)}
          </div>
          {err && <p role="alert" className="notice err">{err}</p>}
          <button className="btn btn-primary" disabled={pending} onClick={() => start(async () => {
            setErr(null); const r = await proposeEdit(v.id, ask, scope);
            if ("error" in r) setErr(r.error); else { setProposal(r); setPreview(0); }
          })}>{pending && !proposal ? "Thinking…" : "Generate edit"}</button>
          {proposal && (
            <div className="vprop">
              <strong>Suggested edit</strong><p>{proposal.summary}</p>
              <p className="small muted">Previewing it now. Nothing is saved until you apply it.</p>
              <div className="row">
                <button className="btn btn-primary btn-sm" disabled={pending} onClick={() => start(async () => {
                  const r = await saveVideo(v.id, { scenes: proposal.scenes }); if (r.ok) { setScenes(proposal.scenes); setProposal(null); setAsk(""); say("Edit applied"); } else setErr(r.error ?? "Could not save.");
                })}>Apply</button>
                <button className="btn btn-ghost btn-sm" onClick={() => { setProposal(null); setPreview(null); }}>Discard</button>
              </div>
            </div>
          )}
          <div className="vopts">
            <label><input type="checkbox" checked={captions} onChange={(e) => { setCaptions(e.target.checked); save({ captions: e.target.checked }); }} /> Captions on</label>
            <label><input type="checkbox" checked={brandStyle} onChange={(e) => { setBrandStyle(e.target.checked); save({ brand_style: e.target.checked }); }} /> Brand style</label>
            <label>Voiceover <select className="select" value={voice} onChange={(e) => { const x = e.target.value as VideoRow["voice"]; setVoice(x); save({ voice: x }); }}>
              <option value="warm">Warm</option><option value="clear">Clear</option><option value="energetic">Energetic</option></select></label>
          </div>
        </div>
      </div>

      <div className="card">
        <h2><span>Timeline</span><span className="pill">{mmss(0)} — {mmss(len)}</span></h2>
        <div className="vtl" role="list" aria-label="Scenes">
          {shown.map((s, i) => (
            <button key={i} type="button" role="listitem" className={`vseg ${preview === i ? "on" : ""}`} style={{ flex: s.seconds }} onClick={() => setPreview(i)} title={s.line}>
              <b>{i + 1}</b><span>{s.line}</span><i>{s.seconds}s</i>
            </button>
          ))}
        </div>
        <div className="vtrack"><span>Voiceover</span><div style={{ background: "#dfe6f3" }} /></div>
        <div className="vtrack"><span>Captions</span><div style={{ background: captions ? "#e9c990" : "#eef0f2" }} /></div>
        <div className="row" style={{ marginTop: 14 }}>
          <button className="btn btn-ghost btn-sm" disabled={pending} onClick={() => start(async () => { await revertVideo(v.id); setScenes(v.original_scenes); setProposal(null); say("Back to the original draft"); router.refresh(); })}>Restore original draft</button>
          <button className="btn btn-ghost btn-sm" disabled={pending} onClick={() => { if (confirm("Delete this video?")) start(async () => { await deleteVideo(v.id); router.push("/video"); }); }}>Delete</button>
          {msg && <span className="pill active" role="status">{msg}</span>}
        </div>
      </div>
    </>
  );
}
