import { createHash } from "node:crypto";

export type Body = Record<string, any>;

/** A usable value, or undefined. GHL sends the text "null" or an unfilled {{merge.field}} when it has nothing. */
export const str = (v: unknown) => {
  if (v === undefined || v === null) return undefined;
  const t = String(v).trim();
  return !t || t === "null" || t === "undefined" || /^\{\{.*\}\}$/.test(t) ? undefined : t;
};

/** Translate a workflow webhook into the app-event shape. Custom data wins over standard fields. */
export function fromWorkflow(b: Body): Body {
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
    Object.assign(out, { contactId, body: msgBody, messageType, messageId });
  } else {
    Object.assign(out, { id: contactId, ...contact });
  }
  return out;
}
