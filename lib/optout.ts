/** Standard carrier keywords. Only a message that is exactly one of these counts, so "please stop by" does not. */
const STOP = new Set(["STOP", "STOPALL", "UNSUBSCRIBE", "CANCEL", "END", "QUIT"]);
const START = new Set(["START", "UNSTOP"]);
export function smsKeyword(body: unknown): "stop" | "start" | null {
  const w = String(body ?? "").trim().replace(/[.!\s]+$/g, "").toUpperCase();
  return STOP.has(w) ? "stop" : START.has(w) ? "start" : null;
}

/** An email reply that is really "take me off your list". Only the opening of a short reply counts, so a long message that mentions it in passing does not. */
export function emailUnsubscribe(body: unknown): boolean {
  const first = String(body ?? "").replace(/\s+/g, " ").trim().slice(0, 160).toLowerCase();
  if (!first) return false;
  return /\b(unsubscribe|remove me|take me off|stop (emailing|contacting|sending)|do not (email|contact) me|don'?t (email|contact) me|opt me out|opt out)\b/.test(first);
}
