"use client";
import { useActionState, useEffect, useState, useTransition } from "react";
import { sendMessage, type SendState } from "@/lib/actions";
import { aiDraft } from "@/lib/ai";

export function ReplyForm({ defaultSubject = "", contactId, defaultChannel, hasPhone, hasEmail }: { defaultSubject?: string; contactId: string; defaultChannel: "sms" | "email"; hasPhone: boolean; hasEmail: boolean }) {
  const [state, action, pending] = useActionState<SendState, FormData>(sendMessage.bind(null, contactId), null);
  const [channel, setChannel] = useState<"sms" | "email">(defaultChannel === "email" && hasEmail ? "email" : hasPhone ? "sms" : "email");
  const [subject, setSubject] = useState(defaultSubject);
  const [body, setBody] = useState("");
  const [aiError, setAiError] = useState<string | null>(null);
  const [drafting, startDraft] = useTransition();
  useEffect(() => { if (state?.sent) { setBody(""); setSubject(defaultSubject); } }, [state]);

  const draft = () => startDraft(async () => {
    setAiError(null);
    // Anything already typed is passed along as direction for the draft.
    const r = await aiDraft(contactId, channel, body);
    if ("error" in r) { setAiError(r.error); return; }
    setBody(r.body);
    if (channel === "email") setSubject(r.subject);
  });

  return (
    <form action={action} className="reply">
      {state?.error && <div className="notice err" role="alert">{state.error}</div>}
      {aiError && <div className="notice err" role="alert">{aiError}</div>}
      {state?.sent && !body && <div className="notice" role="status">Sent.</div>}
      <div className="row">
        <select name="channel" className="select" aria-label="Channel" value={channel} onChange={(e) => setChannel(e.target.value as "sms" | "email")} style={{ width: 110 }}>
          <option value="sms" disabled={!hasPhone}>Text</option>
          <option value="email" disabled={!hasEmail}>Email</option>
        </select>
        {channel === "email" && <input name="subject" className="input" placeholder="Subject" aria-label="Subject" required value={subject} onChange={(e) => setSubject(e.target.value)} style={{ flex: 1, minWidth: 160 }} />}
      </div>
      <textarea name="body" className="textarea" placeholder={channel === "sms" ? "Write a text, or jot a few words and let AI draft it…" : "Write an email, or jot a few words and let AI draft it…"} aria-label="Message" required value={body} onChange={(e) => setBody(e.target.value)} style={{ minHeight: channel === "email" ? 160 : 80 }} />
      <div className="row">
        <button className="btn btn-primary btn-sm" disabled={pending || drafting}>{pending ? "Sending…" : channel === "sms" ? "Send text" : "Send email"}</button>
        <button type="button" className="btn btn-ghost btn-sm" onClick={draft} disabled={pending || drafting}>{drafting ? "Drafting…" : "Draft with AI"}</button>
        <span className="muted small">You review every draft. Nothing sends until you press send.</span>
      </div>
    </form>
  );
}
