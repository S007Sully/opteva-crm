import { describe, expect, it } from "vitest";
import { smsKeyword } from "@/lib/optout";

describe("smsKeyword", () => {
  it.each(["STOP", "stop", " Stop. ", "STOP!", "unsubscribe", "Cancel", "END", "quit", "STOPALL"])("%j is a stop", (w) => expect(smsKeyword(w)).toBe("stop"));
  it.each(["START", "unstop", "Start!"])("%j is a start", (w) => expect(smsKeyword(w)).toBe("start"));
  it.each(["please stop by", "don't stop", "stop sending me this", "yes", "", "stopping"])("%j is neither", (w) => expect(smsKeyword(w)).toBeNull());
  it("handles null and undefined", () => { expect(smsKeyword(null)).toBeNull(); expect(smsKeyword(undefined)).toBeNull(); });
});
