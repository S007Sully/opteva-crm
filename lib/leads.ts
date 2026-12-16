"use server";
import { revalidatePath } from "next/cache";
import { getContext } from "./context";
import { ghl } from "./ghl";
import { insertContact } from "./actions";
import { supabaseServer } from "./supabase/server";
import { MAX_IMPORT, listTag, mergeTags, parseCsv, readLeads, tagsFor, type Icp } from "./leadImport";

export type ImportState = null | { error?: string; ok?: string };

/** Import a CSV into a named list with an ICP tag. Existing contacts (same email) are tagged, never overwritten. New ones go to GHL and the CRM. */
export async function importLeads(_: ImportState, form: FormData): Promise<ImportState> {
  const ctx = await getContext();
  if (!ctx.current || !ctx.canWrite) return { error: "Your access is read-only." };
  const list = String(form.get("list") ?? "").trim();
  if (!list) return { error: "Name the list first, for example “Agencies Dec”." };
  const icpRaw = String(form.get("icp") ?? "auto");
  const icp: Icp | "auto" = icpRaw === "agency" || icpRaw === "smb" ? icpRaw : "auto";
  const file = form.get("file");
  const text = file instanceof File && file.size ? await file.text() : String(form.get("paste") ?? "");
  if (!text.trim()) return { error: "Choose a CSV file or paste the rows." };
  if (text.length > 2_000_000) return { error: "That file is too big. Split it into files of 300 leads." };

  const parsed = readLeads(parseCsv(text));
  if (parsed.unmapped) return { error: "I could not find an Email or Phone column. Export from Apollo with the first row as headers." };
  if (!parsed.leads.length) return { error: "No usable rows. Each row needs a valid email or phone number." };
  if (parsed.leads.length > MAX_IMPORT) return { error: `That is ${parsed.leads.length} leads. Import up to ${MAX_IMPORT} at a time.` };

  const sb = await supabaseServer();
  const loc = ctx.current.id;
  const emails = parsed.leads.map((l) => l.email).filter((e): e is string => !!e);
  const existing = new Map<string, { id: string; tags: string[]; ghl_contact_id: string | null }>();
  for (let i = 0; i < emails.length; i += 100) {
    const { data } = await sb.from("crm_contacts").select("id, email, tags, ghl_contact_id").eq("location_id", loc).in("email", emails.slice(i, i + 100));
    for (const c of data ?? []) existing.set(String(c.email).toLowerCase(), { id: c.id, tags: c.tags ?? [], ghl_contact_id: c.ghl_contact_id });
  }

  let created = 0, tagged = 0, failed = 0;
  const work = async (lead: (typeof parsed.leads)[number]) => {
    const add = tagsFor(lead, list, icp);
    const have = lead.email ? existing.get(lead.email) : undefined;
    if (have) {
      const next = mergeTags(have.tags, add);
      const { error } = await sb.from("crm_contacts").update({ tags: next }).eq("id", have.id).eq("location_id", loc);
      if (error) { failed++; return; }
      if (have.ghl_contact_id) await ghl(loc, "POST", `/contacts/${have.ghl_contact_id}/tags`, { tags: add });
      tagged++; return;
    }
    const r = await insertContact({ ...lead, source: `Import: ${list}`, tags: add });
    if ("error" in r) failed++; else created++;
  };
  // A few at a time: each new lead is one GHL call.
  const queue = [...parsed.leads];
  await Promise.all(Array.from({ length: 6 }, async () => { for (let l = queue.shift(); l; l = queue.shift()) await work(l); }));

  revalidatePath("/lists"); revalidatePath("/contacts");
  const sk = parsed.skipped;
  const bits = [`${created} new`, `${tagged} already in the CRM (tagged)`, failed ? `${failed} failed` : "", sk.duplicates ? `${sk.duplicates} duplicate rows` : "", sk.noContact ? `${sk.noContact} rows with no email or phone` : "", sk.badEmail ? `${sk.badEmail} bad emails` : ""].filter(Boolean);
  return { ok: `Imported into “${listTag(list).slice(5)}”: ${bits.join(", ")}.` };
}
