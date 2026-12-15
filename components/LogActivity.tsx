"use client";
import { useActionState, useEffect, useRef, useState } from "react";
import { logActivity, type LogState } from "@/lib/actions";

export function LogActivity({ contactId }: { contactId: string }) {
  const [open, setOpen] = useState(false);
  const [state, action, pending] = useActionState<LogState, FormData>(logActivity.bind(null, contactId), null);
  const ref = useRef<HTMLFormElement>(null);
  useEffect(() => { if (state?.ok) { ref.current?.reset(); setOpen(false); } }, [state]);

  if (!open) return <button type="button" className="btn btn-ghost btn-sm" onClick={() => setOpen(true)}>＋ Log activity</button>;
  return (
    <form ref={ref} action={action} className="log-form">
      {state?.error && <div className="notice err" role="alert">{state.error}</div>}
      <div className="row">
        <select name="kind" className="select" aria-label="What happened" defaultValue="call" style={{ flex: 1, minWidth: 110 }}>
          <option value="call">Call</option><option value="sms">Text</option><option value="email">Email</option><option value="note">Note</option>
        </select>
        <select name="direction" className="select" aria-label="Direction" defaultValue="outbound" style={{ flex: 1, minWidth: 110 }}>
          <option value="outbound">We reached out</option><option value="inbound">They reached out</option>
        </select>
      </div>
      <textarea name="body" className="textarea" aria-label="What happened" placeholder="What happened? What’s next?" required maxLength={4000} />
      <div className="row">
        <button className="btn btn-primary btn-sm" disabled={pending}>{pending ? "Saving…" : "Save activity"}</button>
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => setOpen(false)}>Cancel</button>
      </div>
    </form>
  );
}
