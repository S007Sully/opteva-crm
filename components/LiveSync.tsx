"use client";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { supabaseBrowser } from "@/lib/supabase/client";

const TABLES = ["crm_activities", "crm_contacts", "crm_deals", "crm_tasks"] as const;

/**
 * Re-renders the current screen when this business's data changes in Supabase, so new replies,
 * leads and deal moves show up without a refresh. Changes arrive in bursts (a sync can write
 * dozens of rows), so refreshes are batched into one. Falls back to a slow refresh if the live
 * connection drops.
 */
export function LiveSync({ locationId }: { locationId: string }) {
  const router = useRouter();
  const [live, setLive] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const sb = supabaseBrowser();
    const refresh = () => {
      if (timer.current) return;
      timer.current = setTimeout(() => { timer.current = null; router.refresh(); }, 1200);
    };
    let ch = sb.channel(`crm-${locationId}`);
    for (const table of TABLES) ch = ch.on("postgres_changes", { event: "*", schema: "public", table, filter: `location_id=eq.${locationId}` }, refresh);
    ch.subscribe((s) => setLive(s === "SUBSCRIBED"));
    // Safety net: if the socket is down, still catch up every minute while the tab is visible.
    const poll = setInterval(() => { if (document.visibilityState === "visible") router.refresh(); }, 60_000);
    return () => { clearInterval(poll); if (timer.current) clearTimeout(timer.current); sb.removeChannel(ch); };
  }, [locationId, router]);

  return (
    <span className="live" title={live ? "Live: new messages and leads appear as they arrive" : "Reconnecting. The page still refreshes every minute."} aria-live="polite">
      <i style={{ background: live ? "#16a34a" : "#d97706" }} />{live ? "Live" : "Reconnecting"}
    </span>
  );
}
