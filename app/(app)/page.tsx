import Link from "next/link";
import { getContext } from "@/lib/context";
import { humanWait, nextUp } from "@/lib/nextUp";
import { initials } from "@/lib/context";

const hello = () => { const h = Number(new Intl.DateTimeFormat("en-US", { hour: "numeric", hour12: false, timeZone: "America/New_York" }).format(new Date())) % 24; return h < 12 ? "Good morning." : h < 18 ? "Good afternoon." : "Good evening."; };

export default async function Today() {
  const ctx = await getContext();
  const { shown, more } = ctx.canWrite ? await nextUp(ctx.current!.id).catch(() => ({ shown: [], more: 0 })) : { shown: [], more: 0 };
  const n = shown.length + more;
  return (
    <div className="today">
      <h1>{hello()}</h1>
      <p className="sub">{n ? `${n} ${n === 1 ? "person is" : "people are"} waiting on you. Start at the top.` : "Nobody is waiting on you."}</p>
      {n ? (
        <div className="card nextup">
          {shown.map((i) => (
            <div className="nu-row" key={i.key}>
              <span className="avatar">{initials(i.name)}</span>
              <div className="nu-body"><Link href={`/contacts/${i.contactId}`} className="nu-name">{i.name}</Link><span className="nu-why">{i.why}</span></div>
              <span className="nu-wait">{humanWait(i.waitMs)}</span>
              <Link href={i.href} className="btn btn-primary">{i.action}</Link>
            </div>
          ))}
        </div>
      ) : <div className="card empty"><strong>You’re all caught up.</strong>New texts, emails and leads show up here as they come in.</div>}
      {more > 0 && <p className="sub"><Link href="/inbox">{more} more in your inbox</Link></p>}
    </div>
  );
}
