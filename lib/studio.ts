"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getContext } from "./context";
import { supabaseServer } from "./supabase/server";

const Draft = z.object({
  id: z.string().uuid().nullable(),
  kind: z.enum(["social", "email", "sms", "ad", "blog"]),
  title: z.string().trim().min(1).max(120),
  brief: z.string().max(4000).nullable(),
  pieces: z.array(z.object({ label: z.string().max(200), subject: z.string().max(400), body: z.string().max(20000) })).min(1).max(10),
});
export type DraftInput = z.infer<typeof Draft>;
export type SaveResult = { id: string } | { error: string };

/** Save a studio draft. Row level security limits this to team members of the business. */
export async function saveContent(input: DraftInput): Promise<SaveResult> {
  const ctx = await getContext();
  if (!ctx.current || !ctx.canWrite) return { error: "Your access is read-only." };
  const parsed = Draft.safeParse(input);
  if (!parsed.success) return { error: "Give the draft a title before saving." };
  const { id, ...row } = parsed.data;
  const sb = await supabaseServer();
  const q = id
    ? sb.from("crm_content").update(row).eq("id", id).eq("location_id", ctx.current.id)
    : sb.from("crm_content").insert({ ...row, agency_id: ctx.current.agency_id, location_id: ctx.current.id, author_id: ctx.userId });
  const { data, error } = await q.select("id").maybeSingle();
  if (error || !data) return { error: error?.message ?? "That draft no longer exists." };
  revalidatePath("/studio");
  return { id: data.id };
}

export async function deleteContent(id: string): Promise<{ ok: boolean }> {
  const ctx = await getContext();
  if (!ctx.current || !ctx.canWrite || !z.string().uuid().safeParse(id).success) return { ok: false };
  const sb = await supabaseServer();
  const { error } = await sb.from("crm_content").delete().eq("id", id).eq("location_id", ctx.current.id);
  revalidatePath("/studio");
  return { ok: !error };
}
