"use server";
import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { z } from "zod";
import { fullName, getContext } from "./context";
import { supabaseServer } from "./supabase/server";

/**
 * The AI layer. Three single-call features on Claude, no agent loop:
 *   aiBrief  - summary, score and next step for one contact
 *   aiDraft  - a reply drafted from the thread, for a person to review and send
 *   aiAsk    - questions answered from a snapshot of this business's CRM data
 * All data is read with the signed-in user's own permissions.
 */
const MODEL = "claude-opus-5-5";
const BETAS = ["server-side-fallback-2026-07-01"];
const VOICE = "Write in plain, direct language. No em dashes. No markdown, headings or bullet symbols: use short paragraphs and plain line breaks. Use only the facts in the data you are given; if something is not there, say so instead of guessing.";

export type AiError = { error: string };

function client(): Anthropic | null {
  return process.env.ANTHROPIC_API_KEY ? new Anthropic() : null;
}
const NO_KEY: AiError = { error: "AI is not switched on yet. Add ANTHROPIC_API_KEY in Vercel and redeploy." };

function explain(e: unknown): AiError {
  if (e instanceof Anthropic.AuthenticationError) return { error: "The Anthropic API key was rejected. Check ANTHROPIC_API_KEY in Vercel." };
  if (e instanceof Anthropic.RateLimitError) return { error: "The AI is busy right now. Try again in a minute." };
  if (e instanceof Anthropic.APIConnectionError) return { error: "Could not reach the AI service. Try again." };
  if (e instanceof Anthropic.APIError) return { error: `The AI service returned an error (${e.status ?? "unknown"}).` };
  return { error: "Something went wrong generating that." };
}

async function ask(ai: Anthropic, system: string, messages: Anthropic.Beta.BetaMessageParam[], opts: { effort?: "low" | "medium"; format?: ReturnType<typeof zodOutputFormat> } = {}) {
  const res = await ai.beta.messages.create({
    model: MODEL, max_tokens: 16000, betas: BETAS, fallbacks: "default",
    system, messages,
    output_config: { effort: opts.effort ?? "low", ...(opts.format ? { format: opts.format } : {}) },
  });
  if (res.stop_reason === "refusal") return { refused: true as const, text: "" };
  const text = res.content.filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text").map((b) => b.text).join("").trim();
  return { refused: false as const, text };
}

const day = (iso?: string | null) => (iso ? iso.slice(0, 10) : "unknown");
const clip = (s: string | null | undefined, n: number) => { const t = (s ?? "").replace(/\s+/g, " ").trim(); return t.length > n ? t.slice(0, n) + "…" : t; };

async function contactDossier(contactId: string) {
  const sb = await supabaseServer();
  const [{ data: c }, acts, deals, tasks] = await Promise.all([
    sb.from("crm_contacts").select("*").eq("id", contactId).maybeSingle(),
    sb.from("crm_activities").select("kind, direction, body, created_at").eq("contact_id", contactId).order("created_at", { ascending: false }).limit(60),
    sb.from("crm_deals").select("title, value, status, created_at, crm_stages(name)").eq("contact_id", contactId),
    sb.from("crm_tasks").select("title, due_at, done").eq("contact_id", contactId).order("due_at"),
  ]);
  if (!c) return null;
  const lines = [
    `CONTACT: ${fullName(c)}`,
    `Status: ${c.status}. Source: ${c.source ?? "unknown"}. Company: ${c.company ?? "none"}. Tags: ${(c.tags ?? []).join(", ") || "none"}.`,
    `Has email: ${c.email ? "yes" : "no"}. Has phone: ${c.phone ? "yes" : "no"}. Added: ${day(c.created_at)}. Last activity: ${day(c.last_activity_at)}.`,
    "", "DEALS:",
    ...((deals.data ?? []).map((d) => `- ${d.title}, $${Number(d.value)}, ${d.status}, stage ${(d.crm_stages as unknown as { name: string } | null)?.name ?? "none"}, created ${day(d.created_at)}`)),
    ...(deals.data?.length ? [] : ["(none)"]),
    "", "TASKS:",
    ...((tasks.data ?? []).map((t) => `- ${t.title}, due ${day(t.due_at)}, ${t.done ? "done" : "open"}`)),
    ...(tasks.data?.length ? [] : ["(none)"]),
    "", "HISTORY (oldest first):",
    ...((acts.data ?? []).reverse().map((a) => `[${day(a.created_at)}] ${a.kind}${a.direction ? " " + a.direction : ""}: ${clip(a.body, 600)}`)),
    ...(acts.data?.length ? [] : ["(no messages, calls or notes yet)"]),
  ];
  return { contact: c, text: lines.join("\n") };
}

const Brief = z.object({
  summary: z.string().describe("Two or three sentences: who this is and where things stand."),
  temperature: z.enum(["hot", "warm", "cold"]).describe("How likely this contact is to buy soon, judged only from the history."),
  reason: z.string().describe("One sentence explaining the temperature."),
  next_step: z.string().describe("The single most useful next action, specific enough to do today."),
});
export type BriefResult = z.infer<typeof Brief> | AiError;

export async function aiBrief(contactId: string): Promise<BriefResult> {
  const ctx = await getContext();
  if (!ctx.current) return { error: "No active business." };
  const ai = client(); if (!ai) return NO_KEY;
  const d = await contactDossier(contactId);
  if (!d) return { error: "Contact not found." };
  try {
    const r = await ask(ai,
      `You brief a sales team at ${ctx.current.name} on one contact from their CRM. ${VOICE}`,
      [{ role: "user", content: `Today is ${new Date().toISOString().slice(0, 10)}.\n\n${d.text}\n\nBrief me on this contact.` }],
      { format: zodOutputFormat(Brief) });
    if (r.refused) return { error: "The AI declined to summarise this contact." };
    const parsed = Brief.safeParse(JSON.parse(r.text));
    return parsed.success ? parsed.data : { error: "The AI returned something unreadable. Try again." };
  } catch (e) { return e instanceof SyntaxError ? { error: "The AI returned something unreadable. Try again." } : explain(e); }
}

const Draft = z.object({ subject: z.string().describe("Email subject. Empty string for a text message."), body: z.string().describe("The message, ready to send.") });
export type DraftResult = z.infer<typeof Draft> | AiError;

/** Draft a reply for a person to review. Nothing is sent from here. */
export async function aiDraft(contactId: string, channel: "sms" | "email", steer?: string): Promise<DraftResult> {
  const ctx = await getContext();
  if (!ctx.current || !ctx.canWrite) return { error: "Your access is read-only." };
  const ai = client(); if (!ai) return NO_KEY;
  const d = await contactDossier(contactId);
  if (!d) return { error: "Contact not found." };
  const shape = channel === "sms"
    ? "Write a text message: under 320 characters, one clear ask or answer, no subject, no sign-off block."
    : "Write an email: a short specific subject, a greeting using their first name if known, two to four short paragraphs, and a simple sign-off from the team.";
  try {
    const r = await ask(ai,
      `You draft replies for the team at ${ctx.current.name} to send to a contact. A person reviews every draft before it goes out. Reply to the most recent inbound message if there is one, otherwise write a natural follow-up. Match the tone the team has already used in the thread. Never invent prices, dates, availability or promises that are not in the history; leave a short bracketed placeholder like [time] where a detail is needed. ${VOICE}`,
      [{ role: "user", content: `Today is ${new Date().toISOString().slice(0, 10)}.\n\n${d.text}\n\n${shape}${steer ? `\n\nThe team member adds: ${clip(steer, 500)}` : ""}` }],
      { format: zodOutputFormat(Draft) });
    if (r.refused) return { error: "The AI declined to draft this one." };
    const parsed = Draft.safeParse(JSON.parse(r.text));
    return parsed.success ? parsed.data : { error: "The AI returned something unreadable. Try again." };
  } catch (e) { return e instanceof SyntaxError ? { error: "The AI returned something unreadable. Try again." } : explain(e); }
}

export type ChatTurn = { role: "user" | "assistant"; content: string };
export type AskResult = { answer: string } | AiError;

/** Answer a question from a snapshot of this business's CRM. Read-only: it cannot change anything. */
export async function aiAsk(history: ChatTurn[]): Promise<AskResult> {
  const ctx = await getContext();
  if (!ctx.current) return { error: "No active business." };
  const ai = client(); if (!ai) return NO_KEY;
  const turns = history.slice(-12).filter((t) => t.content.trim()).map((t) => ({ role: t.role, content: clip(t.content, 4000) }));
  if (!turns.length || turns.at(-1)!.role !== "user") return { error: "Ask a question first." };
  const loc = ctx.current.id;
  const sb = await supabaseServer();
  const [stages, deals, tasks, acts, contacts, total] = await Promise.all([
    sb.from("crm_stages").select("id, name").eq("location_id", loc).order("position"),
    sb.from("crm_deals").select("title, value, status, stage_id, created_at, updated_at, crm_contacts(first_name, last_name, email)").eq("location_id", loc).order("updated_at", { ascending: false }).limit(300),
    sb.from("crm_tasks").select("title, due_at, done, crm_contacts(first_name, last_name, email)").eq("location_id", loc).eq("done", false).order("due_at").limit(150),
    sb.from("crm_activities").select("kind, direction, body, created_at, crm_contacts(first_name, last_name, email)").eq("location_id", loc).order("created_at", { ascending: false }).limit(80),
    sb.from("crm_contacts").select("first_name, last_name, email, company, status, source, tags, created_at, last_activity_at").eq("location_id", loc).order("last_activity_at", { ascending: false, nullsFirst: false }).limit(250),
    sb.from("crm_contacts").select("id", { count: "exact", head: true }).eq("location_id", loc),
  ]);
  type P = { first_name: string | null; last_name: string | null; email: string | null } | null;
  const who = (p: unknown) => (p ? fullName(p as NonNullable<P>) : "no contact");
  const stageName = new Map((stages.data ?? []).map((s) => [s.id, s.name]));
  const snapshot = [
    `BUSINESS: ${ctx.current.name}`,
    `TOTAL CONTACTS: ${total.count ?? "unknown"} (the ${contacts.data?.length ?? 0} most recently active are listed below)`,
    `PIPELINE STAGES IN ORDER: ${(stages.data ?? []).map((s) => s.name).join(" > ") || "none"}`,
    "", `DEALS (${deals.data?.length ?? 0}, most recently updated first):`,
    ...((deals.data ?? []).map((d) => `- ${d.title} | $${Number(d.value)} | ${d.status} | stage ${stageName.get(d.stage_id) ?? "none"} | ${who(d.crm_contacts)} | created ${day(d.created_at)} | updated ${day(d.updated_at)}`)),
    "", `OPEN TASKS (${tasks.data?.length ?? 0}):`,
    ...((tasks.data ?? []).map((t) => `- ${t.title} | due ${day(t.due_at)} | ${who(t.crm_contacts)}`)),
    "", "CONTACTS:",
    ...((contacts.data ?? []).map((c) => `- ${fullName(c)} | ${c.status} | source ${c.source ?? "unknown"} | ${c.company ?? ""} | tags ${(c.tags ?? []).join(",") || "none"} | added ${day(c.created_at)} | last activity ${day(c.last_activity_at)}`)),
    "", "RECENT ACTIVITY (newest first):",
    ...((acts.data ?? []).map((a) => `[${day(a.created_at)}] ${who(a.crm_contacts)} | ${a.kind}${a.direction ? " " + a.direction : ""}: ${clip(a.body, 240)}`)),
  ].join("\n");
  try {
    const r = await ask(ai,
      `You are the assistant inside the ${ctx.current.name} CRM. You answer the team's questions about their pipeline, contacts, tasks and conversations, and you suggest what to do next. You can read the snapshot below but you cannot change anything: when an action is needed, tell the person exactly what to do in the CRM. Lead with the answer. Name specific contacts and deals. When you add numbers up, say what you counted. The snapshot is capped, so if a question needs data that is not in it, say what is missing. ${VOICE}\n\nToday is ${new Date().toISOString().slice(0, 10)}.\n\n<crm_snapshot>\n${snapshot}\n</crm_snapshot>`,
      turns, { effort: "medium" });
    if (r.refused) return { error: "The AI declined to answer that." };
    return r.text ? { answer: r.text } : { error: "The AI returned an empty answer. Try rephrasing." };
  } catch (e) { return explain(e); }
}
