/**
 * Was this inbound call one nobody answered? GHL describes a call with a status word. Anything that says the call
 * did not connect counts; "completed", "in-progress" and the like do not. When the status is missing we cannot tell, so it is not missed.
 */
const MISSED = /(no[-_ ]?answer|missed|busy|voicemail|cancel+ed|unanswered|failed|not[-_ ]?answered|abandon)/i;
export const isMissedCall = (status: unknown): boolean => typeof status === "string" && MISSED.test(status.trim());
