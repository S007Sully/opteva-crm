"use client";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { backfillStep, type BackfillCursor } from "@/lib/backfill";

const phaseLabel = { stages: "Linking pipeline", contacts: "Importing contacts", deals: "Importing deals", messages: "Importing conversations" };

export function Backfill({ disabled }: { disabled?: boolean }) {
  const router = useRouter();
  const [running, setRunning] = useState(false);
  const [cursor, setCursor] = useState<BackfillCursor | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [finished, setFinished] = useState(false);
  const stop = useRef(false);

  async function run(from: BackfillCursor | null) {
    setRunning(true); setError(null); setNote(null); setFinished(false); stop.current = false;
    let c = from;
    try {
      for (let i = 0; i < 2000 && !stop.current; i++) {
        const r = await backfillStep(c);
        c = r.cursor; setCursor(r.cursor);
        if (r.note) setNote(r.note);
        if (r.error) { setError(r.error); break; }
        if (r.done) { setFinished(true); break; }
      }
    } catch {
      setError("The import was interrupted. Resume to carry on from where it stopped.");
    }
    setRunning(false);
    router.refresh();
  }

  const n = cursor?.counts;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      <div className="row">
        {!running && <button className="btn btn-primary btn-sm" disabled={disabled} onClick={() => run(null)}>{cursor ? "Run again from the start" : "Import from GHL"}</button>}
        {!running && cursor && !finished && <button className="btn btn-ghost btn-sm" onClick={() => run(cursor)}>Resume</button>}
        {running && <button className="btn btn-ghost btn-sm" onClick={() => { stop.current = true; }}>Stop</button>}
        {running && cursor && <span className="muted small" role="status">{phaseLabel[cursor.phase]}…</span>}
      </div>
      {n && <p className="small" style={{ margin: 0 }} aria-live="polite"><strong>{n.contacts}</strong> contacts · <strong>{n.deals}</strong> deals · <strong>{n.messages}</strong> messages{finished ? " imported." : ""}</p>}
      {note && <div className="notice">{note}</div>}
      {error && <div className="notice err" role="alert">{error}</div>}
    </div>
  );
}
