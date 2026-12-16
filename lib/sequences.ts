"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getContext } from "./context";
import { supabaseServer } from "./supabase/server";
import { cleanSteps } from "./sequenceRules";

export type SeqState = null | { error?: string; ok?: string };
const MAX_ENROLL = 300;

async function team() {
  const ctx = await getContext();
  if (!ctx.current || !ctx.canWrite) return null;
  return { ctx, sb: await supabaseServer(), loc: ctx.current.id, base: { agency_id: ctx.current.agency_id, location_id: ctx.current.id } };
}

export async function createSequence(_: SeqState, form: FormData): Promise<SeqState> {
  const t = await team();
  if (!t) return { error: "Your access is read-only." };
  const name = String(form.get("name") ?? "").trim().slice(0, 120);
  if (!name) return { error: "Name the sequence first." };
  const raw = [0, 1, 2, 3, 4, 5].map((i) => ({ day: form.get(`day${i}`), channel: form.get(`channel${i}`), subject: form.get(`subject${i}`), body: form.get(`body${i}`) }));
  const c = cleanSteps(raw);
  if ("error" in c) return c;
  const { error } = await t.sb.from("crm_sequences").insert({ ...t.base, name, steps: c.steps, author_id: t.ctx.userId });
  if (error) return { error: error.code === "23505" ? "You already have a sequence with that name." : "Could not save. If this is the first sequence, the database setup may still be pending." };
  revalidatePath("/sequences");
  return { ok: `Saved “${name}” with ${c.steps.length} ${c.steps.length === 1 ? "step" : "steps"}. Enroll people below.` };
}

export async function setSequenceEnabled(id: string, enabled: boolean) {
  const t = await team();
  if (!t || !z.string().uuid().safeParse(id).success) return;
  await t.sb.from("crm_sequences").update({ enabled }).eq("id", id).eq("location_id", t.loc);
  revalidatePath("/sequences");
}

/** Enroll everyone with a tag (an ICP, a list, any tag) who is linked to GHL. Already-enrolled contacts are left alone. */
export async function enrollTag(_: SeqState, form: FormData): Promise<SeqState> {
  const t = await team();
  if (!t) return { error: "Your access is read-only." };
  const id = String(form.get("sequence") ?? ""); const tag = String(form.get("tag") ?? "").trim();
  if (!z.string().uuid().safeParse(id).success || !tag) return { error: "Pick a sequence and a tag." };
  const { data: seq } = await t.sb.from("crm_sequences").select("id, name, enabled").eq("id", id).eq("location_id", t.loc).maybeSingle();
  if (!seq) return { error: "Sequence not found." };
  if (!seq.enabled) return { error: "That sequence is paused. Turn it on first." };
  const { data: people } = await t.sb.from("crm_contacts").select("id").eq("location_id", t.loc).contains("tags", [tag]).not("ghl_contact_id", "is", null).limit(MAX_ENROLL + 1);
  const ids = (people ?? []).map((p) => p.id);
  if (!ids.length) return { error: `Nobody tagged “${tag}” is linked to GHL yet.` };
  if (ids.length > MAX_ENROLL) return { error: `More than ${MAX_ENROLL} people have that tag. Enroll a smaller list.` };
  const { data: added, error } = await t.sb.from("crm_sequence_enrollments").upsert(ids.map((contact_id) => ({ ...t.base, sequence_id: id, contact_id })), { onConflict: "sequence_id,contact_id", ignoreDuplicates: true }).select("id");
  if (error) return { error: "Could not enroll. The database setup may still be pending." };
  revalidatePath("/sequences");
  const n = added?.length ?? 0;
  return { ok: `${n} enrolled in “${seq.name}”${ids.length - n ? `, ${ids.length - n} were already in it` : ""}. The first step goes out within a minute.` };
}

export async function enrollContact(contactId: string, form: FormData) {
  const t = await team();
  const id = String(form.get("sequence") ?? "");
  if (!t || !z.string().uuid().safeParse(id).success || !z.string().uuid().safeParse(contactId).success) return;
  await t.sb.from("crm_sequence_enrollments").upsert({ ...t.base, sequence_id: id, contact_id: contactId }, { onConflict: "sequence_id,contact_id", ignoreDuplicates: true });
  revalidatePath(`/contacts/${contactId}`); revalidatePath("/sequences");
}

export async function stopEnrollments(sequenceId: string) {
  const t = await team();
  if (!t || !z.string().uuid().safeParse(sequenceId).success) return;
  await t.sb.from("crm_sequence_enrollments").update({ status: "stopped" }).eq("sequence_id", sequenceId).eq("location_id", t.loc).eq("status", "active");
  revalidatePath("/sequences");
}
