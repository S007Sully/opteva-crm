import { describe, expect, it } from "vitest";
import { cleanSteps, hasReplied, planNext, type Step } from "@/lib/sequenceRules";

describe("cleanSteps", () => {
  it("ignores blank rows, sorts by day, nulls SMS subjects", () => {
    const r = cleanSteps([{ day: 5, channel: "sms", subject: "x", body: "b" }, { day: 0, channel: "email", subject: "Hi", body: "a" }, { day: 3, channel: "sms", body: "" }]);
    expect("steps" in r && r.steps).toEqual([{ day: 0, channel: "email", subject: "Hi", body: "a" }, { day: 5, channel: "sms", subject: null, body: "b" }]);
  });
  it("requires an email subject, a message and sane days", () => {
    expect(cleanSteps([{ day: 0, channel: "email", body: "a" }])).toEqual({ error: "Every email step needs a subject." });
    expect(cleanSteps([{ day: 0, channel: "sms", body: "" }])).toEqual({ error: "Add at least one step with a message." });
    expect(cleanSteps([{ day: 400, channel: "sms", body: "a" }])).toMatchObject({ error: expect.stringContaining("Days") });
  });
});
describe("planNext", () => {
  const steps: Step[] = [{ day: 0, channel: "sms", subject: null, body: "a" }, { day: 2, channel: "sms", subject: null, body: "b" }];
  const enrolled = "2026-12-16T12:00:00Z"; const now = Date.parse("2026-12-16T12:01:00Z");
  it("schedules the next step by days since enrolment", () => expect(planNext(steps, 0, enrolled, now)).toEqual({ done: false, step: 1, nextAt: "2026-12-18T12:00:00.000Z" }));
  it("finishes after the last step", () => expect(planNext(steps, 1, enrolled, now)).toEqual({ done: true }));
  it("never schedules in the past", () => { const r = planNext(steps, 0, enrolled, Date.parse("2026-12-30T00:00:00Z")); expect(r.done === false && new Date(r.nextAt).getTime()).toBeGreaterThan(Date.parse("2026-12-30T00:00:00Z")); });
});
describe("hasReplied", () => { it("only counts inbound after enrolment", () => { expect(hasReplied(["2026-12-16T13:00:00Z"], "2026-12-16T12:00:00Z")).toBe(true); expect(hasReplied(["2026-12-16T11:00:00Z", null], "2026-12-16T12:00:00Z")).toBe(false); }); });
