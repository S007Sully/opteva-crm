/**
 * Turning a GHL conversation message into a CRM activity.
 * Shared by the webhook, the import and the background sync, so all three agree.
 */
import { joinEmail } from "./email";
type Msg = Record<string, any>;

export const plainText = (v: unknown) =>
  String(v ?? "").replace(/<style[\s\S]*?<\/style>/gi, "").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim().slice(0, 5000);

/** Domains we send from. Mail from one of these is ours, whatever direction GHL reports. Override with OWN_EMAIL_DOMAINS. */
const OWN_DOMAINS = () => (process.env.OWN_EMAIL_DOMAINS ?? "opteva.ai").split(",").map((d) => d.trim().toLowerCase()).filter(Boolean);

function senderDomain(msg: Msg): string | null {
  const raw = msg.from ?? msg.fromEmail ?? msg.meta?.email?.from ?? msg.meta?.email?.fromEmail ?? msg.sender;
  const s = typeof raw === "object" && raw ? String(raw.email ?? raw.address ?? "") : String(raw ?? "");
  const m = s.toLowerCase().match(/@([a-z0-9.-]+\.[a-z]{2,})/);
  return m ? m[1] : null;
}

export function mapMessage(msg: Msg): { kind: "sms" | "email" | "call"; direction: "inbound" | "outbound"; body: string } | null {
  const mt = String(msg.messageType ?? "").toUpperCase();
  const kind = mt.includes("EMAIL") ? "email" : mt.includes("CALL") ? "call" : mt.includes("SMS") ? "sms" : null;
  if (!kind || !msg.id) return null;
  let direction: "inbound" | "outbound" = msg.direction === "inbound" ? "inbound" : "outbound";
  if (kind === "email") {
    // GHL can report our own sent mail as inbound (for example when a Gmail connection re-reads the Sent folder).
    const dom = senderDomain(msg);
    if (dom && OWN_DOMAINS().some((d) => dom === d || dom.endsWith("." + d))) direction = "outbound";
  }
  if (kind === "email") {
    const subject = plainText(msg.subject ?? msg.meta?.email?.subject).slice(0, 200);
    return { kind, direction, body: joinEmail(subject, plainText(msg.body) || (subject ? "" : "Email")) };
  }
  const body = plainText(msg.body) || (kind === "call" ? `Call ${msg.status ?? ""}`.trim() : "");
  return { kind, direction, body };
}

/**
 * GHL can report one email under two ids: the id returned when the CRM sends it, and the id the sync reads back later.
 * Keyed on the id alone that is two rows. An "echo" is an outbound row that matches one we already hold
 * (same person, channel and text, within two minutes) under a different id.
 */
const ECHO_MS = 120_000;
type EchoRow = { contact_id?: unknown; kind?: unknown; direction?: unknown; body?: unknown; ghl_message_id?: unknown; created_at?: unknown };
export function isEcho(row: EchoRow, held: EchoRow[]): boolean {
  if (row.direction !== "outbound" || !row.contact_id) return false;
  const t = row.created_at ? new Date(String(row.created_at)).getTime() : Date.now();
  return held.some((h) => h.contact_id === row.contact_id && h.kind === row.kind && h.direction === "outbound" && h.body === row.body
    && h.ghl_message_id !== row.ghl_message_id && Math.abs(new Date(String(h.created_at)).getTime() - t) <= ECHO_MS);
}

/** Drops outbound rows that the CRM already recorded when it sent them. Works on any Supabase-like client. */
export async function dropEchoes<T extends EchoRow>(db: { from: (t: string) => any }, loc: string, rows: T[]): Promise<T[]> {
  const out = rows.filter((r) => r.direction === "outbound" && r.contact_id);
  if (!out.length) return rows;
  const times = out.map((r) => (r.created_at ? new Date(String(r.created_at)).getTime() : Date.now()));
  const from = new Date(Math.min(...times) - ECHO_MS).toISOString(), to = new Date(Math.max(...times) + ECHO_MS).toISOString();
  const { data } = await db.from("crm_activities").select("contact_id, kind, direction, body, ghl_message_id, created_at")
    .eq("location_id", loc).eq("direction", "outbound").in("contact_id", [...new Set(out.map((r) => r.contact_id))]).gte("created_at", from).lte("created_at", to);
  const held = (data ?? []) as EchoRow[];
  return rows.filter((r) => !isEcho(r, held));
}
