import type { SupabaseClient } from "@supabase/supabase-js";
import { ghl } from "./ghl";

type Pipelines = { pipelines: { id: string; name: string; stages: { id: string; name: string; position?: number }[] }[] };

/** Map a GHL pipeline's stages onto the CRM board. Matches by GHL id, then by name, else adds the stage. */
export async function mapPipeline(
  sb: SupabaseClient, loc: string, base: { agency_id: string; location_id: string }, wanted = "",
): Promise<{ error: string } | { id: string; name: string; mapped: number; created: number }> {
  const res = await ghl<Pipelines>(loc, "GET", (locationId) => `/opportunities/pipelines?locationId=${encodeURIComponent(locationId)}`);
  if (!res.ok) return { error: res.reason };
  const pipelines = res.data?.pipelines ?? [];
  const { data: existing } = await sb.from("crm_stages").select("id, name, ghl_pipeline_id, ghl_stage_id").eq("location_id", loc);
  // Keep using the pipeline the board is already linked to, unless another one is asked for.
  const linked = existing?.find((e) => e.ghl_pipeline_id)?.ghl_pipeline_id;
  const p = pipelines.find((x) => x.id === wanted) ?? pipelines.find((x) => x.id === linked) ?? pipelines[0];
  if (!p?.stages?.length) return { error: "GHL returned no pipeline stages for this business." };

  const pool = [...(existing ?? [])];
  const colors = ["#99A1A6", "#197195", "#185C8D", "#182B63", "#30C6CC"];
  let mapped = 0, created = 0;
  const ordered = [...p.stages].sort((a, b) => (a.position ?? 0) - (b.position ?? 0));
  for (const [i, s] of ordered.entries()) {
    const byId = pool.findIndex((e) => e.ghl_stage_id === s.id);
    const at = byId >= 0 ? byId : pool.findIndex((e) => !e.ghl_stage_id && e.name.trim().toLowerCase() === s.name.trim().toLowerCase());
    if (at >= 0) {
      const [hit] = pool.splice(at, 1);
      await sb.from("crm_stages").update({ name: s.name, position: i, ghl_pipeline_id: p.id, ghl_stage_id: s.id }).eq("id", hit.id);
      mapped++;
    } else {
      await sb.from("crm_stages").insert({ ...base, name: s.name, position: i, color: colors[i % colors.length], ghl_pipeline_id: p.id, ghl_stage_id: s.id });
      created++;
    }
  }
  // Stages that exist only in the CRM stay, after the GHL ones.
  for (const [i, e] of pool.filter((e) => !e.ghl_stage_id).entries()) {
    await sb.from("crm_stages").update({ position: ordered.length + i }).eq("id", e.id);
  }
  return { id: p.id, name: p.name, mapped, created };
}
