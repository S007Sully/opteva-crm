"use client";
import { useState, useTransition } from "react";
import { aiBrief, type BriefResult } from "@/lib/ai";

const tone = { hot: "overdue", warm: "today", cold: "lead" } as const;

export function AiBrief({ contactId }: { contactId: string }) {
  const [res, setRes] = useState<BriefResult | null>(null);
  const [pending, start] = useTransition();
  const run = () => start(async () => setRes(await aiBrief(contactId)));
  const ok = res && !("error" in res) ? res : null;

  return (
    <div className="card ai">
      <h2><span>AI brief</span>{ok && <span className={`pill ${tone[ok.temperature]}`} style={{ textTransform: "capitalize" }}>{ok.temperature}</span>}</h2>
      {!res && !pending && <p className="muted small" style={{ margin: "0 0 12px" }}>A summary of this contact, how warm they are, and the best next step.</p>}
      {pending && <p className="muted small" role="status" style={{ margin: "0 0 12px" }}>Reading the history…</p>}
      {res && "error" in res && <div className="notice err" role="alert" style={{ marginBottom: 12 }}>{res.error}</div>}
      {ok && !pending && (
        <div style={{ display: "flex", flexDirection: "column", gap: 10, marginBottom: 12 }}>
          <p style={{ margin: 0 }}>{ok.summary}</p>
          <p className="small muted" style={{ margin: 0 }}>{ok.reason}</p>
          <div className="notice"><strong>Next step:</strong> {ok.next_step}</div>
        </div>
      )}
      <button className="btn btn-ghost btn-sm" onClick={run} disabled={pending}>{pending ? "Working…" : res ? "Refresh" : "Generate brief"}</button>
    </div>
  );
}
