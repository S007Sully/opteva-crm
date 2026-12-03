import { NextResponse, type NextRequest } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { runDueCampaigns } from "@/lib/campaignWorker";

// Vercel Cron calls this every minute with "Authorization: Bearer <CRON_SECRET>".
export const maxDuration = 60;
export const dynamic = "force-dynamic";

function authorised(req: NextRequest) {
  const want = process.env.CRON_SECRET;
  const got = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!want || got.length !== want.length) return false;
  return timingSafeEqual(Buffer.from(got), Buffer.from(want));
}

export async function GET(req: NextRequest) {
  if (!authorised(req)) return NextResponse.json({ error: "unauthorised" }, { status: 401 });
  try { return NextResponse.json({ ok: true, campaigns: await runDueCampaigns() }); }
  catch { return NextResponse.json({ ok: false, error: "worker failed" }, { status: 500 }); }
}
