import Link from "next/link";
import { fullName, getContext } from "@/lib/context";
import { supabaseServer } from "@/lib/supabase/server";
import { createTask } from "@/lib/actions";
import { TaskCheck } from "@/components/TaskCheck";

export default async function Tasks() {
  const ctx = await getContext();
  const sb = await supabaseServer();
  const { data } = await sb.from("crm_tasks").select("id, title, due_at, done, crm_contacts(id, first_name, last_name, email)")
    .eq("location_id", ctx.current!.id).order("done").order("due_at", { nullsFirst: false }).limit(200);
  const rows = data ?? [];
  const start = new Date(); start.setHours(0, 0, 0, 0);
  const end = new Date(start.getTime() + 86400e3);
  const groups = [
    { label: "Overdue", cls: "overdue", items: rows.filter((t) => !t.done && t.due_at && new Date(t.due_at) < start) },
    { label: "Today", cls: "today", items: rows.filter((t) => !t.done && t.due_at && new Date(t.due_at) >= start && new Date(t.due_at) < end) },
    { label: "Upcoming", cls: "", items: rows.filter((t) => !t.done && (!t.due_at || new Date(t.due_at) >= end)) },
    { label: "Done", cls: "", items: rows.filter((t) => t.done).slice(0, 20) },
  ];

  return (
    <>
      <div className="head"><div><h1>Tasks</h1><p>{rows.filter((t) => !t.done).length} open follow-ups</p></div></div>
      {ctx.canWrite && (
        <form action={createTask} className="card row">
          <input name="title" className="input" placeholder="Add a follow-up…" aria-label="Task" required style={{ flex: 3, minWidth: 200 }} />
          <input name="due_at" type="date" className="input" aria-label="Due date" style={{ flex: 1, minWidth: 140 }} />
          <button className="btn btn-primary">Add task</button>
        </form>
      )}
      {groups.filter((g) => g.items.length).map((g) => (
        <div className="card" key={g.label}>
          <h2><span>{g.label} <span className="muted" style={{ fontWeight: 500 }}>· {g.items.length}</span></span></h2>
          <div className="list">
            {g.items.map((t) => {
              const c = t.crm_contacts as unknown as { id: string; first_name: string | null; last_name: string | null; email: string | null } | null;
              return (
                <div className="list-item" key={t.id}>
                  <TaskCheck id={t.id} done={t.done} disabled={!ctx.canWrite} />
                  <div className="body"><strong style={{ opacity: t.done ? 0.5 : 1, textDecoration: t.done ? "line-through" : "none" }}>{t.title}</strong>{c && <p><Link href={`/contacts/${c.id}`}>{fullName(c)}</Link></p>}</div>
                  {t.due_at && <span className={`pill ${g.cls}`}>{new Date(t.due_at).toLocaleDateString("en-US", { month: "short", day: "numeric" })}</span>}
                </div>
              );
            })}
          </div>
        </div>
      ))}
      {!rows.length && <div className="card empty"><strong>No tasks yet.</strong>Add a follow-up above or from any contact.</div>}
    </>
  );
}
