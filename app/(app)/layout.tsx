import { getContext } from "@/lib/context";
import { brand } from "@/lib/brand";
import { Nav } from "@/components/Nav";
import { Wordmark } from "@/components/Wordmark";
import { LocationSwitcher } from "@/components/LocationSwitcher";
import { SystemBar } from "@/components/SystemBar";
import { AskAi } from "@/components/AskAi";
import { signOut } from "../login/actions";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const ctx = await getContext();
  return (
    <div className="shell">
      <aside className="side">
        <Wordmark />
        <div className="sub">{ctx.isClient ? "Client portal" : "CRM"}</div>
        <Nav />
        <div className="foot">
          <LocationSwitcher locations={ctx.locations} current={ctx.current?.id ?? null} />
          <div className="who" title={ctx.email}>{ctx.email}</div>
          <form action={signOut}><button className="signout">Sign out</button></form>
        </div>
      </aside>
      <main className="main">
        <SystemBar />
        {ctx.current ? children : (
          <div className="card empty"><strong>No business is linked to your account yet.</strong>Ask your {brand.name} admin to add you to a location.</div>
        )}
      </main>
      {ctx.current && <AskAi business={ctx.current.name} canWrite={ctx.canWrite} />}
    </div>
  );
}
