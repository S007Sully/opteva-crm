"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getContext } from "./context";
import { supabaseServer } from "./supabase/server";

async function scope() {
  const ctx = await getContext();
  if (!ctx.current) throw new Error("No active business");
  return { ctx, sb: await supabaseServer(), base: { agency_id: ctx.current.agency_id, location_id: ctx.current.id } };
}
const str = (f: FormData, k: string) => { const v = String(f.get(k) ?? "").trim(); return v || null; };

export async function createContact(form: FormData) {
  const { sb, base } = await scope();
  const tags = (str(form, "tags") ?? "").split(",").map((t) => t.trim()).filter(Boolean);
  const { data, error } = await sb.from("crm_contacts").insert({
    ...base, first_name: str(form, "first_name"), last_name: str(form, "last_name"),
    email: str(form, "email"), phone: str(form, "phone"), company: str(form, "company"),
    source: str(form, "source") ?? "Manual", tags,
  }).select("id").single();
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
  const { sb, base, ctx } = await scope();
  const body = str(form, "body");
  if (!body) return;
  await sb.from("crm_activities").insert({ ...base, contact_id: contactId, kind: "note", body, author_id: ctx.userId });
  revalidatePath(`/contacts/${contactId}`);
}

export async function createDeal(form: FormData) {
  const { sb, base } = await scope();
  await sb.from("crm_deals").insert({
    ...base, title: str(form, "title") ?? "New deal", value: Number(str(form, "value") ?? 0) || 0,
    contact_id: str(form, "contact_id"), stage_id: str(form, "stage_id"), expected_close: str(form, "expected_close"),
  });
  revalidatePath("/pipeline");
  const back = str(form, "back");
  if (back) revalidatePath(back);
}

export async function moveDeal(dealId: string, stageId: string) {
  const { sb, base, ctx } = await scope();
  const [{ data: deal }, { data: stage }] = await Promise.all([
    sb.from("crm_deals").select("contact_id, title, stage_id").eq("id", dealId).single(),
    sb.from("crm_stages").select("name").eq("id", stageId).single(),
  ]);
  if (!deal || deal.stage_id === stageId) return;
  const won = stage?.name?.toLowerCase() === "won";
  await sb.from("crm_deals").update({ stage_id: stageId, status: won ? "won" : "open" }).eq("id", dealId);
  if (deal.contact_id) {
    await sb.from("crm_activities").insert({ ...base, contact_id: deal.contact_id, kind: "stage_change", body: `${deal.title} moved to ${stage?.name ?? "a new stage"}`, author_id: ctx.userId });
  }
  // TODO(GHL write-back): PUT /opportunities/{id} with pipelineStageId once the location's GHL token is wired.
  revalidatePath("/pipeline");
}

export async function createTask(form: FormData) {
  const { sb, base, ctx } = await scope();
  const due = str(form, "due_at");
  await sb.from("crm_tasks").insert({
    ...base, title: str(form, "title") ?? "Follow up", contact_id: str(form, "contact_id"),
    due_at: due ? new Date(due + "T17:00:00").toISOString() : null, assignee_id: ctx.userId,
  });
  revalidatePath("/tasks");
  const back = str(form, "back");
  if (back) revalidatePath(back);
}

export async function toggleTask(id: string, done: boolean) {
  const { sb } = await scope();
  await sb.from("crm_tasks").update({ done }).eq("id", id);
  revalidatePath("/tasks");
  revalidatePath("/");
}
