"use client";
import Link from "next/link";
import { useEffect, useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { bookAppointment, getSlots, moveAppointment, setAppointmentStatus, syncAppointments } from "@/lib/appointments";

export type ApptRow = { id: string; title: string; start: string; end: string; status: string; calendar: string | null; contactId: string | null; contactName: string | null };
export type CalOpt = { id: string; name: string; minutes: number };
export type ContactOpt = { id: string; name: string; detail: string };

const tzName = () => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const time = (iso: string) => new Date(iso).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
const dayLabel = (d: Date) => d.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" });
const pill: Record<string, string> = { booked: "today", confirmed: "customer", cancelled: "lead", showed: "customer", noshow: "overdue" };
const word: Record<string, string> = { booked: "Booked", confirmed: "Confirmed", cancelled: "Cancelled", showed: "Showed up", noshow: "No-show" };

/** Pick an open time on a calendar. Reads GHL's free slots for the chosen day, in the viewer's time zone. */
function SlotPicker({ calendarId, onPick, picked }: { calendarId: string; onPick: (iso: string) => void; picked: string }) {
  const tomorrow = useMemo(() => { const d = new Date(); d.setDate(d.getDate() + 1); return ymd(d); }, []);
  const [day, setDay] = useState(tomorrow);
  const [slots, setSlots] = useState<string[]>([]);
  const [note, setNote] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    if (!calendarId || !day) return;
    let live = true;
    setLoading(true); setNote(null);
    getSlots(calendarId, day, tzName()).then((r) => { if (live) { setSlots(r.slots); setNote(r.message ?? null); } }).catch(() => { if (live) { setSlots([]); setNote("Could not load times."); } }).finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [calendarId, day]);
  return (
    <div>
      <div className="field"><label htmlFor="slot-day">Date</label><input id="slot-day" type="date" className="input" value={day} min={ymd(new Date())} onChange={(e) => setDay(e.target.value)} style={{ maxWidth: 220 }} /></div>
      <div role="group" aria-label="Open times" className="row" style={{ flexWrap: "wrap", gap: 8, minHeight: 44 }}>
        {loading && <span className="muted small">Looking for open times…</span>}
        {!loading && slots.map((s) => <button type="button" key={s} className={`btn btn-sm ${picked === s ? "btn-primary" : "btn-ghost"}`} aria-pressed={picked === s} onClick={() => onPick(s)}>{time(s)}</button>)}
        {!loading && !slots.length && note && <span className="muted small">{note}</span>}
      </div>
    </div>
  );
}

function BookForm({ calendars, contacts, preselect }: { calendars: CalOpt[]; contacts: ContactOpt[]; preselect: string }) {
  const router = useRouter();
  const [q, setQ] = useState("");
  const [contact, setContact] = useState(contacts.some((c) => c.id === preselect) ? preselect : "");
  const [cal, setCal] = useState(calendars[0]?.id ?? "");
  const [slot, setSlot] = useState("");
  const [title, setTitle] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, start] = useTransition();
  const shown = useMemo(() => { const t = q.trim().toLowerCase(); return (t ? contacts.filter((c) => (c.name + " " + c.detail).toLowerCase().includes(t)) : contacts).slice(0, 60); }, [q, contacts]);
  const book = () => start(async () => {
    setMsg(null);
    const r = await bookAppointment(contact, cal, slot, title, tzName()).catch(() => ({ ok: false, message: "That did not go through." }));
    setMsg({ ok: r.ok, text: r.message });
    if (r.ok) { setSlot(""); setTitle(""); router.refresh(); }
  });
  return (
    <div className="card ai">
      <h2>Book an appointment</h2>
      <div className="form-grid">
        <div className="field"><label htmlFor="bk-find">Who</label>
          <input id="bk-find" className="input" placeholder="Search by name, email or phone" value={q} onChange={(e) => setQ(e.target.value)} />
          <select aria-label="Contact" className="select" size={4} value={contact} onChange={(e) => setContact(e.target.value)} style={{ marginTop: 6 }}>
            {shown.map((c) => <option key={c.id} value={c.id}>{c.name}{c.detail ? ` · ${c.detail}` : ""}</option>)}
          </select>
          {!contacts.length && <span className="small muted">No contacts synced from GHL yet.</span>}
        </div>
        <div style={{ display: "grid", gap: 12 }}>
          <div className="field"><label htmlFor="bk-cal">Calendar</label>
            <select id="bk-cal" className="select" value={cal} onChange={(e) => { setCal(e.target.value); setSlot(""); }}>{calendars.map((c) => <option key={c.id} value={c.id}>{c.name} · {c.minutes} min</option>)}</select></div>
          <SlotPicker calendarId={cal} picked={slot} onPick={setSlot} />
        </div>
      </div>
      <div className="field" style={{ marginTop: 12 }}><label htmlFor="bk-title">Title (optional)</label><input id="bk-title" className="input" maxLength={120} placeholder="For example: Free consultation" value={title} onChange={(e) => setTitle(e.target.value)} /></div>
      <div className="row" style={{ marginTop: 12 }}>
        <button className="btn btn-primary" disabled={busy || !contact || !cal || !slot} onClick={book}>{busy ? "Booking…" : slot ? `Book ${time(slot)}` : "Pick a time"}</button>
        <span className="small muted">GHL sends its own confirmation if your calendar is set up to.</span>
        {msg && <span role={msg.ok ? "status" : "alert"} className={`small ${msg.ok ? "muted" : "err-text"}`}>{msg.text}</span>}
      </div>
    </div>
  );
}

function Row({ a, canWrite, calendars }: { a: ApptRow; canWrite: boolean; calendars: CalOpt[] }) {
  const router = useRouter();
  const [moving, setMoving] = useState(false);
  const [slot, setSlot] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const run = (fn: () => Promise<{ ok: boolean; message: string }>) => start(async () => { setMsg(null); const r = await fn().catch(() => ({ ok: false, message: "That did not go through." })); if (!r.ok) setMsg(r.message); else { setMoving(false); setSlot(""); router.refresh(); } });
  const live = a.status === "booked" || a.status === "confirmed";
  const past = new Date(a.end).getTime() < Date.now();
  return (
    <div className="list-item" style={{ flexWrap: "wrap" }}>
      <div style={{ width: 86, flex: "none", fontWeight: 600 }}>{time(a.start)}<div className="muted small" style={{ fontWeight: 400 }}>to {time(a.end)}</div></div>
      <div className="body" style={{ minWidth: 180 }}>
        <strong>{a.title}</strong>
        <p>{a.contactId ? <Link href={`/contacts/${a.contactId}`}>{a.contactName ?? "Contact"}</Link> : a.contactName ?? "No contact linked"}{a.calendar ? ` · ${a.calendar}` : ""}</p>
        {msg && <p role="alert" className="small err-text">{msg}</p>}
      </div>
      <span className={`pill ${pill[a.status] ?? "lead"}`}>{word[a.status] ?? a.status}</span>
      {canWrite && (
        <div className="row" style={{ flexBasis: "100%", justifyContent: "flex-end" }}>
          {live && !past && <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => setMoving((m) => !m)}>{moving ? "Close" : "Reschedule"}</button>}
          {live && past && <><button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => run(() => setAppointmentStatus(a.id, "showed"))}>Showed up</button><button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => run(() => setAppointmentStatus(a.id, "noshow"))}>No-show</button></>}
          {live && <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => { if (confirm("Cancel this appointment?")) run(() => setAppointmentStatus(a.id, "cancelled")); }}>Cancel</button>}
        </div>
      )}
      {moving && <MoveBox cal={calendars.find((c) => c.name === a.calendar) ?? calendars[0]} slot={slot} setSlot={setSlot} busy={busy} onMove={() => run(() => moveAppointment(a.id, slot, tzName()))} />}
    </div>
  );
}

function MoveBox({ cal, slot, setSlot, busy, onMove }: { cal: CalOpt | undefined; slot: string; setSlot: (s: string) => void; busy: boolean; onMove: () => void }) {
  if (!cal) return <p className="small muted" style={{ flexBasis: "100%" }}>Connect GHL to see open times.</p>;
  return (
    <div style={{ flexBasis: "100%" }}>
      <SlotPicker calendarId={cal.id} picked={slot} onPick={setSlot} />
      <button className="btn btn-primary btn-sm" disabled={busy || !slot} onClick={onMove}>{busy ? "Moving…" : slot ? `Move to ${time(slot)}` : "Pick a new time"}</button>
    </div>
  );
}

export function Calendar({ appts, calendars, contacts, canWrite, ghlReady, calError, preselect }: { appts: ApptRow[]; calendars: CalOpt[]; contacts: ContactOpt[]; canWrite: boolean; ghlReady: boolean; calError: string | null; preselect: string }) {
  const router = useRouter();
  const [tab, setTab] = useState<"up" | "past">("up");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, start] = useTransition();
  const sync = () => start(async () => { setMsg(null); const r = await syncAppointments().catch(() => ({ ok: false, message: "That did not finish." })); setMsg({ ok: r.ok, text: r.message }); router.refresh(); });
  // Grouped by the viewer's own day. Computed after load so the server's time zone never decides which day a booking is on.
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => { setNow(Date.now()); }, [appts]);
  const list = useMemo(() => {
    if (now == null) return [];
    const up = tab === "up";
    return appts.filter((a) => (up ? new Date(a.end).getTime() >= now : new Date(a.end).getTime() < now)).sort((x, y) => (up ? 1 : -1) * (new Date(x.start).getTime() - new Date(y.start).getTime()));
  }, [appts, tab, now]);
  const groups = useMemo(() => {
    const m = new Map<string, { label: string; rows: ApptRow[] }>();
    for (const a of list) { const d = new Date(a.start); const k = ymd(d); if (!m.has(k)) m.set(k, { label: dayLabel(d), rows: [] }); m.get(k)!.rows.push(a); }
    return [...m.values()];
  }, [list]);
  return (
    <>
      {canWrite && ghlReady && calendars.length > 0 && <BookForm calendars={calendars} contacts={contacts} preselect={preselect} />}
      {canWrite && ghlReady && !calendars.length && <div className="notice err" role="alert">{calError ?? "No calendars found in GHL for this business."}</div>}
      {canWrite && !ghlReady && <div className="notice err" role="alert">GHL is not connected for this business, so booking is off.</div>}
      <div className="card">
        <h2 style={{ flexWrap: "wrap", gap: 8 }}>
          <span>Appointments</span>
          <span className="row" style={{ flexWrap: "wrap" }}>
            <button className={`btn btn-sm ${tab === "up" ? "btn-primary" : "btn-ghost"}`} onClick={() => setTab("up")} aria-pressed={tab === "up"}>Upcoming</button>
            <button className={`btn btn-sm ${tab === "past" ? "btn-primary" : "btn-ghost"}`} onClick={() => setTab("past")} aria-pressed={tab === "past"}>Past week</button>
            {canWrite && ghlReady && <button className="btn btn-ghost btn-sm" disabled={busy} onClick={sync}>{busy ? "Syncing…" : "Sync from GHL"}</button>}
          </span>
        </h2>
        {msg && <p role={msg.ok ? "status" : "alert"} className={`small ${msg.ok ? "muted" : "err-text"}`}>{msg.text}</p>}
        {groups.length ? groups.map((g) => (
          <div key={g.label}>
            <h3 style={{ fontSize: 13, margin: "14px 0 0", color: "var(--muted)", textTransform: "uppercase", letterSpacing: ".06em" }}>{g.label}</h3>
            <div className="list">{g.rows.map((a) => <Row key={a.id} a={a} canWrite={canWrite} calendars={calendars} />)}</div>
          </div>
        )) : <div className="empty"><strong>{tab === "up" ? "Nothing booked." : "Nothing in the past week."}</strong>{tab === "up" ? "Booked appointments show here and on Today. Use Sync from GHL to pull in ones booked elsewhere." : ""}</div>}
      </div>
    </>
  );
}
