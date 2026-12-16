/** Pure rules for sequences, so they can be tested without a database. */
export type Step = { day: number; channel: "sms" | "email"; subject: string | null; body: string };
export const MAX_STEPS = 6;
export const MAX_DAY = 90;

/** Clean a submitted step list. Returns an error text or the steps in day order. */
export function cleanSteps(raw: unknown): { steps: Step[] } | { error: string } {
  if (!Array.isArray(raw)) return { error: "Add at least one step." };
  const steps: Step[] = [];
  for (const r of raw) {
    const o = (r ?? {}) as Record<string, unknown>;
    const body = String(o.body ?? "").trim();
    if (!body) continue; // empty rows in the form are ignored
    const channel = o.channel === "email" ? "email" : "sms";
    const subject = String(o.subject ?? "").trim() || null;
    const day = Math.floor(Number(o.day));
    if (!Number.isFinite(day) || day < 0 || day > MAX_DAY) return { error: `Days must be between 0 and ${MAX_DAY}.` };
    if (channel === "email" && !subject) return { error: "Every email step needs a subject." };
    if (channel === "sms" && body.length > 1500) return { error: "A text step is too long. Keep it under 1500 characters." };
    steps.push({ day, channel, subject: channel === "email" ? subject : null, body: body.slice(0, 5000) });
  }
  if (!steps.length) return { error: "Add at least one step with a message." };
  if (steps.length > MAX_STEPS) return { error: `Up to ${MAX_STEPS} steps.` };
  return { steps: steps.sort((a, b) => a.day - b.day) };
}

/** After sending step `i`: the next step and when it is due, or done. Never due in the past. */
export function planNext(steps: Step[], i: number, enrolledAt: string, now = Date.now()): { done: true } | { done: false; step: number; nextAt: string } {
  const n = i + 1;
  if (n >= steps.length) return { done: true };
  const due = new Date(enrolledAt).getTime() + steps[n].day * 86400_000;
  return { done: false, step: n, nextAt: new Date(Math.max(due, now + 60_000)).toISOString() };
}

/** A reply since enrolment ends the sequence: a person who answered should not get the next automated touch. */
export const hasReplied = (inboundAt: (string | null)[], enrolledAt: string) =>
  inboundAt.some((t) => !!t && new Date(t).getTime() > new Date(enrolledAt).getTime());
