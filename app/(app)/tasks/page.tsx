import Link from "next/link";
import { fullName, getContext } from "@/lib/context";
import { supabaseServer } from "@/lib/supabase/server";
import { createProject, createTask } from "@/lib/actions";
import { TaskBoard, type BoardTask } from "@/components/TaskBoard";
import { TaskList } from "@/components/TaskList";
import { TasksToolbar } from "@/components/TasksToolbar";
import { parseView, parseWho, tasksHref } from "@/lib/taskView";

type Row = {
  id: string; title: string; due_at: string | null; done: boolean; status: string; completed_at: string | null; project_id: string | null; assignee_id: string | null;
  crm_contacts: { id: string; first_name: string | null; last_name: string | null; email: string | null } | null;
};

export default async function Tasks({ searchParams }: { searchParams: Promise<{ p?: string; view?: string; who?: string }> }) {
  const sp = await searchParams;
  const view = parseView(sp.view);
  const who = parseWho(sp.who);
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
  const all = ((data ?? []) as unknown as Row[]).filter((t) => !active || t.project_id === active.id)
    .filter((t) => who !== "me" || t.assignee_id === ctx.userId);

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
      id: t.id, title: t.title, dueAt: t.due_at, status: t.done ? "done" : t.status === "doing" ? "doing" : "todo",
      due: t.due_at ? fmt(t.due_at) : null, urgency: !d ? "none" : d < start ? "overdue" : d < end ? "today" : "later",
      contact: t.crm_contacts ? { id: t.crm_contacts.id, name: fullName(t.crm_contacts) } : null,
      project: p ? { name: p.name, color: p.color } : null,
    };
  });

  return (
    <>
      <div className="head"><div><h1>Tasks</h1><p>{view === "list" ? "Small steps, handled on time." : "Drag a card to the right as you work. That is it."}</p></div></div>

      <TasksToolbar p={active?.id} view={view} who={who} />

      <div className="card thero">
        <div className="tring" style={{ background: `conic-gradient(var(--aqua) 0 ${pct}%, #e6ecf1 ${pct}% 100%)` }} aria-hidden="true"><span>{goal ? `${doneToday}/${goal}` : "✓"}</span></div>
        <div><strong>{headline}</strong><p>{nudge}</p></div>
        <div className="tchips">
          {overdue > 0 && <span className="pill overdue">{overdue} overdue</span>}
          {today > 0 && <span className="pill today">{today} due today</span>}
          {later > 0 && <span className="pill">{later} coming up</span>}
        </div>
      </div>

      <div className="tprojects" role="tablist" aria-label="Projects">
        <Link href={tasksHref({ view, who }, { p: null })} role="tab" aria-selected={!active} className={`tchip ${!active ? "on" : ""}`}>Everything</Link>
        {projects.map((p) => (
          <Link key={p.id} href={tasksHref({ view, who }, { p: p.id })} role="tab" aria-selected={active?.id === p.id} className={`tchip ${active?.id === p.id ? "on" : ""}`}><i style={{ background: p.color }} />{p.name}</Link>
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
          <input type="hidden" name="back" value="/tasks" />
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

      {view === "list"
        ? <TaskList tasks={tasks} canWrite={ctx.canWrite} showProject={!active} />
        : <TaskBoard tasks={tasks} canWrite={ctx.canWrite} showProject={!active} />}
    </>
  );
}
