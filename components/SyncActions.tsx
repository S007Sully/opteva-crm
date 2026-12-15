"use client";
import { useActionState } from "react";
import { reconnect, syncNow } from "@/lib/actions";
import type { SyncState } from "@/lib/actions";

/** Sync now and Reconnect for the GHL connection card. Each reports its result inline. */
export function SyncActions({ ready }: { ready: boolean }) {
  const [a, doSync, syncing] = useActionState<SyncState, FormData>(syncNow, null);
  const [b, doReconnect, checking] = useActionState<SyncState, FormData>(reconnect, null);
  const msg = a ?? b;
  return (
    <div className="row" style={{ marginTop: 14 }}>
      <form action={doSync}><button className="btn btn-primary btn-sm" disabled={!ready || syncing}>{syncing ? "Syncing…" : "Sync now"}</button></form>
      <form action={doReconnect}><button className="btn btn-sm" disabled={checking}>{checking ? "Checking…" : "Reconnect"}</button></form>
      {msg?.error && <span className="notice err" role="alert">{msg.error}</span>}
      {msg?.ok && <span className="notice" role="status">{msg.ok}</span>}
    </div>
  );
}
