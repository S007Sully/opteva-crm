/** Pure helpers for the contact detail page (Call button, Sequence card, Log activity) so they can be tested without a database. */

export const LOG_KINDS = ["call", "sms", "email", "note"] as const;
export type LogKind = (typeof LOG_KINDS)[number];
export type LogDirection = "inbound" | "outbound";

/** tel: link for a phone number, or null when there is nothing dialable. */
export function telHref(phone: string | null | undefined): string | null {
  const raw = (phone ?? "").trim();
  if (!raw) return null;
  const digits = raw.replace(/[^\d+]/g, "").replace(/(?!^)\+/g, "");
  return digits.replace(/\D/g, "").length >= 7 ? `tel:${digits}` : null;
}

export type LogInput = { kind: LogKind; direction: LogDirection | null; body: string };

/** Validates the Log activity form. Notes have no direction; the rest default to outbound. */
export function parseLog(kind: unknown, direction: unknown, body: unknown): LogInput | { error: string } {
  const k = LOG_KINDS.find((x) => x === kind);
  if (!k) return { error: "Choose what happened." };
  const text = String(body ?? "").trim();
  if (!text) return { error: "Add a line about what happened." };
  if (text.length > 4000) return { error: "Keep it under 4,000 characters." };
  return { kind: k, direction: k === "note" ? null : direction === "inbound" ? "inbound" : "outbound", body: text };
}

export type SendRow = { status: string; sent_at: string | null; campaign: { name: string; channel: string; status: string } | null };
export type SequenceState = "active" | "completed" | "stopped" | "failed";
export type SequenceItem = { name: string; channel: string; state: SequenceState; label: string; at: string | null };

/** Turns campaign recipient rows into the Sequence card list. Newest first; rows without a campaign are dropped. */
export function sequenceItems(rows: SendRow[]): SequenceItem[] {
  return rows
    .filter((r) => r.campaign)
    .map((r): SequenceItem => {
      const c = r.campaign!;
      let state: SequenceState; let label: string;
      if (r.status === "failed") { state = "failed"; label = "Failed"; }
      else if (r.status === "skipped") { state = "stopped"; label = "Skipped"; }
      else if (r.status === "sent") { state = "completed"; label = "Sent"; }
      else if (c.status === "stopped") { state = "stopped"; label = "Stopped"; }
      else { state = "active"; label = r.status === "sending" ? "Sending" : "Queued"; }
      return { name: c.name, channel: c.channel, state, label, at: r.sent_at };
    })
    .sort((a, b) => (a.state === "active" ? 0 : 1) - (b.state === "active" ? 0 : 1) || (b.at ?? "").localeCompare(a.at ?? ""));
}
