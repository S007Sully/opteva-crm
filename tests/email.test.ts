import { describe, expect, it } from "vitest";
import { joinEmail, previewOf, replySubject, splitEmail } from "@/lib/email";
import { mapMessage } from "@/lib/messages";

describe("email subject round trip", () => {
  it("joins and splits", () => expect(splitEmail(joinEmail("Hello", "Body text"))).toEqual({ subject: "Hello", text: "Body text" }));
  it("old rows without a subject stay whole", () => expect(splitEmail("Just a body")).toEqual({ subject: null, text: "Just a body" }));
  it("does not treat a long first paragraph as a subject", () => expect(splitEmail("x".repeat(250) + "\n\nrest").subject).toBeNull());
});
describe("replySubject", () => {
  it("adds Re: once", () => { expect(replySubject("Hi")).toBe("Re: Hi"); expect(replySubject("re: Hi")).toBe("re: Hi"); expect(replySubject(null)).toBe(""); });
});
describe("previewOf", () => {
  it("shows subject for mail and body for texts", () => { expect(previewOf("email", "Hi\n\nthere")).toBe("Hi — there"); expect(previewOf("sms", "yo")).toBe("yo"); });
});
describe("mapMessage email", () => {
  it("keeps the subject", () => {
    const m = mapMessage({ id: "1", messageType: "TYPE_EMAIL", direction: "inbound", subject: "Quote", body: "<p>Can you send pricing?</p>", from: "a@client.com" });
    expect(m).toMatchObject({ kind: "email", direction: "inbound", body: "Quote\n\nCan you send pricing?" });
  });
  it("sms is unchanged", () => expect(mapMessage({ id: "2", messageType: "TYPE_SMS", direction: "inbound", body: "hi" })?.body).toBe("hi"));
});
