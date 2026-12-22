import { describe, expect, it } from "vitest";
import { humanWait, rankNextUp, type NextUp } from "@/lib/nextUp";

const it_ = (o: Partial<NextUp> & { contactId: string; rank: number }): NextUp => ({ key: o.contactId + o.rank, name: "N", why: "w", waitMs: 0, action: "Reply", href: "/", ...o });

describe("rankNextUp", () => {
  it("puts new leads first, then replies, then tasks", () => {
    const r = rankNextUp([it_({ contactId: "t", rank: 2 }), it_({ contactId: "r", rank: 1 }), it_({ contactId: "l", rank: 0 })]);
    expect(r.shown.map((x) => x.contactId)).toEqual(["l", "r", "t"]);
  });
  it("orders by longest wait inside a kind and shows one row per person", () => {
    const r = rankNextUp([it_({ contactId: "a", rank: 1, waitMs: 1 }), it_({ contactId: "b", rank: 1, waitMs: 9 }), it_({ contactId: "a", rank: 2, waitMs: 99 })]);
    expect(r.shown.map((x) => x.contactId)).toEqual(["b", "a"]);
  });
  it("caps the list and counts the rest", () => {
    const many = Array.from({ length: 9 }, (_, i) => it_({ contactId: String(i), rank: 1 }));
    const r = rankNextUp(many, 6);
    expect(r.shown.length).toBe(6); expect(r.more).toBe(3);
  });
  it("words waits for people", () => {
    expect(humanWait(5 * 60_000)).toBe("5m"); expect(humanWait(3 * 3600_000)).toBe("3h"); expect(humanWait(2 * 86_400_000)).toBe("2d");
  });
});
