import { NextResponse, type NextRequest } from "next/server";
import { cronAuthorised } from "@/lib/cronAuth";
import { runDueCampaigns } from "@/lib/campaignWorker";

// Vercel Cron calls this every minute with "Authorization: Bearer <CRON_SECRET>".
export const maxDuration = 60;
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  if (!cronAuthorised(req)) return NextResponse.json({ error: "unauthorised" }, { status: 401 });
  try { return NextResponse.json({ ok: true, campaigns: await runDueCampaigns() }); }
  catch { return NextResponse.json({ ok: false, error: "worker failed" }, { status: 500 }); }
}
