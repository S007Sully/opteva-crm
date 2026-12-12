import { getContext } from "@/lib/context";
import { Nav } from "@/components/Nav";
import { Wordmark } from "@/components/Wordmark";
import { LocationSwitcher } from "@/components/LocationSwitcher";
import { AskAi } from "@/components/AskAi";
import { OfflineBanner } from "@/components/Offline";
import { supabaseServer } from "@/lib/supabase/server";
import { signOut } from "../login/actions";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const ctx = await getContext();
  // Things waiting on a person, for the badge. A failed count just means no badge.
  const waiting = ctx.current && ctx.canWrite ? (await (await supabaseServer()).from("crm_agent_actions").select("id", { count: "exact", head: true }).eq("location_id", ctx.current.id).eq("status", "pending").then((r) => r.count ?? 0, () => 0)) : 0;
  return (
    <div className="shell">
      <aside className="side">
        <Wordmark />
        <div className="sub">{ctx.isClient ? "Client portal" : "CRM"}</div>
        <Nav badges={{ "/agents": waiting }} />
        <div className="foot">
          <LocationSwitcher locations={ctx.locations} current={ctx.current?.id ?? null} />
          <div className="who" title={ctx.email}>{ctx.email}</div>
          <form action={signOut}><button className="signout">Sign out</button></form>
        </div>
      </aside>
      <main className="main">
        {ctx.current ? children : (
          <div className="card empty"><strong>No business is linked to your account yet.</strong>Ask your opteva admin to add you to a location.</div>
        )}
      </main>
      <OfflineBanner />
      {ctx.current && <AskAi business={ctx.current.name} canWrite={ctx.canWrite} />}
    </div>
  );
}
