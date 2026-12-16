import { timingSafeEqual } from "node:crypto";

/** Compares bytes, not characters: a non-ASCII value of the same length would otherwise make timingSafeEqual throw (a 500 instead of a 401). */
const same = (a: string, b: string) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y); };

/**
 * Checks the GHL webhook shared secret. Preferred: `x-webhook-secret` header or `Authorization: Bearer`.
 * The `?secret=` query form is a legacy fallback so existing GHL workflows keep working until they are
 * edited; set GHL_WEBHOOK_ALLOW_QUERY_SECRET=false to refuse it once everything has moved.
 */
export function checkWebhookSecret(a: {
  want: string | undefined; header?: string | null; authorization?: string | null; query?: string | null; allowQuery?: string | undefined;
}): { ok: true; via: "header" | "bearer" | "query" } | { ok: false } {
  if (!a.want) return { ok: false };
  if (a.header && same(a.header.trim(), a.want)) return { ok: true, via: "header" };
  const bearer = /^Bearer\s+(.+)$/i.exec(a.authorization ?? "")?.[1]?.trim();
  if (bearer && same(bearer, a.want)) return { ok: true, via: "bearer" };
  const queryAllowed = !["false", "0", "off"].includes(String(a.allowQuery ?? "").trim().toLowerCase());
  if (queryAllowed && a.query && same(a.query, a.want)) return { ok: true, via: "query" };
  return { ok: false };
}
