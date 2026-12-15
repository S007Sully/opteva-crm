"use client";
import Link from "next/link";
import { useOptimistic, useTransition } from "react";
import { moveTask } from "@/lib/actions";
import { groupOpenTasks } from "@/lib/taskView";
import type { BoardTask } from "@/components/TaskBoard";

const SECTIONS = [
  { key: "overdue", name: "Overdue", chip: "gold", empty: "Nothing overdue." },
  { key: "today", name: "Today", chip: "aqua", empty: "Nothing due today." },
  { key: "upcoming", name: "Upcoming", chip: "", empty: "Nothing coming up." },
] as const;

/** List view of the Tasks screen: Overdue and Today on the left, Upcoming on the right, as in the design. */
export function TaskList({ tasks, canWrite, showProject }: { tasks: BoardTask[]; canWrite: boolean; showProject: boolean }) {
  const [, start] = useTransition();
  const [items, setDone] = useOptimistic(tasks, (s, id: string) => s.map((t) => (t.id === id ? { ...t, status: "done" as const } : t)));
  const g = groupOpenTasks(items);
  const finish = (id: string) => { if (canWrite) start(async () => { setDone(id); await moveTask(id, "done"); }); };

  const section = (k: (typeof SECTIONS)[number], first: boolean) => (
    <div key={k.key}>
      <div className="sectionhead" style={first ? undefined : { marginTop: 20 }}><h2>{k.name}</h2><span className={`chip ${k.chip}`}>{g[k.key].length}</span></div>
      {g[k.key].map((t) => (
        <div key={t.id} className="taskrow">
          <button type="button" className="check" disabled={!canWrite} aria-label={`Mark ${t.title} as done`} aria-pressed="false" onClick={() => finish(t.id)} />
          <div style={{ minWidth: 0 }}>
            <div className="tasktitle">{t.title}</div>
            <div className="att-meta">
              {t.contact ? <Link href={`/contacts/${t.contact.id}`}>{t.contact.name}</Link> : "No contact"}
              {showProject && t.project && <span className="tproj" style={{ marginLeft: 10 }}><i style={{ background: t.project.color }} />{t.project.name}</span>}
              {t.status === "doing" && <span className="pill" style={{ marginLeft: 10 }}>Doing</span>}
            </div>
          </div>
          <span className={`taskdue ${t.urgency === "overdue" ? "overdue" : ""}`}>{t.urgency === "today" ? "Today" : t.due ?? "No date"}</span>
        </div>
      ))}
      {!g[k.key].length && <p className="tempty">{k.empty}</p>}
    </div>
  );

  return (
    <div className="tlist">
      <div className="card">{section(SECTIONS[0], true)}<div style={{ height: 20 }} />{section(SECTIONS[1], true)}</div>
      <div className="card">{section(SECTIONS[2], true)}</div>
    </div>
  );
}
