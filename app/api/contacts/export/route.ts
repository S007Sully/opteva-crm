import { NextResponse } from "next/server";
import { getContext } from "@/lib/context";
import { supabaseServer } from "@/lib/supabase/server";

export const maxDuration = 60;
export const dynamic = "force-dynamic";

// A cell that starts with these is treated as a formula by spreadsheets. Prefix a quote so it stays text.
const cell = (v: unknown) => {
  let s = Array.isArray(v) ? v.join("; ") : v == null ? "" : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return `"${s.replace(/"/g, '""')}"`;
};

/** Every contact in the active business as a CSV. Uses the signed-in person's own access. */
export async function GET() {
  const ctx = await getContext();
  if (!ctx.current || !ctx.canWrite) return NextResponse.json({ error: "Your access is read-only." }, { status: 403 });
  const sb = await supabaseServer();
  const { data: defs } = await sb.from("crm_field_defs").select("key, label").eq("location_id", ctx.current.id).order("position");
  const cols = ["first_name", "last_name", "email", "phone", "company", "source", "status", "tags", "sms_opt_out", "email_opt_out", "created_at", "last_activity_at"];
  const custom = defs ?? [];
  const lines = [[...cols, ...custom.map((d) => d.label)].map(cell).join(",")];
  for (let from = 0; from < 50_000; from += 1000) {
    const { data, error } = await sb.from("crm_contacts").select([...cols, "custom"].join(",")).eq("location_id", ctx.current.id).order("created_at").range(from, from + 999);
    if (error) return NextResponse.json({ error: "Could not export contacts." }, { status: 500 });
    for (const r of (data ?? []) as unknown as Record<string, unknown>[]) lines.push([...cols.map((c) => cell(r[c])), ...custom.map((d) => cell((r.custom as Record<string, unknown> | null)?.[d.key]))].join(","));
    if ((data?.length ?? 0) < 1000) break;
  }
  const name = ctx.current.name.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "").toLowerCase() || "contacts";
  return new NextResponse("﻿" + lines.join("\r\n"), {
    headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${name}-contacts-${new Date().toISOString().slice(0, 10)}.csv"`, "Cache-Control": "no-store" },
  });
}
