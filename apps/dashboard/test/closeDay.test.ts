// Closing the day (core/closeDay.ts): which day a task goes to, when it may be moved and moved back, what is sent, and when the card says the day is done.
import { describe, expect, it } from "vitest";
import { changedSince, dateWords, dayButton, leftAlone, movedWords, nextWorkingDay, nothingOpen, openTasks, planAgain, plannedOf, refusal, stopsAll, taskIn, writeCheckin, type DueTask, type Move } from "../src/core/closeDay";
import type { WrapInput } from "../src/core/wrapup";

const at = (day: number, h: number, m = 0) => new Date(2026, 11, day, h, m).getTime(); // 24 December 2026 is a Thursday
const NOW = at(24, 17);
const task = (id: string, o: Record<string, unknown> = {}) => ({ id, title: `Task ${id}`, columnId: "todo", due: null, updatedAt: 1, ...o });
const board = (...tasks: unknown[]) => ({ board: { columns: [{ id: "todo", name: "To do" }, { id: "ok", name: "Done" }] }, tasks });
const due = (id: string, day = "2026-12-24"): DueTask => ({ id, title: `Task ${id}`, due: day });
const moved = (id: string, o: Partial<Move> = {}): [string, Move] => [id, { task: due(id), to: "2026-12-25", is: "moved", ...o } as Move];

describe("where a task goes", () => {
  it("to the next day that is not a day off, and the button names it", () => {
    expect(nextWorkingDay(NOW, [6, 7])).toBe("2026-12-25");
    expect(nextWorkingDay(at(25, 17), [6, 7])).toBe("2026-12-28");
    expect(nextWorkingDay(at(24, 17), [5, 6])).toBe("2026-12-27");
    expect(nextWorkingDay(new Date(2026, 11, 31, 23, 59).getTime(), [])).toBe("2027-01-01");
    expect(dayButton("2026-12-25", NOW)).toBe("Tomorrow");
    expect(dayButton("2026-12-28", at(25, 17))).toBe("Monday");
    expect(dateWords("2026-12-28")).toMatch(/Mon.*28/);
    expect(movedWords([due("a")], "2026-12-28")).toMatch(/^“Task a” moved to Mon/);
    expect(movedWords([due("a"), due("b")], "2026-12-28")).toMatch(/^2 tasks moved to Mon/);
  });
  it("only while it still reads as it was shown, and back only while the date is the one set here", () => {
    const b = board(task("a", { due: "2026-12-24" }), task("b", { due: "2026-12-24", title: "Renamed" }), task("c", { due: "2026-12-30" }), task("d", { due: "2026-12-24", columnId: "ok" }));
    expect(changedSince(due("a"), taskIn(b, "a"))).toBe("");
    expect(changedSince(due("b"), taskIn(b, "b"))).toContain("It changed on Board");
    expect(changedSince(due("c"), taskIn(b, "c"))).toContain("It changed on Board");
    expect(changedSince(due("d"), taskIn(b, "d"))).toContain("already done");
    expect(changedSince(due("x"), taskIn(b, "x"))).toContain("no longer on this board");
    expect(leftAlone("2026-12-30", taskIn(b, "c"))).toBe("");
    expect(leftAlone("2026-12-25", taskIn(b, "c"))).toContain("changed on Board since");
    expect(taskIn("?", "a")).toBeNull();
  });
  it("a refusal is said in words, and stops the rest when the next one would meet it too", () => {
    expect(refusal({ code: "request_denied" }, true, false)).toBe("Not moved. You did not allow it.");
    expect(refusal({ code: "timeout" }, true, false)).toContain("not answered in time");
    expect(refusal({ code: "timeout" }, false, true)).toBe("Not moved back. Board did not answer. Try again.");
    expect(refusal({ code: "denied_by_rule", message: "teamboard.task.update.v1" }, false, false)).toBe("Not moved. A rule in Mini does not let the Dashboard change your board.");
    expect(refusal(new Error("Your role\ncannot change tasks."), false, false)).toBe("Not moved. Your role cannot change tasks.");
    expect(refusal(null, false, false)).toBe("Not moved. Board did not say why.");
    expect([stopsAll({ code: "denied_by_rule" }), stopsAll({ code: "worker_error" })]).toEqual([true, false]);
  });
});

describe("planned earlier today", () => {
  const p = (o: object) => ({ task: "a", start: "2026-12-24T11:00", end: "2026-12-24T11:45", ...o });
  it("reads only times of today that can be a time", () => {
    expect(plannedOf({ tasks: [p({})] }, NOW)).toEqual([{ task: "a", start: "2026-12-24T11:00", minutes: 45 }]);
    for (const bad of [null, {}, { tasks: "x" }, { tasks: [null, 3, p({ task: 1 }), p({ start: "2026-12-23T11:00" }), p({ start: "soon" }), p({ end: "2026-12-24T11:00" }), p({ end: "2026-12-26T11:00" })] }]) expect(plannedOf(bad, NOW)).toEqual([]);
  });
  it("plans again at the same hour of the next working day, with what Schedule's form needs and nothing else", () => {
    expect(planAgain({ id: "a", title: "x".repeat(200) }, { task: "a", start: "2026-12-24T11:00", minutes: 45 }, NOW)).toEqual({
      app: "dev.mini.schedule", view: "main", params: { planFor: { app: "dev.mini.teamboard", task: "a", title: "x".repeat(120), minutes: 45, start: `${nextWorkingDay(NOW)}T11:00` }, at: NOW } });
  });
  it("Check-ins is told the day and when it was asked, and no word of it", () => {
    expect(writeCheckin(NOW)).toEqual({ app: "dev.mini.checkin", view: "main", params: { fromDay: "2026-12-24", at: NOW } });
  });
});

describe("the lines", () => {
  const d = { due: "2026-12-24" };
  it("three due and a count; a moved line stays where it was pressed and the next one due comes in", () => {
    const b = board(task("a", { due: "2026-12-22" }), task("b", d), task("c", d), task("e", d), task("f", { due: "2026-12-25" }));
    const t = openTasks(b, [], new Map(), NOW);
    expect([t.rows.map((r) => r.task.id), t.more, t.due.length]).toEqual([["a", "b", "c"], 1, 4]);
    const after = openTasks(board(task("a", { due: "2026-12-22" }), task("b", { due: "2026-12-25" }), task("c", d), task("e", d)), [], new Map([moved("b")]), NOW);
    expect([after.rows.map((r) => [r.task.id, r.due]), after.more]).toEqual([[["a", true], ["b", false], ["c", true], ["e", true]], 0]);
    expect(after.moved.map((x) => x.id)).toEqual(["b"]);
  });
  it("what went with Move all is told in one sentence, not line by line", () => {
    const b = board(task("a", { due: "2026-12-25" }), task("b", { due: "2026-12-25" }));
    const t = openTasks(b, [], new Map([moved("a", { all: true }), moved("b", { all: true })]), NOW);
    expect([t.rows, t.moved.length]).toEqual([[], 2]);
  });
  it("a task moved yesterday is due again when its day comes", () => {
    const b = board(task("a", { due: "2026-12-25" }));
    const t = openTasks(b, [], new Map([moved("a")]), at(25, 17));
    expect([t.due.map((x) => x.id), t.moved, t.rows.map((r) => r.due)]).toEqual([["a"], [], [true]]);
  });
  it("a passed time shows for an open task that is not due; a due one keeps its one line, and a done one has none", () => {
    const times = ["a", "b", "c", "x"].map((id) => ({ task: id, start: "2026-12-24T11:00", minutes: 45 }));
    const t = openTasks(board(task("a"), task("b", d), task("c", { columnId: "ok" })), times, new Map(), NOW);
    expect(t.planned.map((p) => p.task.id)).toEqual(["a"]);
    expect(t.rows.map((r) => [r.task.id, !!r.planned])).toEqual([["b", true]]);
  });
  it("nothing is open only when every app that is here could say so", () => {
    const off = { installed: false }, ok = (out: unknown) => ({ installed: true, out });
    const input = (o: Partial<WrapInput> = {}): WrapInput => ({ requests: { ok: true, requests: [] }, runs: off, focus: off, board: ok(board(task("a"))), schedule: off, ...o });
    const empty = openTasks(board(task("a")), [], new Map(), NOW);
    expect(nothingOpen(input(), [], empty)).toBe(true);
    expect(nothingOpen(input({ runs: { installed: true, error: "Stopped." } }), [], empty)).toBe(false);
    expect(nothingOpen(input({ board: { installed: true, out: "?" } }), [], empty)).toBe(false);
    expect(nothingOpen(input({ board: { installed: true, hidden: true, out: board() } }), [], empty)).toBe(false);
    expect(nothingOpen(input({ requests: { ok: false, reason: "error", message: "No." } }), [], empty)).toBe(false);
    expect(nothingOpen(input(), [{ id: "waiting", icon: "agent", text: "1 agent run waiting for you", open: { app: "x" } }], empty)).toBe(false);
    expect(nothingOpen(input(), [], openTasks(board(task("a", d)), [], new Map(), NOW))).toBe(false);
    expect(nothingOpen(input(), [], openTasks(board(task("a", d)), [], new Map([moved("a", { is: "moving", asking: false } as Partial<Move>)]), NOW))).toBe(false);
  });
});
