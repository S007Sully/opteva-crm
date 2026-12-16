import Link from "next/link";
import { notFound } from "next/navigation";
import { ago, fullName, getContext, money } from "@/lib/context";
import { multiPipeline, stageLabel, type StageRow } from "@/lib/pipeline";
import { supabaseServer } from "@/lib/supabase/server";
import { addNote, createDeal, createTask, knownTags, setContactStatus } from "@/lib/actions";
import { enrollContact } from "@/lib/sequences";
import { TagEditor } from "@/components/TagEditor";
import { IconChat, IconMail, kindIcon } from "@/components/Icons";
import { TaskCheck } from "@/components/TaskCheck";
import { AiBrief } from "@/components/AiBrief";
import { CustomFields } from "@/components/CustomFields";
import { LogActivity } from "@/components/LogActivity";
import { IconPhone } from "@/components/Icons";
import { sequenceItems, telHref, type SendRow } from "@/lib/contactView";
import type { FieldDef } from "@/lib/fields";

export const maxDuration = 60;

export default async function ContactPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const ctx = await getContext();
  const sb = await supabaseServer();
  const [{ data: c }, acts, deals, tasks, stages, defs, sends] = await Promise.all([
    sb.from("crm_contacts").select("*").eq("id", id).maybeSingle(),
    sb.from("crm_activities").select("id, kind, direction, body, created_at").eq("contact_id", id).order("created_at", { ascending: false }).limit(50),
    sb.from("crm_deals").select("id, title, value, status, crm_stages(name, pipeline_name)").eq("contact_id", id).order("created_at", { ascending: false }),
    sb.from("crm_tasks").select("id, title, due_at, done").eq("contact_id", id).order("done").order("due_at"),
    sb.from("crm_stages").select("id, name, ghl_pipeline_id, pipeline_name").eq("location_id", ctx.current!.id).order("pipeline_position").order("position"),
    sb.from("crm_field_defs").select("id, key, label, type, options").eq("location_id", ctx.current!.id).order("position"),
    sb.from("crm_campaign_sends").select("status, sent_at, campaign:crm_campaigns(name, channel, status)").eq("contact_id", id).limit(20),
  ]);
  if (!c) notFound();
  const suggestions = ctx.canWrite ? await knownTags() : [];
  const multi = multiPipeline(stages.data ?? []);
  const path = `/contacts/${id}`;
  const tel = telHref(c.phone);
  const seqList = ctx.canWrite ? ((await sb.from("crm_sequences").select("id, name").eq("location_id", ctx.current!.id).eq("enabled", true).order("name")).data ?? []) : [];
  const sequences = sequenceItems((sends.data ?? []) as unknown as SendRow[]);

  return (
    <>
      <div className="head">
        <div>
          <p style={{ margin: 0 }}><Link href="/contacts" className="muted">Contacts</Link> /</p>
          <h1>{fullName(c)}</h1>
          <p>{[c.company, c.email, c.phone].filter(Boolean).join(" · ") || "No contact details yet"}</p>
          {(c.sms_opt_out || c.email_opt_out) && <p><span className="pill overdue">{c.sms_opt_out && c.email_opt_out ? "Opted out of texts and emails" : c.sms_opt_out ? "Opted out of texts (replied STOP)" : "Opted out of emails"}</span></p>}
        </div>
        <div className="row">
          {tel ? <a href={tel} className="btn btn-primary btn-sm"><span className="btn-ico"><IconPhone /></span>Call</a>
            : <button className="btn btn-ghost btn-sm" disabled title="No phone number on this contact"><span className="btn-ico"><IconPhone /></span>Call</button>}
          {ctx.canWrite && (<>
            {c.phone && !c.sms_opt_out ? <Link href={`/inbox?c=${id}&ch=sms`} className="btn btn-ghost btn-sm"><span className="btn-ico"><IconChat /></span>Text</Link>
              : <button className="btn btn-ghost btn-sm" disabled title={c.sms_opt_out ? "Opted out of texts" : "No phone number on this contact"}><span className="btn-ico"><IconChat /></span>Text</button>}
            {c.email && !c.email_opt_out ? <Link href={`/inbox?c=${id}&ch=email`} className="btn btn-ghost btn-sm"><span className="btn-ico"><IconMail /></span>Email</Link>
              : <button className="btn btn-ghost btn-sm" disabled title={c.email_opt_out ? "Opted out of emails" : "No email address on this contact"}><span className="btn-ico"><IconMail /></span>Email</button>}
          </>)}
          {ctx.canWrite ? ["lead", "active", "customer", "lost"].map((s) => (
            <form key={s} action={setContactStatus.bind(null, id, s)}>
              <button className={`btn btn-sm ${c.status === s ? "btn-primary" : "btn-ghost"}`} aria-pressed={c.status === s} style={{ textTransform: "capitalize" }}>{s}</button>
            </form>
          )) : <span className={`pill ${c.status}`}>{c.status}</span>}
        </div>
      </div>

      <div className="grid two">
        <div className="card">
          <div className="sectionhead tl-head"><h2>Timeline</h2>{ctx.canWrite && <LogActivity contactId={id} />}</div>
          <form action={addNote.bind(null, id)} style={{ display: "flex", flexDirection: "column", gap: 8, marginBottom: 8 }}>
            <label htmlFor="note" className="small muted" style={{ fontWeight: 600 }}>Add a note</label>
            <textarea id="note" name="body" className="textarea" placeholder="What happened? What’s next?" required />
            <div><button className="btn btn-primary btn-sm">Save note</button></div>
          </form>
          {acts.data?.length ? (
            <div className="list">
              {acts.data.map((a) => (
                <div className="list-item" key={a.id}>
                  <span className="kind">{kindIcon(a.kind)}</span>
                  <div className="body">
                    <strong style={{ textTransform: "capitalize" }}>{a.kind.replace("_", " ")}{a.direction ? ` · ${a.direction}` : ""}</strong>
                    <p>{a.body}</p>
                  </div>
                  <span className="muted small">{ago(a.created_at)}</span>
                </div>
              ))}
            </div>
          ) : <div className="empty"><strong>No history yet.</strong>Notes, messages and calls collect here.</div>}
        </div>

        <div className="grid" style={{ alignContent: "start" }}>
          <AiBrief contactId={id} />
          <CustomFields contactId={id} defs={(defs.data ?? []) as FieldDef[]} values={(c.custom ?? {}) as Record<string, string | number>} canWrite={ctx.canWrite} />
          <div className="card">
            <h2>Sequence</h2>
            <div className="list">
              {sequences.map((q, i) => (
                <div className="list-item" key={i}>
                  <div className="body"><strong>{q.name}</strong><p style={{ textTransform: "uppercase", fontSize: 11 }}>{q.channel}{q.at ? ` · ${ago(q.at)}` : ""}</p></div>
                  <span className={`pill ${q.state === "completed" ? "customer" : q.state === "failed" ? "overdue" : q.state === "stopped" ? "lead" : "active"}`}>{q.label}</span>
                </div>
              ))}
              {seqList.length > 0 && (
                <form action={enrollContact.bind(null, id)} className="row">
                  <select name="sequence" className="select" aria-label="Sequence" style={{ flex: 1 }}>{seqList.map((q) => <option key={q.id} value={q.id}>{q.name}</option>)}</select>
                  <button className="btn btn-ghost btn-sm">Enroll</button>
                </form>
              )}
              {!sequences.length && <p className="muted small" style={{ margin: 0 }}>Not in a sequence. Campaigns this contact is queued for or has received show here.</p>}
            </div>
          </div>

          <div className="card">
            <h2>Deals</h2>
            <div className="list">
              {(deals.data ?? []).map((d) => (
                <div className="list-item" key={d.id}>
                  <div className="body"><strong>{d.title}</strong><p>{(() => { const st = d.crm_stages as unknown as { name: string; pipeline_name: string | null } | null; return st ? stageLabel(st as StageRow, multi) : d.status; })()}</p></div>
                  <strong className="num">{money(Number(d.value))}</strong>
                </div>
              ))}
              {!deals.data?.length && <p className="muted small" style={{ margin: 0 }}>No deals for this contact.</p>}
            </div>
            {ctx.canWrite && (
              <form action={createDeal} className="row" style={{ marginTop: 12 }}>
                <input type="hidden" name="contact_id" value={id} /><input type="hidden" name="back" value={path} />
                <input name="title" className="input" placeholder="Deal name" aria-label="Deal name" required style={{ flex: 2, minWidth: 120 }} />
                <input name="value" type="number" min="0" step="1" className="input" placeholder="$" aria-label="Value in dollars" style={{ flex: 1, minWidth: 70 }} />
                <select name="stage_id" className="select" aria-label="Stage" style={{ flex: 1, minWidth: 110 }}>{(stages.data ?? []).map((s) => <option key={s.id} value={s.id}>{stageLabel(s, multi)}</option>)}</select>
                <button className="btn btn-ghost btn-sm">Add</button>
              </form>
            )}
          </div>

          <div className="card">
            <h2>Tasks</h2>
            <div className="list">
              {(tasks.data ?? []).map((t) => (
                <div className="list-item" key={t.id}>
                  <TaskCheck id={t.id} done={t.done} disabled={!ctx.canWrite} />
                  <div className="body"><strong style={{ textDecoration: t.done ? "line-through" : "none", opacity: t.done ? 0.5 : 1 }}>{t.title}</strong>{t.due_at && <p>Due {new Date(t.due_at).toLocaleDateString("en-US", { month: "short", day: "numeric" })}</p>}</div>
                </div>
              ))}
              {!tasks.data?.length && <p className="muted small" style={{ margin: 0 }}>No follow-ups scheduled.</p>}
            </div>
            {ctx.canWrite && (
              <form action={createTask} className="row" style={{ marginTop: 12 }}>
                <input type="hidden" name="contact_id" value={id} /><input type="hidden" name="back" value={path} />
                <input name="title" className="input" placeholder="Follow up about…" aria-label="Task" required style={{ flex: 2, minWidth: 140 }} />
                <input name="due_at" type="date" className="input" aria-label="Due date" style={{ flex: 1, minWidth: 130 }} />
                <button className="btn btn-ghost btn-sm">Add</button>
              </form>
            )}
          </div>

          <div className="card">
            <h2>Details</h2>
            <p className="small muted" style={{ margin: "0 0 8px" }}>Source: {c.source ?? "Unknown"} · Added {ago(c.created_at)}</p>
            <TagEditor contactId={id} initial={c.tags ?? []} suggestions={suggestions} canWrite={ctx.canWrite} />
          </div>
        </div>
      </div>
    </>
  );
}
