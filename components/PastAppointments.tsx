"use client";
import Link from "next/link";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { setAppointmentStatus } from "@/lib/appointments";
import { LocalTime } from "@/components/LocalTime";

export type PastRow = { id: string; title: string; end: string; contactId: string | null; contactName: string };

/** Appointments that are over but still marked booked. Reviews and no-show recovery only start once someone says what happened. */
export function PastAppointments({ rows }: { rows: PastRow[] }) {
  const router = useRouter();
  const [busy, start] = useTransition();
  const [msg, setMsg] = useState("");
  const set = (id: string, s: "showed" | "noshow") => start(async () => {
    const r = await setAppointmentStatus(id, s).catch(() => ({ ok: false, message: "That did not go through." }));
    setMsg(r.ok ? "" : r.message); router.refresh();
  });
  if (!rows.length) return null;
  return (
    <div className="card">
      <h2><span>Did these happen?</span><span className="pill today">{rows.length}</span></h2>
      <p className="muted small" style={{ marginTop: 0 }}>Mark what happened. Review requests and no-show messages start from this.</p>
      <div className="list">{rows.map((r) => (
        <div className="list-item" key={r.id}>
          <div className="body"><strong>{r.contactId ? <Link href={`/contacts/${r.contactId}`}>{r.contactName}</Link> : r.contactName}</strong><p className="muted small" style={{ margin: 0 }}>{r.title} · <LocalTime iso={r.end} /></p></div>
          <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => set(r.id, "showed")}>Showed up</button>
          <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => set(r.id, "noshow")}>No-show</button>
        </div>))}</div>
      {msg && <span role="alert" className="small err-text">{msg}</span>}
    </div>
  );
}
