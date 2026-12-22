import { describe, expect, it } from "vitest";
import { fullName, initials, prettyPhone } from "@/lib/context";

describe("contact labels", () => {
  it("prefers name, then email, then phone", () => {
    expect(fullName({ first_name: "Ada", last_name: "L" })).toBe("Ada L");
    expect(fullName({ email: "a@b.co", phone: "+17542707766" })).toBe("a@b.co");
    expect(fullName({ phone: "+17542707766" })).toBe("(754) 270-7766");
    expect(fullName({})).toBe("Unnamed contact");
  });
  it("formats US numbers and leaves others alone", () => {
    expect(prettyPhone("7542707766")).toBe("(754) 270-7766");
    expect(prettyPhone("+44 20 7946 0958")).toBe("+44 20 7946 0958");
  });
  it("uses # for avatars when the label is a number", () => {
    expect(initials("Ada Lovelace")).toBe("AL");
    expect(initials("(754) 270-7766")).toBe("#");
  });
});
