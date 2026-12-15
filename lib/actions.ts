"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getContext } from "./context";
import { ghl, ghlStatus } from "./ghl";
import { deliver } from "./send";
import { applyRules } from "./rules";
import { syncPipelines } from "./pipeline";
import { syncRecentMessages } from "./recentSync";
import { supabaseServer } from "./supabase/server";
import { parseLog } from "./contactView";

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

type NewContact = { first_name: string | null; last_name: string | null; email: string | null; phone: string | null; company: string | null; source: string | null; tags: string[] };

/** Create a contact in the CRM and in GHL. Returns the new contact id. */
export async function insertContact(input: NewContact): Promise<{ id: string } | { error: string }> {
  const { sb, base, loc, ctx } = await scope();
  if (!ctx.canWrite) return { error: "Your access is read-only." };
  const row = { ...base, ...input, source: input.source ?? "Manual", tags: input.tags ?? [] };
  // GHL first so the row is created with its GHL id and the echo webhook lands on the same record.
  const pushed = await ghl(loc, "POST", "/contacts/upsert", (locationId) => clean({
    locationId, firstName: row.first_name, lastName: row.last_name, email: row.email, phone: row.phone,
    companyName: row.company, source: row.source, tags: row.tags,
  }));
  const ghlId: string | null = pushed.ok ? pushed.data?.contact?.id ?? null : null;
  const q = ghlId
    ? sb.from("crm_contacts").upsert({ ...row, ghl_contact_id: ghlId }, { onConflict: "location_id,ghl_contact_id" })
    : sb.from("crm_contacts").insert(row);
  const { data, error } = await q.select("id").single();
  if (error) return { error: error.message };
  await applyRules(sb, base, ctx.userId, "contact_created", data.id);
  revalidatePath("/contacts"); revalidatePath("/tasks");
  return { id: data.id };
}

export async function createContact(form: FormData) {
  const tags = (str(form, "tags") ?? "").split(",").map((t) => t.trim()).filter(Boolean);
  const r = await insertContact({
    first_name: str(form, "first_name"), last_name: str(form, "last_name"), email: str(form, "email"),
    phone: str(form, "phone"), company: str(form, "company"), source: str(form, "source"), tags,
  });
  if ("error" in r) throw new Error(r.error);
  redirect(`/contacts/${r.id}`);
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

export type LogState = null | { error?: string; ok?: boolean };

/** Record a call, text, email or note that happened outside the CRM. CRM only: nothing is sent or pushed to GHL. */
export async function logActivity(contactId: string, _: LogState, form: FormData): Promise<LogState> {
  const { sb, base, ctx } = await scope();
  if (!ctx.canWrite) return { error: "Your access is read-only." };
  const p = parseLog(form.get("kind"), form.get("direction"), form.get("body"));
  if ("error" in p) return p;
  const { error } = await sb.from("crm_activities").insert({ ...base, contact_id: contactId, kind: p.kind, direction: p.direction, body: p.body, author_id: ctx.userId });
  if (error) return { error: "Could not save that. Try again." };
  revalidatePath(`/contacts/${contactId}`);
  return { ok: true };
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
  await applyRules(sb, base, ctx.userId, "deal_stage", deal.contact_id, stageId);
  revalidatePath("/pipeline"); revalidatePath("/tasks");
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
  let projectId = str(form, "project_id");
  if (projectId && !(await sb.from("crm_projects").select("id").eq("id", projectId).eq("location_id", loc).maybeSingle()).data) projectId = null;
  await sb.from("crm_tasks").insert({ ...base, title, contact_id: contactId, due_at: dueAt, assignee_id: ctx.userId, ghl_task_id: ghlTaskId, project_id: projectId });
  revalidatePath("/tasks");
  const back = str(form, "back");
  if (back) revalidatePath(back);
}

export async function toggleTask(id: string, done: boolean) {
  return moveTask(id, done ? "done" : "todo");
}

/** Move a task between To do, Doing and Done. Done is mirrored to GHL. */
export async function moveTask(id: string, status: "todo" | "doing" | "done") {
  const { sb, loc, ctx } = await scope();
  if (!ctx.canWrite || !["todo", "doing", "done"].includes(status)) return;
  const done = status === "done";
  const { data: t, error } = await sb.from("crm_tasks").update({ status, done, completed_at: done ? new Date().toISOString() : null })
    .eq("id", id).eq("location_id", loc).select("ghl_task_id, crm_contacts(ghl_contact_id)").maybeSingle();
  const ghlContact = (t?.crm_contacts as unknown as { ghl_contact_id: string | null } | null)?.ghl_contact_id;
  if (!error && t?.ghl_task_id && ghlContact) {
    await ghl(loc, "PUT", `/contacts/${ghlContact}/tasks/${t.ghl_task_id}/completed`, { completed: done });
  }
  revalidatePath("/tasks");
  revalidatePath("/");
}

const PROJECT_COLORS = ["#197195", "#7c5cc4", "#d9772b", "#2e9a6a", "#c2477d", "#185c8d", "#b7791f", "#30a3aa"];

export async function createProject(form: FormData) {
  const { sb, base, ctx, loc } = await scope();
  if (!ctx.canWrite) throw new Error("Read-only access");
  const name = (str(form, "name") ?? "").slice(0, 60);
  if (!name) return;
  const { count } = await sb.from("crm_projects").select("id", { count: "exact", head: true }).eq("location_id", loc);
  if ((count ?? 0) >= 20) return;
  const { data } = await sb.from("crm_projects").upsert({ ...base, name, color: PROJECT_COLORS[(count ?? 0) % PROJECT_COLORS.length] }, { onConflict: "location_id,name", ignoreDuplicates: false }).select("id").maybeSingle();
  revalidatePath("/tasks");
  if (data?.id) redirect(`/tasks?p=${data.id}`);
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
  const r = await deliver({ sb, loc, base, userId: ctx.userId, contactId, channel, subject, body });
  if (!r.ok) return { error: r.error };
  revalidatePath("/inbox");
  revalidatePath(`/contacts/${contactId}`);
  return { sent: true };
}

export type SyncState = null | { error?: string; ok?: string };

/** Pull every GHL pipeline and map its stages onto the CRM. Matches by GHL id, then by name. */
export async function syncPipeline(_: SyncState, _form: FormData): Promise<SyncState> {
  const { sb, base, ctx, loc } = await scope();
  if (!ctx.canWrite) return { error: "Your access is read-only." };
  const r = await syncPipelines(sb, loc, base);
  if ("error" in r) return { error: r.error };
  revalidatePath("/pipeline"); revalidatePath("/settings"); revalidatePath("/");
  const which = r.names.length === 1 ? `“${r.names[0]}”` : `${r.names.length} pipelines (${r.names.join(", ")})`;
  return { ok: `Synced ${which}: ${r.mapped} matched, ${r.created} added.` };
}

/** "Sync now": run the same catch-up the 10 minute cron runs, for the active business. */
export async function syncNow(_: SyncState, _form: FormData): Promise<SyncState> {
  const { ctx, loc } = await scope();
  if (!ctx.canWrite) return { error: "Your access is read-only." };
  const st = await ghlStatus(loc);
  if (st.state !== "ready") return { error: st.detail };
  try {
    const r = await syncRecentMessages(loc);
    revalidatePath("/settings"); revalidatePath("/inbox"); revalidatePath("/");
    if ("note" in r && r.note) return { error: r.note };
    return { ok: r.added || r.fixed ? `Checked ${r.threads} conversations: ${r.added} new message${r.added === 1 ? "" : "s"}${r.fixed ? `, ${r.fixed} corrected` : ""}.` : `Checked ${r.threads} conversations. Everything was already here.` };
  } catch { return { error: "Sync failed. Try again in a minute." }; }
}

/** "Reconnect": re-read the stored GHL connection. The token itself is owned and renewed by the main opteva app. */
export async function reconnect(_: SyncState, _form: FormData): Promise<SyncState> {
  const { ctx, loc } = await scope();
  if (!ctx.canWrite) return { error: "Your access is read-only." };
  const st = await ghlStatus(loc);
  revalidatePath("/settings");
  return st.state === "ready" ? { ok: "Connected." } : { error: st.detail };
}

const cleanTag = (t: string) => t.replace(/[,\n\r]/g, " ").replace(/\s+/g, " ").trim().slice(0, 50);

/** Add or remove one tag on a contact. The CRM is updated first, then GHL; a failed push is logged, never blocking. */
export async function changeTag(contactId: string, tag: string, mode: "add" | "remove"): Promise<{ tags: string[] } | { error: string }> {
  const { sb, ctx, loc } = await scope();
  if (!ctx.canWrite) return { error: "Your access is read-only." };
  const t = cleanTag(String(tag ?? ""));
  if (!t) return { error: "Type a tag first." };
  const { data: c } = await sb.from("crm_contacts").select("tags, ghl_contact_id").eq("id", contactId).eq("location_id", loc).maybeSingle();
  if (!c) return { error: "Contact not found." };
  const cur: string[] = c.tags ?? [];
  const has = cur.some((x) => x.toLowerCase() === t.toLowerCase());
  if (mode === "add" && !has && cur.length >= 30) return { error: "A contact can have up to 30 tags." };
  const next = mode === "add" ? (has ? cur : [...cur, t]) : cur.filter((x) => x.toLowerCase() !== t.toLowerCase());
  if (mode === "remove" && !has) return { tags: cur };
  const { error } = await sb.from("crm_contacts").update({ tags: next }).eq("id", contactId).eq("location_id", loc);
  if (error) return { error: "Could not save the tag." };
  if (c.ghl_contact_id) {
    const tagName = mode === "remove" ? (cur.find((x) => x.toLowerCase() === t.toLowerCase()) ?? t) : t;
    await ghl(loc, mode === "add" ? "POST" : "DELETE", `/contacts/${c.ghl_contact_id}/tags`, { tags: [tagName] });
  }
  revalidatePath(`/contacts/${contactId}`); revalidatePath("/contacts");
  return { tags: next };
}

/** Tags already used in this business, for suggestions. */
export async function knownTags(): Promise<string[]> {
  const { sb, loc } = await scope();
  const { data } = await sb.from("crm_contacts").select("tags").eq("location_id", loc).not("tags", "eq", "{}").limit(1000);
  const counts = new Map<string, number>();
  for (const r of data ?? []) for (const t of (r.tags ?? []) as string[]) counts.set(t, (counts.get(t) ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 40).map(([t]) => t);
}
