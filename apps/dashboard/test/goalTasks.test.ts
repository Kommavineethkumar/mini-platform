// Goals that count themselves from Board: the rule, what Board's answer comes to, what is kept, and the words.
import { describe, expect, it } from "vitest";
import {
  LISTED, TASKS_READ, countOf, counted, joined, keptCounts, labelsOf, listsOf, lookWords, readBoard, ruleKey, ruleOf, sameRule, taskWords, type BoardRead, type Look, type TaskRule,
} from "../src/core/goalTasks";
import { changedGoal, foldsAway, goalId, goalsNow, goalsProblem, newGoal, newStep, noRoomFor, rulesOf, sameGoal, stepId, type Goal, type GoalFields } from "../src/core/goals";

const NOW = new Date(2026, 0, 14, 10, 30).getTime(), HOUR = 3_600_000, DAY = 24 * HOUR;
type T = { id: string; col?: string; labels?: string[]; who?: unknown; due?: unknown; at?: number; title?: unknown };
const COLS = [{ id: "todo", name: "To do" }, { id: "doing", name: "Doing" }, { id: "done", name: "Done" }];
const answer = (tasks: T[], o: Record<string, unknown> = {}) => ({
  board: { workspace: "Studio", project: null, columns: COLS, ...o },
  tasks: tasks.map((t) => ({ id: t.id, title: t.title ?? `Task ${t.id}`, notes: "private", columnId: t.col ?? "todo", assignee: t.who ?? null, due: t.due ?? null, labels: t.labels ?? [], updatedAt: t.at ?? NOW - HOUR })),
});
const read = (tasks: T[], o?: Record<string, unknown>): BoardRead => { const b = readBoard(answer(tasks, o)); if (!b) throw new Error("no board"); return b; };
const goal = (f: GoalFields, by = "asha", at = NOW - DAY): Goal => goalsNow([{ id: goalId("a"), value: newGoal(f, "Asha", at), seq: 1, by, at }])[0];
const look = (tasks: T[], r: TaskRule = {}, o: { old?: boolean; part?: Partial<BoardRead> } = {}): Look => ({ state: "count", count: countOf({ ...read(tasks), ...o.part }, r, NOW), old: o.old ?? false, name: "Studio" });

describe("the rule", () => {
  it("keeps a project's id and a label, and nothing that is not one", () => {
    expect(ruleOf({})).toEqual({});
    expect(ruleOf({ project: "prj_1", label: "Launch", title: "Secret plan", count: 7 })).toEqual({ project: "prj_1", label: "Launch" });
    for (const bad of [null, 3, "x", [], { project: "" }, { project: "a/b" }, { project: 4 }, { label: "" }, { label: 4 }, { label: " Launch" }, { label: "x".repeat(25) }, { label: "a\u202eb" }]) expect(ruleOf(bad)).toBeNull();
  });
  it("is the same whatever the capitals of the label", () => {
    expect(sameRule({ label: "Launch" }, { label: "launch" })).toBe(true);
    expect(sameRule({ project: "p", label: "Launch" }, { label: "Launch" })).toBe(false);
    expect([sameRule(undefined, undefined), sameRule(undefined, {}), sameRule({}, {})]).toEqual([true, false, true]);
    expect(ruleKey({ project: "p" })).not.toBe(ruleKey({ label: "p" }));
  });
  it("is read from the entries of the goals that are there", () => {
    const at = (id: string, value: unknown) => ({ id, value, seq: 1, by: "asha", at: NOW }), v = newGoal({ title: "Ship it", tasks: { label: "Launch" } }, "Asha", NOW);
    expect(rulesOf([at(goalId("a"), v), at(goalId("b"), { ...v, gone: true }), at(goalId("c"), newGoal({ title: "By hand" }, "Asha", NOW)), at(goalId("d"), { ...v, tasks: 7 }), at(stepId("a", "s"), newStep(1000, "Asha"))])).toEqual([{ label: "Launch" }]);
  });
  it("goes into the shared entry alone, and a bad one keeps the entry out", () => {
    const v = newGoal({ title: "Ship it", tasks: { project: "prj_1", label: "Launch" }, day: "2026-01-31" }, "Asha", NOW);
    expect(v).toEqual({ title: "Ship it", name: "Asha", born: NOW, start: 0, day: "2026-01-31", tasks: { project: "prj_1", label: "Launch" } });
    expect(goalsProblem(goalId("a"), v)).toBeNull();
    expect(goalsProblem(goalId("a"), { ...v, tasks: { project: "../x" } })).toBe("no rule");
    expect(goalsProblem(goalId("a"), { ...v, tasks: true })).toBe("no rule");
  });
});

describe("from hand to tasks and back", () => {
  it("keeps the number, what is counted, and every step", () => {
    const first = newGoal({ title: "Interviews", target: 20_000, unit: "customers", at: 4000 }, "Asha", NOW);
    const tasks = changedGoal(first, { title: "Interviews", target: 20_000, unit: "customers", tasks: { label: "Interview" } }, "Ben");
    expect(tasks).toMatchObject({ target: 20_000, unit: "customers", start: 4000, tasks: { label: "Interview" }, did: "changed" });
    const back = changedGoal(tasks, { title: "Interviews", target: 20_000, unit: "customers" }, "Ben");
    expect(back.tasks).toBeUndefined();
    const [g] = goalsNow([{ id: goalId("a"), value: back, seq: 5, by: "ben", at: NOW }, { id: stepId("a", "s1"), value: newStep(3000, "Ben"), seq: 2, by: "ben", at: NOW - HOUR }]);
    expect([g.total, g.target, g.unit]).toEqual([7000, 20_000, "customers"]);
  });
  it("is a change, also when only the tasks are others", () => {
    const g = goal({ title: "Ship it", tasks: { label: "Launch" } });
    expect(sameGoal(g, { title: "Ship it", tasks: { label: "launch" } })).toBe(true);
    expect(sameGoal(g, { title: "Ship it" })).toBe(false);
    expect(sameGoal(g, { title: "Ship it", tasks: {} })).toBe(false);
  });
});

describe("Board's answer", () => {
  it("knows done by the board's own done column, else by the last one", () => {
    expect(read([{ id: "1", col: "doing" }, { id: "2", col: "done" }]).tasks.map((t) => t.done)).toEqual([false, true]);
    const b = read([{ id: "1", col: "doing" }, { id: "2", col: "done" }], { doneColumn: "doing" });
    expect([b.tasks.map((t) => t.done), b.doneName]).toEqual([[true, false], "Doing"]);
  });
  it("is dropped when it is no board, and so is what is no task", () => {
    for (const bad of [null, "x", {}, { tasks: [] }, { board: {}, tasks: [] }, { board: { columns: [] }, tasks: [] }, { board: { columns: COLS } }]) expect(readBoard(bad)).toBeNull();
    const b = readBoard({ board: { columns: COLS }, tasks: [null, 3, { id: 4 }, { id: "ok", labels: "Launch", updatedAt: "x", due: "soon" }] });
    expect(b?.tasks).toEqual([{ id: "ok", title: "A task without a title", who: "", due: "", done: false, labels: [], changed: 0 }]);
  });
  it("says who has a task by name, never by address", () => {
    expect(read([{ id: "1", who: "Ben" }, { id: "2", who: "agent:Scout" }, { id: "3", who: "bot:usr_1/bot_2" }, { id: "4" }]).tasks.map((t) => t.who)).toEqual(["Ben", "Scout", "A bot", ""]);
  });
  it("counts by label whatever its capitals, and lists each label once", () => {
    const b = read([{ id: "1", labels: ["Launch", "web"] }, { id: "2", labels: ["launch"], col: "done" }, { id: "3", labels: ["Web"] }]);
    expect(countOf(b, { label: "LAUNCH" }, NOW)).toMatchObject({ done: 1, open: 1 });
    expect(countOf(b, {}, NOW)).toMatchObject({ done: 1, open: 2 });
    expect(countOf(b, { label: "Gone" }, NOW)).toMatchObject({ done: 0, open: 0 });
    expect(labelsOf(b)).toEqual(["Launch", "web"]);
  });
  it("puts what is left by its day, and what changed in the done column this week by when", () => {
    const l = listsOf(read([{ id: "a" }, { id: "b", due: "2026-02-01" }, { id: "c", due: "2026-01-20" }, { id: "d", col: "done", at: NOW - 2 * DAY }, { id: "e", col: "done", at: NOW - HOUR }, { id: "f", col: "done", at: NOW - 8 * DAY }]), {}, NOW);
    expect([l.left.map((t) => t.id), l.week.map((t) => t.id)]).toEqual([["c", "b", "a"], ["e", "d"]]);
    expect(LISTED).toBe(5);
  });
  it("knows that there are more tasks than one read returns", () => {
    const many = Array.from({ length: TASKS_READ }, (_, i) => ({ id: `t${i}` }));
    expect(read(many)).toMatchObject({ moreOpen: true, moreDone: true });
    expect(readBoard(answer(many), "todo")).toMatchObject({ moreOpen: true, moreDone: false });
    expect(readBoard(answer(many.map((t) => ({ ...t, col: "done" }))), "done")).toMatchObject({ moreOpen: false, moreDone: true });
    expect(read(many.slice(1))).toMatchObject({ moreOpen: false, moreDone: false });
  });
  it("joins the columns, and a task that moved in between counts once, where it went", () => {
    const first = read(Array.from({ length: TASKS_READ }, (_, i) => ({ id: `t${i}` })));
    const all = joined(first, [read([{ id: "x", at: NOW - 5 }, { id: "y" }]), read([{ id: "x", col: "done", at: NOW }])]);
    expect([all.moreOpen, all.moreDone, countOf(all, {}, NOW)]).toMatchObject([false, false, { done: 1, open: 1 }]);
  });
});

describe("what a goal comes to", () => {
  const g = goal({ title: "Ship it", tasks: {}, target: 20_000, unit: "customers", at: 4000 });
  it("done of all, with its share, and the number moved by hand put aside", () => {
    const c = counted(g, look([{ id: "1", col: "done" }, { id: "2" }, { id: "3" }, { id: "4" }]));
    expect(c).toMatchObject({ total: 1000, target: 4000, unit: "tasks", share: 0.25, reached: false, hand: { total: 4000, target: 20_000, unit: "customers" } });
    expect(counted(goal({ title: "By hand" }), look([])).look).toBeUndefined();
  });
  it("is reached when nothing is left, folds away after the day the last one changed, and is on its way again when one reopens", () => {
    const done = [{ id: "1", col: "done", at: NOW - 3 * DAY }, { id: "2", col: "done", at: NOW - HOUR }], c = counted(g, look(done));
    expect([c.reached, foldsAway(c, NOW), foldsAway(c, NOW + DAY)]).toEqual([true, false, true]);
    const again = counted(g, look([done[0], { id: "2", at: NOW }]));
    expect([again.reached, foldsAway(again, NOW + DAY)]).toEqual([false, false]);
  });
  it("is never reached without tasks, without a number, or while more are open than were read", () => {
    expect(counted(g, look([])).reached).toBe(false);
    for (const state of ["reading", "closed", "none", "failed"] as const) expect(counted(g, { state })).toMatchObject({ reached: false, total: 0, share: 0 });
    expect(counted(g, look([{ id: "1", col: "done" }], {}, { part: { moreOpen: true } })).reached).toBe(false);
    expect(counted(g, look([{ id: "1", col: "done" }], {}, { part: { moreDone: true } })).reached).toBe(true);
  });
  it("takes a place among the goals on the way like any other", () => {
    const open = Array.from({ length: 5 }, () => counted(g, look([{ id: "1" }])));
    expect(noRoomFor(open, 5)).toMatch(/^The team has 5 goals on the way/);
    expect(noRoomFor([...open.slice(1), counted(g, look([{ id: "1", col: "done" }]))], 5)).toBeNull();
  });
});

describe("words", () => {
  it("say done of all, and never a 0 for what is not known", () => {
    const w = (tasks: T[], part?: Partial<BoardRead>) => taskWords(look(tasks, {}, part ? { part } : {}), "en");
    expect(w([{ id: "1", col: "done" }, { id: "2" }])).toBe("1 of 2 tasks");
    expect(w([{ id: "1" }])).toBe("0 of 1 task");
    expect(w([])).toBe("No tasks yet");
    expect(w([{ id: "1", col: "done" }, { id: "2" }], { moreOpen: true })).toBe("1 of more than 2 tasks");
    expect(w([{ id: "1", col: "done" }, { id: "2" }], { moreDone: true })).toBe("At least 1 of more than 2 tasks");
    expect(["reading", "closed", "none", "failed"].map((state) => taskWords({ state } as Look))).toEqual(["Counting…", "No number to show", "No number to show", "No number to show"]);
  });
  it("name the label and the board only with a number that was just read", () => {
    const r = { project: "prj_1", label: "Launch" };
    expect(lookWords(r, look([], r), NOW)).toBe("Tasks with the label “Launch” in Studio");
    expect(lookWords(r, look([], r, { old: true }), NOW + HOUR)).toMatch(/^As last read today at /);
    for (const state of ["reading", "closed", "none", "failed"] as const) expect(lookWords(r, { state }, NOW)).not.toMatch(/Launch|prj_1|Studio|\d/);
  });
});

it("the counts kept on this device are for one team and one person, and only what is surely a count", () => {
  const c = { done: 1, open: 2, moreDone: false, moreOpen: false, moved: 5, at: 9 }, kept = { v: 1, scope: "w", me: "ben", counts: { "|": c, "p|x": { ...c, done: -1 }, "q|": { ...c, at: 0 }, "r|": "7" } };
  expect(keptCounts(kept, "w", "ben")).toEqual({ "|": c });
  for (const [v, scope, me] of [[kept, "other", "ben"], [kept, "w", "asha"], [{ ...kept, v: 2 }, "w", "ben"], [null, "w", "ben"], [{ ...kept, counts: [] }, "w", "ben"]] as const) expect(keptCounts(v, scope, me)).toEqual({});
});
