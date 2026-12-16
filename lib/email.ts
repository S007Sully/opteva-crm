/**
 * Emails are stored in crm_activities.body as "Subject\n\nText" (campaign and inbox sends already did this).
 * These helpers read that shape back, so the Inbox can show a subject line and thread replies.
 * Older rows that were saved without a subject simply have no subject.
 */
export const joinEmail = (subject: string | null | undefined, text: string) => {
  const s = (subject ?? "").replace(/\s+/g, " ").trim();
  return s ? `${s}\n\n${text}` : text;
};

export function splitEmail(body: string | null | undefined): { subject: string | null; text: string } {
  const b = body ?? "";
  const i = b.indexOf("\n\n");
  if (i <= 0 || i > 200 || b.slice(0, i).includes("\n")) return { subject: null, text: b };
  return { subject: b.slice(0, i), text: b.slice(i + 2) };
}

/** "Re: Subject", without stacking Re: Re: */
export const replySubject = (subject: string | null | undefined) => {
  const s = (subject ?? "").trim();
  return !s ? "" : /^re:/i.test(s) ? s : `Re: ${s}`;
};

/** One line for a conversation list: the subject for mail, the message for texts. */
export const previewOf = (kind: string, body: string | null | undefined) => {
  if (kind !== "email") return body ?? "";
  const { subject, text } = splitEmail(body);
  return subject ? `${subject} — ${text}`.slice(0, 160) : text;
};
