import { z } from "zod";
import { smsKeyword } from "./optout";

/** What an inbound message is. Pure: no database and no network, so the rules can be tested on their own. */
export const LABELS = ["wants_to_book", "question", "pricing", "needs_help", "not_interested", "no_reply_needed", "spam", "other"] as const;
export type Label = (typeof LABELS)[number];
export const URGENCY = ["urgent", "normal", "low"] as const;
export type Urgency = (typeof URGENCY)[number];

export const LABEL_TEXT: Record<Label, string> = {
  wants_to_book: "Wants to book", question: "Has a question", pricing: "Asking about price", needs_help: "Needs help",
  not_interested: "Not interested", no_reply_needed: "No reply needed", spam: "Spam", other: "Other",
};
/** Labels where a person should still write back. */
export const NEEDS_REPLY: readonly Label[] = ["wants_to_book", "question", "pricing", "needs_help", "other"];
export const needsReply = (l: Label) => NEEDS_REPLY.includes(l);

export const Classification = z.object({
  label: z.enum(LABELS), urgency: z.enum(URGENCY),
  summary: z.string().trim().min(1).max(200), suggestion: z.string().trim().max(200),
});
export type Classified = z.infer<typeof Classification>;

/** Answers that need no model: a texted STOP, or nothing to read. Null means ask the model. */
export function quickLabel(kind: string, body: string | null | undefined): Classified | null {
  const text = String(body ?? "").trim();
  if (!text) return { label: "no_reply_needed", urgency: "low", summary: "No text in this message.", suggestion: "" };
  if (kind === "sms" && smsKeyword(text) === "stop") return { label: "not_interested", urgency: "low", summary: "Texted STOP. They will not get texts any more.", suggestion: "Do not text them. Email only if they have not opted out of that." };
  if (kind === "sms" && smsKeyword(text) === "start") return { label: "no_reply_needed", urgency: "low", summary: "Texted START. They are opted back in to texts.", suggestion: "" };
  return null;
}

/** An urgent urgency only counts when the message really is something to act on. A thank-you or spam is never urgent. */
export const effectiveUrgency = (c: Classified): Urgency => (c.label === "spam" || c.label === "no_reply_needed" || c.label === "not_interested" ? "low" : c.urgency);

export type Inbound = { id: string; contact_id: string | null; created_at: string };
/** Which inbound messages still need reading: newest first, not already done, at most `limit`, and only the latest per contact (older ones add nothing). */
export function pickUntriaged(inbound: Inbound[], done: Set<string>, limit: number): Inbound[] {
  const seen = new Set<string>(), out: Inbound[] = [];
  for (const m of [...inbound].sort((a, b) => (a.created_at < b.created_at ? 1 : -1))) {
    if (!m.contact_id || seen.has(m.contact_id)) continue;
    seen.add(m.contact_id);
    if (!done.has(m.id)) out.push(m);
    if (out.length >= limit) break;
  }
  return out;
}
