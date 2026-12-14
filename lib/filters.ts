/** Pure filter helpers for the Inbox and Contacts lists, so the rules can be tested without a database. */

export type OwnerFilter = "all" | "mine" | "none";

export const parseOwner = (v: string | undefined): OwnerFilter => (v === "mine" || v === "none" ? v : "all");

export function matchesOwner(ownerId: string | null | undefined, filter: OwnerFilter, me: string) {
  if (filter === "mine") return ownerId === me;
  if (filter === "none") return !ownerId;
  return true;
}

/** Case-insensitive match on any of the given fields. Empty search matches everything. */
export function matchesSearch(search: string | undefined, fields: (string | null | undefined)[]) {
  const s = (search ?? "").trim().toLowerCase();
  if (!s) return true;
  return fields.some((f) => (f ?? "").toLowerCase().includes(s));
}

export const ownerLabel = (ownerId: string | null | undefined, me: string) => (!ownerId ? "Unassigned" : ownerId === me ? "You" : "Teammate");

/** Strip characters that break a PostgREST or() filter. */
export const cleanTerm = (v: string | undefined) => (v ?? "").replace(/[%,()*\\]/g, " ").trim().slice(0, 60);
