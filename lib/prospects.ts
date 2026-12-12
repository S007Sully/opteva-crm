/**
 * Outbound prospects. A prospect is a contact tagged "outbound" with a work email, from a CSV, Apollo or Clay.
 * This file is pure (no database), so the mapping and the checks can be tested on their own.
 */
export const OUTBOUND_TAG = "outbound";
export const MAX_IMPORT = 500;
export type Prospect = { email: string; first_name: string | null; last_name: string | null; company: string | null; title: string | null; website: string | null; notes: string | null };

const EMAIL = /^[^\s@,;<>()"]+@[^\s@,;<>()"]+\.[^\s@,;<>()"]{2,}$/;
export const isEmail = (s: unknown) => typeof s === "string" && s.length <= 254 && EMAIL.test(s.trim());

/** Column and field names as Apollo, Clay and plain spreadsheets spell them. Compared with spaces, case and punctuation removed. */
const ALIASES: Record<keyof Prospect, string[]> = {
  email: ["email", "emailaddress", "workemail", "personemail", "contactemail", "primaryemail"],
  first_name: ["firstname", "first", "givenname"],
  last_name: ["lastname", "last", "surname", "familyname"],
  company: ["company", "companyname", "organization", "organizationname", "account", "accountname", "employer"],
  title: ["title", "jobtitle", "position", "role"],
  website: ["website", "companywebsite", "companydomain", "domain", "url", "organizationwebsite", "organizationwebsiteurl", "websiteurl"],
  notes: ["notes", "note", "description", "summary", "headline", "about", "linkedinurl", "linkedin"],
};
const norm = (k: string) => k.toLowerCase().replace(/[^a-z0-9]/g, "");
const flat = (o: Record<string, unknown>, out: Record<string, unknown> = {}, prefix = ""): Record<string, unknown> => {
  for (const [k, v] of Object.entries(o)) {
    if (v && typeof v === "object" && !Array.isArray(v)) flat(v as Record<string, unknown>, out, prefix + k);
    else if (out[norm(prefix + k)] === undefined) out[norm(prefix + k)] = v;
    // Also keep the bare key so Apollo's organization.name matches "name" under organization.
  }
  return out;
};
const text = (v: unknown, n: number) => { const t = typeof v === "string" || typeof v === "number" ? String(v).replace(/\s+/g, " ").trim() : ""; return t && t.toLowerCase() !== "null" ? t.slice(0, n) : null; };

/** One row from any source, to a prospect. Null when there is no usable email. A "name" column alone is split into first and last. */
export function mapProspect(raw: Record<string, unknown>): Prospect | null {
  const f = flat(raw);
  const pick = (k: keyof Prospect, n: number) => { for (const a of ALIASES[k]) { const t = text(f[a], n); if (t) return t; } return null; };
  const email = pick("email", 254)?.toLowerCase() ?? null;
  if (!email || !isEmail(email)) return null;
  let first = pick("first_name", 80), last = pick("last_name", 80);
  if (!first && !last) { const full = text(f.name ?? f.fullname ?? f.personname, 160); if (full) { const [a, ...b] = full.split(" "); first = a; last = b.join(" ") || null; } }
  // Apollo nests the company: organization.name arrives as "organizationname".
  const company = pick("company", 160);
  return { email, first_name: first, last_name: last, company, title: pick("title", 160), website: pick("website", 200), notes: pick("notes", 400) };
}

/** A small CSV reader: quoted fields, commas and newlines inside quotes, doubled quotes, a BOM, CRLF. First row is the header. */
export function parseCsv(input: string): Record<string, string>[] {
  const s = input.replace(/^﻿/, "");
  const rows: string[][] = [];
  let row: string[] = [], cell = "", q = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) { if (c === '"') { if (s[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
    else if (c === '"') q = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") { if (c === "\r" && s[i + 1] === "\n") i++; row.push(cell); cell = ""; if (row.some((x) => x.trim())) rows.push(row); row = []; }
    else cell += c;
  }
  row.push(cell); if (row.some((x) => x.trim())) rows.push(row);
  if (rows.length < 2) return [];
  const head = rows[0].map((h) => h.trim());
  return rows.slice(1).map((r) => Object.fromEntries(head.map((h, i) => [h, (r[i] ?? "").trim()])));
}

export type Imported = { added: number; existing: number; invalid: number; duplicates: number; failed: number; capped: boolean };
/** Which rows to add: valid, not repeated in the file, and not already in the CRM. `known` is the set of lowercase emails already there. */
export function sortRows(rows: Record<string, unknown>[], known: Set<string>): { fresh: Prospect[]; tally: Omit<Imported, "added" | "failed"> } {
  const seen = new Set<string>(), fresh: Prospect[] = [];
  const t = { existing: 0, invalid: 0, duplicates: 0, capped: rows.length > MAX_IMPORT };
  for (const raw of rows.slice(0, MAX_IMPORT)) {
    const p = mapProspect(raw);
    if (!p) { t.invalid++; continue; }
    if (seen.has(p.email)) { t.duplicates++; continue; }
    seen.add(p.email);
    if (known.has(p.email)) { t.existing++; continue; }
    fresh.push(p);
  }
  return { fresh, tally: t };
}
