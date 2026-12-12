import { ghl, type GhlResult } from "./ghl";

/**
 * GHL calendars: list them, find open times, book, move, cancel, and list what is booked.
 * Every payload here is written from GHL's public API shape and has NOT been tried against a live location.
 * It is one file so a wrong field name is a one-line fix. GHL's own error text is passed back to the person.
 * Needs the stored token to have the calendars.readonly and calendars/events.write scopes.
 */
const V = "2021-04-15";

export type Calendar = { id: string; name: string; minutes: number };
export type Status = "booked" | "confirmed" | "cancelled" | "showed" | "noshow";

/** GHL's appointment status word to ours. Unknown words count as booked, never as cancelled. */
export function mapStatus(s: unknown): Status {
  const t = String(s ?? "").toLowerCase().replace(/[^a-z]/g, "");
  if (t === "confirmed") return "confirmed";
  if (t === "cancelled" || t === "canceled" || t === "invalid") return "cancelled";
  if (t === "showed" || t === "completed") return "showed";
  if (t === "noshow") return "noshow";
  return "booked";
}
/** Our status to the word GHL expects. */
export const ghlStatus = (s: Status) => (s === "booked" ? "new" : s === "noshow" ? "noshow" : s);

export function parseCalendars(data: any): Calendar[] {
  const list: any[] = Array.isArray(data?.calendars) ? data.calendars : [];
  return list.filter((c) => c?.id && c.isActive !== false).map((c) => {
    const n = Number(c.slotDuration ?? c.appointmentDuration);
    const unit = String(c.slotDurationUnit ?? "mins").toLowerCase();
    const minutes = Number.isFinite(n) && n > 0 ? Math.round(unit.startsWith("hour") ? n * 60 : n) : 30;
    return { id: String(c.id), name: String(c.name ?? "Calendar"), minutes: Math.min(480, Math.max(5, minutes)) };
  });
}

/** Free-slot answers come as { "2026-12-14": { slots: [iso, ...] }, ... } (or the same with bare arrays). Returns sorted, de-duplicated ISO times. */
export function parseSlots(data: any): string[] {
  const out = new Set<string>();
  const take = (v: unknown) => { if (typeof v === "string" && !Number.isNaN(new Date(v).getTime())) out.add(new Date(v).toISOString()); };
  const walk = (v: any, depth: number) => {
    if (depth > 3 || v == null) return;
    if (Array.isArray(v)) { v.forEach((x) => (typeof x === "string" ? take(x) : walk(x, depth + 1))); return; }
    if (typeof v === "object") for (const [k, x] of Object.entries(v)) { if (k === "slots" || k === "dates" || /^\d{4}-\d{2}-\d{2}/.test(k) || depth === 0) walk(x, depth + 1); }
  };
  walk(data, 0);
  return [...out].sort();
}

/** One GHL appointment, from a webhook body or an events list, as a row for crm_appointments. Null when it lacks what a row needs. */
export function mapAppointment(a: any): { ghl_appointment_id: string; ghl_calendar_id: string | null; ghl_contact_id: string | null; title: string; start_at: string; end_at: string; status: Status } | null {
  const id = a?.id ?? a?.appointmentId ?? a?.eventId;
  const s = new Date(a?.startTime ?? a?.start_time ?? a?.start ?? NaN), e = new Date(a?.endTime ?? a?.end_time ?? a?.end ?? NaN);
  if (!id || Number.isNaN(s.getTime())) return null;
  // No end time: assume half an hour, so the row is still valid.
  const end = Number.isNaN(e.getTime()) || e <= s ? new Date(s.getTime() + 30 * 60_000) : e;
  return {
    ghl_appointment_id: String(id), ghl_calendar_id: a?.calendarId ? String(a.calendarId) : null, ghl_contact_id: a?.contactId ? String(a.contactId) : null,
    title: String(a?.title ?? a?.name ?? "Appointment").slice(0, 200), start_at: s.toISOString(), end_at: end.toISOString(), status: mapStatus(a?.appointmentStatus ?? a?.status),
  };
}

const fail = (r: Extract<GhlResult, { ok: false }>) => (r.skipped ? r.reason : `GHL said: ${r.reason}`);

export async function listCalendars(loc: string): Promise<{ ok: true; calendars: Calendar[] } | { ok: false; error: string }> {
  const r = await ghl(loc, "GET", (g) => `/calendars/?locationId=${encodeURIComponent(g)}`, undefined, V);
  return r.ok ? { ok: true, calendars: parseCalendars(r.data) } : { ok: false, error: fail(r) };
}

/** Open times for one calendar between two instants. `tz` is the viewer's IANA zone; GHL uses it to decide which day a slot is on. */
export async function freeSlots(loc: string, calendarId: string, fromMs: number, toMs: number, tz: string): Promise<{ ok: true; slots: string[] } | { ok: false; error: string }> {
  const r = await ghl(loc, "GET", `/calendars/${encodeURIComponent(calendarId)}/free-slots?startDate=${fromMs}&endDate=${toMs}&timezone=${encodeURIComponent(tz)}`, undefined, V);
  return r.ok ? { ok: true, slots: parseSlots(r.data) } : { ok: false, error: fail(r) };
}

export async function createAppointment(loc: string, a: { calendarId: string; ghlContactId: string; title: string; start: Date; end: Date }): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  const r = await ghl<any>(loc, "POST", (g) => "/calendars/events/appointments", (g) => ({
    calendarId: a.calendarId, locationId: g, contactId: a.ghlContactId, title: a.title, startTime: a.start.toISOString(), endTime: a.end.toISOString(),
    appointmentStatus: "confirmed", toNotify: true, ignoreDateRange: false,
  }), V);
  if (!r.ok) return { ok: false, error: fail(r) };
  const id = r.data?.id ?? r.data?.appointment?.id ?? r.data?.event?.id;
  return id ? { ok: true, id: String(id) } : { ok: false, error: "GHL accepted the booking but did not say its id. Run Sync from GHL." };
}

export async function updateAppointment(loc: string, ghlId: string, patch: { start?: Date; end?: Date; status?: Status; calendarId?: string }): Promise<{ ok: boolean; error?: string }> {
  const body: Record<string, unknown> = {};
  if (patch.start) body.startTime = patch.start.toISOString();
  if (patch.end) body.endTime = patch.end.toISOString();
  if (patch.status) body.appointmentStatus = ghlStatus(patch.status);
  if (patch.calendarId) body.calendarId = patch.calendarId;
  const r = await ghl(loc, "PUT", `/calendars/events/appointments/${encodeURIComponent(ghlId)}`, body, V);
  return r.ok ? { ok: true } : { ok: false, error: fail(r) };
}

/** Everything booked on the given calendars in a window. Used by Sync from GHL. */
export async function listEvents(loc: string, calendarIds: string[], fromMs: number, toMs: number): Promise<{ ok: true; events: any[] } | { ok: false; error: string }> {
  const events: any[] = [];
  for (const id of calendarIds) {
    const r = await ghl<any>(loc, "GET", (g) => `/calendars/events?locationId=${encodeURIComponent(g)}&calendarId=${encodeURIComponent(id)}&startTime=${fromMs}&endTime=${toMs}`, undefined, V);
    if (!r.ok) return { ok: false, error: fail(r) };
    for (const e of Array.isArray(r.data?.events) ? r.data.events : []) events.push({ calendarId: id, ...e });
  }
  return { ok: true, events };
}
