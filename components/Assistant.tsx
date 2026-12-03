"use client";
import { useEffect, useRef, useState, useTransition } from "react";
import { aiAsk, type ChatTurn } from "@/lib/ai";

const starters = [
  "What should I focus on today?",
  "Which deals have gone quiet?",
  "Summarise this week's new leads.",
  "Who is waiting on a reply from us?",
];

export function Assistant({ business }: { business: string }) {
  const [turns, setTurns] = useState<ChatTurn[]>([]);
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => { end.current?.scrollIntoView({ block: "nearest" }); }, [turns, pending]);

  const send = (q: string) => {
    const question = q.trim();
    if (!question || pending) return;
    const next: ChatTurn[] = [...turns, { role: "user", content: question }];
    setTurns(next); setText(""); setError(null);
    start(async () => {
      const r = await aiAsk(next);
      if ("error" in r) setError(r.error);
      else setTurns([...next, { role: "assistant", content: r.answer }]);
    });
  };

  return (
    <div className="card chat">
      {!turns.length && (
        <div className="empty" style={{ paddingBottom: 8 }}>
          <strong>Ask anything about {business}.</strong>
          The assistant reads your pipeline, contacts, tasks and recent conversations. It can advise, but it cannot change anything.
          <div className="row" style={{ justifyContent: "center", marginTop: 16 }}>
            {starters.map((s) => <button key={s} className="btn btn-ghost btn-sm" onClick={() => send(s)}>{s}</button>)}
          </div>
        </div>
      )}
      <div className="messages" aria-live="polite">
        {turns.map((t, i) => <div key={i} className={`msg ${t.role === "user" ? "out" : ""}`}>{t.content}</div>)}
        {pending && <div className="msg muted" role="status">Thinking…</div>}
        <div ref={end} />
      </div>
      {error && <div className="notice err" role="alert" style={{ marginTop: 12 }}>{error}</div>}
      <form className="reply" onSubmit={(e) => { e.preventDefault(); send(text); }}>
        <textarea className="textarea" aria-label="Your question" placeholder="Ask about deals, contacts, follow-ups…" value={text} onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(text); } }} />
        <div className="row">
          <button className="btn btn-primary btn-sm" disabled={pending || !text.trim()}>Ask</button>
          {turns.length > 0 && <button type="button" className="btn btn-ghost btn-sm" onClick={() => { setTurns([]); setError(null); }} disabled={pending}>New conversation</button>}
        </div>
      </form>
    </div>
  );
}
