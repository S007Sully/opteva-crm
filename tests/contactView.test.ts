import { describe, expect, it } from "vitest";
import { parseLog, sequenceItems, telHref } from "@/lib/contactView";

describe("telHref", () => {
  it("builds a dialable link", () => {
    expect(telHref("(415) 555-0182")).toBe("tel:4155550182");
    expect(telHref("+1 415 555 0182")).toBe("tel:+14155550182");
  });
  it("returns null when there is nothing to dial", () => {
    expect(telHref(null)).toBeNull(); expect(telHref("  ")).toBeNull(); expect(telHref("ext 12")).toBeNull();
  });
});

describe("parseLog", () => {
  it("accepts a call and defaults to outbound", () => {
    expect(parseLog("call", undefined, " Left voicemail ")).toEqual({ kind: "call", direction: "outbound", body: "Left voicemail" });
    expect(parseLog("email", "inbound", "Replied")).toEqual({ kind: "email", direction: "inbound", body: "Replied" });
  });
  it("notes carry no direction", () => {
    expect(parseLog("note", "inbound", "x")).toEqual({ kind: "note", direction: null, body: "x" });
  });
  it("rejects bad kinds and empty or huge bodies", () => {
    expect(parseLog("system", null, "x")).toHaveProperty("error");
    expect(parseLog("call", null, "  ")).toHaveProperty("error");
    expect(parseLog("call", null, "a".repeat(4001))).toHaveProperty("error");
  });
});

describe("sequenceItems", () => {
  const camp = (name: string, status = "sending") => ({ name, channel: "sms", status });
  it("maps statuses and puts active first", () => {
    const items = sequenceItems([
      { status: "sent", sent_at: "2026-12-10T10:00:00Z", campaign: camp("Done", "done") },
      { status: "pending", sent_at: null, campaign: camp("Nurture") },
      { status: "failed", sent_at: null, campaign: camp("Broken") },
      { status: "pending", sent_at: null, campaign: camp("Halted", "stopped") },
      { status: "sent", sent_at: null, campaign: null },
    ]);
    expect(items.map((i) => [i.name, i.state, i.label])).toEqual([
      ["Nurture", "active", "Queued"], ["Done", "completed", "Sent"], ["Broken", "failed", "Failed"], ["Halted", "stopped", "Stopped"],
    ]);
  });
});
