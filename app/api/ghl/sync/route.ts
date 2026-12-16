import { NextResponse, type NextRequest } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { syncRecentMessages } from "@/lib/recentSync";

// Vercel Cron calls this every 10 minutes with "Authorization: Bearer <CRON_SECRET>".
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
  const ids = (process.env.CRM_VISIBLE_LOCATION_IDS ?? process.env.CRM_DEFAULT_LOCATION_ID ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  const out: Record<string, unknown> = {};
  for (const id of ids) {
    try { out[id] = await syncRecentMessages(id); }
    catch (e) { console.warn("[ghl-sync] failed", e instanceof Error ? e.message : "unknown"); out[id] = { error: "sync failed" }; }
  }
  console.log("[ghl-sync] done", JSON.stringify(out));
  return NextResponse.json({ ok: true, ...out });
}
