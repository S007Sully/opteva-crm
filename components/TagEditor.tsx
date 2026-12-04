"use client";
import { useState, useTransition } from "react";
import { changeTag } from "@/lib/actions";

export function TagEditor({ contactId, initial, suggestions, canWrite }: { contactId: string; initial: string[]; suggestions: string[]; canWrite: boolean }) {
  const [tags, setTags] = useState(initial);
  const [text, setText] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const run = (tag: string, mode: "add" | "remove") => start(async () => {
    setErr(null);
    try {
      const r = await changeTag(contactId, tag, mode);
      if ("error" in r) setErr(r.error); else { setTags(r.tags); if (mode === "add") setText(""); }
    } catch { setErr("Could not save. Try again."); }
  });
  const left = suggestions.filter((s) => !tags.some((t) => t.toLowerCase() === s.toLowerCase())).slice(0, 8);
  return (
    <div>
      <div className="row" style={{ flexWrap: "wrap", gap: 6, marginBottom: 8 }}>
        {tags.map((t) => (
          <span className="tag" key={t}>{t}{canWrite && <button type="button" onClick={() => run(t, "remove")} disabled={pending} aria-label={`Remove tag ${t}`} style={{ marginLeft: 6, background: "none", border: 0, cursor: "pointer", color: "inherit", font: "inherit" }}>×</button>}</span>
        ))}
        {!tags.length && <span className="muted small">No tags yet.</span>}
      </div>
      {canWrite && (
        <form onSubmit={(e) => { e.preventDefault(); if (text.trim()) run(text, "add"); }} className="row">
          <input className="input" list={`tags-${contactId}`} value={text} onChange={(e) => setText(e.target.value)} placeholder="Add a tag" aria-label="Add a tag" maxLength={50} style={{ flex: 1 }} />
          <datalist id={`tags-${contactId}`}>{left.map((s) => <option key={s} value={s} />)}</datalist>
          <button className="btn btn-ghost btn-sm" disabled={pending || !text.trim()}>Add</button>
        </form>
      )}
      {err && <p role="alert" className="small err-text" style={{ margin: "6px 0 0" }}>{err}</p>}
    </div>
  );
}
