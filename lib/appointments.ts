"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createAppointment, freeSlots, listCalendars, listEvents, mapAppointment, updateAppointment, type Status } from "./calendar";
import { fullName, getContext } from "./context";
import { supabaseAdmin, supabaseServer } from "./supabase/server";

type R = { ok: boolean; message: string };
const id = z.string().uuid();
const validTz = (tz: string) => { try { new Intl.DateTimeFormat("en-US", { timeZone: tz }); return true; } catch { return false; } };
const fmt = (d: Date, tz: string) => d.toLocaleString("en-US", { timeZone: tz, weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

/** Open times on one calendar for one day, in the viewer's time zone. */
export async function getSlots(calendarId: string, day: string, tz: string): Promise<{ ok: boolean; slots: string[]; message?: string }> {
  const ctx = await getContext();
  if (!ctx.current || !ctx.canWrite) return { ok: false, slots: [], message: "Your access is read-only." };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !validTz(tz) || !calendarId) return { ok: false, slots: [], message: "Pick a calendar and a date." };
  // The viewer's whole day. Built from the date and zone, then widened by a day each side so zone edges cannot hide a slot.
  const noon = new Date(`${day}T12:00:00Z`).getTime();
  const r = await freeSlots(ctx.current.id, calendarId, noon - 36 * 3600e3, noon + 36 * 3600e3, tz);
  if (!r.ok) return { ok: false, slots: [], message: r.error };
  const key = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
  const slots = r.slots.filter((s) => key(new Date(s)) === day && new Date(s).getTime() > Date.now());
  return { ok: true, slots, message: slots.length ? undefined : "No open times that day." };
}

/** Book an appointment through GHL, then keep a copy here so it shows up at once. GHL decides whether the time is really free. */
export async function bookAppointment(contactId: string, calendarId: string, startIso: string, title: string, tz: string): Promise<R> {
  const ctx = await getContext();
  if (!ctx.current || !ctx.canWrite || !id.safeParse(contactId).success) return { ok: false, message: "Your access is read-only." };
  const start = new Date(startIso);
  if (Number.isNaN(start.getTime()) || start.getTime() < Date.now() - 5 * 60_000) return { ok: false, message: "Pick a time in the future." };
  const sb = await supabaseServer();
  const { data: c } = await sb.from("crm_contacts").select("id, first_name, last_name, email, ghl_contact_id").eq("id", contactId).eq("location_id", ctx.current.id).maybeSingle();
  if (!c) return { ok: false, message: "That contact is not in this business." };
  if (!c.ghl_contact_id) return { ok: false, message: "This contact is not in GHL yet, so it cannot be booked there." };
  const cals = await listCalendars(ctx.current.id);
  if (!cals.ok) return { ok: false, message: cals.error };
  const cal = cals.calendars.find((x) => x.id === calendarId);
  if (!cal) return { ok: false, message: "That calendar is not available." };
  const end = new Date(start.getTime() + cal.minutes * 60_000);
  const name = fullName(c);
  const heading = String(title ?? "").trim().slice(0, 120) || `${cal.name} with ${name}`;
  const r = await createAppointment(ctx.current.id, { calendarId, ghlContactId: c.ghl_contact_id, title: heading, start, end });
  if (!r.ok) return { ok: false, message: r.error };
  const db = supabaseAdmin();
  const base = { agency_id: ctx.current.agency_id, location_id: ctx.current.id };
  await db.from("crm_appointments").upsert({ ...base, contact_id: c.id, ghl_appointment_id: r.id, ghl_calendar_id: calendarId, calendar_name: cal.name, title: heading, start_at: start.toISOString(), end_at: end.toISOString(), status: "confirmed", created_by: ctx.userId, updated_at: new Date().toISOString() }, { onConflict: "location_id,ghl_appointment_id" });
  await db.from("crm_activities").insert({ ...base, contact_id: c.id, kind: "note", body: `Appointment booked: ${heading}, ${fmt(start, validTz(tz) ? tz : "UTC")}.`, author_id: ctx.userId });
  revalidatePath("/calendar"); revalidatePath("/");
  return { ok: true, message: `Booked ${name} for ${fmt(start, validTz(tz) ? tz : "UTC")}.` };
}

async function mine(apptId: string) {
  const ctx = await getContext();
  if (!ctx.current || !ctx.canWrite || !id.safeParse(apptId).success) return null;
  const sb = await supabaseServer();
  const { data } = await sb.from("crm_appointments").select("id, agency_id, location_id, contact_id, ghl_appointment_id, ghl_calendar_id, title, start_at, end_at, status").eq("id", apptId).eq("location_id", ctx.current.id).maybeSingle();
  return data ? { ctx, appt: data } : null;
}

/** Cancel, or mark as showed / no-show / confirmed. Changed in GHL first. */
export async function setAppointmentStatus(apptId: string, status: Status): Promise<R> {
  const m = await mine(apptId);
  if (!m) return { ok: false, message: "That appointment is not in this business." };
  if (!["booked", "confirmed", "cancelled", "showed", "noshow"].includes(status)) return { ok: false, message: "Unknown status." };
  if (m.appt.ghl_appointment_id) {
    const r = await updateAppointment(m.appt.location_id, m.appt.ghl_appointment_id, { status });
    if (!r.ok) return { ok: false, message: r.error ?? "GHL would not change it." };
  }
  await supabaseAdmin().from("crm_appointments").update({ status, updated_at: new Date().toISOString() }).eq("id", apptId);
  revalidatePath("/calendar"); revalidatePath("/");
  return { ok: true, message: status === "cancelled" ? "Cancelled." : "Updated." };
}

/** Move an appointment to another open time on the same calendar. */
export async function moveAppointment(apptId: string, startIso: string, tz: string): Promise<R> {
  const m = await mine(apptId);
  if (!m) return { ok: false, message: "That appointment is not in this business." };
  const start = new Date(startIso);
  if (Number.isNaN(start.getTime()) || start.getTime() < Date.now() - 5 * 60_000) return { ok: false, message: "Pick a time in the future." };
  const len = new Date(m.appt.end_at).getTime() - new Date(m.appt.start_at).getTime();
  const end = new Date(start.getTime() + len);
  if (m.appt.ghl_appointment_id) {
    const r = await updateAppointment(m.appt.location_id, m.appt.ghl_appointment_id, { start, end });
    if (!r.ok) return { ok: false, message: r.error ?? "GHL would not move it." };
  }
  await supabaseAdmin().from("crm_appointments").update({ start_at: start.toISOString(), end_at: end.toISOString(), status: "confirmed", updated_at: new Date().toISOString() }).eq("id", apptId);
  if (m.appt.contact_id) await supabaseAdmin().from("crm_activities").insert({ agency_id: m.appt.agency_id, location_id: m.appt.location_id, contact_id: m.appt.contact_id, kind: "note", body: `Appointment moved to ${fmt(start, validTz(tz) ? tz : "UTC")}.`, author_id: m.ctx.userId });
  revalidatePath("/calendar"); revalidatePath("/");
  return { ok: true, message: `Moved to ${fmt(start, validTz(tz) ? tz : "UTC")}.` };
}

/** Pull what GHL has booked (60 days back, 120 ahead) into the CRM. Safe to run any time: keyed on the GHL id. */
export async function syncAppointments(): Promise<R> {
  const ctx = await getContext();
  if (!ctx.current || !ctx.canWrite) return { ok: false, message: "Your access is read-only." };
  const cals = await listCalendars(ctx.current.id);
  if (!cals.ok) return { ok: false, message: cals.error };
  if (!cals.calendars.length) return { ok: false, message: "No calendars found in GHL for this business." };
  const now = Date.now();
  const ev = await listEvents(ctx.current.id, cals.calendars.map((c) => c.id), now - 60 * 86400e3, now + 120 * 86400e3);
  if (!ev.ok) return { ok: false, message: ev.error };
  const db = supabaseAdmin();
  const base = { agency_id: ctx.current.agency_id, location_id: ctx.current.id };
  const names = new Map(cals.calendars.map((c) => [c.id, c.name]));
  const mapped = ev.events.map(mapAppointment).filter((x): x is NonNullable<ReturnType<typeof mapAppointment>> => !!x);
  const ghlIds = [...new Set(mapped.map((m) => m.ghl_contact_id).filter((x): x is string => !!x))];
  const { data: cs } = ghlIds.length ? await db.from("crm_contacts").select("id, ghl_contact_id").eq("location_id", ctx.current.id).in("ghl_contact_id", ghlIds) : { data: [] as { id: string; ghl_contact_id: string }[] };
  const byGhl = new Map((cs ?? []).map((c) => [c.ghl_contact_id, c.id]));
  const rows = mapped.map(({ ghl_contact_id, ...m }) => ({ ...base, ...m, calendar_name: m.ghl_calendar_id ? names.get(m.ghl_calendar_id) ?? null : null, contact_id: ghl_contact_id ? byGhl.get(ghl_contact_id) ?? null : null, updated_at: new Date().toISOString() }));
  if (rows.length) {
    const { error } = await db.from("crm_appointments").upsert(rows, { onConflict: "location_id,ghl_appointment_id" });
    if (error) return { ok: false, message: "Could not save the appointments." };
  }
  revalidatePath("/calendar"); revalidatePath("/");
  return { ok: true, message: `Synced ${rows.length} appointment${rows.length === 1 ? "" : "s"} from ${cals.calendars.length} calendar${cals.calendars.length === 1 ? "" : "s"}.` };
}
