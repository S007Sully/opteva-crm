"use client";
import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { aiAsk, runAssistantAction, type ChatTurn, type ProposedAction } from "@/lib/ai";

const starters = [
  "What should I focus on today?",
  "Which deals have gone quiet?",
  "Add a task to follow up with my newest lead tomorrow.",
  "Who is waiting on a reply from us?",
];

type Card = ProposedAction & { state: "pending" | "running" | "done" | "failed" | "dismissed"; note?: string; locked?: boolean };
type Turn = { role: "user" | "assistant"; content: string; cards?: Card[] };

const outcome = (c: Card) =>
  c.state === "done" ? "confirmed and done" : c.state === "failed" ? `confirmed but failed: ${c.note ?? "unknown error"}`
  : c.state === "dismissed" ? "dismissed by the user" : "not confirmed yet";

/** The model only sees text, so each proposal and what happened to it is flattened into the turn. */
const flatten = (turns: Turn[]): ChatTurn[] => turns.map((t) => ({
  role: t.role,
  content: [t.content, ...(t.cards ?? []).map((c) => `[Proposed: ${c.title}: ${c.detail.replace(/\s+/g, " ").slice(0, 300)} (${outcome(c)})]`)].join("\n"),
}));

export function Assistant({ business, canWrite, contactId, compact }: { business: string; canWrite: boolean; contactId?: string | null; compact?: boolean }) {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const router = useRouter();
  const [copied, setCopied] = useState<string | null>(null);
  const copy = async (i: string, text: string) => {
    try { await navigator.clipboard.writeText(text); setCopied(i); setTimeout(() => setCopied((c) => (c === i ? null : c)), 1800); } catch { setError("Copy was blocked by the browser. Select the text and copy it manually."); }
  };
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => { end.current?.scrollIntoView({ block: "nearest" }); }, [turns, pending]);

  const send = (q: string) => {
    const question = q.trim();
    if (!question || pending) return;
    const next: Turn[] = [...turns, { role: "user", content: question }];
    setTurns(next); setText(""); setError(null);
    start(async () => {
      const r = await aiAsk(flatten(next), { contactId });
      if ("error" in r) setError(r.error);
      else setTurns([...next, { role: "assistant", content: r.answer, cards: r.actions.map((a) => ({ ...a, state: "pending" as const })) }]);
    });
  };

  const patch = (key: string, p: Partial<Card>) =>
    setTurns((ts) => ts.map((t) => (t.cards ? { ...t, cards: t.cards.map((c) => (c.key === key ? { ...c, ...p } : c)) } : t)));

  const confirm = async (c: Card) => {
    if (c.state !== "pending" && c.state !== "failed") return;
    patch(c.key, { state: "running", note: undefined });
    try {
      const r = await runAssistantAction(c.tool, c.input);
      patch(c.key, { state: r.ok ? "done" : "failed", note: r.message });
      if (r.ok) router.refresh();
    } catch {
      // Unknown outcome: a message may already have gone out, so never offer a blind retry for a send.
      patch(c.key, { state: "failed", locked: c.tool === "send_message", note: c.tool === "send_message" ? "Lost the connection mid-send. Check the inbox before sending again." : "Could not reach the server. Check the record before trying again." });
    }
  };

  return (
    <div className={compact ? "chat compact" : "card chat"}>
      {!turns.length && (
        <div className="empty" style={{ paddingBottom: 8 }}>
          <strong>{contactId ? "Ask about this contact, or anything else." : `Ask anything about ${business}.`}</strong>
          {canWrite
            ? "The assistant reads your pipeline, contacts, tasks and recent conversations. It can prepare tasks, notes, deals and messages for you. Nothing runs until you confirm it."
            : "The assistant reads your pipeline, contacts, tasks and recent conversations. It can advise, but it cannot change anything."}
          <div className="row" style={{ justifyContent: "center", marginTop: 16 }}>
            {starters.filter((s) => canWrite || !s.startsWith("Add")).map((s) => <button key={s} className="btn btn-ghost btn-sm" onClick={() => send(s)}>{s}</button>)}
          </div>
        </div>
      )}
      <div className="messages" aria-live="polite">
        {turns.map((t, i) => (
          <div key={i} className="turn">
            <div className={`msg ${t.role === "user" ? "out" : ""}`}>{t.content}</div>
            {t.role === "assistant" && <button type="button" className="copy-btn" onClick={() => copy(`t${i}`, t.content)} aria-live="polite">{copied === `t${i}` ? "Copied" : "Copy"}</button>}
            {t.cards?.map((c) => (
              <div key={c.key} className={`action ${c.state}`}>
                <div className="action-body">
                  <strong>{c.title}</strong>
                  <p>{c.detail}</p>
                  <button type="button" className="copy-btn" onClick={() => copy(`c${c.key}`, c.detail)} aria-live="polite">{copied === `c${c.key}` ? "Copied" : "Copy text"}</button>
                  {c.note && <span className={`small ${c.state === "failed" ? "err-text" : "muted"}`} role="status">{c.note}</span>}
                  {c.state === "dismissed" && <span className="small muted">Dismissed.</span>}
                </div>
                {!c.locked && (c.state === "pending" || c.state === "failed" || c.state === "running") && (
                  <div className="row">
                    <button className="btn btn-primary btn-sm" disabled={c.state === "running"} onClick={() => confirm(c)}>
                      {c.state === "running" ? "Working…" : c.state === "failed" ? "Try again" : c.tool === "send_message" ? "Send" : "Confirm"}
                    </button>
                    <button className="btn btn-ghost btn-sm" disabled={c.state === "running"} onClick={() => patch(c.key, { state: "dismissed", note: undefined })}>Dismiss</button>
                  </div>
                )}
              </div>
            ))}
          </div>
        ))}
        {pending && <div className="msg muted" role="status">Thinking…</div>}
        <div ref={end} />
      </div>
      {error && <div className="notice err" role="alert" style={{ marginTop: 12 }}>{error}</div>}
      <form className="reply" onSubmit={(e) => { e.preventDefault(); send(text); }}>
        <textarea className="textarea" aria-label="Your question" placeholder={canWrite ? "Ask a question, or ask for a task, note, deal or message…" : "Ask about deals, contacts, follow-ups…"} value={text} onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(text); } }} />
        <div className="row">
          <button className="btn btn-primary btn-sm" disabled={pending || !text.trim()}>Ask</button>
          {turns.length > 0 && <button type="button" className="btn btn-ghost btn-sm" onClick={() => { setTurns([]); setError(null); }} disabled={pending}>New conversation</button>}
        </div>
      </form>
    </div>
  );
}
