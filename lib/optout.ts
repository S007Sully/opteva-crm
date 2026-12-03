/** Standard carrier keywords. Only a message that is exactly one of these counts, so "please stop by" does not. */
const STOP = new Set(["STOP", "STOPALL", "UNSUBSCRIBE", "CANCEL", "END", "QUIT"]);
const START = new Set(["START", "UNSTOP"]);
export function smsKeyword(body: unknown): "stop" | "start" | null {
  const w = String(body ?? "").trim().replace(/[.!\s]+$/g, "").toUpperCase();
  return STOP.has(w) ? "stop" : START.has(w) ? "start" : null;
}
