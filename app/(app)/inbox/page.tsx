import Link from "next/link";
import { ago, fullName, getContext } from "@/lib/context";
import { supabaseServer } from "@/lib/supabase/server";
import { ghlStatus } from "@/lib/ghl";
import { ReplyForm } from "@/components/ReplyForm";

export const maxDuration = 60;

type C = { id: string; first_name: string | null; last_name: string | null; email: string | null; phone: string | null };

export default async function Inbox({ searchParams }: { searchParams: Promise<{ c?: string }> }) {
  const sp = await searchParams;
  const ctx = await getContext();
  const sb = await supabaseServer();
  const { data } = await sb.from("crm_activities").select("id, kind, direction, body, created_at, contact_id, crm_contacts(id, first_name, last_name, email, phone)")
    .eq("location_id", ctx.current!.id).in("kind", ["sms", "email", "call"]).order("created_at", { ascending: false }).limit(400);
  const all = data ?? [];
  const threads = new Map<string, { contact: C; last: (typeof all)[number] }>();
  for (const m of all) {
    const c = m.crm_contacts as unknown as C | null;
    if (c && !threads.has(c.id)) threads.set(c.id, { contact: c, last: m });
  }
  const list = [...threads.values()];
  const activeId = sp.c ?? list[0]?.contact.id;
  const active = list.find((t) => t.contact.id === activeId);
  const messages = all.filter((m) => m.contact_id === activeId).reverse();
  const status = ctx.canWrite ? await ghlStatus(ctx.current!.id) : null;

  return (
    <>
      <div className="head"><div><h1>Inbox</h1><p>Texts, emails and calls across every contact</p></div></div>
      {status && status.state !== "ready" && <div className="banner"><span><strong>Replies are off for this business.</strong> {status.detail}</span></div>}
      {list.length ? (
        <div className="inbox">
          <div className="card thread-list">
            {list.map((t) => (
              <Link key={t.contact.id} href={`/inbox?c=${t.contact.id}`} className="thread" aria-current={t.contact.id === activeId}>
                <span className="avatar">{fullName(t.contact).slice(0, 2).toUpperCase()}</span>
                <span style={{ minWidth: 0, flex: 1 }}>
                  <strong style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>{fullName(t.contact)}<span className="muted small" style={{ fontWeight: 400 }}>{ago(t.last.created_at)}</span></strong>
                  <span className="preview" style={{ display: "block" }}>{t.last.body}</span>
                </span>
              </Link>
            ))}
          </div>
          <div className="card">
            {active && <h2><Link href={`/contacts/${active.contact.id}`}>{fullName(active.contact)}</Link></h2>}
            <div className="messages">
              {messages.map((m) => (
                <div key={m.id} className={`msg ${m.direction === "outbound" ? "out" : ""}`}>
                  {m.body}
                  <span className="when">{m.kind.toUpperCase()} · {ago(m.created_at)}</span>
                </div>
              ))}
            </div>
            {active && status?.state === "ready" && (
              <ReplyForm key={active.contact.id} contactId={active.contact.id} defaultChannel={active.last.kind === "email" ? "email" : "sms"} hasPhone={!!active.contact.phone} hasEmail={!!active.contact.email} />
            )}
          </div>
        </div>
      ) : <div className="card empty"><strong>No conversations yet.</strong>Inbound and outbound messages from GHL appear here in real time.</div>}
    </>
  );
}
