// Blocks of time made for Board tasks: what each is for, what became of it, and that which task it was never leaves this device.
import { describe, expect, it } from "vitest";
import { boardTaskOf } from "../src/about";
import { toIcs } from "../src/ics";
import type { ScheduleEvent, Stored } from "../src/model";
import { taskBlock } from "../src/river";
import { listEvents } from "../src/agentEvents";
import {
  blockSaid, blocksOf, boardTasks, dueSaid, fitBlock, focusMinutes, freeable, noTimeSaid, setAside, shortSaid, slippedBlocks, slippedSaid, sortTasks, timesSaid, whenSaid, withoutTime,
  type PlanTask,
} from "../src/taskBlocks";

// Wednesday 7 February 2024.
const at = (d: number, h = 0, m = 0) => new Date(2024, 1, d, h, m).getTime();
const now = at(7, 12);
const me = { id: "u1", name: "Rico" };
const forTask = (task: string, title = "Write it") => ({ about: { app: "dev.mini.teamboard", task, title } });
const block = (o: Partial<ScheduleEvent> = {}): ScheduleEvent => ({ title: "Write it", kind: "build", start: at(8, 10), end: at(8, 11), host: me, attendees: [], ...forTask("t1"), ...o });
const mine = (id: string, o: Partial<ScheduleEvent> = {}): Stored => ({ id, value: block(o), private: true, readOnly: false });
const task = (id: string, o: Partial<PlanTask> = {}): PlanTask => ({ id, title: id, done: false, mine: true, ...o });
const COLUMNS = [{ id: "todo", name: "To do" }, { id: "done", name: "Done" }];

describe("the task on an event", () => {
  it("is what the event is for, when that is a Board task", () => {
    expect(boardTaskOf(block())).toBe("t1");
    expect(boardTaskOf(block({ about: { app: "dev.mini.notes", task: "n1", title: "A note" } }))).toBeNull();
    const shape = { about: { app: "dev.mini.canvas", task: "go=ab12:3&ws=ws1", title: "A shape" } };
    expect(boardTaskOf(block(shape))).toBeNull();
    expect(blocksOf([mine("c", shape), mine("e")], true, now).map((b) => b.of[0]?.task)).toEqual(["t1"]);
    const { about: _, ...plain } = block();
    expect(boardTaskOf(plain)).toBeNull();
  });

  it("is never in a calendar file, and not in what Chat reads", () => {
    const text = toIcs([{ id: "e1", value: block(forTask("task_secret9")) }], { now });
    expect(text).toContain("SUMMARY:Write it");
    expect(text).not.toContain("task_secret9");
    const read = listEvents([mine("e1", forTask("task_secret9"))], { from: "2024-02-08", to: "2024-02-08" }, now, { includePrivate: true, incomplete: false });
    expect(read.events).toHaveLength(1);
    expect(JSON.stringify(read)).not.toContain("task_secret9");
  });

  it("is on the blocks made here, as on the River's", () => {
    const at_ = { start: at(8, 10), end: at(8, 11) };
    expect(fitBlock({ of: [{ app: "dev.mini.teamboard", task: "t9", title: "  A " }], me, at: at_ })).toMatchObject({ title: "A", ...forTask("t9", "A"), attendees: [], kind: "build" });
    expect(fitBlock({ of: [{ app: "dev.mini.teamboard", task: "t9", title: "A" }], me, at: { start: at(8, 10), end: at(8, 10) } })).toBeNull();
    expect(boardTaskOf(taskBlock({ title: "A", open: { app: "dev.mini.teamboard", view: "main", params: { task: "t9" } } }, me, at(8), { from: 600, to: 660 }))).toBe("t9");
  });
});

describe("the Board's tasks", () => {
  const all = { board: { columns: COLUMNS }, tasks: [
    { id: "a", title: "One", columnId: "todo", due: "2024-02-08", assignee: "Asha" }, { id: "b", title: "Two", columnId: "done", assignee: "Rico" },
    { id: "c", title: "Three", columnId: "todo", due: null, assignee: "bot:u1/b1" }, { id: "", title: "x" }, { id: "d", title: " " }, null,
  ] };
  it("in a team are the person's own when the Board says so; the others are known, and not theirs", () => {
    const own = { board: { columns: COLUMNS }, tasks: [{ id: "b", title: "Two", columnId: "done" }] };
    expect(boardTasks(all, own)?.map((t) => [t.id, t.mine, t.done])).toEqual([["b", true, true], ["a", false, false], ["c", false, false]]);
  });
  it("on a board of the person's alone are theirs, but for a bot's", () => {
    expect(boardTasks(all, null)?.map((t) => [t.id, t.mine])).toEqual([["a", true], ["b", true], ["c", false]]);
    expect(boardTasks(all, null)?.[0]).toEqual({ id: "a", title: "One", column: "", done: false, mine: true, due: "2024-02-08" });
  });
  it("are unread when an answer is not one", () => {
    expect(boardTasks({}, null)).toBeNull();
    expect(boardTasks(all, { error: "no" })).toBeNull();
  });
});

describe("what became of a block", () => {
  const tasks = [task("t1"), task("t2", { done: true }), task("t3")];
  it("only blocks nobody else sees are looked at", () => {
    const shared: Stored = { id: "s", value: block(), private: false, readOnly: false };
    expect(blocksOf([shared, mine("m")], false, now).map((b) => b.id)).toEqual(["m"]);
    expect(blocksOf([shared, mine("m", { start: at(6, 10), end: at(6, 11) })], true, now).map((b) => b.id)).toEqual(["m", "s"]);
  });
  it("one that repeats is time for its task ahead, and is never slipped or freed by itself", () => {
    const daily = mine("r", { start: at(5, 9), end: at(5, 10), repeat: "daily" }), free = mine("f", { ...forTask("t2"), repeat: "weekly" });
    const blocks = blocksOf([daily, free], false, now);
    expect(setAside(blocks, "t1", now)[0]).toMatchObject({ repeating: true, value: { start: at(8, 9) } });
    expect(slippedBlocks(blocks, tasks, now)).toEqual([]);
    expect(freeable(blocks, tasks, now)).toEqual([]);
  });
  it("slipped: its time has passed, its task is open, and no more time is ahead", () => {
    const past = { start: at(6, 10), end: at(6, 11) };
    const ids = (s: Stored[]) => slippedBlocks(blocksOf(s, false, now), tasks, now).map((b) => b.id);
    expect(ids([mine("a", past)])).toEqual(["a"]);
    expect(ids([mine("a", { start: at(7, 11), end: now })])).toEqual(["a"]);
    expect(ids([mine("a", { start: at(7, 11, 30), end: at(7, 12, 30) })])).toEqual([]);
    expect(ids([mine("a", past), mine("b")])).toEqual([]);
    expect(ids([mine("a", { ...past, ...forTask("t2") })])).toEqual([]);
    // Not in the Board's answer: nothing is claimed about it.
    expect(ids([mine("a", { ...past, ...forTask("elsewhere") })])).toEqual([]);
    expect(ids([mine("a", { start: new Date(2024, 0, 2, 9).getTime(), end: new Date(2024, 0, 2, 10).getTime() })])).toEqual([]);
  });
  it("freed: still to come, and its task is done", () => {
    const s = [mine("a", forTask("t2")), mine("b"), mine("c", { ...forTask("t2"), start: at(6, 10), end: at(6, 11) })];
    expect(freeable(blocksOf(s, false, now), tasks, now).map((b) => b.id)).toEqual(["a"]);
  });
  it("is said in the grid in words", () => {
    expect(blockSaid(block({ start: at(6, 10), end: at(6, 11) }), tasks, now)).toEqual({ done: false, words: "Task not done" });
    expect(blockSaid(block(forTask("t2")), tasks, now)).toEqual({ done: true, words: "Task done" });
    expect(blockSaid(block(), tasks, now)).toBeNull();
    expect(blockSaid(block({ ...forTask("elsewhere"), end: at(6), start: at(5) }), tasks, now)).toBeNull();
  });
});

describe("the panel's lists", () => {
  const week = { start: at(5), end: at(12) };
  const tasks = [task("undated"), task("sunday", { due: "2024-02-11" }), task("monday", { due: "2024-02-12" }), task("overdue", { due: "2024-01-30" }), task("fri", { due: "2024-02-09" }), task("done", { due: "2024-02-09", done: true }), task("other", { due: "2024-02-09", mine: false })];
  it("start with what is due in the week shown or past its date", () => {
    const { first, others } = sortTasks(tasks, week, now);
    expect(first.map((t) => t.id)).toEqual(["overdue", "fri", "sunday"]);
    expect(others.map((t) => t.id)).toEqual(["monday", "undated"]);
  });
  it("count the ones of the week with no time ahead", () => {
    expect(withoutTime(tasks, [], week, now).map((t) => t.id)).toEqual(["overdue", "fri", "sunday"]);
    // What is only late is no news about the week.
    expect(withoutTime([task("overdue", { due: "2024-01-30" })], [], week, now)).toEqual([]);
    const blocks = blocksOf([mine("a", forTask("fri")), mine("b", { ...forTask("sunday"), start: at(6, 9), end: at(6, 10) })], false, now);
    expect(withoutTime(tasks, blocks, week, now).map((t) => t.id)).toEqual(["overdue", "sunday"]);
    expect(setAside(blocks, "fri", now)).toHaveLength(1);
  });
});

describe("words", () => {
  it("say when a task is due", () => {
    const due = (d?: string) => dueSaid(d ? { due: d } : {}, now);
    expect([due(), due("2024-02-07"), due("2024-02-08"), due("2024-02-10"), due("2024-02-14"), due("2024-02-06"), due("2024-02-05")])
      .toEqual(["No due date", "Due today", "Due tomorrow", "Due Sat", "Due Feb 14", "Was due yesterday", "Was due Feb 5"]);
  });
  it("say times with the weekday, and the date when it is further off", () => {
    expect(whenSaid({ start: at(8, 10), end: at(8, 11, 30) }, now, true)).toBe("Thu 10 – 11:30 AM");
    expect(whenSaid({ start: at(20, 10), end: at(20, 11) }, now, true)).toBe("Tue, Feb 20, 10 – 11 AM");
    expect(timesSaid([{ start: at(8, 10), end: at(8, 11) }, { start: at(9, 14), end: at(9, 15) }], now, true)).toBe("Thu 10 – 11 AM and Fri 2 – 3 PM");
  });
  it("count in the singular and the plural", () => {
    expect(noTimeSaid(1, true)).toBe("1 task due this week has no time set aside.");
    expect(noTimeSaid(4, false)).toBe("4 tasks due in the week shown have no time set aside.");
    expect(noTimeSaid(4, true, { earlier: true })).toBe("4 tasks due this week or earlier have no time set aside.");
    expect(noTimeSaid(2, false, { earlier: true, board: true })).toBe("2 Board tasks due by the end of the week shown have no time set aside.");
    expect(slippedSaid(1)).toContain("its task is");
    expect(slippedSaid(2)).toContain("their tasks are");
  });
  it("say what does not fit, and the nearest time", () => {
    const near = [{ start: at(12, 9), end: at(12, 10) }];
    expect(shortSaid({ due: "2024-02-09", only: null, near, now, hour12: true })).toBe("Does not fit before the end of Fri. The nearest time after is Mon 9 – 10 AM.");
    expect(shortSaid({ due: "2024-02-07", only: null, near: [], now, hour12: true })).toBe("Does not fit before the end of today, and nothing is open in the weeks after.");
    expect(shortSaid({ due: undefined, only: at(8), near, now, hour12: true })).toBe("No room on Thu. The nearest time after is Mon 9 – 10 AM.");
  });
  it("focus for what is left of a block, within what Focus takes", () => {
    expect(focusMinutes({ start: at(7, 11, 30), end: at(7, 12, 45) }, now)).toBe(45);
    expect(focusMinutes({ start: at(8, 9), end: at(8, 9, 10) }, now)).toBe(15);
    expect(focusMinutes({ start: at(8, 9), end: at(8, 17) }, now)).toBe(180);
  });
});
