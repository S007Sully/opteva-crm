import { describe, expect, it } from "vitest";
import { cleanTerm, matchesOwner, matchesSearch, ownerLabel, parseOwner } from "@/lib/filters";

describe("owner filter", () => {
  it("parses unknown values as all", () => {
    expect(parseOwner(undefined)).toBe("all");
    expect(parseOwner("x")).toBe("all");
    expect(parseOwner("mine")).toBe("mine");
    expect(parseOwner("none")).toBe("none");
  });
  it("matches mine, unassigned and all", () => {
    expect(matchesOwner("me", "mine", "me")).toBe(true);
    expect(matchesOwner("other", "mine", "me")).toBe(false);
    expect(matchesOwner(null, "none", "me")).toBe(true);
    expect(matchesOwner("me", "none", "me")).toBe(false);
    expect(matchesOwner("other", "all", "me")).toBe(true);
  });
  it("labels owners", () => {
    expect(ownerLabel(null, "me")).toBe("Unassigned");
    expect(ownerLabel("me", "me")).toBe("You");
    expect(ownerLabel("o", "me")).toBe("Teammate");
  });
});

describe("search", () => {
  it("matches any field case-insensitively", () => {
    expect(matchesSearch("MAYA", ["Maya Chen", null])).toBe(true);
    expect(matchesSearch("555", [null, "(415) 555-0182"])).toBe(true);
    expect(matchesSearch("zzz", ["Maya"])).toBe(false);
  });
  it("empty search matches all", () => expect(matchesSearch("  ", ["a"])).toBe(true));
  it("cleans filter-breaking characters", () => expect(cleanTerm("a,b(c)%*")).toBe("a b c"));
});
