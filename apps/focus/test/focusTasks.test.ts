import { describe, expect, it } from "vitest";
import { actionIds, daysTo, dueWords, linkTo, offeredTasks, parseLink } from "../src/focusTasks";

const NOW = new Date(2026, 11, 9, 15, 30).getTime(); // a Wednesday afternoon, local time
const columns = [{ id: "todo", name: "To do" }, { id: "doing", name: "Doing" }, { id: "done", name: "Done" }];
const task = (id: string, columnId: string, due: string | null = null) => ({ id, title: `Task ${id}`, columnId, column: columnId, due });
const ids = (answer: unknown) => offeredTasks(answer, NOW)?.map((t) => t.id);

describe("offeredTasks", () => {
  it("puts dates that passed or are near first, then work under way, then the rest", () => {
    expect(ids({ board: { columns }, tasks: [
      task("undated", "todo"), task("later", "todo", "2027-02-01"), task("doing", "doing"), task("friday", "todo", "2026-12-11"),
      task("late", "doing", "2026-12-01"), task("doing-later", "doing", "2027-01-20"),
    ] })).toEqual(["late", "friday", "doing-later", "doing", "later", "undated"]);
  });
  it("leaves out finished work: the board's done column, or the last one, but not a board's only column", () => {
    expect(ids({ board: { columns }, tasks: [task("a", "done"), task("b", "todo")] })).toEqual(["b"]);
    expect(ids({ board: { columns: [...columns, { id: "live", name: "Live" }], doneColumn: "done" }, tasks: [task("a", "done"), task("b", "live")] })).toEqual(["b"]);
    expect(ids({ board: { columns: [columns[0]] }, tasks: [task("a", "todo")] })).toEqual(["a"]);
  });
  it("matches an older answer by column name and drops rows it cannot use", () => {
    expect(ids({ board: { columns }, tasks: [{ id: "a", title: "A", column: "Done" }, { id: "b", title: "B", column: "Doing" }, null, { id: "c" }, { title: "no id" }, { id: "b", title: "again" }] })).toEqual(["b"]);
    expect(offeredTasks({ board: { columns }, tasks: [{ id: "a", title: "  Two\n lines ", columnId: "todo", due: "2026-02-31" }] }, NOW)).toEqual([{ id: "a", title: "Two lines", column: "To do" }]);
  });
  it("says when the answer is not a board", () => {
    for (const bad of [null, "x", {}, { tasks: {} }]) expect(offeredTasks(bad, NOW)).toBeNull();
  });
});

it("counts calendar days, whatever the hour or a clock change", () => {
  expect(daysTo("2026-12-09", new Date(2026, 11, 9, 0, 0).getTime())).toBe(0);
  expect(daysTo("2026-12-10", new Date(2026, 11, 9, 23, 59).getTime())).toBe(1);
  expect(daysTo("2026-03-30", new Date(2026, 2, 28, 23, 30).getTime())).toBe(2);
  expect(daysTo("2026-11-02", new Date(2026, 9, 31, 0, 30).getTime())).toBe(2);
});

it("says the date in words", () => {
  const short = (y: number, m: number, d: number, o: Intl.DateTimeFormatOptions) => new Date(y, m, d).toLocaleDateString([], o);
  expect(dueWords("2026-12-09", NOW)).toBe("Due today");
  expect(dueWords("2026-12-10", NOW)).toBe("Due tomorrow");
  expect(dueWords("2026-12-11", NOW)).toBe(`Due ${short(2026, 11, 11, { weekday: "short" })}`);
  expect(dueWords("2026-12-01", NOW)).toBe(`Was due ${short(2026, 11, 1, { month: "short", day: "numeric" })}`);
  expect(dueWords("2027-01-20", NOW)).toBe(`Due ${short(2027, 0, 20, { month: "short", day: "numeric", year: "numeric" })}`);
});

it("reads the installed actions from either shape, or says it cannot", () => {
  expect([...(actionIds({ actions: [{ id: "a" }, {}, null] }) ?? [])]).toEqual(["a"]);
  expect(actionIds([{ id: "b" }])?.has("b")).toBe(true);
  expect(actionIds({ no: 1 })).toBeNull();
});

it("ties a link to one block and lets go of it", () => {
  const link = { startedAt: "2026-12-09T10:00:00.000Z", taskId: "tsk_a", place: { workspace: "w" } };
  expect(parseLink(JSON.parse(JSON.stringify(link)))).toEqual(link);
  for (const bad of [null, {}, { ...link, startedAt: "soon" }, { ...link, taskId: 4 }, { ...link, place: {} }]) expect(parseLink(bad)).toBeUndefined();
  expect(linkTo(link, undefined)).toBe("wait");
  expect(linkTo(link, { startedAt: "2026-12-09T09:00:00.000Z", status: "completed" })).toBe("wait");
  for (const status of ["active", "paused", "completed"]) expect(linkTo(link, { startedAt: link.startedAt, status })).toBe("yours");
  expect(linkTo(link, { startedAt: link.startedAt, status: "cancelled" })).toBe("over");
  expect(linkTo(link, { startedAt: "2026-12-09T11:00:00.000Z", status: "active" })).toBe("over");
});
