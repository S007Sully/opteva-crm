"use client";
import { useEffect } from "react";
import type { NewLead } from "@/lib/newLeads";

/** Puts the number of unanswered new leads in the browser tab title. Live: LiveSync refreshes this when a lead arrives. */
export function NewLeadAlert({ leads }: { leads: NewLead[] }) {
  useEffect(() => {
    const base = document.title.replace(/^\(\d+\)\s*/, "");
    document.title = leads.length ? `(${leads.length}) ${base}` : base;
    return () => { document.title = base; };
  }, [leads.length]);
  // Today now lists new leads at the top, so the banner is gone. The count stays in the browser tab.
  return null;
}
