import { after, NextResponse, type NextRequest } from "next/server";
import { createHash, timingSafeEqual } from "node:crypto";
import { supabaseAdmin } from "@/lib/supabase/server";
import { smsKeyword, emailUnsubscribe } from "@/lib/optout";
import { ghl, V_CONVERSATIONS } from "@/lib/ghl";
import { mapMessage } from "@/lib/messages";
import { isMissedCall } from "@/lib/calls";
import { mapAppointment } from "@/lib/calendar";
import { enqueueAgents, processRuns } from "@/lib/agents/runtime";
import { triageContact } from "@/lib/triage";

export const maxDuration = 30;

/**
 * GHL -> CRM sync. Point a GHL webhook (or workflow "Webhook" action) at
 *   /api/ghl/webhook?secret=<GHL_WEBHOOK_SECRET>
 * Handles: ContactCreate/Update, OpportunityCreate/Update/StageUpdate, InboundMessage/OutboundMessage, AppointmentCreate/Update/Delete.
 * Every write is an upsert keyed on the GHL id, so replays are safe.
 *
 * Two payload shapes are accepted:
 *  - app events, which carry `type` and `locationId` at the top level
 *  - a workflow "Custom Webhook" action, which sends snake_case contact fields, `location.id`
 *    and optional `customData`. Those are translated by fromWorkflow() below.
 */
type Body = Record<string, any>;

/** A usable value, or undefined. GHL sends the text "null" or an unfilled {{merge.field}} when it has nothing. */
const str = (v: unknown) => {
  if (v === undefined || v === null) return undefined;
  const t = String(v).trim();
  return !t || t === "null" || t === "undefined" || /^\{\{.*\}\}$/.test(t) ? undefined : t;
};

/** Translate a workflow webhook into the app-event shape. Custom data wins over standard fields. */
function fromWorkflow(b: Body): Body {
  const cd: Body = b.customData ?? b.custom_data ?? {};
  const msg: Body = typeof b.message === "object" && b.message ? b.message : {};
  const oppName = str(cd.opportunity_name) ?? str(b.opportunity_name);
  // Fields only a deal has. If any is present and no explicit opportunity id was sent, plain `id` is the deal.
  const dealish = ["pipelineId", "pipeline_id", "pipelineStageId", "pipeline_stage_id", "stageId", "stageName", "stage", "monetaryValue", "lead_value", "pipleline_stage"].some((k) => str(b[k]) !== undefined);
  const explicitOpp = str(cd.opportunity_id) ?? str(b.opportunity_id) ?? str(b.opportunityId);
  const oppId = explicitOpp ?? (dealish ? str(b.id) : undefined);
  // Plain `id` and `name` describe the contact, unless they are the only thing identifying a deal.
  const idIsDeal = !explicitOpp && dealish;
  const contactId = str(cd.contact_id) ?? str(b.contact_id) ?? str(b.contactId) ?? (idIsDeal ? undefined : str(b.id));
  const full = str(b.full_name) ?? (idIsDeal ? undefined : str(b.name));
  const [nameFirst, ...nameRest] = full ? full.trim().split(/\s+/) : [];
  const msgBody = str(cd.body) ?? str(msg.body) ?? (typeof b.message === "string" ? str(b.message) : undefined) ?? str(b.body);
  const type = str(cd.type) ?? str(b.type) ?? (oppName || oppId ? "OpportunityUpdate" : msgBody ? "InboundMessage" : "ContactUpdate");
  const rawTags = cd.tags ?? b.tags;
  // Drop the text "null" and unfilled {{merge}} values GHL sends for a contact with no tags. Nothing usable means "not sent", so existing tags stay.
  const tagList = (Array.isArray(rawTags) ? rawTags.map(String) : typeof rawTags === "string" ? rawTags.split(",") : []).map((t) => t.trim()).filter((t) => str(t) !== undefined);
  const tags = tagList.length ? tagList : undefined;
  const contact = {
    contactId, firstName: str(b.first_name) ?? str(b.firstName) ?? nameFirst,
    lastName: str(b.last_name) ?? str(b.lastName) ?? (nameRest.length ? nameRest.join(" ") : undefined),
    email: str(b.email), phone: str(b.phone),
    companyName: str(b.company_name) ?? str(b.companyName), source: str(b.contact_source) ?? str(b.source), tags,
  };
  const out: Body = { type, locationId: b.location?.id ?? b.location_id ?? b.locationId ?? cd.location_id, workflow: true, contact };
  if (type.startsWith("Opportunity")) {
    Object.assign(out, {
      id: oppId ?? (b.opportunity_name ? str(b.id) : undefined),
      name: oppName ?? (idIsDeal ? str(b.name) : undefined), monetaryValue: cd.value ?? b.lead_value ?? b.monetaryValue ?? b.value, status: str(cd.status) ?? str(b.status), contactId,
      pipelineStageId: str(cd.stage_id) ?? str(b.pipeline_stage_id) ?? str(b.pipelineStageId) ?? str(b.stageId),
      stageName: str(cd.stage_name) ?? str(b.pipleline_stage) ?? str(b.pipeline_stage) ?? str(b.stageName) ?? str(b.stage),
    });
  } else if (type === "InboundMessage" || type === "OutboundMessage") {
    const t = String(cd.channel ?? msg.type ?? "").toUpperCase();
    const messageType = t.includes("EMAIL") || t === "3" ? "EMAIL" : t.includes("CALL") || t === "1" ? "CALL" : "SMS";
    // Workflows send no message id, so build a stable one: the same reply inside the same minute is one message.
    const minute = new Date().toISOString().slice(0, 16);
    const messageId = str(cd.message_id) ?? "wf:" + createHash("sha1").update(`${contactId}|${msgBody ?? ""}|${minute}`).digest("hex").slice(0, 24);
    // A call has no text; its status word says whether it was answered.
    const callStatus = messageType === "CALL" ? str(cd.call_status) ?? str(b.call_status) ?? str(cd.status) : undefined;
    Object.assign(out, { contactId, body: msgBody ?? (callStatus ? `Call ${callStatus}` : undefined), messageType, messageId, ...(callStatus ? { status: callStatus } : {}) });
  } else {
    Object.assign(out, { id: contactId, ...contact });
  }
  return out;
}

function authorised(req: NextRequest) {
  const want = process.env.GHL_WEBHOOK_SECRET;
  const got = req.nextUrl.searchParams.get("secret") ?? "";
  if (!want || got.length !== want.length) return false;
  return timingSafeEqual(Buffer.from(got), Buffer.from(want));
}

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
  if (!rows.length) return 0;
  const { data, error } = await db.from("crm_activities").upsert(rows, { onConflict: "location_id,ghl_message_id", ignoreDuplicates: true }).select("kind, direction, body, created_at");
  if (error) { console.warn("[ghl-webhook] message save failed", error.message); return 0; }
  // A newly arrived STOP or START text changes whether this person can be texted. The most recent one wins.
  const words = (data ?? []).filter((r) => r.kind === "sms" && r.direction === "inbound")
    .sort((x, y) => String(x.created_at).localeCompare(String(y.created_at))).map((r) => smsKeyword(r.body)).filter(Boolean);
  const word = words.at(-1);
  if (word && crmContactId) await db.from("crm_contacts").update({ sms_opt_out: word === "stop" }).eq("id", crmContactId);
  if (crmContactId && (data ?? []).some((r) => r.kind === "email" && r.direction === "inbound" && emailUnsubscribe(r.body))) await db.from("crm_contacts").update({ email_opt_out: true }).eq("id", crmContactId);
  return data?.length ?? 0;
}

export async function POST(req: NextRequest) {
  // One log line per call, so a delivery can be traced. Never logs the secret or contact details.
  if (!authorised(req)) {
    console.warn("[ghl-webhook] 401 wrong or missing secret", { hasSecret: req.nextUrl.searchParams.has("secret"), serverSecretSet: !!process.env.GHL_WEBHOOK_SECRET });
    return NextResponse.json({ error: "unauthorised" }, { status: 401 });
  }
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
    // An emailed "unsubscribe" is an opt-out too. Cold email depends on honouring it.
    if (type === "InboundMessage" && kind === "email" && cid && emailUnsubscribe(b.body)) await db.from("crm_contacts").update({ email_opt_out: true }).eq("id", cid);
    await db.from("crm_activities").upsert({
      ...base, ghl_message_id: b.messageId ?? b.id, contact_id: cid, kind,
      direction: type === "InboundMessage" ? "inbound" : "outbound",
      body: b.body ?? b.subject ?? (kind === "call" ? `Call ${b.status ?? ""}`.trim() : ""),
      created_at: b.dateAdded ?? new Date().toISOString(),
    }, { onConflict: "location_id,ghl_message_id", ignoreDuplicates: true });
  } else if (type.startsWith("Appointment")) {
    // AppointmentCreate / Update / Delete. The appointment may sit under `appointment` or at the top level.
    const m = mapAppointment(b.appointment ?? b);
    if (!m) { console.warn("[ghl-webhook] appointment event without an id or start time"); return NextResponse.json({ ok: true, ignored: "incomplete appointment" }); }
    if (type === "AppointmentDelete") {
      await db.from("crm_appointments").delete().eq("location_id", loc.id).eq("ghl_appointment_id", m.ghl_appointment_id);
    } else {
      const cid = m.ghl_contact_id ? await contactId(m.ghl_contact_id) : null;
      const { ghl_contact_id: _drop, ...row } = m;
      await db.from("crm_appointments").upsert({ ...base, ...row, ...(cid ? { contact_id: cid } : {}), updated_at: new Date().toISOString() }, { onConflict: "location_id,ghl_appointment_id" });
    }
    console.log("[ghl-webhook] appointment", { type, status: m.status });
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
  // Agents. Queue a run for any switched-on agent that wants this contact, answer GHL straight away, and let the
  // run finish after the response. The cron sweep picks up anything this pass does not finish. Never blocks the sync.
  let agentRuns = 0;
  // An inbound call that did not connect. The status word comes from GHL; if it is missing we cannot tell, so nothing fires.
  const missedCall = type === "InboundMessage" && String(b.messageType ?? "").toUpperCase().includes("CALL") && isMissedCall(b.status ?? b.callStatus ?? b.body);
  if (type === "InboundMessage" && String(b.messageType ?? "").toUpperCase().includes("CALL")) console.log("[ghl-webhook] call", { status: b.status ?? b.callStatus ?? null, missed: missedCall });
  try {
    const ghlId: string | undefined = wc?.contactId ?? (type.startsWith("Contact") ? b.id : b.contactId);
    if (ghlId && type !== "ContactDelete" && (type.startsWith("Contact") || type === "InboundMessage" || b.workflow)) {
      const runs = await enqueueAgents(db, base as { agency_id: string; location_id: string }, await contactId(ghlId), missedCall ? ["contact", "missed_call"] : ["contact"]);
      agentRuns = runs.length;
      if (runs.length) after(() => processRuns(runs));
      // Read and label the new message for the Inbox. Never blocks the sync; the cron sweep catches anything missed.
      if (type === "InboundMessage") { const cid = await contactId(ghlId); after(() => triageContact(db, cid).catch(() => null)); }
    }
  } catch (e) { console.warn("[ghl-webhook] agent queue failed", e instanceof Error ? e.message : "unknown"); }
  console.log("[ghl-webhook] done", { type, dealsSynced: deals, messagesAdded: messages, agentRuns });
  return NextResponse.json({ ok: true });
}
