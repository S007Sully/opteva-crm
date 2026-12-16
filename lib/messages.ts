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
