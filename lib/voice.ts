import { z } from "zod";
import { PACK_IDS } from "./agents/packs";
import { validTz } from "./agents/defs";

/** Speech to text through OpenAI Whisper. The audio is sent for transcription and never stored. */
export const MAX_AUDIO_BYTES = 10 * 1024 * 1024;
const EXT: Record<string, string> = { "audio/webm": "webm", "audio/mp4": "m4a", "audio/mpeg": "mp3", "audio/mp3": "mp3", "audio/wav": "wav", "audio/x-wav": "wav", "audio/ogg": "ogg", "audio/x-m4a": "m4a", "audio/m4a": "m4a" };
export const audioExt = (type: string) => EXT[type.split(";")[0].trim().toLowerCase()] ?? null;

export async function transcribe(audio: Blob, key: string, fetchImpl: typeof fetch = fetch): Promise<{ ok: true; text: string } | { ok: false; error: string }> {
  const ext = audioExt(audio.type);
  if (!ext) return { ok: false, error: "That audio format is not supported. Try again in Chrome, Safari or Edge." };
  if (!audio.size) return { ok: false, error: "The recording was empty. Hold the button and speak." };
  if (audio.size > MAX_AUDIO_BYTES) return { ok: false, error: "That recording is too long. Keep it under about two minutes." };
  const form = new FormData();
  form.append("file", audio, `voice.${ext}`);
  form.append("model", "whisper-1");
  form.append("response_format", "json");
  try {
    const res = await fetchImpl("https://api.openai.com/v1/audio/transcriptions", { method: "POST", headers: { Authorization: `Bearer ${key}` }, body: form, signal: AbortSignal.timeout(60_000) });
    if (res.status === 401) return { ok: false, error: "The OpenAI key was rejected. Check OPENAI_API_KEY in Vercel." };
    if (res.status === 429) return { ok: false, error: "OpenAI is busy or out of credit. Try again in a minute." };
    if (!res.ok) return { ok: false, error: `The transcription service returned an error (${res.status}).` };
    const j = (await res.json().catch(() => null)) as { text?: unknown } | null;
    const text = typeof j?.text === "string" ? j.text.trim() : "";
    return text ? { ok: true, text: text.slice(0, 6000) } : { ok: false, error: "I could not hear anything. Try again a little closer to the microphone." };
  } catch (e) {
    return { ok: false, error: e instanceof Error && e.name === "TimeoutError" ? "The transcription took too long. Try a shorter recording." : "Could not reach the transcription service." };
  }
}

/** What a spoken description of the business can fill in. Everything is optional: only what was actually said. */
// Each field stands alone: one odd value must not throw away the rest, so every field falls back to "not said".
const str = z.string().nullable().catch(null), int = z.number().int().nullable().catch(null);
export const Spoken = z.object({ pack: z.enum(PACK_IDS).nullable().catch(null), about: str, booking_link: str, review_link: str, sender_name: str, sender_address: str, tz: str, window_start: int, window_end: int });
export type SetupFields = { pack?: string; about?: string; booking_link?: string; review_link?: string; sender_name?: string; sender_address?: string; tz?: string; window_start?: number; window_end?: number };

/** Keep only values that are safe to put in the form. A link that is not http(s), an unknown time zone or odd hours are dropped, not guessed at. */
export function cleanSetup(raw: unknown): SetupFields {
  const p = Spoken.safeParse(raw);
  if (!p.success) return {};
  const d = p.data, out: SetupFields = {};
  const t = (v: string | null, n: number) => { const s = (v ?? "").replace(/\s+/g, " ").trim(); return s ? s.slice(0, n) : undefined; };
  if (d.pack) out.pack = d.pack;
  const about = t(d.about, 600); if (about) out.about = about;
  for (const k of ["booking_link", "review_link"] as const) { const v = t(d[k], 300); if (v && /^https?:\/\/\S+$/i.test(v)) out[k] = v; }
  const sn = t(d.sender_name, 80); if (sn) out.sender_name = sn;
  const sa = t(d.sender_address, 240); if (sa) out.sender_address = sa;
  const tz = t(d.tz, 60); if (tz && validTz(tz)) out.tz = tz;
  if (d.window_start !== null && d.window_end !== null && d.window_start >= 0 && d.window_start <= 23 && d.window_end > d.window_start && d.window_end <= 24) { out.window_start = d.window_start; out.window_end = d.window_end; }
  return out;
}
