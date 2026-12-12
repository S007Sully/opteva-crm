"use server";
import { revalidatePath } from "next/cache";
import { getContext } from "./context";
import { importProspects } from "./prospectImport";
import { MAX_IMPORT, parseCsv, type Imported } from "./prospects";
import { supabaseAdmin } from "./supabase/server";

/** Add prospects from a pasted or uploaded CSV. Same rules as the Apollo and Clay endpoint. */
export async function importProspectsCsv(csv: string, source: string): Promise<{ ok: boolean; message: string; result?: Imported }> {
  const ctx = await getContext();
  if (!ctx.current || !ctx.canWrite) return { ok: false, message: "Your access is read-only." };
  if (typeof csv !== "string" || csv.length > 2_000_000) return { ok: false, message: "That file is too big. Split it into parts of up to 500 rows." };
  const rows = parseCsv(csv);
  if (!rows.length) return { ok: false, message: "No rows found. The first row must be the column names, and one column must hold emails." };
  const label = source === "Apollo" || source === "Clay" ? source : "CSV";
  const r = await importProspects(supabaseAdmin(), { agency_id: ctx.current.agency_id, location_id: ctx.current.id }, rows.slice(0, MAX_IMPORT), label);
  revalidatePath("/agents");
  const bits = [`${r.added} added`, r.existing && `${r.existing} already in your CRM`, r.duplicates && `${r.duplicates} repeated`, r.invalid && `${r.invalid} without a valid email`, r.failed && `${r.failed} could not be created in GHL`, r.capped && `only the first ${MAX_IMPORT} were read`].filter(Boolean);
  return { ok: r.added > 0 || r.failed === 0, message: bits.join(", ") + ".", result: r };
}
