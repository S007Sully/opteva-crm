import { supabaseAdmin } from "./supabase/server";

/**
 * CRM -> GHL write-back.
 * Uses the location token the Opteva app already stores in public.connections
 * (provider "gohighlevel", token_type "location"). This module only READS that token.
 * It never refreshes it: GHL refresh tokens are single use, and rotating them here
 * would log the main Opteva app out of the location.
 * Nothing in here throws. A failed or skipped push never blocks the CRM write.
 */
const BASE = "https://services.leadconnectorhq.com";
const V_DEFAULT = "2021-07-28";
export const V_CONVERSATIONS = "2021-04-15";

export type GhlResult<T = any> =
  | { ok: true; status: number; data: T }
  | { ok: false; status: number; reason: string; skipped: boolean };

type Conn = { token: string; ghlLocationId: string; agencyId: string };

export type GhlStatus = { state: "ready" | "not_configured" | "no_location" | "no_token" | "expired"; detail: string };

async function connect(locationId: string): Promise<{ conn?: Conn; status: GhlStatus }> {
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) {
    return { status: { state: "not_configured", detail: "SUPABASE_SERVICE_ROLE_KEY is not set on the server." } };
  }
  const db = supabaseAdmin();
  const { data: loc } = await db.from("locations").select("agency_id, ghl_location_id").eq("id", locationId).maybeSingle();
  if (!loc?.ghl_location_id) return { status: { state: "no_location", detail: "This business has no GHL location ID." } };
  const { data: rows } = await db.from("connections").select("access_token, expires_at")
    .eq("location_id", locationId).eq("provider", "gohighlevel").eq("token_type", "location")
    .order("expires_at", { ascending: false, nullsFirst: false }).limit(1);
  const row = rows?.[0];
  if (!row?.access_token) return { status: { state: "no_token", detail: "No GHL connection is stored for this business." } };
  if (row.expires_at && new Date(row.expires_at).getTime() < Date.now() + 60_000) {
    return { status: { state: "expired", detail: "The stored GHL token has expired. It renews the next time the Opteva app uses this connection." } };
  }
  return { conn: { token: row.access_token, ghlLocationId: loc.ghl_location_id, agencyId: loc.agency_id }, status: { state: "ready", detail: "Connected." } };
}

export async function ghlStatus(locationId: string): Promise<GhlStatus> {
  return (await connect(locationId)).status;
}

/** Call the GHL API for a location. `body` may be a function of the GHL location id. */
export async function ghl<T = any>(
  locationId: string, method: "GET" | "POST" | "PUT" | "DELETE", path: string | ((ghlLocationId: string) => string),
  body?: Record<string, unknown> | ((ghlLocationId: string) => Record<string, unknown>), version = V_DEFAULT,
): Promise<GhlResult<T>> {
  const { conn, status } = await connect(locationId).catch(() => ({ conn: undefined, status: { state: "no_token", detail: "Could not read the GHL connection." } as GhlStatus }));
  if (!conn) return { ok: false, status: 0, reason: status.detail, skipped: true };
  const url = BASE + (typeof path === "function" ? path(conn.ghlLocationId) : path);
  const payload = typeof body === "function" ? body(conn.ghlLocationId) : body;
  let code = 0; let data: any = null; let reason = "";
  try {
    const res = await fetch(url, {
      method, cache: "no-store", signal: AbortSignal.timeout(12_000),
      headers: { Authorization: `Bearer ${conn.token}`, Version: version, Accept: "application/json", ...(payload ? { "Content-Type": "application/json" } : {}) },
      body: payload ? JSON.stringify(payload) : undefined,
    });
    code = res.status;
    data = await res.json().catch(() => null);
    if (!res.ok) reason = (Array.isArray(data?.message) ? data.message.join(", ") : data?.message) || `GHL returned ${code}`;
  } catch (e) {
    reason = e instanceof Error && e.name === "TimeoutError" ? "GHL did not respond in time." : "Could not reach GHL.";
  }
  if (method !== "GET") {
    await supabaseAdmin().from("integration_log").insert({
      agency_id: conn.agencyId, location_id: locationId, provider: "gohighlevel", method,
      endpoint: url.replace(BASE, "").split("?")[0], status_code: code || null,
      request_body: payload ?? null, response_body: reason ? { error: reason } : { ok: true },
    }).then(() => null, () => null);
  }
  return reason ? { ok: false, status: code, reason, skipped: false } : { ok: true, status: code, data: data as T };
}
