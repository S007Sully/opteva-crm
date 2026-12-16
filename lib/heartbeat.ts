import { supabaseAdmin } from "./supabase/server";
import type { Beat } from "./settingsView";

/**
 * Cron heartbeat. Each background run records one row in integration_log under provider "heartbeat",
 * so the app can tell "ran and found nothing" from "stopped running". No schema change.
 * integration_log is service-role only, so everything here uses the admin client.
 */
const KEEP_MS = 3 * 86400_000;

export async function recordHeartbeat(locationId: string, job: string, ok: boolean, detail: unknown) {
  try {
    const db = supabaseAdmin();
    const { data: loc } = await db.from("locations").select("agency_id").eq("id", locationId).maybeSingle();
    if (!loc) return;
    await db.from("integration_log").insert({
      agency_id: loc.agency_id, location_id: locationId, provider: "heartbeat", method: "CRON", endpoint: job,
      status_code: ok ? 200 : 500, request_body: null, response_body: ok ? { ok: true, ...(detail as object) } : { error: String(detail).slice(0, 200) },
    });
    await db.from("integration_log").delete().eq("provider", "heartbeat").eq("location_id", locationId).lt("created_at", new Date(Date.now() - KEEP_MS).toISOString());
  } catch { /* a heartbeat must never break the job it reports on */ }
}

export async function lastHeartbeat(locationId: string, job = "ghl-sync"): Promise<Beat> {
  try {
    const { data } = await supabaseAdmin().from("integration_log").select("status_code, response_body, created_at")
      .eq("provider", "heartbeat").eq("endpoint", job).eq("location_id", locationId).order("created_at", { ascending: false }).limit(1);
    const r = data?.[0];
    return r ? { ok: r.status_code === 200, at: r.created_at, detail: (r.response_body as { error?: string } | null)?.error ?? null } : null;
  } catch { return null; }
}
