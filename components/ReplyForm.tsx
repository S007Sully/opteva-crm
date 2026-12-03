"use client";
import { useActionState, useEffect, useRef, useState } from "react";
import { sendMessage, type SendState } from "@/lib/actions";

export function ReplyForm({ contactId, defaultChannel, hasPhone, hasEmail }: { contactId: string; defaultChannel: "sms" | "email"; hasPhone: boolean; hasEmail: boolean }) {
  const [state, action, pending] = useActionState<SendState, FormData>(sendMessage.bind(null, contactId), null);
  const [channel, setChannel] = useState<"sms" | "email">(defaultChannel === "email" && hasEmail ? "email" : hasPhone ? "sms" : "email");
  const ref = useRef<HTMLFormElement>(null);
  useEffect(() => { if (state?.sent) ref.current?.reset(); }, [state]);

  return (
    <form ref={ref} action={action} className="reply">
      {state?.error && <div className="notice err" role="alert">{state.error}</div>}
      {state?.sent && <div className="notice" role="status">Sent.</div>}
      <div className="row">
        <select name="channel" className="select" aria-label="Channel" value={channel} onChange={(e) => setChannel(e.target.value as "sms" | "email")} style={{ width: 110 }}>
          <option value="sms" disabled={!hasPhone}>Text</option>
          <option value="email" disabled={!hasEmail}>Email</option>
        </select>
        {channel === "email" && <input name="subject" className="input" placeholder="Subject" aria-label="Subject" required style={{ flex: 1, minWidth: 160 }} />}
      </div>
      <textarea name="body" className="textarea" placeholder={channel === "sms" ? "Write a text…" : "Write an email…"} aria-label="Message" required />
      <div><button className="btn btn-primary btn-sm" disabled={pending}>{pending ? "Sending…" : channel === "sms" ? "Send text" : "Send email"}</button></div>
    </form>
  );
}
