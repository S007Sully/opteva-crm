"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { tasksHref, type TaskViewMode, type TaskWho } from "@/lib/taskView";

/** List/Board toggle and the Assigned to me / Everyone filter. State lives in the URL so views can be linked and survive a refresh. */
export function TasksToolbar({ p, view, who }: { p?: string; view: TaskViewMode; who: TaskWho }) {
  const router = useRouter();
  const cur = { p, view, who };
  return (
    <div className="toolbar ttoolbar">
      <div className="tabs" role="tablist" aria-label="Task view">
        <Link href={tasksHref(cur, { view: "list" })} role="tab" aria-selected={view === "list"} className={`tab ${view === "list" ? "selected" : ""}`}>List</Link>
        <Link href={tasksHref(cur, { view: "board" })} role="tab" aria-selected={view === "board"} className={`tab ${view === "board" ? "selected" : ""}`}>Board</Link>
      </div>
      <select className="select" aria-label="Show tasks for" value={who} onChange={(e) => router.push(tasksHref(cur, { who: e.target.value === "me" ? "me" : "all" }))}>
        <option value="me">Assigned to me</option>
        <option value="all">Everyone</option>
      </select>
    </div>
  );
}
