import { NextResponse, type NextRequest } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { runDueCampaigns } from "@/lib/campaignWorker";
import { runDueSequences } from "@/lib/sequenceWorker";

// Vercel Cron calls this every minute with "Authorization: Bearer <CRON_SECRET>".
export const maxDuration = 60;
export const dynamic = "force-dynamic";

function authorised(req: NextRequest) {
  const want = process.env.CRON_SECRET;
  const got = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  const a = Buffer.from(got), b = Buffer.from(want ?? "");
  if (!want || a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export async function GET(req: NextRequest) {
  if (!authorised(req)) return NextResponse.json({ error: "unauthorised" }, { status: 401 });
  try {
    const campaigns = await runDueCampaigns();
    // A sequences problem (for example the table is not created yet) must never stop campaigns.
    const sequences = await runDueSequences().catch(() => ({ error: "sequences failed" }));
    return NextResponse.json({ ok: true, campaigns, sequences });
  }
  catch { return NextResponse.json({ ok: false, error: "worker failed" }, { status: 500 }); }
}
