import Link from "next/link";
import { fullName, getContext } from "@/lib/context";
import { supabaseServer } from "@/lib/supabase/server";
import { createProject, createTask } from "@/lib/actions";
import { TaskBoard, type BoardTask } from "@/components/TaskBoard";
import { TaskCheck } from "@/components/TaskCheck";

type Row = {
  id: string; title: string; due_at: string | null; done: boolean; status: string; completed_at: string | null; project_id: string | null; assignee_id: string | null;
  crm_contacts: { id: string; first_name: string | null; last_name: string | null; email: string | null } | null;
};

export default async function Tasks({ searchParams }: { searchParams: Promise<{ p?: string; v?: string; who?: string }> }) {
  const sp = await searchParams;
  const ctx = await getContext();
  const sb = await supabaseServer();
  const loc = ctx.current!.id;
  const [{ data }, { data: projs }] = await Promise.all([
    sb.from("crm_tasks").select("id, title, due_at, done, status, completed_at, project_id, assignee_id, crm_contacts(id, first_name, last_name, email)")
      .eq("location_id", loc).order("done").order("due_at", { nullsFirst: false }).limit(400),
    sb.from("crm_projects").select("id, name, color").eq("location_id", loc).order("created_at"),
  ]);
  const projects = projs ?? [];
  const active = projects.find((p) => p.id === sp.p) ?? null;
  const view = sp.v === "list" ? "list" : "board";
  const mine = sp.who === "me";
  const all = ((data ?? []) as unknown as Row[]).filter((t) => (!active || t.project_id === active.id) && (!mine || t.assignee_id === ctx.userId));
  const qs = (o: { p?: string; v?: string; who?: string }) => {
    const q = new URLSearchParams();
    const m = { p: active?.id, v: view === "list" ? "list" : undefined, who: mine ? "me" : undefined, ...o };
    for (const [k, v] of Object.entries(m)) if (v) q.set(k, v);
    const s = q.toString(); return `/tasks${s ? `?${s}` : ""}`;
  };

  const start = new Date(); start.setHours(0, 0, 0, 0);
  const end = new Date(start.getTime() + 86400e3);
  const fmt = (iso: string) => new Date(iso).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
  const open = all.filter((t) => !t.done);
  const overdue = open.filter((t) => t.due_at && new Date(t.due_at) < start).length;
  const today = open.filter((t) => t.due_at && new Date(t.due_at) >= start && new Date(t.due_at) < end).length;
  const later = open.length - overdue - today;
  const doneToday = all.filter((t) => t.done && t.completed_at && new Date(t.completed_at) >= start).length;
  const goal = doneToday + overdue + today;
  const pct = goal ? Math.round((doneToday / goal) * 100) : 0;
  const headline = !goal ? (open.length ? "Nothing due today." : "All clear.")
    : doneToday === goal ? `All ${goal} done for today.` : doneToday ? `${doneToday} of ${goal} done today.` : `${goal} to do today.`;
  const nudge = overdue ? "Start with the red one." : today ? "Pick one and drag it to Doing." : open.length ? "You are ahead. Anything coming up is optional today." : "Add a task below when something comes up.";

  const tasks: BoardTask[] = [
    ...open,
    ...all.filter((t) => t.done).sort((a, b) => (b.completed_at ?? "").localeCompare(a.completed_at ?? "")).slice(0, 12),
  ].map((t) => {
    const p = projects.find((x) => x.id === t.project_id);
    const d = t.due_at ? new Date(t.due_at) : null;
    return {
      id: t.id, title: t.title, status: t.done ? "done" : t.status === "doing" ? "doing" : "todo",
      due: t.due_at ? fmt(t.due_at) : null, urgency: !d ? "none" : d < start ? "overdue" : d < end ? "today" : "later",
      contact: t.crm_contacts ? { id: t.crm_contacts.id, name: fullName(t.crm_contacts) } : null,
      project: p ? { name: p.name, color: p.color } : null,
    };
  });

  return (
    <>
      <div className="head"><div><h1>Tasks</h1><p>Drag a card to the right as you work. That is it.</p></div></div>

      <div className="card thero">
        <div className="tring" style={{ background: `conic-gradient(var(--aqua) 0 ${pct}%, #e6ecf1 ${pct}% 100%)` }} aria-hidden="true"><span>{goal ? `${doneToday}/${goal}` : "✓"}</span></div>
        <div><strong>{headline}</strong><p>{nudge}</p></div>
        <div className="tchips">
          {overdue > 0 && <span className="pill overdue">{overdue} overdue</span>}
          {today > 0 && <span className="pill today">{today} due today</span>}
          {later > 0 && <span className="pill">{later} coming up</span>}
        </div>
      </div>

      <div className="tbar">
        <div className="seg" role="group" aria-label="View">
          <Link href={qs({ v: undefined })} aria-current={view === "board" ? "true" : undefined}>Board</Link>
          <Link href={qs({ v: "list" })} aria-current={view === "list" ? "true" : undefined}>List</Link>
        </div>
        <div className="seg" role="group" aria-label="Whose tasks">
          <Link href={qs({ who: "me" })} aria-current={mine ? "true" : undefined}>Assigned to me</Link>
          <Link href={qs({ who: undefined })} aria-current={!mine ? "true" : undefined}>Everyone</Link>
        </div>
      </div>

      <div className="tprojects" role="tablist" aria-label="Projects">
        <Link href={qs({ p: undefined })} role="tab" aria-selected={!active} className={`tchip ${!active ? "on" : ""}`}>Everything</Link>
        {projects.map((p) => (
          <Link key={p.id} href={qs({ p: p.id })} role="tab" aria-selected={active?.id === p.id} className={`tchip ${active?.id === p.id ? "on" : ""}`}><i style={{ background: p.color }} />{p.name}</Link>
        ))}
        {ctx.canWrite && (
          <details className="tnew">
            <summary>+ New project</summary>
            <form action={createProject} className="row">
              <input name="name" className="input" placeholder="Project name" aria-label="Project name" maxLength={60} required />
              <button className="btn btn-ghost btn-sm">Create</button>
            </form>
          </details>
        )}
      </div>

      {ctx.canWrite && (
        <form action={createTask} className="card row">
          <input type="hidden" name="back" value={qs({})} />
          <input name="title" className="input" placeholder={active ? `Add a task to ${active.name}` : "What do you need to do?"} aria-label="Task" required style={{ flex: 3, minWidth: 200 }} />
          {active ? <input type="hidden" name="project_id" value={active.id} /> : projects.length > 0 && (
            <select name="project_id" className="select" aria-label="Project" style={{ flex: 1, minWidth: 140 }} defaultValue="">
              <option value="">No project</option>{projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          )}
          <input name="due_at" type="date" className="input" aria-label="Due date" style={{ flex: 1, minWidth: 140 }} />
          <button className="btn btn-primary">Add task</button>
        </form>
      )}

      {view === "board" ? <TaskBoard tasks={tasks} canWrite={ctx.canWrite} showProject={!active} /> : (
        <div className="tlist">
          {([["Overdue", "overdue"], ["Today", "today"], ["Upcoming", "later"], ["No date", "none"], ["Done", "done"]] as const).map(([name, key]) => {
            const rows = tasks.filter((t) => (key === "done" ? t.status === "done" : t.status !== "done" && t.urgency === key));
            if (!rows.length) return null;
            return (
              <section key={key} className="card">
                <h2><span>{name}</span><span className={`pill ${key === "overdue" ? "overdue" : key === "today" ? "today" : ""}`}>{rows.length}</span></h2>
                <div className="list">
                  {rows.map((t) => (
                    <div className="list-item" key={t.id}>
                      <TaskCheck id={t.id} done={t.status === "done"} disabled={!ctx.canWrite} />
                      <div className="body">
                        <strong style={t.status === "done" ? { textDecoration: "line-through", opacity: 0.6 } : undefined}>{t.title}</strong>
                        <p>{t.contact ? <Link href={`/contacts/${t.contact.id}`}>{t.contact.name}</Link> : "Internal"}{!active && t.project ? ` · ${t.project.name}` : ""}</p>
                      </div>
                      {t.due && t.status !== "done" && <span className={`pill ${key === "overdue" ? "overdue" : key === "today" ? "today" : ""}`}>{key === "today" ? "Today" : t.due}</span>}
                    </div>
                  ))}
                </div>
              </section>
            );
          })}
          {!tasks.length && <div className="card empty"><strong>{mine ? "Nothing assigned to you." : "No tasks yet."}</strong>Add one above.</div>}
        </div>
      )}
    </>
  );
}
