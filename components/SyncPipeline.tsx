"use client";
import { useActionState } from "react";
import { syncPipeline, type SyncState } from "@/lib/actions";

export function SyncPipeline({ disabled }: { disabled?: boolean }) {
  const [state, action, pending] = useActionState<SyncState, FormData>(syncPipeline, null);
  return (
    <form action={action} className="row">
      <button className="btn btn-primary btn-sm" disabled={disabled || pending}>{pending ? "Syncing…" : "Sync stages from GHL"}</button>
      {state?.error && <span className="notice err" role="alert">{state.error}</span>}
      {state?.ok && <span className="notice" role="status">{state.ok}</span>}
    </form>
  );
}
