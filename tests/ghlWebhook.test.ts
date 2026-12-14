import { describe, expect, it } from "vitest";
import { fromWorkflow, str } from "@/lib/ghlWebhook";

describe("str", () => {
  it("drops GHL placeholders", () => {
    for (const v of [undefined, null, "", "  ", "null", "undefined", "{{contact.email}}"]) expect(str(v)).toBeUndefined();
  });
  it("keeps real values trimmed", () => expect(str("  hi ")).toBe("hi"));
});

describe("fromWorkflow: contact", () => {
  const out = fromWorkflow({ id: "c1", first_name: "Ann", last_name: "Lee", email: "a@x.com", phone: "+15550001", company_name: "Acme", location: { id: "L1" }, tags: "a, b ,null" });
  it("maps a plain contact to ContactUpdate", () => {
    expect(out).toMatchObject({ type: "ContactUpdate", locationId: "L1", workflow: true, id: "c1" });
    expect(out.contact).toMatchObject({ contactId: "c1", firstName: "Ann", lastName: "Lee", email: "a@x.com", phone: "+15550001", companyName: "Acme" });
  });
  it("splits full_name and cleans tags", () => {
    const o = fromWorkflow({ id: "c1", full_name: "Mary Jane Watson", tags: "a, b ,null", location_id: "L1" });
    expect(o.contact).toMatchObject({ firstName: "Mary", lastName: "Jane Watson", tags: ["a", "b"] });
  });
  it("leaves tags undefined when GHL sends none, so existing tags survive", () => {
    expect(fromWorkflow({ id: "c1", tags: "null", location_id: "L" }).contact.tags).toBeUndefined();
    expect(fromWorkflow({ id: "c1", location_id: "L" }).contact.tags).toBeUndefined();
  });
  it("custom data wins over standard fields", () => {
    expect(fromWorkflow({ id: "c1", location_id: "L", customData: { contact_id: "c9" } }).contact.contactId).toBe("c9");
  });
});

describe("fromWorkflow: deals", () => {
  it("treats id as the deal when deal fields are present", () => {
    const o = fromWorkflow({ id: "opp1", name: "Big deal", pipeline_stage_id: "st1", lead_value: 500, contact_id: "c1", location: { id: "L" } });
    expect(o.type).toBe("OpportunityUpdate");
    expect(o).toMatchObject({ id: "opp1", name: "Big deal", pipelineStageId: "st1", monetaryValue: 500, contactId: "c1" });
  });
  it("uses an explicit opportunity id and keeps id as the contact", () => {
    const o = fromWorkflow({ id: "c1", opportunity_id: "o2", opportunity_name: "X", location: { id: "L" } });
    expect(o).toMatchObject({ type: "OpportunityUpdate", id: "o2", contactId: "c1" });
  });
  it("honours a custom type", () => expect(fromWorkflow({ id: "c", customData: { type: "OpportunityCreate", opportunity_name: "n" }, location_id: "L" }).type).toBe("OpportunityCreate"));
});

describe("fromWorkflow: messages", () => {
  it("detects an inbound message and builds a stable id", () => {
    const b = { contact_id: "c1", message: { body: "hello", type: "SMS" }, location: { id: "L" } };
    const o = fromWorkflow(b);
    expect(o).toMatchObject({ type: "InboundMessage", body: "hello", messageType: "SMS", contactId: "c1" });
    expect(o.messageId).toMatch(/^wf:[0-9a-f]{24}$/);
    expect(fromWorkflow(b).messageId).toBe(o.messageId);
    expect(fromWorkflow({ ...b, message: { body: "other" } }).messageId).not.toBe(o.messageId);
  });
  it("maps channels", () => {
    const t = (channel: string) => fromWorkflow({ contact_id: "c", location_id: "L", customData: { type: "InboundMessage", channel, body: "x" } }).messageType;
    expect(t("Email")).toBe("EMAIL"); expect(t("3")).toBe("EMAIL"); expect(t("Call")).toBe("CALL"); expect(t("whatever")).toBe("SMS");
  });
  it("reads a string message body and honours custom message_id", () => {
    const o = fromWorkflow({ contact_id: "c", message: "STOP", location_id: "L", customData: { message_id: "m1" } });
    expect(o).toMatchObject({ type: "InboundMessage", body: "STOP", messageId: "m1" });
  });
  it("ignores unfilled merge fields", () => {
    expect(fromWorkflow({ id: "c", message: "{{message.body}}", location_id: "L" }).type).toBe("ContactUpdate");
  });
});
