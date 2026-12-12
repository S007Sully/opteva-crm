import { NextResponse, type NextRequest } from "next/server";
import { cronAuthorised } from "@/lib/cronAuth";
import { sweepAgentRuns } from "@/lib/agents/runtime";
import { sweepTriage } from "@/lib/triage";

// Vercel Cron calls this every minute. It is the safety net for runs the webhook queued but did not finish.
export const maxDuration = 300;
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  if (!cronAuthorised(req)) return NextResponse.json({ error: "unauthorised" }, { status: 401 });
  try { return NextResponse.json({ ok: true, ...(await sweepAgentRuns()), ...(await sweepTriage().catch(() => ({ triaged: 0 }))) }); }
  catch { return NextResponse.json({ ok: false, error: "worker failed" }, { status: 500 }); }
}
