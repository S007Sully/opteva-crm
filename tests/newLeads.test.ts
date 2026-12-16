import { describe, expect, it } from "vitest";
import { isInbound, needsResponse, waited } from "@/lib/newLeads";

const now = Date.parse("2026-12-16T20:00:00Z");
const c = (id: string, minsAgo: number, source: string | null = "Facebook form") => ({ id, first_name: id, last_name: null, email: null, source, created_at: new Date(now - minsAgo * 60_000).toISOString() });

describe("isInbound", () => {
  it("excludes imports and manual entry", () => { expect(isInbound("Import: Agencies Dec")).toBe(false); expect(isInbound("Manual")).toBe(false); expect(isInbound("Facebook form")).toBe(true); expect(isInbound(null)).toBe(true); });
});
describe("needsResponse", () => {
  it("lists unanswered inbound leads, oldest wait first, and flags the SLA", () => {
    const r = needsResponse([c("a", 5), c("b", 40)], new Set(), now);
    expect(r.map((x) => x.id)).toEqual(["b", "a"]);
    expect(r.map((x) => x.overdue)).toEqual([true, false]);
  });
  it("drops contacted leads, imports and anything older than a day", () => {
    expect(needsResponse([c("a", 5), c("b", 5, "Import: x"), c("d", 60 * 25)], new Set(["a"]), now)).toEqual([]);
  });
});
describe("waited", () => { it("formats", () => { expect([0, 5, 90, 1500].map(waited)).toEqual(["just now", "5m", "1h", "1d"]); }); });

describe("stub contacts", () => {
  it("ignores bare webhook stubs with no name, email or phone", () => {
    const stub = { id: "s", first_name: null, last_name: null, email: null, phone: null, source: null, created_at: new Date(now - 60_000).toISOString() };
    expect(needsResponse([stub], new Set(), now)).toEqual([]);
    expect(needsResponse([{ ...stub, phone: "+15550001111" }], new Set(), now)).toHaveLength(1);
  });
});
