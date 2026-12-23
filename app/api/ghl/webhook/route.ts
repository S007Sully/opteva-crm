import { NextResponse, type NextRequest } from "next/server";
import { supabaseAdmin } from "@/lib/supabase/server";
import { smsKeyword } from "@/lib/optout";
import { ghl, V_CONVERSATIONS } from "@/lib/ghl";
import { dropEchoes, mapMessage } from "@/lib/messages";
import { fromWorkflow, type Body } from "@/lib/ghlWebhook";
import { checkWebhookSecret } from "@/lib/webhookAuth";

export const maxDuration = 30;

/**
 * GHL -> CRM sync. Point a GHL webhook (or workflow "Webhook" action) at
 *   /api/ghl/webhook
 * and send the secret in a header: `x-webhook-secret: <GHL_WEBHOOK_SECRET>` (or `Authorization: Bearer <secret>`).
 * The legacy `?secret=` query parameter still works during cutover (set GHL_WEBHOOK_ALLOW_QUERY_SECRET=false to refuse it),
 * but URLs end up in logs, so move off it.
 * Handles: ContactCreate/Update/Delete, OpportunityCreate/Update/StageUpdate/Delete, InboundMessage/OutboundMessage.
 * Every write is an upsert keyed on the GHL id, so replays are safe.
 *
 * Two payload shapes are accepted:
 *  - app events, which carry `type` and `locationId` at the top level
 *  - a workflow "Custom Webhook" action, which sends snake_case contact fields, `location.id`
 *    and optional `customData`. Those are translated by fromWorkflow() below.
 */
const plain = (v: unknown) => String(v ?? "").replace(/<style[\s\S]*?<\/style>/gi, "").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim().slice(0, 5000);

/** Copy a contact's deals from GHL into the CRM: name, value, stage, status. Keyed on the GHL deal id. */
async function pullDeals(db: ReturnType<typeof supabaseAdmin>, base: Body, loc: string, ghlContactId: string, crmContactId: string | null) {
  const res = await ghl(loc, "GET", (locationId) => `/opportunities/search?location_id=${encodeURIComponent(locationId)}&contact_id=${encodeURIComponent(ghlContactId)}&limit=20`);
  if (!res.ok) { console.warn("[ghl-webhook] deal lookup failed", res.reason); return 0; }
  // Only keep deals GHL says belong to this contact, in case the filter is ignored.
  const rows: Body[] = (res.data?.opportunities ?? []).filter((o: Body) => o?.id && (o.contactId ?? o.contact?.id) === ghlContactId);
  if (!rows.length) return 0;
  const { data: stages } = await db.from("crm_stages").select("id, ghl_stage_id").eq("location_id", loc).not("ghl_stage_id", "is", null);
  const stageOf = new Map((stages ?? []).map((st) => [st.ghl_stage_id as string, st.id as string]));
  const row = (o: Body) => ({
    ...base, ghl_opportunity_id: o.id, title: o.name ?? "Opportunity", value: Number(o.monetaryValue ?? 0) || 0,
    status: o.status === "won" ? "won" : o.status === "lost" || o.status === "abandoned" ? "lost" : "open",
    contact_id: crmContactId,
  });
  // Two batches, so a deal in a stage the CRM does not know keeps its current column instead of losing it.
  const known = rows.filter((o) => stageOf.get(o.pipelineStageId)).map((o) => ({ ...row(o), stage_id: stageOf.get(o.pipelineStageId) }));
  const unknown = rows.filter((o) => !stageOf.get(o.pipelineStageId)).map(row);
  for (const batch of [known, unknown]) {
    if (!batch.length) continue;
    const { error } = await db.from("crm_deals").upsert(batch, { onConflict: "location_id,ghl_opportunity_id" });
    if (error) { console.warn("[ghl-webhook] deal save failed", error.message); return 0; }
  }
  const unmatched = rows.filter((o) => !stageOf.get(o.pipelineStageId)).length;
  if (unmatched) console.warn("[ghl-webhook] deals in a stage the CRM does not know. Run Sync pipeline.", unmatched);
  return rows.length;
}

/** Copy a contact's latest messages from GHL into the CRM. Keyed on the GHL message id, so repeats add nothing. */
async function pullMessages(db: ReturnType<typeof supabaseAdmin>, base: Body, loc: string, ghlContactId: string, crmContactId: string | null) {
  const found = await ghl(loc, "GET", (locationId) => `/conversations/search?locationId=${encodeURIComponent(locationId)}&contactId=${encodeURIComponent(ghlContactId)}&limit=5`, undefined, V_CONVERSATIONS);
  if (!found.ok) { console.warn("[ghl-webhook] conversation lookup failed", found.reason); return 0; }
  const convs: Body[] = found.data?.conversations ?? [];
  const rows: Body[] = [];
  for (const c of convs.slice(0, 3)) {
    const m = await ghl(loc, "GET", `/conversations/${c.id}/messages?limit=30`, undefined, V_CONVERSATIONS);
    if (!m.ok) continue;
    const list: Body[] = m.data?.messages?.messages ?? (Array.isArray(m.data?.messages) ? m.data.messages : []);
    for (const msg of list) {
      const m = mapMessage(msg);
      if (!m) continue;
      rows.push({
        ...base, ghl_message_id: msg.id, contact_id: crmContactId, kind: m.kind, direction: m.direction, body: m.body,
        ...(msg.dateAdded ? { created_at: msg.dateAdded } : {}),
      });
    }
  }
  const fresh = await dropEchoes(db, loc, rows);
  if (!fresh.length) return 0;
  const { data, error } = await db.from("crm_activities").upsert(fresh, { onConflict: "location_id,ghl_message_id", ignoreDuplicates: true }).select("kind, direction, body, created_at");
  if (error) { console.warn("[ghl-webhook] message save failed", error.message); return 0; }
  // A newly arrived STOP or START text changes whether this person can be texted. The most recent one wins.
  const words = (data ?? []).filter((r) => r.kind === "sms" && r.direction === "inbound")
    .sort((x, y) => String(x.created_at).localeCompare(String(y.created_at))).map((r) => smsKeyword(r.body)).filter(Boolean);
  const word = words.at(-1);
  if (word && crmContactId) await db.from("crm_contacts").update({ sms_opt_out: word === "stop" }).eq("id", crmContactId);
  return data?.length ?? 0;
}

export async function POST(req: NextRequest) {
  // One log line per call, so a delivery can be traced. Never logs the secret or contact details.
  const auth = checkWebhookSecret({
    want: process.env.GHL_WEBHOOK_SECRET,
    header: req.headers.get("x-webhook-secret"), authorization: req.headers.get("authorization"),
    query: req.nextUrl.searchParams.get("secret"), allowQuery: process.env.GHL_WEBHOOK_ALLOW_QUERY_SECRET,
  });
  if (!auth.ok) {
    console.warn("[ghl-webhook] 401 wrong or missing secret", { hasHeader: !!req.headers.get("x-webhook-secret"), hasQuery: req.nextUrl.searchParams.has("secret"), serverSecretSet: !!process.env.GHL_WEBHOOK_SECRET });
    return NextResponse.json({ error: "unauthorised" }, { status: 401 });
  }
  if (auth.via === "query") console.warn("[ghl-webhook] deprecated: secret sent in the URL. Move it to the x-webhook-secret header.");
  const raw: Body = await req.json().catch(() => ({}));
  const b: Body = raw.type && raw.locationId ? raw : fromWorkflow(raw);
  console.log("[ghl-webhook] received", { type: b.type, workflow: !!b.workflow, hasLocation: !!(b.locationId ?? b.location?.id), hasId: !!b.id, hasContact: !!(b.contactId ?? b.contact?.contactId), keys: Object.keys(raw).slice(0, 40) });
  const ghlLocation = b.locationId ?? b.location?.id;
  if (!ghlLocation) return NextResponse.json({ error: "missing locationId" }, { status: 400 });

  const db = supabaseAdmin();
  const { data: loc } = await db.from("locations").select("id, agency_id").eq("ghl_location_id", ghlLocation).maybeSingle();
  if (!loc) { console.warn("[ghl-webhook] unknown location", ghlLocation); return NextResponse.json({ ok: true, skipped: "unknown location" }); }
  const base = { agency_id: loc.agency_id, location_id: loc.id };
  const type = String(b.type ?? "");

  const contactId = async (ghlId?: string) => {
    if (!ghlId) return null;
    const { data } = await db.from("crm_contacts").upsert({ ...base, ghl_contact_id: ghlId }, { onConflict: "location_id,ghl_contact_id", ignoreDuplicates: false }).select("id").single();
    return data?.id ?? null;
  };

  // A workflow payload always carries the contact's details, so keep the contact fresh on every event.
  const wc: Body | undefined = b.workflow ? b.contact : undefined;
  if (wc?.contactId && !type.startsWith("Contact")) {
    const fields: Body = { first_name: wc.firstName, last_name: wc.lastName, email: wc.email, phone: wc.phone, company: wc.companyName, source: wc.source, tags: wc.tags };
    for (const k of Object.keys(fields)) if (fields[k] === undefined) delete fields[k];
    await db.from("crm_contacts").upsert({ ...base, ghl_contact_id: wc.contactId, ...fields }, { onConflict: "location_id,ghl_contact_id" });
  }

  if (type.startsWith("Contact")) {
    if (!b.id) return NextResponse.json({ error: "missing contact id" }, { status: 400 });
    if (type === "ContactDelete") {
      await db.from("crm_contacts").delete().eq("location_id", loc.id).eq("ghl_contact_id", b.id);
    } else {
      await db.from("crm_contacts").upsert({
        ...base, ghl_contact_id: b.id,
        ...(b.workflow
          ? Object.fromEntries(Object.entries({ first_name: b.firstName, last_name: b.lastName, email: b.email, phone: b.phone, company: b.companyName, source: b.source }).filter(([, v]) => v !== undefined))
          : { first_name: b.firstName ?? null, last_name: b.lastName ?? null, email: b.email ?? null, phone: b.phone ?? null, company: b.companyName ?? null, source: b.source ?? null }),
        // A workflow that sends no tags must not wipe the ones already on the contact.
        ...(Array.isArray(b.tags) ? { tags: b.tags } : b.workflow ? {} : { tags: [] }),
      }, { onConflict: "location_id,ghl_contact_id" });
    }
  } else if (type === "OpportunityDelete") {
    if (!b.id) return NextResponse.json({ error: "missing opportunity id" }, { status: 400 });
    await db.from("crm_deals").delete().eq("location_id", loc.id).eq("ghl_opportunity_id", b.id);
  } else if (type.startsWith("Opportunity")) {
    // Workflow deal events are handled below by pullDeals, which reads the contact's deals from GHL.
    if (b.workflow) { /* nothing here */ } else {
    if (!b.id) return NextResponse.json({ error: "missing opportunity id" }, { status: 400 });
    let stageId: string | null = null;
    if (b.pipelineStageId) {
      const { data: st } = await db.from("crm_stages").select("id").eq("location_id", loc.id).eq("ghl_stage_id", b.pipelineStageId).maybeSingle();
      stageId = st?.id ?? null;
    }
    if (!stageId && b.stageName) {
      const { data: st } = await db.from("crm_stages").select("id").eq("location_id", loc.id).ilike("name", String(b.stageName).replace(/[%_]/g, "")).limit(1);
      stageId = st?.[0]?.id ?? null;
    }
    const status = b.status === "won" ? "won" : b.status === "lost" || b.status === "abandoned" ? "lost" : "open";
    await db.from("crm_deals").upsert({
      ...base, ghl_opportunity_id: b.id, title: b.name ?? "Opportunity", value: Number(b.monetaryValue ?? 0) || 0,
      status, contact_id: await contactId(b.contactId), ...(stageId ? { stage_id: stageId } : {}),
    }, { onConflict: "location_id,ghl_opportunity_id" });
    }
  } else if (type === "InboundMessage" || type === "OutboundMessage") {
    const mt = String(b.messageType ?? "").toUpperCase();
    const kind = mt.includes("EMAIL") ? "email" : mt.includes("CALL") ? "call" : "sms";
    const cid = await contactId(b.contactId);
    // A texted STOP (or START) changes whether this person can be texted again.
    const word = type === "InboundMessage" && kind === "sms" ? smsKeyword(b.body) : null;
    if (word && cid) await db.from("crm_contacts").update({ sms_opt_out: word === "stop" }).eq("id", cid);
    await db.from("crm_activities").upsert({
      ...base, ghl_message_id: b.messageId ?? b.id, contact_id: cid, kind,
      direction: type === "InboundMessage" ? "inbound" : "outbound",
      body: b.body ?? b.subject ?? (kind === "call" ? `Call ${b.status ?? ""}`.trim() : ""),
      created_at: b.dateAdded ?? new Date().toISOString(),
    }, { onConflict: "location_id,ghl_message_id", ignoreDuplicates: true });
  } else {
    return NextResponse.json({ ok: true, ignored: type });
  }

  // Workflows do not carry message text, so on every workflow call pull this contact's recent messages from GHL.
  let messages = 0; let deals = 0;
  if (b.workflow && wc?.contactId && type !== "ContactDelete") {
    const cid = await contactId(wc.contactId);
    try { deals = await pullDeals(db, base, loc.id, wc.contactId, cid); }
    catch (e) { console.warn("[ghl-webhook] deal pull failed", e instanceof Error ? e.message : "unknown"); }
    try { messages = await pullMessages(db, base, loc.id, wc.contactId, cid); }
    catch (e) { console.warn("[ghl-webhook] message pull failed", e instanceof Error ? e.message : "unknown"); }
  }
  console.log("[ghl-webhook] done", { type, dealsSynced: deals, messagesAdded: messages });
  return NextResponse.json({ ok: true });
}
