import { icpOf } from "./leadImport";

export type RContact = { id: string; tags: string[] | null };
export type RMsg = { contact_id: string; direction: string | null };
export type RDeal = { contact_id: string | null; status: string; value: unknown };
export type IcpRow = { key: "agency" | "smb" | "none"; label: string; leads: number; contacted: number; replied: number; replyRate: number; deals: number; won: number; wonValue: number };

/** Outreach funnel per ICP: how many leads, how many you messaged, how many answered, and the deals they became. */
export function icpFunnel(contacts: RContact[], msgs: RMsg[], deals: RDeal[]): IcpRow[] {
  const sentTo = new Set(msgs.filter((m) => m.direction === "outbound").map((m) => m.contact_id));
  const repliedFrom = new Set(msgs.filter((m) => m.direction === "inbound").map((m) => m.contact_id));
  const icp = new Map(contacts.map((c) => [c.id, icpOf(c.tags) ?? "none"]));
  const rows: IcpRow[] = (["agency", "smb", "none"] as const).map((key) => ({ key, label: key === "agency" ? "Agencies" : key === "smb" ? "SMBs" : "Untagged", leads: 0, contacted: 0, replied: 0, replyRate: 0, deals: 0, won: 0, wonValue: 0 }));
  const by = Object.fromEntries(rows.map((r) => [r.key, r]));
  for (const c of contacts) {
    const r = by[icp.get(c.id)!]; r.leads++;
    if (sentTo.has(c.id)) { r.contacted++; if (repliedFrom.has(c.id)) r.replied++; }
  }
  for (const d of deals) {
    const k = d.contact_id ? icp.get(d.contact_id) : undefined; if (!k) continue;
    by[k].deals++; if (d.status === "won") { by[k].won++; by[k].wonValue += Number(d.value) || 0; }
  }
  for (const r of rows) r.replyRate = r.contacted ? Math.round((r.replied / r.contacted) * 100) : 0;
  return rows;
}

export const PERIODS = [7, 30, 90] as const;
export const parseDays = (v: string | undefined) => { const n = Number(v); return (PERIODS as readonly number[]).includes(n) ? n : 30; };
