import { timingSafeEqual } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { importProspects } from "@/lib/prospectImport";
import { MAX_IMPORT } from "@/lib/prospects";
import { supabaseAdmin } from "@/lib/supabase/server";

/**
 * Prospects in from outside: a Clay "HTTP API" column, an Apollo export through Zapier or Make, or anything that can POST JSON.
 *   POST /api/leads/import?secret=...&location=<GHL location id>&source=clay
 *   body: { "rows": [ { "email": "...", "first_name": "...", "company": "..." } ] }  (or a bare array, or one object)
 * Rows are mapped from Apollo's, Clay's and plain column names. Anyone already in the CRM is skipped.
 */
export const maxDuration = 120;
export const dynamic = "force-dynamic";

function authorised(req: NextRequest) {
  const want = process.env.LEADS_IMPORT_SECRET;
  const got = req.nextUrl.searchParams.get("secret") ?? "";
  if (!want || got.length !== want.length) return false;
  return timingSafeEqual(Buffer.from(got), Buffer.from(want));
}

export async function POST(req: NextRequest) {
  if (!authorised(req)) return NextResponse.json({ error: "unauthorised" }, { status: 401 });
  const ref = req.nextUrl.searchParams.get("location") ?? "";
  const source = ({ apollo: "Apollo", clay: "Clay" } as Record<string, string>)[(req.nextUrl.searchParams.get("source") ?? "").toLowerCase()] ?? "Import";
  const body = await req.json().catch(() => null);
  const rows: Record<string, unknown>[] = (Array.isArray(body) ? body : Array.isArray(body?.rows) ? body.rows : body && typeof body === "object" ? [body] : []).filter((r: unknown) => r && typeof r === "object");
  if (!ref || !rows.length) return NextResponse.json({ error: "Send ?location= and a JSON body with rows." }, { status: 400 });
  const db = supabaseAdmin();
  const { data: loc } = await db.from("locations").select("id, agency_id").eq("ghl_location_id", ref).maybeSingle();
  if (!loc) return NextResponse.json({ error: "unknown location" }, { status: 404 });
  const result = await importProspects(db, { agency_id: loc.agency_id, location_id: loc.id }, rows.slice(0, MAX_IMPORT), source);
  console.log("[leads-import]", { source, received: rows.length, ...result });
  return NextResponse.json({ ok: true, ...result });
}
