import { NextResponse, type NextRequest } from "next/server";
import { getContext } from "@/lib/context";
import { MAX_AUDIO_BYTES, transcribe } from "@/lib/voice";

// A short recording goes to OpenAI Whisper and the words come back. Nothing is stored or logged.
export const maxDuration = 60;
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const ctx = await getContext().catch(() => null);
  if (!ctx?.current || !ctx.canWrite) return NextResponse.json({ ok: false, error: "Sign in with edit access to use voice." }, { status: 401 });
  const key = process.env.OPENAI_API_KEY;
  if (!key) return NextResponse.json({ ok: false, error: "Voice is not switched on. Add OPENAI_API_KEY in Vercel and redeploy." }, { status: 503 });
  if (Number(req.headers.get("content-length") ?? 0) > MAX_AUDIO_BYTES + 4096) return NextResponse.json({ ok: false, error: "That recording is too long." }, { status: 413 });
  const form = await req.formData().catch(() => null);
  const file = form?.get("audio");
  if (!(file instanceof Blob)) return NextResponse.json({ ok: false, error: "No recording received." }, { status: 400 });
  const r = await transcribe(file, key);
  return NextResponse.json(r, { status: r.ok ? 200 : 422 });
}
