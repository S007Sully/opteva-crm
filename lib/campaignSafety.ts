/**
 * Bulk-send guard rails, pure so they can be tested. Two rules protect the sending reputation:
 *  1. Nobody gets the same channel from a campaign twice inside SUPPRESS_DAYS.
 *  2. A business sends at most DAILY_CAP campaign messages in a rolling 24 hours (default 400, set CAMPAIGN_DAILY_CAP to change).
 */
export const SUPPRESS_DAYS = 3;
export const DEFAULT_DAILY_CAP = 400;
export const dailyCap = (env = process.env.CAMPAIGN_DAILY_CAP) => { const n = Number(env); return Number.isFinite(n) && n > 0 ? Math.floor(n) : DEFAULT_DAILY_CAP; };

export type RecentSend = { contact_id: string; channel: string; campaign_created_at: string };

export function applySafety(ids: string[], recent: RecentSend[], channel: string, now = Date.now(), cap = dailyCap()) {
  const hits = new Set(recent.filter((r) => r.channel === channel && now - new Date(r.campaign_created_at).getTime() < SUPPRESS_DAYS * 86400_000).map((r) => r.contact_id));
  const fresh = ids.filter((id) => !hits.has(id));
  const today = recent.filter((r) => now - new Date(r.campaign_created_at).getTime() < 86400_000).length;
  const room = Math.max(0, cap - today);
  return { recipients: fresh.slice(0, room), suppressed: ids.length - fresh.length, capLeft: room, cappedByDaily: fresh.length > room, today, cap };
}
