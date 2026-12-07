import type { SupabaseClient } from "@supabase/supabase-js";
import { ghl } from "./ghl";

type Pipelines = { pipelines: { id: string; name: string; stages: { id: string; name: string; position?: number }[] }[] };

export type StageRow = { id: string; name: string; ghl_pipeline_id?: string | null; pipeline_name?: string | null };

/** True when stages come from more than one GHL pipeline, so names like "Yes" need their pipeline to be clear. */
export const multiPipeline = (stages: StageRow[]) => new Set(stages.map((s) => s.ghl_pipeline_id).filter(Boolean)).size > 1;

/** "Free Website · Yes" when there are several pipelines, otherwise just "Yes". */
export const stageLabel = (s: StageRow, multi: boolean) => (multi && s.pipeline_name ? `${s.pipeline_name} · ${s.name}` : s.name);

/**
 * Map every GHL pipeline's stages onto the CRM. For each GHL stage: match by GHL id, then by name
 * among stages not linked yet, else add it. Stages that exist only in the CRM are left alone.
 */
export async function syncPipelines(
  sb: SupabaseClient, loc: string, base: { agency_id: string; location_id: string },
): Promise<{ error: string } | { names: string[]; mapped: number; created: number }> {
  const res = await ghl<Pipelines>(loc, "GET", (locationId) => `/opportunities/pipelines?locationId=${encodeURIComponent(locationId)}`);
  if (!res.ok) return { error: res.reason };
  const pipelines = (res.data?.pipelines ?? []).filter((p) => p.stages?.length);
  if (!pipelines.length) return { error: "GHL returned no pipeline stages for this business." };
  const { data: existing } = await sb.from("crm_stages").select("id, name, ghl_pipeline_id, ghl_stage_id").eq("location_id", loc);

  const pool = [...(existing ?? [])];
  const colors = ["#99A1A6", "#197195", "#185C8D", "#182B63", "#30C6CC"];
  let mapped = 0, created = 0;
  for (const [pi, p] of pipelines.entries()) {
    const ordered = [...p.stages].sort((a, b) => (a.position ?? 0) - (b.position ?? 0));
    for (const [i, s] of ordered.entries()) {
      const byId = pool.findIndex((e) => e.ghl_stage_id === s.id);
      const at = byId >= 0 ? byId : pool.findIndex((e) => !e.ghl_stage_id && e.name.trim().toLowerCase() === s.name.trim().toLowerCase());
      const fields = { name: s.name, position: i, ghl_pipeline_id: p.id, ghl_stage_id: s.id, pipeline_name: p.name, pipeline_position: pi };
      if (at >= 0) {
        const [hit] = pool.splice(at, 1);
        await sb.from("crm_stages").update(fields).eq("id", hit.id);
        mapped++;
      } else {
        await sb.from("crm_stages").insert({ ...base, ...fields, color: colors[i % colors.length] });
        created++;
      }
    }
  }
  // Stages that exist only in the CRM sort after every GHL pipeline.
  for (const [i, e] of pool.filter((e) => !e.ghl_stage_id).entries()) {
    await sb.from("crm_stages").update({ position: i, pipeline_name: null, pipeline_position: pipelines.length }).eq("id", e.id);
  }
  return { names: pipelines.map((p) => p.name), mapped, created };
}
