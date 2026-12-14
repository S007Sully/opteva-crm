export type Trend = { dir: "up" | "down" | "flat"; text: string };

/** "↑ 12% vs prior 30 days". With no prior period to compare, say what was added instead. */
export function trend(current: number, prior: number, unit: string, fmtAbs: (n: number) => string = String): Trend {
  if (!current && !prior) return { dir: "flat", text: `No change ${unit}` };
  if (!prior) return { dir: "up", text: `↑ ${fmtAbs(current)} new ${unit}` };
  const pct = Math.round(((current - prior) / prior) * 100);
  if (pct === 0) return { dir: "flat", text: `Flat ${unit}` };
  return { dir: pct > 0 ? "up" : "down", text: `${pct > 0 ? "↑" : "↓"} ${Math.abs(pct)}% ${unit}` };
}

export type Msg = { contact_id: string; direction: string | null; created_at: string };

/** Contacts with a text or email in the window, and how many are waiting on us (latest message inbound). */
export function conversationStats(msgs: Msg[], now = Date.now()) {
  const latest = new Map<string, Msg>();
  for (const m of msgs) {
    const cur = latest.get(m.contact_id);
    if (!cur || m.created_at > cur.created_at) latest.set(m.contact_id, m);
  }
  const waiting = [...latest.values()].filter((m) => m.direction === "inbound");
  const oldest = waiting.length ? Math.min(...waiting.map((m) => new Date(m.created_at).getTime())) : null;
  return { total: latest.size, needReply: waiting.length, oldestWaitingMs: oldest === null ? null : Math.max(0, now - oldest) };
}

export function waitLabel(ms: number) {
  const m = Math.floor(ms / 60000);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return h < 48 ? `${h}h ${m % 60}m` : `${Math.floor(h / 24)}d`;
}
