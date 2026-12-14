import { describe, expect, it } from "vitest";
import { conversationStats, trend, waitLabel } from "@/lib/kpis";

describe("trend", () => {
  it("computes percent change", () => { expect(trend(112, 100, "vs prior 30 days")).toEqual({ dir: "up", text: "↑ 12% vs prior 30 days" }); });
  it("shows decreases", () => { expect(trend(50, 100, "x").dir).toBe("down"); expect(trend(50, 100, "x").text).toBe("↓ 50% x"); });
  it("handles no prior period", () => { expect(trend(6, 0, "this week")).toEqual({ dir: "up", text: "↑ 6 new this week" }); });
  it("handles flat and empty", () => { expect(trend(5, 5, "x").dir).toBe("flat"); expect(trend(0, 0, "x").dir).toBe("flat"); });
});

describe("conversationStats", () => {
  const now = Date.parse("2026-01-01T12:00:00Z");
  it("counts the latest message per contact", () => {
    const s = conversationStats([
      { contact_id: "a", direction: "outbound", created_at: "2026-01-01T09:00:00Z" },
      { contact_id: "a", direction: "inbound", created_at: "2026-01-01T10:00:00Z" },
      { contact_id: "b", direction: "inbound", created_at: "2026-01-01T08:00:00Z" },
      { contact_id: "b", direction: "outbound", created_at: "2026-01-01T09:30:00Z" },
    ], now);
    expect(s).toEqual({ total: 2, needReply: 1, oldestWaitingMs: 2 * 3600e3 });
  });
  it("is empty-safe", () => { expect(conversationStats([], now)).toEqual({ total: 0, needReply: 0, oldestWaitingMs: null }); });
});

describe("waitLabel", () => {
  it.each([[5 * 60e3, "5m"], [134 * 60e3, "2h 14m"], [72 * 3600e3, "3d"]])("%d", (ms, out) => expect(waitLabel(ms)).toBe(out));
});
