"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getContext } from "./context";
import { supabaseServer } from "./supabase/server";

export type RuleState = null | { error?: string; ok?: string };

/** Run enabled rules for an event. Only ever creates follow-up tasks; never sends anything. Failures are swallowed so they cannot block the action that triggered them. */
export async function applyRules(
  sb: SupabaseClient,
  base: { agency_id: string; location_id: string },
  userId: string | null,
  trigger: "contact_created" | "deal_stage",
  contactId: string | null,
  stageId?: string | null,
) {
  if (!contactId) return;
  try {
    let q = sb.from("crm_rules").select("task_title, due_days").eq("location_id", base.location_id).eq("trigger", trigger).eq("enabled", true);
    if (trigger === "deal_stage") q = q.eq("stage_id", stageId ?? "00000000-0000-0000-0000-000000000000");
    const { data } = await q;
    for (const r of data ?? []) {
      const due = new Date(Date.now() + r.due_days * 86400e3); due.setHours(17, 0, 0, 0);
      await sb.from("crm_tasks").insert({ ...base, title: r.task_title, contact_id: contactId, due_at: due.toISOString(), assignee_id: userId });
    }
  } catch { /* a rule must never break the action */ }
}

const NewRule = z.object({
  trigger: z.enum(["contact_created", "deal_stage"]), stageId: z.string().uuid().nullable(),
  title: z.string().trim().min(1).max(200), days: z.coerce.number().int().min(0).max(365),
});

export async function addRule(_: RuleState, form: FormData): Promise<RuleState> {
  const ctx = await getContext();
  if (!ctx.current || !ctx.canWrite) return { error: "Your access is read-only." };
  const p = NewRule.safeParse({ trigger: form.get("trigger"), stageId: String(form.get("stage_id") ?? "") || null, title: form.get("title"), days: form.get("days") || 1 });
  if (!p.success) return { error: "Add a task title and a valid number of days." };
  if (p.data.trigger === "deal_stage" && !p.data.stageId) return { error: "Pick a stage." };
  const sb = await supabaseServer();
  const { count } = await sb.from("crm_rules").select("id", { count: "exact", head: true }).eq("location_id", ctx.current.id);
  if ((count ?? 0) >= 30) return { error: "That is the limit of 30 rules." };
  const { error } = await sb.from("crm_rules").insert({
    agency_id: ctx.current.agency_id, location_id: ctx.current.id, trigger: p.data.trigger,
    stage_id: p.data.trigger === "deal_stage" ? p.data.stageId : null, task_title: p.data.title, due_days: p.data.days,
  });
  if (error) return { error: "Could not add that rule." };
  revalidatePath("/settings");
  return { ok: "Rule added." };
}

export async function setRule(id: string, enabled: boolean | null): Promise<{ ok: boolean }> {
  const ctx = await getContext();
  if (!ctx.current || !ctx.canWrite || !z.string().uuid().safeParse(id).success) return { ok: false };
  const sb = await supabaseServer();
  const r = enabled === null
    ? await sb.from("crm_rules").delete().eq("id", id).eq("location_id", ctx.current.id)
    : await sb.from("crm_rules").update({ enabled }).eq("id", id).eq("location_id", ctx.current.id);
  revalidatePath("/settings");
  return { ok: !r.error };
}
