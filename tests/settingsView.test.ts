import { describe, expect, it } from "vitest";
import { latest, objectHealth, overallSync, parseTab, settingsHref, type SyncRow } from "@/lib/settingsView";

const now = Date.parse("2026-12-15T12:00:00Z");
const row = (label: string, health: SyncRow["health"]): SyncRow => ({ key: label, label, last: null, count: 1, health });

describe("tabs", () => {
  it("defaults to integrations and ignores junk", () => {
    expect(parseTab(undefined)).toBe("integrations");
    expect(parseTab("nope")).toBe("integrations");
    expect(parseTab("team")).toBe("team");
  });
  it("keeps the default tab out of the URL", () => {
    expect(settingsHref("integrations")).toBe("/settings");
    expect(settingsHref("fields")).toBe("/settings?tab=fields");
  });
});

describe("objectHealth", () => {
  it("is never, ok or stale", () => {
    expect(objectHealth(null, now)).toBe("never");
    expect(objectHealth("2026-12-15T11:00:00Z", now)).toBe("ok");
    expect(objectHealth("2026-12-13T11:00:00Z", now)).toBe("stale");
  });
});

describe("overallSync", () => {
  it("reports disconnected first", () => expect(overallSync(false, [row("Contacts", "ok")]).tone).toBe("bad"));
  it("reports empty", () => expect(overallSync(true, [row("Contacts", "never")]).text).toBe("Nothing synced yet"));
  it("names quiet objects", () => expect(overallSync(true, [row("Contacts", "ok"), row("Deals", "stale")])).toEqual({ tone: "warn", text: "deals quiet for over a day" }));
  it("is all clear when fresh", () => expect(overallSync(true, [row("Contacts", "ok")])).toEqual({ tone: "ok", text: "All changes synced" }));
});

describe("latest", () => {
  it("picks the newest and skips nulls", () => {
    expect(latest(null, "2026-12-01T00:00:00Z", "2026-12-02T00:00:00Z", undefined)).toBe("2026-12-02T00:00:00Z");
    expect(latest(null)).toBeNull();
  });
});
