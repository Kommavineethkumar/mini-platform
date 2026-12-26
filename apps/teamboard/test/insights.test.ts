import { expect, it } from "vitest";
import { axisOf, bucketsOf, insightsCsv, insightsOf, insightsText, leftOutWords, lengthWords, pileTasks, summaryOf, basisOf, type InsightsInput, type RangeId } from "../src/insights";
import type { BoardHistory, Move } from "../src/boardHistory";
import type { Column, Task } from "../src/core";
import { BY_LABEL, BY_PERSON } from "../src/rows";

const HOUR = 3_600_000, DAY = 24 * HOUR;
// A Wednesday, at noon here.
const NOW = new Date(2026, 11, 23, 12).getTime(), TODAY = "2026-12-23", ago = (days: number) => NOW - days * DAY;
const columns: Column[] = [{ id: "todo", name: "To do" }, { id: "doing", name: "Doing" }, { id: "review", name: "Review" }, { id: "done", name: "Done" }];
const task = (id: string, column: string, o: Partial<Task> = {}): Task => ({ id, column, title: `Task ${id}`, createdAt: ago(20), updatedAt: ago(1), assignee: null, assigneeLabel: null, labels: [], fields: {}, order: 0, due: null, ...o }) as Task;
const record = (tasks: Record<string, Move[]>, from = ago(40)): BoardHistory => ({ v: 1, board: "b", from, seen: NOW, tasks: Object.fromEntries(Object.entries(tasks).map(([id, m]) => [id, { m }])) });
const read = (tasks: Task[], history: BoardHistory | null, o: Partial<InsightsInput> = {}) => {
  const facts = { columns, doneColumn: "done", waiting: new Set(["todo"]), history, now: NOW };
  const people = [{ id: "me", name: "Me" }, { id: "asha", name: "Asha" }].map((p) => ({ ...p, email: "", role: "member" }));
  return { board: facts, ...insightsOf({ tasks, range: "2w", tookFrom: "start", by: undefined, facts, rows: { people, milestones: [], today: TODAY, meId: "me", doneColumn: "done", tasks } as never, today: TODAY, ...o }) };
};

it("cuts a range into days, weeks or months that follow each other up to today", () => {
  for (const [id, n] of [["2w", 14], ["6w", 6], ["3m", 13], ["1y", 12]] as [RangeId, number][]) {
    const all = bucketsOf(id, TODAY);
    expect([all.length, all.at(-1)?.to]).toEqual([n, TODAY]);
    for (const [i, b] of all.entries()) if (i) expect(new Date(`${b.from}T00:00Z`).getTime() - new Date(`${all[i - 1]?.to}T00:00Z`).getTime()).toBe(DAY);
  }
  expect(bucketsOf("6w", TODAY).at(-1)?.from).toBe("2026-12-21");
  expect(bucketsOf("1y", TODAY)[0]?.from).toBe("2026-01-01");
});

it("counts a finish on the day it was seen, and tells it from one that is only known by its last change", () => {
  const { all } = read([task("seen", "done", { updatedAt: ago(1) }), task("old", "done", { updatedAt: ago(3) }), task("open", "doing")], record({ seen: [["doing", 0], ["done", ago(5)]], old: [["done", 0]], open: [["doing", 0]] }));
  const on = (day: string) => all.flow.buckets.find((b) => b.from === day);
  expect(on("2026-12-18")?.finished.map((f) => f.task.id)).toEqual(["seen"]);
  expect(on("2026-12-20")?.about.map((f) => f.task.id)).toEqual(["old"]);
  expect([all.flow.finished.length, all.flow.about.length, all.open]).toEqual([1, 1, 1]);
  expect(summaryOf(all).first).toBe("About 2 tasks were finished in the last 2 weeks, and nothing new was added.");
  expect(basisOf(all)).toContain("A task finished before that counts on the day it last changed.");
});

it("says how many were finished in the time before only when the record reaches back that far", () => {
  const tasks = [task("a", "done")], moves = { a: [["todo", 0], ["done", ago(20)]] as Move[] };
  expect(read(tasks, record(moves, ago(40))).all.flow.finishedBefore).toBe(1);
  expect(read(tasks, record(moves, ago(25))).all.flow.finishedBefore).toBeNull();
  expect(read(tasks, null).all.flow.finishedBefore).toBeNull();
});

it("measures from the first move out of waiting to done, and leaves out what it cannot know", () => {
  const { all } = read(["a", "b", "c", "d"].map((id) => task(id, "done")), record({
    a: [["todo", 0], ["doing", ago(6)], ["todo", ago(5)], ["review", ago(4)], ["done", ago(2)]],
    b: [["doing", 0], ["done", ago(2)]], c: [["todo", 0], ["done", ago(2)]], d: [["", ago(9)], ["done", ago(2)]],
  }));
  expect(all.took.all.map((t) => [t.fact.task.id, t.ms / DAY])).toEqual([["a", 4]]);
  expect([all.took.unknown.map((f) => f.task.id), all.took.straight.map((f) => f.task.id)]).toEqual([["b", "d"], ["c"]]);
  expect(leftOutWords(all)).toBe("2 tasks left out: when they were started is not known. 1 task left out: it went straight to done.");
});

it("from when a task was added, one finished before the record took at most that long", () => {
  const { all } = read([task("a", "done", { createdAt: ago(12), updatedAt: ago(2) }), task("b", "done", { createdAt: ago(3) })], record({ a: [["done", 0]], b: [["todo", ago(3)], ["done", ago(1)]] }), { tookFrom: "added" });
  expect(all.took.all.map((t) => [t.fact.task.id, t.ms / DAY, t.atMost])).toEqual([["b", 2, false], ["a", 10, true]]);
  expect([all.took.half, all.took.most, all.took.atMost]).toEqual([2 * DAY, null, 1]);
  expect(all.took.steps.map((s) => s.took.length)).toEqual([0, 1, 0, 1, 0, 0, 0]);
});

it("draws how work builds up only from the day the record began, and ends on what the board shows now", () => {
  const tasks = [task("a", "review"), task("b", "todo", { createdAt: ago(1) }), task("c", "done")], history = record({ a: [["todo", 0], ["doing", ago(2)], ["review", ago(1)]], b: [["todo", ago(1)]], c: [["doing", 0], ["done", ago(1)]] }, ago(3));
  const { all, facts, board } = read(tasks, history), { pile } = all;
  expect([pile.since, pile.days.map((d) => d.day)]).toEqual(["2026-12-20", ["2026-12-20", "2026-12-21", "2026-12-22", "2026-12-23"]]);
  expect(pile.columns.map((c) => c.name)).toEqual(["To do", "Doing", "Review"]);
  expect(pile.days.map((d) => d.counts)).toEqual([[1, 1, 0], [0, 2, 0], [1, 0, 1], [1, 0, 1]]);
  expect(pileTasks(facts, board, pile, pile.days[1] as never)[1]?.tasks.map((t) => t.id)).toEqual(["a", "c"]);
  // The numbers and the tasks behind them are the same, on every day.
  for (const d of pile.days) expect(pileTasks(facts, board, pile, d).map((g) => g.tasks.length)).toEqual(d.counts);
  expect(read(tasks, null).all.pile.days.map((d) => [d.day, d.counts])).toEqual([[TODAY, [1, 0, 1]]]);
});

it("shows work nobody saw in a column as just that", () => {
  const { all } = read([task("a", "doing", { createdAt: ago(3) })], record({ a: [["", ago(3)], ["doing", ago(1)]] }, ago(4)));
  expect(all.pile.columns.at(-1)).toEqual({ id: "", name: "Not seen where" });
  expect(all.pile.days.map((d) => d.counts.at(-1))).toEqual([0, 1, 1, 0, 0]);
});

it("counts a task with two labels for both, and leaves out who has nothing", () => {
  const tasks = [task("a", "doing", { labels: ["Bug", "Web"], assignee: "user:asha", assigneeLabel: "Asha" } as Partial<Task>), task("b", "done", { labels: ["web"] })], h = record({ a: [["doing", 0]], b: [["todo", 0], ["done", ago(1)]] });
  const by = (id: string, name: string) => read(tasks, h, { by: { id, name } }).all.shares.map((s) => [s.lane.label, s.open.length, s.finished.length]);
  expect(by(BY_LABEL, "Label")).toEqual([["Web", 1, 1], ["Bug", 1, 0]]);
  expect(by(BY_PERSON, "Person")).toEqual([["Asha", 1, 0], ["Unassigned", 0, 1]]);
});

it("says how things stand in one sentence", () => {
  const h = record({ a: [["todo", ago(3)]], b: [["todo", ago(2)]], c: [["todo", ago(4)], ["done", ago(1)]] });
  const all = read([task("a", "todo", { createdAt: ago(3) }), task("b", "todo", { createdAt: ago(2), due: "2026-12-20" }), task("c", "done", { createdAt: ago(4) })], h).all;
  expect(summaryOf(all)).toEqual({ first: "1 task was finished and 3 added in the last 2 weeks, so open work is growing.", more: "Most open work is in To do, 2 of 2 tasks. 1 task is past the due date." });
  expect(summaryOf(read([task("a", "todo", { createdAt: ago(100) })], h).all).first).toBe("Nothing was added or finished in the last 2 weeks, and 1 task is open.");
});

it("copies as text and saves every number", () => {
  const { all } = read([task("a", "doing", { title: "=Sum, one" }), task("b", "done", { createdAt: ago(3) })], record({ a: [["doing", 0]], b: [["todo", ago(3)], ["doing", ago(2)], ["done", ago(1)]] }, ago(4)), { by: { id: BY_PERSON, name: "Person" } });
  const text = insightsText(all, "Launch", "2 of 9 tasks");
  expect(text.split("\n")[0]).toBe("Launch, the last 2 weeks (2 of 9 tasks)");
  for (const line of ["• Doing: 1", "• Half of them: 1 day or less", "• =Sum, one: 20 days", "• Unassigned: 1 open, 1 finished"]) expect(text).toContain(line);
  const rows = insightsCsv(all).trim().split(/\r?\n/);
  expect(rows[0]).toContain("Chart,What,From,To,Measure,Number");
  expect(rows).toHaveLength(1 + 14 * 3 + 5 * 3 + 7 + 1 + 2);
  expect(rows.some((r) => /,=Sum|^=|"=Sum/.test(r))).toBe(false);
});

it("puts a length and an axis in round words and numbers", () => {
  expect([10_000, 40 * 60_000, 5 * HOUR, DAY, 12 * DAY, 100 * DAY, 800 * DAY].map(lengthWords)).toEqual(["1 minute", "40 minutes", "5 hours", "1 day", "12 days", "3 months", "2 years"]);
  expect([1, 3, 7, 11, 28, 410].map((n) => axisOf(n).lines)).toEqual([[1], [1, 2, 3], [2, 4, 6, 8], [5, 10, 15], [10, 20, 30], [200, 400, 600]]);
});
