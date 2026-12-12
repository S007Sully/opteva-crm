import { LABEL_TEXT, type Label, type Urgency } from "@/lib/triageDefs";

export type TriageView = { label: Label; urgency: Urgency; summary: string; suggestion: string };
const pill = (l: Label, u: Urgency) => (u === "urgent" || l === "needs_help" ? "overdue" : l === "wants_to_book" ? "customer" : l === "question" || l === "pricing" || l === "other" ? "today" : "lead");

/** A small label on a conversation: what the last message is about, and "Urgent" when it cannot wait. */
export function TriageChip({ t }: { t: TriageView }) {
  return <span className={`pill ${pill(t.label, t.urgency)}`} title={t.summary}>{t.urgency === "urgent" ? "Urgent · " : ""}{LABEL_TEXT[t.label]}</span>;
}

/** The one-line read of the open conversation: what they want and what to do next. */
export function TriageNote({ t }: { t: TriageView }) {
  return (
    <div className="notice" style={{ marginBottom: 10 }}>
      <TriageChip t={t} /> <strong>{t.summary}</strong>{t.suggestion ? <span className="muted"> Next: {t.suggestion}</span> : null}
    </div>
  );
}
