"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getContext } from "./context";
import { createClient } from "@supabase/supabase-js";
import { supabaseAdmin, supabaseServer } from "./supabase/server";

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

export type StudioLink = { url: string; signedIn: boolean };

/**
 * Address for the embedded Opteva studio, carrying a fresh session for the person who is
 * already signed in here, so they are not asked to log in twice. The session is minted for
 * their own verified email only, and is separate from the CRM's own session.
 * Falls back to the plain address (the studio then shows its own sign-in).
 */
export async function studioLink(): Promise<StudioLink> {
  const ctx = await getContext();
  const base = (process.env.NEXT_PUBLIC_STUDIO_URL ?? "https://clients.opteva.ai").replace(/\/+$/, "");
  const plain = `${base}/?embed=1${ctx.current ? `&loc=${ctx.current.id}` : ""}`;
  if (!ctx.current || !ctx.canWrite || !ctx.email || !process.env.SUPABASE_SERVICE_ROLE_KEY) return { url: plain, signedIn: false };
  try {
    const { data, error } = await supabaseAdmin().auth.admin.generateLink({ type: "magiclink", email: ctx.email });
    const hash = data?.properties?.hashed_token;
    if (error || !hash) return { url: plain, signedIn: false };
    // A throwaway client: it must not touch the CRM's own cookies.
    const anon = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data: v, error: e2 } = await anon.auth.verifyOtp({ token_hash: hash, type: "magiclink" });
    const s = v?.session;
    if (e2 || !s || s.user.id !== ctx.userId) return { url: plain, signedIn: false };
    const frag = new URLSearchParams({ access_token: s.access_token, refresh_token: s.refresh_token, expires_in: String(s.expires_in), token_type: "bearer", type: "magiclink" });
    return { url: `${plain}#${frag}`, signedIn: true };
  } catch { return { url: plain, signedIn: false }; }
}
