import { Config, validTz, type AgentConfig, type AgentKind } from "./defs";

/**
 * Template packs: a business type picks a set of agents with sensible settings, and the owner's details are filled in.
 * Pure data and one pure function, so what a pack does can be tested without a database.
 * A pack never turns on auto mode. Everything starts approve-first.
 */
export const PACK_IDS = ["local_service", "agency"] as const;
export type PackId = (typeof PACK_IDS)[number];
export const isPack = (p: unknown): p is PackId => (PACK_IDS as readonly unknown[]).includes(p);

export type PackInputs = { about: string; review_link?: string; sender_address?: string; sender_name?: string; booking_link: string; tz: string; window_start: number; window_end: number };
type Part = { needs?: "review_link" | "sender_address"; kind: AgentKind; set: Partial<AgentConfig>; says: (about: string) => string };
export type Pack = { id: PackId; name: string; who: string; blurb: string; parts: Part[]; later: string[] };

const aboutLine = (about: string) => (about.trim() ? `About us: ${about.trim()}\n` : "");

export const PACKS: Record<PackId, Pack> = {
  local_service: {
    id: "local_service", name: "Local service business",
    who: "Plumbers, clinics, salons, cleaners, contractors, studios: people who book visits and lose jobs to whoever answers first.",
    blurb: "Answers every new lead and missed call in minutes, keeps the calendar full, and chases people who go quiet.",
    later: [],
    parts: [
      { kind: "speed_to_lead", set: {}, says: (a) => `${aboutLine(a)}Our goal is to get the lead booked for a visit, quote or consult. Find out what they need and, if it matters to the job, where they are. Keep it friendly and plain, like a neighbour who runs the shop.` },
      { kind: "missed_call", set: {}, says: (a) => `${aboutLine(a)}People who call us usually want to book or ask a quick question. Keep the text warm and short, and say a person will get back to them during business hours.` },
      { kind: "appointment", set: { remind_hours: 24 }, says: (a) => `${aboutLine(a)}Customers often forget or get busy, so keep reminders light and easy to reply to. For rebooking, be understanding. Life happens.` },
      { kind: "reactivation", set: { dormant_days: 90, max_per_day: 5 }, says: (a) => `${aboutLine(a)}These are past customers we have not spoken to in a while. Sound like the owner dropping a friendly line to someone they have helped before. Mention the kind of job we did for them if the record shows it. Offer to help with anything that has come up since.` },
      { kind: "reviews", needs: "review_link", set: { review_delay_hours: 3, max_per_day: 10 }, says: (a) => `${aboutLine(a)}Keep the thank-you warm and brief, like a note from the owner. Mention the service in plain words if the record shows it.` },
      { kind: "follow_up", set: { quiet_days: 2, max_touches: 3 }, says: (a) => `${aboutLine(a)}These are people who asked about a job or quote and went quiet. Be helpful, not pushy. Offer to answer a question or hold a time for them.` },
    ],
  },
  agency: {
    id: "agency", name: "Agency or consultant",
    who: "Agencies, consultants, coaches and B2B services: fewer, bigger deals where a good reply and a good follow-up win the work.",
    blurb: "Replies to enquiries fast, keeps discovery calls from slipping, and follows up with substance instead of nudges.",
    later: ["Proposal chase"],
    parts: [
      { kind: "speed_to_lead", set: {}, says: (a) => `${aboutLine(a)}These are business enquiries. Sound like a sharp, friendly professional. Ask one question about their goal or timeline, then point to a discovery call. No hype.` },
      { kind: "follow_up", set: { quiet_days: 3, max_touches: 4 }, says: (a) => `${aboutLine(a)}These are prospects who went quiet after a call or proposal. Each follow-up should add something: a relevant idea, a question that moves the decision forward, or a clear next step. Never guilt them.` },
      { kind: "outbound", needs: "sender_address", set: { quiet_days: 3, max_touches: 3, max_per_day: 10 }, says: (a) => `${aboutLine(a)}Pitch plainly and honestly. Lead with the result we help with, not our company. One clear, low-pressure question.` },
      { kind: "appointment", set: { remind_hours: 4 }, says: (a) => `${aboutLine(a)}These are discovery or strategy calls. Reminders are brief and professional, and include how to reach us if they need to move it. For no-shows, assume they were swamped and make rebooking effortless.` },
    ],
  },
};

/** `missing` names a detail this agent cannot work without; the pack leaves it off until it is given. */
export type PackPlan = { kind: AgentKind; config: AgentConfig; missing?: string };
/** The config each agent in the pack would get. Invalid owner inputs fall back to safe defaults rather than throwing. */
export function planPack(id: PackId, input: PackInputs): PackPlan[] {
  const tz = validTz(input.tz) ? input.tz : "America/New_York";
  const start = Number.isInteger(input.window_start) ? input.window_start : 8;
  const end = Number.isInteger(input.window_end) && input.window_end > start ? input.window_end : Math.max(start + 1, 20);
  const link = /^https?:\/\/\S+$/i.test(input.booking_link.trim()) ? input.booking_link.trim() : "";
  const review = (input.review_link ?? "").trim();
  const address = (input.sender_address ?? "").trim().slice(0, 240);
  const reviewLink = /^https?:\/\/\S+$/i.test(review) ? review : "";
  return PACKS[id].parts.map((p) => ({
    kind: p.kind, ...(p.needs === "review_link" && !reviewLink ? { missing: "a review link" } : p.needs === "sender_address" && !address ? { missing: "a business mailing address" } : {}),
    config: Config.parse({ ...p.set, instructions: p.says(input.about.trim().slice(0, 600)).slice(0, 2000), booking_link: link, ...(p.kind === "reviews" ? { review_link: reviewLink } : {}), ...(p.kind === "outbound" ? { sender_address: address, sender_name: (input.sender_name ?? "").trim().slice(0, 80) } : {}), tz, window_start: Math.min(23, Math.max(0, start)), window_end: Math.min(24, Math.max(1, end)) }),
  }));
}
