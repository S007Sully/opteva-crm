import { describe, expect, it } from "vitest";
import { applySafety, dailyCap } from "@/lib/campaignSafety";

const now = Date.parse("2026-12-16T20:00:00Z");
const ago = (h: number) => new Date(now - h * 3600_000).toISOString();
describe("applySafety", () => {
  it("leaves out people already messaged on the same channel within 3 days", () => {
    const r = applySafety(["a", "b", "c"], [{ contact_id: "a", channel: "sms", campaign_created_at: ago(30) }, { contact_id: "b", channel: "email", campaign_created_at: ago(30) }], "sms", now, 400);
    expect(r.recipients).toEqual(["b", "c"]); expect(r.suppressed).toBe(1);
  });
  it("ignores sends older than 3 days", () => expect(applySafety(["a"], [{ contact_id: "a", channel: "sms", campaign_created_at: ago(24 * 4) }], "sms", now, 400).recipients).toEqual(["a"]));
  it("enforces the rolling daily cap across channels", () => {
    const recent = Array.from({ length: 3 }, (_, i) => ({ contact_id: "x" + i, channel: "email", campaign_created_at: ago(2) }));
    const r = applySafety(["a", "b", "c"], recent, "sms", now, 4);
    expect(r.recipients).toEqual(["a"]); expect(r.cappedByDaily).toBe(true); expect(r.capLeft).toBe(1);
  });
  it("cap env falls back to 400", () => { expect(dailyCap("150")).toBe(150); expect(dailyCap("abc")).toBe(400); expect(dailyCap(undefined)).toBe(400); });
});
