import { Calendar, type ApptRow, type CalOpt, type ContactOpt } from "@/components/Calendar";
import { fullName, getContext } from "@/lib/context";
import { ghlStatus } from "@/lib/ghl";
import { listCalendars } from "@/lib/calendar";
import { supabaseServer } from "@/lib/supabase/server";

export const maxDuration = 30;

export default async function CalendarPage({ searchParams }: { searchParams: Promise<{ contact?: string }> }) {
  const ctx = await getContext();
  const loc = ctx.current!.id;
  const sb = await supabaseServer();
  const from = new Date(Date.now() - 8 * 86400e3).toISOString();
  const [appts, status, contacts] = await Promise.all([
    sb.from("crm_appointments").select("id, title, start_at, end_at, status, calendar_name, contact_id, crm_contacts(id, first_name, last_name, email)").eq("location_id", loc).gte("end_at", from).order("start_at").limit(500),
    ghlStatus(loc),
    ctx.canWrite ? sb.from("crm_contacts").select("id, first_name, last_name, email, phone").eq("location_id", loc).not("ghl_contact_id", "is", null).order("created_at", { ascending: false }).limit(400) : Promise.resolve({ data: [] }),
  ]);
  const ready = status.state === "ready";
  let calendars: CalOpt[] = []; let calError: string | null = null;
  if (ctx.canWrite && ready) { const r = await listCalendars(loc).catch(() => null); if (r?.ok) calendars = r.calendars; else calError = r?.ok === false ? r.error : "Could not reach GHL."; }
  const rows: ApptRow[] = (appts.data ?? []).map((a) => {
    const c = a.crm_contacts as unknown as { id: string; first_name: string | null; last_name: string | null; email: string | null } | null;
    return { id: a.id, title: a.title, start: a.start_at, end: a.end_at, status: a.status, calendar: a.calendar_name, contactId: a.contact_id, contactName: c ? fullName(c) : null };
  });
  const opts: ContactOpt[] = (contacts.data ?? []).map((c) => ({ id: c.id, name: fullName(c), detail: c.email ?? c.phone ?? "" }));
  return (
    <>
      <div className="head"><div><h1>Calendar</h1><p>Appointments from your GHL calendars. Book, move or cancel them here and GHL stays in step.</p></div></div>
      <Calendar appts={rows} calendars={calendars} contacts={opts} canWrite={ctx.canWrite} ghlReady={ready} calError={calError} preselect={(await searchParams).contact ?? ""} />
    </>
  );
}
