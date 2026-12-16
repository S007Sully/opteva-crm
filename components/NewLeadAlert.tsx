"use client";
import Link from "next/link";
import { useEffect } from "react";
import { waited, type NewLead } from "@/lib/newLeads";

/** Banner on every screen while a new lead has had no reply, plus a count in the browser tab. Live: LiveSync refreshes this when a lead arrives. */
export function NewLeadAlert({ leads }: { leads: NewLead[] }) {
  const overdue = leads.filter((l) => l.overdue).length;
  useEffect(() => {
    const base = document.title.replace(/^\(\d+\)\s*/, "");
    document.title = leads.length ? `(${leads.length}) ${base}` : base;
    return () => { document.title = base; };
  }, [leads.length]);
  if (!leads.length) return null;
  const first = leads[0];
  return (
    <div className={`lead-alert ${overdue ? "late" : ""}`} role="status">
      <span><strong>{leads.length === 1 ? `New lead: ${first.name}` : `${leads.length} new leads waiting for a reply`}</strong>
        {" "}· waiting {waited(first.minutes)}{overdue ? ` · ${overdue} past the 15 minute mark` : ""}{leads.length === 1 && first.source ? ` · via ${first.source}` : ""}</span>
      <Link href={leads.length === 1 ? `/contacts/${first.id}` : "/contacts?status=lead"} className="btn btn-sm btn-primary">Respond</Link>
    </div>
  );
}
