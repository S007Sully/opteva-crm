import { NextResponse, type NextRequest } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { supabaseAdmin } from "@/lib/supabase/server";
import { smsKeyword } from "@/lib/optout";

/**
 * GHL -> CRM sync. Point a GHL webhook (or workflow "Webhook" action) at
 *   /api/ghl/webhook?secret=<GHL_WEBHOOK_SECRET>
 * Handles: ContactCreate/Update, OpportunityCreate/Update/StageUpdate, InboundMessage/OutboundMessage.
 * Every write is an upsert keyed on the GHL id, so replays are safe.
 */
type Body = Record<string, any>;

function authorised(req: NextRequest) {
  const want = process.env.GHL_WEBHOOK_SECRET;
  const got = req.nextUrl.searchParams.get("secret") ?? "";
  if (!want || got.length !== want.length) return false;
  return timingSafeEqual(Buffer.from(got), Buffer.from(want));
}

export async function POST(req: NextRequest) {
  if (!authorised(req)) return NextResponse.json({ error: "unauthorised" }, { status: 401 });
  const b: Body = await req.json().catch(() => ({}));
  const ghlLocation = b.locationId ?? b.location?.id;
  if (!ghlLocation) return NextResponse.json({ error: "missing locationId" }, { status: 400 });

  const db = supabaseAdmin();
  const { data: loc } = await db.from("locations").select("id, agency_id").eq("ghl_location_id", ghlLocation).maybeSingle();
  if (!loc) return NextResponse.json({ ok: true, skipped: "unknown location" });
  const base = { agency_id: loc.agency_id, location_id: loc.id };
  const type = String(b.type ?? "");

  const contactId = async (ghlId?: string) => {
    if (!ghlId) return null;
    const { data } = await db.from("crm_contacts").upsert({ ...base, ghl_contact_id: ghlId }, { onConflict: "location_id,ghl_contact_id", ignoreDuplicates: false }).select("id").single();
    return data?.id ?? null;
  };

  if (type.startsWith("Contact")) {
    if (type === "ContactDelete") {
      await db.from("crm_contacts").delete().eq("location_id", loc.id).eq("ghl_contact_id", b.id);
    } else {
      await db.from("crm_contacts").upsert({
        ...base, ghl_contact_id: b.id, first_name: b.firstName ?? null, last_name: b.lastName ?? null,
        email: b.email ?? null, phone: b.phone ?? null, company: b.companyName ?? null,
        source: b.source ?? null, tags: Array.isArray(b.tags) ? b.tags : [],
      }, { onConflict: "location_id,ghl_contact_id" });
    }
  } else if (type.startsWith("Opportunity")) {
    let stageId: string | null = null;
    if (b.pipelineStageId) {
      const { data: st } = await db.from("crm_stages").select("id").eq("location_id", loc.id).eq("ghl_stage_id", b.pipelineStageId).maybeSingle();
      stageId = st?.id ?? null;
    }
    const status = b.status === "won" ? "won" : b.status === "lost" || b.status === "abandoned" ? "lost" : "open";
    await db.from("crm_deals").upsert({
      ...base, ghl_opportunity_id: b.id, title: b.name ?? "Opportunity", value: Number(b.monetaryValue ?? 0) || 0,
      status, contact_id: await contactId(b.contactId), ...(stageId ? { stage_id: stageId } : {}),
    }, { onConflict: "location_id,ghl_opportunity_id" });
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
  return NextResponse.json({ ok: true });
}
