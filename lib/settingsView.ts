/** Pure helpers for the Settings screen (tabs and the sync status panel) so they can be tested without a database. */

export const SETTINGS_TABS = [
  { id: "integrations", label: "Integrations" },
  { id: "automations", label: "Automations" },
  { id: "fields", label: "Custom fields" },
  { id: "team", label: "Team & locations" },
] as const;
export type SettingsTab = (typeof SETTINGS_TABS)[number]["id"];

export const parseTab = (v: string | undefined): SettingsTab => SETTINGS_TABS.find((t) => t.id === v)?.id ?? "integrations";
export const settingsHref = (tab: SettingsTab) => (tab === "integrations" ? "/settings" : `/settings?tab=${tab}`);

export type Health = "ok" | "stale" | "never";
/** Contacts, deals and messages arrive by webhook and a 10 minute catch-up, so anything quiet for a day is worth a look. */
export const STALE_AFTER_MS = 24 * 3600_000;

export function objectHealth(lastIso: string | null | undefined, now = Date.now()): Health {
  if (!lastIso) return "never";
  return now - new Date(lastIso).getTime() > STALE_AFTER_MS ? "stale" : "ok";
}

export type SyncRow = { key: string; label: string; last: string | null; count: number; health: Health };

/** One line for the top of the panel: connection first, then the objects. */
export function overallSync(connected: boolean, rows: SyncRow[]): { tone: "ok" | "warn" | "bad"; text: string } {
  if (!connected) return { tone: "bad", text: "GHL is not connected" };
  if (rows.every((r) => r.health === "never")) return { tone: "warn", text: "Nothing synced yet" };
  const stale = rows.filter((r) => r.health !== "ok");
  return stale.length ? { tone: "warn", text: `${stale.map((r) => r.label.toLowerCase()).join(", ")} quiet for over a day` } : { tone: "ok", text: "All changes synced" };
}

export const latest = (...isos: (string | null | undefined)[]) =>
  isos.filter((x): x is string => !!x).sort().pop() ?? null;

export type Beat = { ok: boolean; at: string; detail?: string | null } | null;
export type BeatHealth = { state: "ok" | "failing" | "late" | "never"; text: string };
/** The cron runs every 10 minutes. Silence for 30 minutes means it has stopped. */
export const BEAT_LATE_MS = 30 * 60_000;

export function beatHealth(last: Beat, now = Date.now()): BeatHealth {
  if (!last) return { state: "never", text: "Background sync has not reported yet" };
  const age = now - new Date(last.at).getTime();
  if (age > BEAT_LATE_MS) return { state: "late", text: `Background sync has not run for ${age > 3600_000 * 2 ? `${Math.floor(age / 3600_000)} hours` : `${Math.floor(age / 60_000)} minutes`}` };
  if (!last.ok) return { state: "failing", text: `Background sync is failing${last.detail ? `: ${last.detail}` : ""}` };
  return { state: "ok", text: "Background sync is running" };
}
