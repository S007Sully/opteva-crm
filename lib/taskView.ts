/** Pure helpers for the Tasks screen (view toggle, assignee filter, List grouping) so they can be tested without a database. */

export type TaskViewMode = "list" | "board";
export type TaskWho = "me" | "all";

export const parseView = (v: string | undefined): TaskViewMode => (v === "list" ? "list" : "board");
export const parseWho = (v: string | undefined): TaskWho => (v === "me" ? "me" : "all");

export type Urgency = "overdue" | "today" | "later" | "none";
export type Groups<T> = { overdue: T[]; today: T[]; upcoming: T[] };

/** Overdue, Today and Upcoming (later plus undated). Each group is ordered by due date, undated last. Done tasks are excluded. */
export function groupOpenTasks<T extends { status: string; urgency: Urgency; dueAt: string | null }>(tasks: T[]): Groups<T> {
  const byDue = (a: T, b: T) => (a.dueAt ?? "9999").localeCompare(b.dueAt ?? "9999");
  const open = tasks.filter((t) => t.status !== "done").sort(byDue);
  return {
    overdue: open.filter((t) => t.urgency === "overdue"),
    today: open.filter((t) => t.urgency === "today"),
    upcoming: open.filter((t) => t.urgency === "later" || t.urgency === "none"),
  };
}

/** Link target that keeps the other Tasks params (project, view, who). Defaults are left out of the URL. */
export function tasksHref(cur: { p?: string; view: TaskViewMode; who: TaskWho }, change: Partial<{ p: string | null; view: TaskViewMode; who: TaskWho }>) {
  const next = { p: cur.p ?? null, view: cur.view, who: cur.who, ...change };
  const q = new URLSearchParams();
  if (next.p) q.set("p", next.p);
  if (next.view === "list") q.set("view", "list");
  if (next.who === "me") q.set("who", "me");
  const s = q.toString();
  return s ? `/tasks?${s}` : "/tasks";
}
