import { describe, expect, it } from "vitest";
import { groupOpenTasks, parseView, parseWho, tasksHref } from "@/lib/taskView";

const t = (id: string, urgency: "overdue" | "today" | "later" | "none", dueAt: string | null, status = "todo") => ({ id, urgency, dueAt, status });

describe("parsing", () => {
  it("defaults to board and everyone", () => {
    expect(parseView(undefined)).toBe("board"); expect(parseView("list")).toBe("list"); expect(parseView("x")).toBe("board");
    expect(parseWho(undefined)).toBe("all"); expect(parseWho("me")).toBe("me"); expect(parseWho("x")).toBe("all");
  });
});

describe("groupOpenTasks", () => {
  it("groups, sorts by due date and drops done tasks", () => {
    const g = groupOpenTasks([
      t("a", "later", "2026-01-09"), t("b", "overdue", "2026-01-02"), t("c", "none", null), t("d", "today", "2026-01-05"),
      t("e", "overdue", "2026-01-01"), t("f", "later", "2026-01-07"), t("g", "today", "2026-01-05", "done"),
    ]);
    expect(g.overdue.map((x) => x.id)).toEqual(["e", "b"]);
    expect(g.today.map((x) => x.id)).toEqual(["d"]);
    expect(g.upcoming.map((x) => x.id)).toEqual(["f", "a", "c"]);
  });
  it("handles an empty list", () => { expect(groupOpenTasks([])).toEqual({ overdue: [], today: [], upcoming: [] }); });
});

describe("tasksHref", () => {
  const cur = { p: "proj1", view: "board" as const, who: "all" as const };
  it("keeps other params and omits defaults", () => {
    expect(tasksHref(cur, { view: "list" })).toBe("/tasks?p=proj1&view=list");
    expect(tasksHref({ p: undefined, view: "board", who: "all" }, {})).toBe("/tasks");
    expect(tasksHref({ ...cur, view: "list" }, { who: "me", p: null })).toBe("/tasks?view=list&who=me");
  });
});
