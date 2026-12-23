import Link from "next/link";
import { SavedViews } from "@/components/SavedViews";
import { ago, fullName, getContext, initials } from "@/lib/context";
import { supabaseServer } from "@/lib/supabase/server";
import { ghlStatus } from "@/lib/ghl";
import { ReplyForm } from "@/components/ReplyForm";
import { previewOf, replySubject, splitEmail } from "@/lib/email";
import { smsKeyword } from "@/lib/optout";
import { cleanTerm, matchesOwner, matchesSearch, parseOwner } from "@/lib/filters";

export const maxDuration = 60;

type C = { id: string; first_name: string | null; last_name: string | null; email: string | null; phone: string | null; owner_id?: string | null };

export default async function Inbox({ searchParams }: { searchParams: Promise<{ c?: string; g?: string; new?: string; ch?: string; q?: string; s?: string; own?: string }> }) {
  const sp = await searchParams;
  const ctx = await getContext();
  const sb = await supabaseServer();
  const { data } = await sb.from("crm_activities").select("id, kind, direction, body, created_at, contact_id, crm_contacts(id, first_name, last_name, email, phone, owner_id)")
    .eq("location_id", ctx.current!.id).in("kind", ["sms", "email", "call"]).order("created_at", { ascending: false }).limit(400);
  const all = data ?? [];
  const threads = new Map<string, { contact: C; last: (typeof all)[number] }>();
  for (const m of all) {
    const c = m.crm_contacts as unknown as C | null;
    if (c && !threads.has(c.id)) threads.set(c.id, { contact: c, last: m });
  }
  const own = parseOwner(sp.own);
  const search = cleanTerm(sp.s);
  const everyone = [...threads.values()].filter((t) =>
    matchesOwner(t.contact.owner_id, own, ctx.userId) &&
    matchesSearch(search, [fullName(t.contact), t.contact.email, t.contact.phone, t.last.body]));
  // Keep the other filters when switching one.
  const href = (o: { g: string; c?: string; own?: string }) => {
    const p = new URLSearchParams({ g: o.g });
    if (o.c) p.set("c", o.c);
    const w = o.own ?? own; if (w !== "all") p.set("own", w);
    if (search) p.set("s", search);
    return `/inbox?${p}`;
  };
  // Groups by who spoke last. Quiet after three days means "no response yet".
  const QUIET = 3 * 86400_000;
  // A reply is owed for the last text or email, not for a call. Opt-out words (STOP) need no reply either.
  const lastText = new Map<string, (typeof all)[number]>();
  for (const m of all) if (m.kind !== "call" && m.contact_id && !lastText.has(m.contact_id)) lastText.set(m.contact_id, m);
  const groupOf = (t: (typeof everyone)[number]) => {
    const lt = lastText.get(t.contact.id);
    if (lt?.direction === "inbound" && !smsKeyword(lt.body)) return "needs";
    return Date.now() - new Date(t.last.created_at).getTime() > QUIET ? "quiet" : "waiting";
  };
  const counts = { needs: 0, waiting: 0, quiet: 0 };
  for (const t of everyone) counts[groupOf(t) as keyof typeof counts]++;
  const tabs = [["needs", "Needs reply"], ["waiting", "Sent"], ["all", "Everyone"]] as const;
  const g = tabs.some(([k]) => k === sp.g) ? sp.g! : counts.needs ? "needs" : "all";
  const list = g === "all" ? everyone : everyone.filter((t) => (g === "waiting" ? groupOf(t) !== "needs" : groupOf(t) === g));
  const activeId = sp.c ?? (sp.new ? undefined : list[0]?.contact.id);
  let active: { contact: C; last: (typeof all)[number] | null } | undefined = everyone.find((t) => t.contact.id === activeId);
  // Starting a new conversation: the contact has no messages yet, so load them directly.
  if (!active && sp.c) {
    const { data: c } = await sb.from("crm_contacts").select("id, first_name, last_name, email, phone").eq("location_id", ctx.current!.id).eq("id", sp.c).maybeSingle();
    if (c) active = { contact: c as C, last: null };
  }
  // "New message": find who to write to.
  const q = (sp.q ?? "").replace(/[%,()*\\]/g, " ").trim().slice(0, 60);
  let found: C[] = [];
  if (sp.new) {
    let fq = sb.from("crm_contacts").select("id, first_name, last_name, email, phone").eq("location_id", ctx.current!.id).order("updated_at", { ascending: false }).limit(12);
    if (q) fq = fq.or(`first_name.ilike.%${q}%,last_name.ilike.%${q}%,email.ilike.%${q}%,company.ilike.%${q}%,phone.ilike.%${q}%`);
    found = ((await fq).data ?? []) as C[];
  }
  const messages = all.filter((m) => m.contact_id === activeId).reverse();
  const lastEmailSubject = [...messages].reverse().filter((m) => m.kind === "email").map((m) => splitEmail(m.body).subject).find(Boolean) ?? null;
  const status = ctx.canWrite ? await ghlStatus(ctx.current!.id) : null;

  return (
    <>
      <div className="head">
        <div><h1>Inbox</h1><p>Texts, emails and calls across every contact</p></div>
        {ctx.canWrite && status?.state === "ready" && <Link href="/inbox?new=1" className="btn btn-primary">+ New message</Link>}
      </div>
      {sp.new && (
        <div className="card" style={{ marginBottom: 12 }}>
          <div className="row" style={{ justifyContent: "space-between", marginBottom: 10 }}>
            <h2 style={{ margin: 0 }}>Who do you want to message?</h2>
            <Link href="/inbox" className="btn btn-ghost btn-sm">Cancel</Link>
          </div>
          <form action="/inbox" className="row" role="search">
            <input type="hidden" name="new" value="1" />
            <input name="q" defaultValue={q} className="input" placeholder="Name, email, phone or company" aria-label="Find a contact" autoFocus style={{ flex: 1 }} />
            <button className="btn btn-primary btn-sm">Find</button>
          </form>
          <div style={{ marginTop: 10 }}>
            {found.length ? found.map((c) => (
              <Link key={c.id} href={`/inbox?c=${c.id}`} className="thread">
                <span className="avatar">{initials(fullName(c))}</span>
                <span style={{ minWidth: 0, flex: 1 }}>
                  <strong>{fullName(c)}</strong>
                  <span className="preview" style={{ display: "block" }}>{[c.phone, c.email].filter(Boolean).join(" · ") || "No phone or email on file"}</span>
                </span>
              </Link>
            )) : <p className="muted">No contacts match. Try part of a name or the phone number.</p>}
          </div>
        </div>
      )}
      {status && status.state !== "ready" && <div className="banner"><span><strong>Replies are off for this business.</strong> {status.detail}</span></div>}
      {(everyone.length > 0 || search || own !== "all") && (
        <details className="tuck" open={!!search || own !== "all"}>
          <summary>Search and filter</summary>
          <SavedViews path="/inbox" />
        <form action="/inbox" className="row" style={{ marginBottom: 12, flexWrap: "wrap" }} role="search">
          <input type="hidden" name="g" value={g} />
          <input name="s" defaultValue={search} className="input" placeholder="Search inbox" aria-label="Search inbox" style={{ flex: 1, minWidth: 200 }} />
          <select name="own" defaultValue={own} className="select" aria-label="Assigned to" style={{ width: 170 }}>
            <option value="all">Everyone</option><option value="mine">Assigned to me</option><option value="none">Unassigned</option>
          </select>
          <button className="btn btn-ghost">Filter</button>
          {(search || own !== "all") && <Link href={`/inbox?g=${g}`} className="btn btn-ghost btn-sm">Clear</Link>}
        </form>
        </details>
      )}
      {(everyone.length > 0 || search || own !== "all") && (
        <div className="row" style={{ marginBottom: 12, flexWrap: "wrap" }} role="tablist" aria-label="Conversation groups">
          {tabs.map(([k, label]) => (
            <Link key={k} href={href({ g: k })} role="tab" aria-selected={g === k} className={`btn btn-sm ${g === k ? "btn-primary" : "btn-ghost"}`}>
              {label}{k === "needs" ? ` ${counts.needs}` : ""}
            </Link>
          ))}
        </div>
      )}
      {everyone.length && !list.length && !active ? <div className="card empty"><strong>{g === "needs" ? "Nobody is waiting on you." : "Nothing here."}</strong>Pick another group above.</div> : list.length || active ? (
        <div className={`inbox ${sp.c ? "open" : "closed"}`}>
          <div className="card thread-list">
            {list.map((t) => (
              <Link key={t.contact.id} href={href({ g, c: t.contact.id })} className="thread" aria-current={t.contact.id === activeId}>
                <span className="avatar">{initials(fullName(t.contact))}</span>
                <span style={{ minWidth: 0, flex: 1 }}>
                  <strong style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>{fullName(t.contact)}<span className="muted small" style={{ fontWeight: 400 }}>{ago(t.last.created_at)}</span></strong>
                  <span className="preview" style={{ display: "block" }}>{t.last.kind === "email" ? "✉ " : ""}{previewOf(t.last.kind, t.last.body)}</span>
                </span>
              </Link>
            ))}
          </div>
          <div className="card convo">
            <Link href={href({ g })} className="btn btn-ghost btn-sm only-mobile" style={{ marginBottom: 10 }}>← All conversations</Link>
            {active && <h2><Link href={`/contacts/${active.contact.id}`}>{fullName(active.contact)}</Link></h2>}
            {active && !messages.length && <p className="muted">No messages yet. Write the first one below.</p>}
            <div className="messages">
              {messages.map((m) => (
                <div key={m.id} className={`msg ${m.direction === "outbound" ? "out" : ""}`}>
                  {m.kind === "email" ? (() => { const e = splitEmail(m.body); return (<>
                    {e.subject && <strong className="subj">{e.subject}</strong>}
                    <span className="mailtext">{e.text}</span></>); })() : (m.body?.trim() || <span className="muted">{m.kind === "call" ? "Call" : "(No text. Media or an empty message.)"}</span>)}
                  <span className="when">{m.kind.toUpperCase()} · {ago(m.created_at)}</span>
                </div>
              ))}
            </div>
            {active && status?.state === "ready" && (
              <ReplyForm key={active.contact.id} defaultSubject={replySubject(lastEmailSubject)} contactId={active.contact.id} defaultChannel={sp.ch === "email" || sp.ch === "sms" ? sp.ch : active.last?.kind === "email" || (!active.last && !active.contact.phone) ? "email" : "sms"} hasPhone={!!active.contact.phone} hasEmail={!!active.contact.email} />
            )}
          </div>
        </div>
      ) : <div className="card empty"><strong>No conversations yet.</strong>Inbound and outbound messages from GHL appear here in real time.</div>}
    </>
  );
}
