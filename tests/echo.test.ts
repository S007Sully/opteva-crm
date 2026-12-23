import { describe, expect, it } from "vitest";
import { isEcho } from "@/lib/messages";

const held = [{ contact_id: "c1", kind: "email", direction: "outbound", body: "out test\n\nouttest", ghl_message_id: "A", created_at: "2026-12-23T16:47:38.4Z" }];
const row = (o: object = {}) => ({ contact_id: "c1", kind: "email", direction: "outbound", body: "out test\n\nouttest", ghl_message_id: "B", created_at: "2026-12-23T16:47:37.7Z", ...o });

describe("isEcho", () => {
  it("treats the same text to the same person seconds apart under a new id as an echo", () => expect(isEcho(row(), held)).toBe(true));
  it("keeps the same id (a plain repeat is handled by the upsert)", () => expect(isEcho(row({ ghl_message_id: "A" }), held)).toBe(false));
  it("keeps genuinely repeated messages sent much later", () => expect(isEcho(row({ created_at: "2026-12-23T17:30:00Z" }), held)).toBe(false));
  it("keeps different text, other people, inbound mail and rows with no contact", () => {
    expect(isEcho(row({ body: "other" }), held)).toBe(false);
    expect(isEcho(row({ contact_id: "c2" }), held)).toBe(false);
    expect(isEcho(row({ direction: "inbound" }), held)).toBe(false);
    expect(isEcho(row({ contact_id: null }), held)).toBe(false);
  });
});
