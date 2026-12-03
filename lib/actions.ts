"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getContext } from "./context";
import { ghl, V_CONVERSATIONS } from "./ghl";
import { supabaseServer } from "./supabase/server";

/**
 * Every write lands in the CRM first-class and is pushed to GHL when the location
 * has a usable connection. A skipped or failed push never blocks the CRM write;
 * the outcome is recorded in integration_log and shown under Settings.
 * The one exception is sending a message: that only exists if GHL sends it.
 */
async function scope() {
  const ctx = await getContext();
  if (!ctx.current) throw new Error("No active business");
  return { ctx, sb: await supabaseServer(), loc: ctx.current.id, base: { agency_id: ctx.current.agency_id, location_id: ctx.current.id } };
}
const str = (f: FormData, k: string) => { const v = String(f.get(k) ?? "").trim(); return v || null; };
const clean = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null && v !== undefined && v !== ""));

export async function createContact(form: FormData) {
  const { sb, base, loc, ctx } = await scope();
  if (!ctx.canWrite) throw new Error("Read-only access");
  const tags = (str(form, "tags") ?? "").split(",").map((t) => t.trim()).filter(Boolean);
  const row = {
    ...base, first_name: str(form, "first_name"), last_name: str(form, "last_name"),
    email: str(form, "email"), phone: str(form, "phone"), company: str(form, "company"),
    source: str(form, "source") ?? "Manual", tags,
  };
  // GHL first so the row is created with its GHL id and the echo webhook lands on the same record.
  const pushed = await ghl(loc, "POST", "/contacts/upsert", (locationId) => clean({
    locationId, firstName: row.first_name, lastName: row.last_name, email: row.email, phone: row.phone,
    companyName: row.company, source: row.source, tags,
  }));
  const ghlId: string | null = pushed.ok ? pushed.data?.contact?.id ?? null : null;
  const q = ghlId
    ? sb.from("crm_contacts").upsert({ ...row, ghl_contact_id: ghlId }, { onConflict: "location_id,ghl_contact_id" })
    : sb.from("crm_contacts").insert(row);
  const { data, error } = await q.select("id").single();
  if (error) throw new Error(error.message);
  revalidatePath("/contacts");
  redirect(`/contacts/${data.id}`);
}

export async function setContactStatus(id: string, status: string) {
  const { sb } = await scope();
  await sb.from("crm_contacts").update({ status }).eq("id", id);
  revalidatePath(`/contacts/${id}`);
}

export async function addNote(contactId: string, form: FormData) {
  const { sb, base, ctx, loc } = await scope();
  const body = str(form, "body");
  if (!body) return;
  const { error } = await sb.from("crm_activities").insert({ ...base, contact_id: contactId, kind: "note", body, author_id: ctx.userId });
  if (!error && ctx.canWrite) {
    const { data: c } = await sb.from("crm_contacts").select("ghl_contact_id").eq("id", contactId).maybeSingle();
    if (c?.ghl_contact_id) await ghl(loc, "POST", `/contacts/${c.ghl_contact_id}/notes`, { body });
  }
  revalidatePath(`/contacts/${contactId}`);
}

export async function createDeal(form: FormData) {
  const { sb, base, loc, ctx } = await scope();
  if (!ctx.canWrite) throw new Error("Read-only access");
  const row = {
    ...base, title: str(form, "title") ?? "New deal", value: Number(str(form, "value") ?? 0) || 0,
    contact_id: str(form, "contact_id"), stage_id: str(form, "stage_id"), expected_close: str(form, "expected_close"),
  };
  const [{ data: stage }, { data: contact }] = await Promise.all([
    row.stage_id ? sb.from("crm_stages").select("name, ghl_pipeline_id, ghl_stage_id").eq("id", row.stage_id).maybeSingle() : Promise.resolve({ data: null }),
    row.contact_id ? sb.from("crm_contacts").select("ghl_contact_id").eq("id", row.contact_id).maybeSingle() : Promise.resolve({ data: null }),
  ]);
  const status = stage?.name?.toLowerCase() === "won" ? "won" : "open";
  let ghlId: string | null = null;
  // GHL needs a mapped stage and a GHL contact to hold an opportunity.
  if (stage?.ghl_pipeline_id && stage.ghl_stage_id && contact?.ghl_contact_id) {
    const pushed = await ghl(loc, "POST", "/opportunities/", (locationId) => ({
      locationId, pipelineId: stage.ghl_pipeline_id, pipelineStageId: stage.ghl_stage_id,
      name: row.title, status, monetaryValue: row.value, contactId: contact.ghl_contact_id,
    }));
    if (pushed.ok) ghlId = pushed.data?.opportunity?.id ?? null;
  }
  if (ghlId) await sb.from("crm_deals").upsert({ ...row, status, ghl_opportunity_id: ghlId }, { onConflict: "location_id,ghl_opportunity_id" });
  else await sb.from("crm_deals").insert({ ...row, status });
  revalidatePath("/pipeline");
  const back = str(form, "back");
  if (back) revalidatePath(back);
}

export async function moveDeal(dealId: string, stageId: string) {
  const { sb, base, ctx, loc } = await scope();
  const [{ data: deal }, { data: stage }] = await Promise.all([
    sb.from("crm_deals").select("contact_id, title, stage_id, ghl_opportunity_id").eq("id", dealId).single(),
    sb.from("crm_stages").select("name, ghl_pipeline_id, ghl_stage_id").eq("id", stageId).single(),
  ]);
  if (!deal || deal.stage_id === stageId) return;
  const status = stage?.name?.toLowerCase() === "won" ? "won" : "open";
  const { error } = await sb.from("crm_deals").update({ stage_id: stageId, status }).eq("id", dealId);
  if (error) return;
  if (deal.contact_id) {
    await sb.from("crm_activities").insert({ ...base, contact_id: deal.contact_id, kind: "stage_change", body: `${deal.title} moved to ${stage?.name ?? "a new stage"}`, author_id: ctx.userId });
  }
  if (deal.ghl_opportunity_id && stage?.ghl_stage_id) {
    await ghl(loc, "PUT", `/opportunities/${deal.ghl_opportunity_id}`, clean({ pipelineId: stage.ghl_pipeline_id, pipelineStageId: stage.ghl_stage_id, status }));
  }
  revalidatePath("/pipeline");
}

export async function createTask(form: FormData) {
  const { sb, base, ctx, loc } = await scope();
  if (!ctx.canWrite) throw new Error("Read-only access");
  const due = str(form, "due_at");
  const title = str(form, "title") ?? "Follow up";
  const contactId = str(form, "contact_id");
  const dueAt = due ? new Date(due + "T17:00:00").toISOString() : null;
  let ghlTaskId: string | null = null;
  if (contactId) {
    const { data: c } = await sb.from("crm_contacts").select("ghl_contact_id").eq("id", contactId).maybeSingle();
    if (c?.ghl_contact_id) {
      // GHL requires a due date; default to tomorrow when none is set.
      const pushed = await ghl(loc, "POST", `/contacts/${c.ghl_contact_id}/tasks`, { title, dueDate: dueAt ?? new Date(Date.now() + 86400e3).toISOString(), completed: false });
      if (pushed.ok) ghlTaskId = pushed.data?.task?.id ?? null;
    }
  }
  await sb.from("crm_tasks").insert({ ...base, title, contact_id: contactId, due_at: dueAt, assignee_id: ctx.userId, ghl_task_id: ghlTaskId });
  revalidatePath("/tasks");
  const back = str(form, "back");
  if (back) revalidatePath(back);
}

export async function toggleTask(id: string, done: boolean) {
  const { sb, loc } = await scope();
  const { data: t, error } = await sb.from("crm_tasks").update({ done }).eq("id", id).select("ghl_task_id, crm_contacts(ghl_contact_id)").maybeSingle();
  const ghlContact = (t?.crm_contacts as unknown as { ghl_contact_id: string | null } | null)?.ghl_contact_id;
  if (!error && t?.ghl_task_id && ghlContact) {
    await ghl(loc, "PUT", `/contacts/${ghlContact}/tasks/${t.ghl_task_id}/completed`, { completed: done });
  }
  revalidatePath("/tasks");
  revalidatePath("/");
}

export type SendState = null | { error?: string; sent?: boolean };

/** Reply from the inbox. The message is only recorded if GHL accepts it. */
export async function sendMessage(contactId: string, _: SendState, form: FormData): Promise<SendState> {
  const { sb, base, ctx, loc } = await scope();
  if (!ctx.canWrite) return { error: "Your access is read-only." };
  const channel = str(form, "channel") === "email" ? "email" : "sms";
  const body = str(form, "body");
  const subject = str(form, "subject");
  if (!body) return { error: "Write a message first." };
  if (channel === "email" && !subject) return { error: "Add a subject for the email." };
  const { data: c } = await sb.from("crm_contacts").select("ghl_contact_id, email, phone").eq("id", contactId).maybeSingle();
  if (!c?.ghl_contact_id) return { error: "This contact is not linked to GHL yet, so there is nowhere to send from." };
  if (channel === "sms" && !c.phone) return { error: "This contact has no phone number." };
  if (channel === "email" && !c.email) return { error: "This contact has no email address." };

  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const pushed = await ghl(loc, "POST", "/conversations/messages", channel === "sms"
    ? { type: "SMS", contactId: c.ghl_contact_id, message: body }
    : { type: "Email", contactId: c.ghl_contact_id, subject, html: esc(body).replace(/\n/g, "<br>") }, V_CONVERSATIONS);
  if (!pushed.ok) return { error: pushed.skipped ? `Not sent. ${pushed.reason}` : `GHL did not send this: ${pushed.reason}` };

  // Keyed on the GHL message id, so the OutboundMessage webhook for this send is a no-op.
  await sb.from("crm_activities").upsert({
    ...base, contact_id: contactId, kind: channel, direction: "outbound", author_id: ctx.userId,
    body: channel === "email" ? `${subject}\n\n${body}` : body, ghl_message_id: pushed.data?.messageId ?? null,
  }, { onConflict: "location_id,ghl_message_id", ignoreDuplicates: true });
  revalidatePath("/inbox");
  revalidatePath(`/contacts/${contactId}`);
  return { sent: true };
}

export type SyncState = null | { error?: string; ok?: string };

/** Pull the location's GHL pipeline and map its stages onto the board. Matches by GHL id, then by name. */
export async function syncPipeline(_: SyncState, __: FormData): Promise<SyncState> {
  const { sb, base, ctx, loc } = await scope();
  if (!ctx.canWrite) return { error: "Your access is read-only." };
  const res = await ghl<{ pipelines: { id: string; name: string; stages: { id: string; name: string; position?: number }[] }[] }>(
    loc, "GET", (locationId) => `/opportunities/pipelines?locationId=${encodeURIComponent(locationId)}`);
  if (!res.ok) return { error: res.reason };
  const wanted = String(__.get("pipeline_id") ?? "");
  const pipelines = res.data?.pipelines ?? [];
  const p = pipelines.find((x) => x.id === wanted) ?? pipelines[0];
  if (!p?.stages?.length) return { error: "GHL returned no pipeline stages for this business." };

  const { data: existing } = await sb.from("crm_stages").select("id, name, ghl_stage_id").eq("location_id", loc);
  const pool = [...(existing ?? [])];
  const colors = ["#99A1A6", "#197195", "#185C8D", "#182B63", "#30C6CC"];
  let mapped = 0, created = 0;
  const ordered = [...p.stages].sort((a, b) => (a.position ?? 0) - (b.position ?? 0));
  for (const [i, s] of ordered.entries()) {
    const at = pool.findIndex((e) => e.ghl_stage_id === s.id);
    const byName = at >= 0 ? at : pool.findIndex((e) => !e.ghl_stage_id && e.name.trim().toLowerCase() === s.name.trim().toLowerCase());
    if (byName >= 0) {
      const [hit] = pool.splice(byName, 1);
      await sb.from("crm_stages").update({ name: s.name, position: i, ghl_pipeline_id: p.id, ghl_stage_id: s.id }).eq("id", hit.id);
      mapped++;
    } else {
      await sb.from("crm_stages").insert({ ...base, name: s.name, position: i, color: colors[i % colors.length], ghl_pipeline_id: p.id, ghl_stage_id: s.id });
      created++;
    }
  }
  // Stages that exist only in the CRM stay, after the GHL ones.
  for (const [i, e] of pool.filter((e) => !e.ghl_stage_id).entries()) {
    await sb.from("crm_stages").update({ position: ordered.length + i }).eq("id", e.id);
  }
  revalidatePath("/pipeline"); revalidatePath("/settings"); revalidatePath("/");
  return { ok: `Synced “${p.name}”: ${mapped} matched, ${created} added.` };
}
