/**
 * Lead lists. A list and an ICP are plain tags on the contact, so they sync to GHL with no schema change:
 *   icp:agency / icp:smb  and  list:<name>
 * This file is the pure part: reading a CSV (Apollo, Clay, Sheets exports) into leads, tagging and de-duplicating them.
 */
export const ICP_TAGS = { agency: "icp:agency", smb: "icp:smb" } as const;
export type Icp = keyof typeof ICP_TAGS;
export const MAX_IMPORT = 300;

export const listTag = (name: string) => "list:" + name.replace(/[,\n\r]/g, " ").replace(/\s+/g, " ").trim().slice(0, 40);
export const icpOf = (tags: string[] | null | undefined): Icp | null =>
  (tags ?? []).some((t) => t.toLowerCase() === ICP_TAGS.agency) ? "agency" : (tags ?? []).some((t) => t.toLowerCase() === ICP_TAGS.smb) ? "smb" : null;
export const listsOf = (tags: string[] | null | undefined) => (tags ?? []).filter((t) => t.toLowerCase().startsWith("list:")).map((t) => t.slice(5));

/** Agencies are the high-value ICP. Company names and job titles that say agency are the strongest cheap signal. */
export const guessIcp = (company?: string | null, title?: string | null): Icp =>
  /agency|agencies|marketing|digital|media|creative|branding|studio|consult|advertis|\bseo\b|\bppc\b|growth/i.test(`${company ?? ""} ${title ?? ""}`) ? "agency" : "smb";

/** Minimal CSV reader: quoted fields, doubled quotes, CRLF, and a leading byte order mark. */
export function parseCsv(text: string): string[][] {
  // Excel in many locales saves with ";" (or tabs). Pick whichever the header line uses most.
  const head = text.replace(/^\uFEFF/, "").split(/\r?\n/, 1)[0] ?? "";
  const count = (ch: string) => head.split(ch).length - 1;
  const sep = count(";") > count(",") && count(";") >= count("\t") ? ";" : count("\t") > count(",") ? "\t" : ",";
  const rows: string[][] = []; let row: string[] = []; let cell = ""; let q = false;
  const src = text.replace(/^﻿/, "");
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (q) {
      if (c === '"') { if (src[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c;
    } else if (c === '"') q = true;
    else if (c === sep) { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") { if (c === "\r" && src[i + 1] === "\n") i++; row.push(cell); cell = ""; if (row.some((x) => x.trim())) rows.push(row); row = []; }
    else cell += c;
  }
  row.push(cell); if (row.some((x) => x.trim())) rows.push(row);
  return rows;
}

const norm = (h: string) => h.toLowerCase().replace(/[^a-z0-9]/g, "");
const ALIASES: Record<string, string[]> = {
  first: ["firstname", "first", "givenname"], last: ["lastname", "last", "surname", "familyname"], name: ["name", "fullname", "contactname"],
  email: ["email", "emailaddress", "workemail", "primaryemail", "businessemail"],
  phone: ["mobilephone", "mobile", "directphone", "workdirectphone", "phone", "phonenumber", "corporatephone", "companyphone", "workphone"],
  company: ["company", "companyname", "companynameforemails", "organization", "organizationname", "account", "accountname"],
  title: ["title", "jobtitle", "position"],
};

export type Lead = { first_name: string | null; last_name: string | null; email: string | null; phone: string | null; company: string | null; title: string | null };

const emailOk = (e: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);
export const digits = (p: string) => p.replace(/\D/g, "");

/** First matching column wins, in alias order, so "Mobile Phone" beats "Corporate Phone". */
export function readLeads(rows: string[][]): { leads: Lead[]; skipped: { noContact: number; duplicates: number; badEmail: number }; unmapped: boolean } {
  const skipped = { noContact: 0, duplicates: 0, badEmail: 0 };
  if (rows.length < 2) return { leads: [], skipped, unmapped: false };
  const heads = rows[0].map(norm);
  const col = (key: string) => { for (const a of ALIASES[key]) { const i = heads.indexOf(a); if (i >= 0) return i; } return -1; };
  const idx = Object.fromEntries(Object.keys(ALIASES).map((k) => [k, col(k)]));
  if (idx.email < 0 && idx.phone < 0) return { leads: [], skipped, unmapped: true };
  const get = (r: string[], k: string) => (idx[k] >= 0 ? (r[idx[k]] ?? "").trim() : "") || null;
  const seen = new Set<string>(); const leads: Lead[] = [];
  for (const r of rows.slice(1)) {
    let first = get(r, "first"), last = get(r, "last");
    const full = get(r, "name");
    if (!first && !last && full) { const [f, ...rest] = full.split(/\s+/); first = f; last = rest.join(" ") || null; }
    let email = get(r, "email")?.toLowerCase().replace(/^mailto:/, "").replace(/^<(.*)>$/, "$1").trim() ?? null;
    if (email && !emailOk(email)) { skipped.badEmail++; email = null; }
    const phone = get(r, "phone");
    if (!email && !(phone && digits(phone).length >= 7)) { skipped.noContact++; continue; }
    const key = email ?? "p" + digits(phone!);
    if (seen.has(key)) { skipped.duplicates++; continue; }
    seen.add(key);
    leads.push({ first_name: first, last_name: last, email, phone, company: get(r, "company"), title: get(r, "title") });
  }
  return { leads, skipped, unmapped: false };
}

/** Tags a lead gets on import. "auto" decides per lead. */
export function tagsFor(lead: Lead, list: string, icp: Icp | "auto"): string[] {
  const i = icp === "auto" ? guessIcp(lead.company, lead.title) : icp;
  return [ICP_TAGS[i], listTag(list)];
}

/** Add tags without duplicating (case-insensitive) and without stacking a second ICP on a contact. */
export function mergeTags(current: string[] | null | undefined, add: string[]): string[] {
  const out = [...(current ?? [])];
  for (const t of add) {
    if (out.some((x) => x.toLowerCase() === t.toLowerCase())) continue;
    if (t.startsWith("icp:") && icpOf(out)) continue; // keep the ICP already decided
    out.push(t);
  }
  return out.slice(0, 30);
}

/** True when a quote is opened and never closed, which would swallow every row after it. Doubled quotes cancel out. */
export const unclosedQuote = (text: string) => { let q = false; for (const ch of text) if (ch === '"') q = !q; return q; };

/** Last 10 digits, so "+1 (555) 000-1111" and "5550001111" match. Too short to trust returns null. */
export const phoneKey = (p: string | null | undefined) => { const d = digits(p ?? ""); return d.length >= 7 ? d.slice(-10) : null; };
