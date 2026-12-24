// Ways on from the wrap-up card (core/closeDay.ts): times of today that are over, what Schedule's form gets, and what Check-ins is told.
// Where a task goes and when it may be moved is in settle.test.ts.
import { describe, expect, it } from "vitest";
import { planAgain, plannedOf, writeCheckin } from "../src/core/closeDay";
import { boardOf, settleItems, stepsOf, carryDays, choiceOf, type Board } from "../src/core/settle";

const NOW = new Date(2026, 11, 24, 17).getTime(); // a Thursday
const p = (o: object) => ({ task: "a", start: "2026-12-24T11:00", end: "2026-12-24T11:45", ...o });

describe("planned earlier today", () => {
  it("reads only times of today that can be a time", () => {
    expect(plannedOf({ tasks: [p({})] }, NOW)).toEqual([{ task: "a", start: "2026-12-24T11:00", minutes: 45 }]);
    for (const bad of [null, {}, { tasks: "x" }, { tasks: [null, 3, p({ task: 1 }), p({ start: "2026-12-23T11:00" }), p({ start: "soon" }), p({ end: "2026-12-24T11:00" }), p({ end: "2026-12-26T11:00" })] }]) expect(plannedOf(bad, NOW)).toEqual([]);
  });
  it("plans again at the same hour of the day the task goes to, with what Schedule's form needs and nothing else", () => {
    expect(planAgain({ id: "a", title: "x".repeat(200) }, { task: "a", start: "2026-12-24T11:00", minutes: 45 }, "2026-12-28", NOW)).toEqual({
      app: "dev.mini.schedule", view: "main", params: { planFor: { app: "dev.mini.teamboard", task: "a", title: "x".repeat(120), minutes: 45, start: "2026-12-28T11:00" }, at: NOW } });
  });
  it("says whose board the task is on, as the Board said it, so the new time leads back to that one", () => {
    const from = (board: object) => planAgain({ id: "a", title: "A" }, { task: "a", start: "2026-12-24T11:00", minutes: 45 }, "2026-12-28", NOW, boardOf({ board: { columns: [{ id: "ok", name: "Done" }], ...board }, tasks: [] })?.project).params as { planFor: unknown };
    expect(from({ projectId: "prj_2" }).planFor).toMatchObject({ project: "prj_2" });
    expect(from({ projectId: "" }).planFor).toMatchObject({ project: "" });
    for (const board of [{}, { projectId: 3 }, { projectId: "a b" }]) expect(from(board).planFor).not.toHaveProperty("project");
  });
  it("Check-ins is told the day and when it was asked, and no word of it", () => {
    expect(writeCheckin(NOW)).toEqual({ app: "dev.mini.checkin", view: "main", params: { fromDay: "2026-12-24", at: NOW } });
  });
});

describe("a task that only had a time today", () => {
  const task = (id: string, o: Record<string, unknown> = {}) => ({ id, title: `Task ${id}`, columnId: "todo", due: null, updatedAt: 1, ...o });
  const board = boardOf({ board: { columns: [{ id: "todo", name: "To do" }, { id: "ok", name: "Done" }] }, tasks: [task("a"), task("b", { due: "2026-12-24" }), task("c", { columnId: "ok" }), task("d", { due: "2026-12-30" }), task("e")] }) as Board;
  const times = [["d", "09:00"], ["b", "11:00"], ["a", "10:00"], ["c", "08:00"], ["x", "08:00"]].map(([id, at]) => ({ task: id as string, start: `2026-12-24T${at}`, minutes: 45 }));
  const items = (canPick: boolean) => settleItems({ board, picks: [], passed: times, today: "2026-12-24", canPick, carried: [] });
  it("stands after what is due, by its time; done ones and ones of another board do not", () => {
    expect(items(true).map((i) => [i.id, !!i.passed, i.note.replace(/\s/g, " ")])).toEqual([["b", true, "Due today"], ["d", true, expect.stringMatching(/^Planned for 0?9:00.* today, due/)], ["a", true, expect.stringMatching(/^Planned for 10:00.* today$/)]]);
  });
  it("goes into the plan of the day, and its date is not touched; without a plan to go to it stays", () => {
    const days = carryDays(NOW, [6, 7]);
    expect(stepsOf(items(true), new Map(), days, "2026-12-24", true).map((s) => [s.id, s.kind])).toEqual([["b", "due"], ["d", "pick"], ["a", "pick"]]);
    expect(items(false).map((i) => choiceOf(i, new Map(), days))).toEqual(["next", "leave", "leave"]);
  });
});
