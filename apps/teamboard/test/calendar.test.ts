// The month calendar's model: which days a month shows and which tasks sit on them. Pure.
import { describe, expect, it } from "vitest";
import type { Task } from "../src/core";
import { DAY_LIST_MAX, addMonths, buildMonth, monthLabel } from "../src/calendar";
import { DEFAULT_PREFS, nextView, parsePrefs } from "../src/table";

const mk = (id: string, title: string, p: Partial<Task> = {}): Task => ({
  id, boardId: "b", workspaceId: "local:ws", projectId: null, title, notes: "", column: "todo", order: 0, assignee: null, assigneeLabel: null,
  due: null, labels: [], fields: {}, createdBy: { id: "me", name: "You" }, via: null, createdAt: 1, updatedAt: 1, commentCount: 0, ...p,
});

describe("the month calendar", () => {
  it("shows whole weeks from Monday, with the days of the months either side marked", () => {
    const m = buildMonth({ tasks: [], month: "2026-12", today: "2026-12-16" });
    expect(m.label).toBe("December 2026");
    expect(m.weeks.every((w) => w.length === 7)).toBe(true);
    expect(m.weeks.flat()[0]).toMatchObject({ day: "2026-11-30", inMonth: false });
    expect(m.weeks.flat()[1]).toMatchObject({ day: "2026-12-01", inMonth: true });
    expect(m.weeks.flat().at(-1)).toMatchObject({ day: "2027-01-03", inMonth: false });
    expect(m.weeks.flat().filter((d) => d.today).map((d) => d.day)).toEqual(["2026-12-16"]);
  });

  it("a February that starts on a Monday in a common year is four weeks; a leap February has its 29th", () => {
    expect(buildMonth({ tasks: [], month: "2027-02", today: "2026-12-16" }).weeks.length).toBe(4);
    const leap = buildMonth({ tasks: [], month: "2028-02", today: "2026-12-16" });
    expect(leap.weeks.flat().filter((d) => d.inMonth).at(-1)?.day).toBe("2028-02-29");
  });

  it("puts each task on its due date, open ones before finished ones, and counts those with no date", () => {
    const tasks = [
      mk("done", "Shipped", { due: "2026-12-10", column: "done" }), mk("a", "Plan", { due: "2026-12-10" }), mk("b", "Call", { due: "2026-12-31" }),
      mk("next", "January", { due: "2027-01-02" }), mk("far", "Later", { due: "2027-03-01" }), mk("loose", "Loose"), mk("bad", "Bad date", { due: "soon" }),
    ];
    const m = buildMonth({ tasks, month: "2026-12", today: "2026-12-16", doneColumn: "done" });
    const day = (d: string) => m.weeks.flat().find((x) => x.day === d) ?? { tasks: [], total: -1 };
    expect(day("2026-12-10").tasks.map((t) => t.id)).toEqual(["a", "done"]);
    expect(day("2026-12-10").total).toBe(2);
    expect(day("2026-12-31").tasks.map((t) => t.id)).toEqual(["b"]);
    // a day of the next month that the grid shows carries its tasks too
    expect(day("2027-01-02").tasks.map((t) => t.id)).toEqual(["next"]);
    expect(m.inMonth).toBe(3);
    expect(m.undated).toBe(2);
  });

  it("a board of 10,000 tasks: one pass, and a crowded day keeps a bounded list with its true count", () => {
    const tasks = Array.from({ length: 10_000 }, (_, i) => mk(`t${i}`, `Task ${i}`, { due: i % 2 ? "2026-12-16" : `2026-12-${String((i % 28) + 1).padStart(2, "0")}` }));
    const t0 = Date.now();
    const m = buildMonth({ tasks, month: "2026-12", today: "2026-12-16" });
    expect(Date.now() - t0).toBeLessThan(500);
    const crowded = m.weeks.flat().find((d) => d.day === "2026-12-16");
    expect(crowded?.total).toBeGreaterThanOrEqual(5000);
    expect(crowded?.tasks.length).toBe(DAY_LIST_MAX);
    expect(m.weeks.flat().every((d) => d.tasks.length <= DAY_LIST_MAX)).toBe(true);
    expect(m.inMonth).toBe(10_000);
  });

  it("steps months across a year end and names them", () => {
    expect(addMonths("2026-12", 1)).toBe("2027-01");
    expect(addMonths("2027-01", -1)).toBe("2026-12");
    expect(addMonths("2026-12", -14)).toBe("2025-10");
    expect(monthLabel("2027-01")).toBe("January 2027");
  });
});

describe("the remembered view", () => {
  it("the board stays the default; Calendar is remembered once chosen", () => {
    expect(DEFAULT_PREFS.view).toBe("board");
    expect(parsePrefs(undefined).view).toBe("board");
    expect(parsePrefs({ view: "calendar" }).view).toBe("calendar");
    expect(parsePrefs({ view: "month" }).view).toBe("board");
  });
  it("the view shortcut goes round all four", () => {
    expect([nextView("board"), nextView("table"), nextView("timeline"), nextView("calendar")]).toEqual(["table", "timeline", "calendar", "board"]);
  });
});
