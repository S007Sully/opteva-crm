import Link from "next/link";
import { getContext } from "@/lib/context";
import { Nav } from "@/components/Nav";
import { Wordmark } from "@/components/Wordmark";
import { LocationSwitcher } from "@/components/LocationSwitcher";
import { AskAi } from "@/components/AskAi";
import { NewLeadAlert } from "@/components/NewLeadAlert";
import { loadNewLeads } from "@/lib/newLeads";
import { supabaseServer } from "@/lib/supabase/server";
import { lastHeartbeat } from "@/lib/heartbeat";
import { beatHealth } from "@/lib/settingsView";
import { LiveSync } from "@/components/LiveSync";
import { signOut } from "../login/actions";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const ctx = await getContext();
  const leads = ctx.current && ctx.canWrite ? await loadNewLeads(await supabaseServer(), ctx.current.id).catch(() => []) : [];
  // Only speak up when the background sync was running and stopped or started failing. "never" is a fresh install, not an outage.
  const beat = ctx.current && ctx.canWrite ? beatHealth(await lastHeartbeat(ctx.current.id)) : null;
  const syncDown = beat && (beat.state === "late" || beat.state === "failing") ? beat.text : null;
  return (
    <div className="shell">
      <aside className="side">
        <Wordmark />
        <div className="sub">{ctx.isClient ? "Client portal" : "CRM"}</div>
        <Nav />
        <div className="foot">
          <LocationSwitcher locations={ctx.locations} current={ctx.current?.id ?? null} />
          {ctx.current && <LiveSync locationId={ctx.current.id} />}
          <div className="who" title={ctx.email}>{ctx.email}</div>
          <form action={signOut}><button className="signout">Sign out</button></form>
        </div>
      </aside>
      <main className="main">
        {syncDown && <div className="lead-alert late" role="alert"><span><strong>Sync problem.</strong> {syncDown}. New messages from GHL may be missing.</span><Link href="/settings" className="btn btn-sm btn-primary">Check</Link></div>}
        {leads.length > 0 && <NewLeadAlert leads={leads} />}
        {ctx.current ? children : (
          <div className="card empty"><strong>No business is linked to your account yet.</strong>Ask your opteva admin to add you to a location.</div>
        )}
      </main>
      {ctx.current && <AskAi business={ctx.current.name} canWrite={ctx.canWrite} />}
    </div>
  );
}
