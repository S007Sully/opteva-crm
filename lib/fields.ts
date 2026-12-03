"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getContext } from "./context";
import { supabaseServer } from "./supabase/server";

export type FieldDef = { id: string; key: string; label: string; type: "text" | "number" | "date" | "select"; options: string[] };
export type FieldState = null | { error?: string; ok?: string };

async function team() {
  const ctx = await getContext();
  if (!ctx.current || !ctx.canWrite) return null;
  return { ctx, sb: await supabaseServer(), loc: ctx.current.id, agency: ctx.current.agency_id };
}

const NewField = z.object({ label: z.string().trim().min(1).max(60), type: z.enum(["text", "number", "date", "select"]), options: z.string().max(600).optional() });

export async function addFieldDef(_: FieldState, form: FormData): Promise<FieldState> {
  const t = await team();
  if (!t) return { error: "Your access is read-only." };
  const p = NewField.safeParse({ label: form.get("label"), type: form.get("type"), options: String(form.get("options") ?? "") });
  if (!p.success) return { error: "Give the field a name (60 characters or fewer)." };
  const options = p.data.type === "select" ? [...new Set((p.data.options ?? "").split(",").map((o) => o.trim()).filter(Boolean))].slice(0, 30) : [];
  if (p.data.type === "select" && options.length < 2) return { error: "A choice field needs at least two options, separated by commas." };
  const key = p.data.label.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 40);
  if (!key) return { error: "Use letters or numbers in the name." };
  const { count } = await t.sb.from("crm_field_defs").select("id", { count: "exact", head: true }).eq("location_id", t.loc);
  if ((count ?? 0) >= 30) return { error: "That is the limit of 30 custom fields." };
  const { error } = await t.sb.from("crm_field_defs").insert({ agency_id: t.agency, location_id: t.loc, key, label: p.data.label, type: p.data.type, options, position: count ?? 0 });
  if (error) return { error: error.code === "23505" ? "A field with that name already exists." : "Could not add that field." };
  revalidatePath("/settings"); revalidatePath("/contacts", "layout");
  return { ok: `Added “${p.data.label}”.` };
}

export async function deleteFieldDef(id: string): Promise<{ ok: boolean }> {
  const t = await team();
  if (!t || !z.string().uuid().safeParse(id).success) return { ok: false };
  const { error } = await t.sb.from("crm_field_defs").delete().eq("id", id).eq("location_id", t.loc);
  revalidatePath("/settings"); revalidatePath("/contacts", "layout");
  return { ok: !error };
}

/** Save a contact's custom values. Only fields defined for this business are accepted; blanks clear the value. */
export async function setCustomValues(contactId: string, values: Record<string, string>): Promise<{ ok: true } | { error: string }> {
  const t = await team();
  if (!t || !z.string().uuid().safeParse(contactId).success) return { error: "Your access is read-only." };
  const [{ data: defs }, { data: c }] = await Promise.all([
    t.sb.from("crm_field_defs").select("key, label, type, options").eq("location_id", t.loc),
    t.sb.from("crm_contacts").select("custom").eq("id", contactId).eq("location_id", t.loc).maybeSingle(),
  ]);
  if (!c) return { error: "Contact not found." };
  const next: Record<string, string | number> = { ...((c.custom as Record<string, string | number> | null) ?? {}) };
  for (const d of defs ?? []) {
    if (!(d.key in values)) continue;
    const raw = String(values[d.key] ?? "").trim();
    if (!raw) { delete next[d.key]; continue; }
    if (d.type === "number") { const n = Number(raw.replace(/[$,\s]/g, "")); if (!Number.isFinite(n)) return { error: `${d.label} needs a number.` }; next[d.key] = n; }
    else if (d.type === "date") { if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return { error: `${d.label} needs a date.` }; next[d.key] = raw; }
    else if (d.type === "select") { if (!(d.options as string[]).includes(raw)) return { error: `${d.label} must be one of the listed choices.` }; next[d.key] = raw; }
    else next[d.key] = raw.slice(0, 500);
  }
  const { error } = await t.sb.from("crm_contacts").update({ custom: next }).eq("id", contactId).eq("location_id", t.loc);
  if (error) return { error: "Could not save." };
  revalidatePath(`/contacts/${contactId}`);
  return { ok: true };
}
