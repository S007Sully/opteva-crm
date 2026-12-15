"use client";
import Link from "next/link";
import { useOptimistic, useState, useTransition } from "react";
import { moveTask } from "@/lib/actions";

type Status = "todo" | "doing" | "done";
export type BoardTask = {
  id: string; title: string; dueAt: string | null; status: Status; due: string | null; urgency: "overdue" | "today" | "later" | "none";
  contact: { id: string; name: string } | null; project: { name: string; color: string } | null;
};

const COLS: { key: Status; name: string; hint: string; empty: string }[] = [
  { key: "todo", name: "To do", hint: "Not started yet", empty: "Nothing waiting. Add a task above." },
  { key: "doing", name: "Doing", hint: "Working on it now", empty: "Drag a task here when you start it" },
  { key: "done", name: "Done", hint: "Finished. Well done.", empty: "Finished tasks land here" },
];

export function TaskBoard({ tasks, canWrite, showProject }: { tasks: BoardTask[]; canWrite: boolean; showProject: boolean }) {
  const [, start] = useTransition();
  const [over, setOver] = useState<Status | null>(null);
  const [items, move] = useOptimistic(tasks, (state, m: { id: string; status: Status }) => state.map((t) => (t.id === m.id ? { ...t, status: m.status } : t)));
  const go = (id: string, status: Status) => {
    setOver(null);
    if (!id || !canWrite || items.find((t) => t.id === id)?.status === status) return;
    start(async () => { move({ id, status }); await moveTask(id, status); });
  };
  return (
    <div className="tboard">
      {COLS.map((c) => {
        const col = items.filter((t) => t.status === c.key);
        return (
          <section key={c.key} className={`tcol ${c.key} ${over === c.key ? "drop" : ""}`} aria-label={c.name}
            onDragOver={(e) => { if (canWrite) { e.preventDefault(); setOver(c.key); } }}
            onDragLeave={() => setOver((o) => (o === c.key ? null : o))}
            onDrop={(e) => { e.preventDefault(); go(e.dataTransfer.getData("text/plain"), c.key); }}>
            <h2><span>{c.name}</span><em>{col.length}</em></h2>
            <p className="thint">{c.hint}</p>
            {col.map((t) => (
              <article key={t.id} className={`tcard ${t.status === "done" ? "done" : t.urgency}`} draggable={canWrite} onDragStart={(e) => e.dataTransfer.setData("text/plain", t.id)}>
                <button type="button" className={`check big ${t.status === "done" ? "on" : ""}`} disabled={!canWrite}
                  aria-label={t.status === "done" ? `Mark ${t.title} as not done` : `Mark ${t.title} as done`} aria-pressed={t.status === "done"}
                  onClick={() => go(t.id, t.status === "done" ? "todo" : "done")} />
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div className="ttitle">{t.title}</div>
                  {t.contact && <Link className="twho" href={`/contacts/${t.contact.id}`}>{t.contact.name}</Link>}
                  <div className="tmeta">
                    {t.status !== "done" && t.due && <span className={`pill ${t.urgency === "overdue" ? "overdue" : t.urgency === "today" ? "today" : ""}`}>{t.urgency === "overdue" ? `Overdue · ${t.due}` : t.urgency === "today" ? "Today" : t.due}</span>}
                    {showProject && t.project && <span className="tproj"><i style={{ background: t.project.color }} />{t.project.name}</span>}
                    {canWrite && t.status === "todo" && <button type="button" className="tmove" onClick={() => go(t.id, "doing")}>Start</button>}
                    {canWrite && t.status === "doing" && <button type="button" className="tmove" onClick={() => go(t.id, "todo")}>Not yet</button>}
                  </div>
                </div>
              </article>
            ))}
            {!col.length && <p className="tempty">{c.empty}</p>}
          </section>
        );
      })}
    </div>
  );
}
