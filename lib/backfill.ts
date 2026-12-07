"use server";
import { revalidatePath } from "next/cache";
import { getContext } from "./context";
import { ghl, V_CONVERSATIONS } from "./ghl";
import { syncPipelines } from "./pipeline";
import { supabaseAdmin, supabaseServer } from "./supabase/server";

/**
 * One-off import of what already exists in GHL: contacts, then the opportunities in
 * every pipeline, then recent conversations. It runs one page per call so no request
 * runs long; the browser keeps calling with the returned cursor until `done`.
 * Every write is an upsert on the GHL id, so it is safe to stop, resume or run again.
 */
export type BackfillCursor = {
  phase: "stages" | "contacts" | "deals" | "messages";
  after?: string; afterId?: string; pipelineId?: string; conversations?: number;
  counts: { contacts: number; deals: number; messages: number };
};
export type BackfillResult = { cursor: BackfillCursor; done: boolean; error?: string; note?: string };

const MAX_CONVERSATIONS = 500; // most recent threads; older history stays in GHL
const qs = (o: Record<string, string | number | undefined>) =>
  Object.entries(o).filter(([, v]) => v !== undefined && v !== "").map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`).join("&");
const text = (s: unknown) => String(s ?? "").replace(/<style[\s\S]*?<\/style>/gi, "").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim().slice(0, 5000);

export async function backfillStep(prev: BackfillCursor | null): Promise<BackfillResult> {
  const ctx = await getContext();
  const cursor: BackfillCursor = prev ?? { phase: "stages", counts: { contacts: 0, deals: 0, messages: 0 } };
  if (!ctx.current || !ctx.canWrite) return { cursor, done: true, error: "Your access is read-only." };
  const loc = ctx.current.id;
  const base = { agency_id: ctx.current.agency_id, location_id: loc };
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) return { cursor, done: true, error: "SUPABASE_SERVICE_ROLE_KEY is not set on the server." };
  // Bulk upserts use the service role. ctx.current is already limited to a business this team member can edit.
  const db = supabaseAdmin();
  const fail = (error: string): BackfillResult => ({ cursor, done: true, error });

  /** crm contact id for each GHL contact id, creating placeholders for any not imported yet. */
  const contactIds = async (ghlIds: string[]) => {
    const ids = [...new Set(ghlIds.filter(Boolean))];
    if (!ids.length) return new Map<string, string>();
    await db.from("crm_contacts").upsert(ids.map((id) => ({ ...base, ghl_contact_id: id })), { onConflict: "location_id,ghl_contact_id", ignoreDuplicates: true });
    const { data } = await db.from("crm_contacts").select("id, ghl_contact_id").eq("location_id", loc).in("ghl_contact_id", ids);
    return new Map((data ?? []).map((c) => [c.ghl_contact_id as string, c.id as string]));
  };

  if (cursor.phase === "stages") {
    const r = await syncPipelines(await supabaseServer(), loc, base);
    if ("error" in r) return fail(r.error);
    return { cursor: { ...cursor, phase: "contacts" }, done: false, note: `${r.names.length === 1 ? "Pipeline" : "Pipelines"} linked: ${r.names.join(", ")}.` };
  }

  if (cursor.phase === "contacts") {
    const res = await ghl(loc, "GET", (locationId) => `/contacts/?${qs({ locationId, limit: 100, startAfter: cursor.after, startAfterId: cursor.afterId })}`);
    if (!res.ok) return fail(`Contacts: ${res.reason}`);
    const rows: any[] = res.data?.contacts ?? [];
    if (rows.length) {
      const { error } = await db.from("crm_contacts").upsert(rows.map((c) => ({
        ...base, ghl_contact_id: c.id, first_name: c.firstName ?? null, last_name: c.lastName ?? null,
        email: c.email ?? null, phone: c.phone ?? null, company: c.companyName ?? null, source: c.source ?? null,
        tags: Array.isArray(c.tags) ? c.tags : [], ...(c.dateAdded ? { created_at: c.dateAdded } : {}),
      })), { onConflict: "location_id,ghl_contact_id" });
      if (error) return fail(`Contacts: ${error.message}`);
    }
    const counts = { ...cursor.counts, contacts: cursor.counts.contacts + rows.length };
    const meta = res.data?.meta ?? {};
    const more = rows.length === 100 && meta.startAfterId && meta.startAfterId !== cursor.afterId;
    return more
      ? { cursor: { ...cursor, counts, after: String(meta.startAfter ?? ""), afterId: String(meta.startAfterId) }, done: false }
      : { cursor: { ...cursor, counts, phase: "deals", after: undefined, afterId: undefined }, done: false };
  }

  if (cursor.phase === "deals") {
    const res = await ghl(loc, "GET", (locationId) => `/opportunities/search?${qs({ location_id: locationId, limit: 100, startAfter: cursor.after, startAfterId: cursor.afterId })}`);
    if (!res.ok) return fail(`Deals: ${res.reason}`);
    const rows: any[] = res.data?.opportunities ?? [];
    if (rows.length) {
      const [{ data: stages }, contacts] = await Promise.all([
        db.from("crm_stages").select("id, ghl_stage_id").eq("location_id", loc).not("ghl_stage_id", "is", null),
        contactIds(rows.map((o) => o.contactId ?? o.contact?.id)),
      ]);
      const stageOf = new Map((stages ?? []).map((s) => [s.ghl_stage_id as string, s.id as string]));
      const { error } = await db.from("crm_deals").upsert(rows.map((o) => ({
        ...base, ghl_opportunity_id: o.id, title: o.name ?? "Opportunity", value: Number(o.monetaryValue ?? 0) || 0,
        status: o.status === "won" ? "won" : o.status === "lost" || o.status === "abandoned" ? "lost" : "open",
        contact_id: contacts.get(o.contactId ?? o.contact?.id) ?? null, stage_id: stageOf.get(o.pipelineStageId) ?? null,
        ...(o.createdAt ? { created_at: o.createdAt } : {}),
      })), { onConflict: "location_id,ghl_opportunity_id" });
      if (error) return fail(`Deals: ${error.message}`);
    }
    const counts = { ...cursor.counts, deals: cursor.counts.deals + rows.length };
    const meta = res.data?.meta ?? {};
    const more = rows.length === 100 && meta.startAfterId && meta.startAfterId !== cursor.afterId;
    return more
      ? { cursor: { ...cursor, counts, after: String(meta.startAfter ?? ""), afterId: String(meta.startAfterId) }, done: false }
      : { cursor: { ...cursor, counts, phase: "messages", after: undefined, afterId: undefined, conversations: 0 }, done: false };
  }

  // messages: newest conversations first, 20 threads per call
  const res = await ghl(loc, "GET", (locationId) => `/conversations/search?${qs({ locationId, limit: 20, sortBy: "last_message_date", sort: "desc", startAfterDate: cursor.after })}`, undefined, V_CONVERSATIONS);
  if (!res.ok) return { ...fail(`Conversations: ${res.reason}`), note: "Contacts and deals were imported." };
  const convs: any[] = res.data?.conversations ?? [];
  const contacts = await contactIds(convs.map((c) => c.contactId));
  const acts: Record<string, unknown>[] = [];
  for (let i = 0; i < convs.length; i += 5) {
    const batch = await Promise.all(convs.slice(i, i + 5).map((c) => ghl(loc, "GET", `/conversations/${c.id}/messages?limit=50`, undefined, V_CONVERSATIONS).then((m) => ({ c, m }))));
    for (const { c, m } of batch) {
      if (!m.ok) continue;
      const list: any[] = m.data?.messages?.messages ?? (Array.isArray(m.data?.messages) ? m.data.messages : []);
      for (const msg of list) {
        const mt = String(msg.messageType ?? "").toUpperCase();
        const kind = mt.includes("EMAIL") ? "email" : mt.includes("CALL") ? "call" : mt.includes("SMS") ? "sms" : null;
        if (!kind || !msg.id) continue;
        acts.push({
          ...base, ghl_message_id: msg.id, contact_id: contacts.get(msg.contactId ?? c.contactId) ?? null, kind,
          direction: msg.direction === "inbound" ? "inbound" : "outbound",
          body: text(msg.body) || (kind === "call" ? `Call ${msg.status ?? ""}`.trim() : kind === "email" ? text(msg.subject ?? msg.meta?.email?.subject) || "Email" : ""),
          ...(msg.dateAdded ? { created_at: msg.dateAdded } : {}),
        });
      }
    }
  }
  let added = 0;
  if (acts.length) {
    const { data, error } = await db.from("crm_activities").upsert(acts, { onConflict: "location_id,ghl_message_id", ignoreDuplicates: true }).select("id");
    if (error) return fail(`Messages: ${error.message}`);
    added = data?.length ?? 0;
  }
  const seen = (cursor.conversations ?? 0) + convs.length;
  const counts = { ...cursor.counts, messages: cursor.counts.messages + added };
  const last = convs.at(-1);
  const next = last ? String(Array.isArray(last.sort) ? last.sort[0] : last.lastMessageDate ?? "") : "";
  const more = convs.length === 20 && seen < MAX_CONVERSATIONS && next && next !== cursor.after;
  if (more) return { cursor: { ...cursor, counts, conversations: seen, after: next }, done: false };
  for (const p of ["/", "/contacts", "/pipeline", "/inbox", "/settings"]) revalidatePath(p);
  return { cursor: { ...cursor, counts, conversations: seen }, done: true, note: seen >= MAX_CONVERSATIONS ? `Stopped at the ${MAX_CONVERSATIONS} most recent conversations.` : undefined };
}
