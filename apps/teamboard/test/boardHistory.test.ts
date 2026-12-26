import { expect, it } from "vitest";
import { changedAt, columnAt, GONE_MS, look, MOVES_MAX, parseHistory, SLIP_MS, TASKS_MAX, type BoardHistory } from "../src/boardHistory";
import type { Column, Task } from "../src/core";

const MIN = 60_000, HOUR = 60 * MIN, T0 = 1_790_000_000_000;
const columns: Column[] = [{ id: "todo", name: "To do" }, { id: "doing", name: "Doing" }, { id: "done", name: "Done" }];
const task = (id: string, column: string, o: Partial<Task> = {}): Task => ({ id, column, title: id, createdAt: T0 - HOUR, updatedAt: T0 - HOUR, labels: [], fields: {}, order: 0, due: null, ...o }) as Task;
const see = (was: BoardHistory | null, tasks: Task[], at: number, cols = columns) => look(was, "b", tasks, cols, at);
const moves = (h: BoardHistory, id = "a") => h.tasks[id]?.m;

it("does not say when anything happened that was before the record began", () => {
  const h = see(null, [task("a", "doing"), task("b", "done")], T0);
  expect(h).toMatchObject({ v: 1, board: "b", from: T0, seen: T0 });
  expect([moves(h), moves(h, "b")]).toEqual([[["doing", 0]], [["done", 0]]]);
});

it("writes a move down at the time of the change, never before the last look or after this one", () => {
  const h = see(null, [task("a", "todo")], T0);
  expect(moves(see(h, [task("a", "doing", { updatedAt: T0 + HOUR })], T0 + 2 * HOUR))).toEqual([["todo", 0], ["doing", T0 + HOUR]]);
  expect(moves(see(h, [task("a", "doing", { updatedAt: T0 - 5 * HOUR })], T0 + HOUR))?.[1]).toEqual(["doing", T0]);
  expect(moves(see(h, [task("a", "doing", { updatedAt: T0 + 9 * HOUR })], T0 + HOUR))?.[1]).toEqual(["doing", T0 + HOUR]);
});

it("is the same record when nothing moved, so that nothing is written", () => {
  const tasks = [task("a", "todo")], h = see(null, tasks, T0);
  expect(see(h, [task("a", "todo", { title: "New name", updatedAt: T0 + MIN })], T0 + HOUR)).toBe(h);
});

it("counts a new task from when it was made, and says so when nobody saw where it was until its last change", () => {
  const h = see(null, [], T0), made = T0 + HOUR;
  expect(moves(see(h, [task("a", "todo", { createdAt: made, updatedAt: made })], made + MIN))).toEqual([["todo", made]]);
  expect(moves(see(h, [task("a", "done", { createdAt: made, updatedAt: made + 3 * HOUR })], made + 5 * HOUR))).toEqual([["", made], ["done", made + 3 * HOUR]]);
});

it("forgets a move that was taken back at once, and keeps one that was taken back later", () => {
  const h = see(null, [task("a", "todo")], T0), out = see(h, [task("a", "done", { updatedAt: T0 + HOUR })], T0 + HOUR);
  expect(moves(see(out, [task("a", "todo", { updatedAt: T0 + HOUR + SLIP_MS })], T0 + HOUR + SLIP_MS))).toEqual([["todo", 0]]);
  expect(moves(see(out, [task("a", "todo", { updatedAt: T0 + 2 * HOUR })], T0 + 2 * HOUR))).toHaveLength(3);
});

it("takes a column that was replaced for the same place", () => {
  const h = see(null, [task("a", "todo")], T0);
  expect(moves(see(h, [task("a", "new", { updatedAt: T0 + HOUR })], T0 + HOUR, [{ id: "new", name: "New" }, { id: "done", name: "Done" }]))).toEqual([["new", 0]]);
});

it("keeps a deleted task for a while, in case it comes back", () => {
  const h = see(null, [task("a", "todo")], T0), gone = see(h, [], T0 + HOUR);
  expect(gone.tasks.a).toEqual({ m: [["todo", 0]], g: T0 + HOUR });
  expect(see(gone, [task("a", "todo")], T0 + 2 * HOUR).tasks.a).toEqual({ m: [["todo", 0]] });
  expect(see(gone, [], T0 + 2 * HOUR)).toBe(gone);
  expect(see(gone, [], T0 + 2 * HOUR + GONE_MS).tasks).toEqual({});
});

it("begins again for another board, and stays within its size", () => {
  const h = see(null, [task("a", "todo")], T0);
  expect(look(h, "other", [], columns, T0 + HOUR)).toMatchObject({ board: "other", from: T0 + HOUR, tasks: {} });
  expect(Object.keys(see(null, Array.from({ length: TASKS_MAX + 50 }, (_, i) => task(`t${i}`, "todo", { updatedAt: i })), T0).tasks)).toHaveLength(TASKS_MAX);
  let long = h;
  for (let i = 1; i <= 60; i++) long = see(long, [task("a", i % 2 ? "doing" : "todo", { updatedAt: T0 + i * HOUR })], T0 + i * HOUR);
  expect(moves(long)).toHaveLength(MOVES_MAX);
  expect([moves(long)?.[0], moves(long)?.at(-1)]).toEqual([["todo", 0], ["todo", T0 + 60 * HOUR]]);
});

it("reads back what it wrote, and nothing else", () => {
  const h = see(null, [task("a", "todo")], T0);
  expect(parseHistory(JSON.parse(JSON.stringify(h)))).toEqual(h);
  for (const bad of [null, 1, {}, { ...h, v: 2 }, { ...h, from: "x" }, { ...h, tasks: [] }, { ...h, tasks: { a: { m: [] } } }, { ...h, tasks: { a: { m: [["todo", -1]] } } }, { ...h, tasks: { a: null } }]) expect(parseHistory(bad)).toBeNull();
});

it("knows where a task was, and takes a change that was undone for none", () => {
  const t = task("a", "done", { createdAt: T0 }), log = { m: [["todo", T0], ["doing", T0 + HOUR]] as const };
  expect([T0 - 1, T0, T0 + HOUR - 1, T0 + HOUR].map((at) => columnAt(t, log, at))).toEqual([null, "todo", "todo", "doing"]);
  expect(columnAt(t, undefined, T0)).toBe("");
  expect([changedAt({ updatedAt: 9, asOf: { at: 9, was: 4 } }), changedAt({ updatedAt: 12, asOf: { at: 9, was: 4 } })]).toEqual([4, 12]);
});
