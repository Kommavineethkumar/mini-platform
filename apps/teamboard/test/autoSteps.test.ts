import { describe, expect, it } from "vitest";
import type { Task } from "../src/core";
import { bodyProblem, claimId, dateDay, didWords, doingOf, dueNow, entryProblem, likeNow, missing, readRan, readSteps, readyMade, stale, starts, stepWords, type Facts, type Step, type StepBody } from "../src/autoStep";
import { stillSo } from "../src/useAutoSteps";

const today = "2026-12-10", ANA = { id: "ana", name: "Ana" };
const task = (id: string, o: Partial<Task> = {}): Task => ({ id, title: `Task ${id}`, order: 1, boardId: "b1", workspaceId: "w", projectId: null, column: "todo", notes: "", assignee: null, assigneeLabel: null, due: null, labels: [], fields: {}, createdBy: ANA, via: null, createdAt: 1, updatedAt: 1, commentCount: 0, ...o });
const facts = (tasks: Task[] = [], o: Partial<Facts> = {}): Facts => ({ columns: [{ id: "todo", name: "To do" }, { id: "doing", name: "Doing" }, { id: "done", name: "Done" }], people: [ANA, { id: "bo", name: "Bo" }].map((p) => ({ ...p, email: "", role: "member" as const })),
  defs: [{ id: "size", name: "Size", type: "select", options: [{ id: "s", label: "Small", color: "blue" }] }, { id: "ok", name: "Ready", type: "checkbox" }], tasks, today, doneColumn: "done", personal: false, ...o });
const body = (when: StepBody["when"], acts: StepBody["acts"] = [{ k: "due", days: 0 }], only?: StepBody["only"]): StepBody => ({ when, acts, ...(only ? { only } : {}) });
const step = (b: StepBody, o: Partial<Step> = {}): Step => ({ id: "step.abcd", t: "step", v: 1, on: true, since: 1, day: "2026-12-01", by: ANA, at: 1, ...b, ...o });

describe("what starts a step", () => {
  const f = facts();
  it("a change into it, not a task that is so already", () => {
    const done = body({ k: "moved", to: "done", name: "Done" });
    expect([starts(done, { task: task("a", { column: "done" }), was: task("a") }, f), starts(done, { task: task("a", { column: "done" }), was: task("a", { column: "done" }) }, f), starts(done, { task: task("a", { column: "done" }), was: null }, f)]).toEqual([true, false, true]);
    const label = body({ k: "label", label: "Urgent" });
    expect([starts(label, { task: task("a", { labels: ["urgent"] }), was: task("a") }, f), starts(label, { task: task("a", { labels: ["Urgent", "x"] }), was: task("a", { labels: ["Urgent"] }) }, f)]).toEqual([true, false]);
    const who = body({ k: "person", to: "user:bo", name: "Bo" }), any = body({ k: "person", to: "", name: "" }), given = { task: task("a", { assignee: "user:ana" }), was: task("a") };
    expect([starts(who, given, f), starts(any, given, f), starts(any, { task: task("a"), was: given.task }, f)]).toEqual([false, true, false]);
  });
  it("only for tasks that are like it says", () => {
    const b = body({ k: "added" }, undefined, { k: "nodate" });
    expect([starts(b, { task: task("a"), was: null }, f), starts(b, { task: task("a", { due: today }), was: null }, f)]).toEqual([true, false]);
    expect(starts(body({ k: "added" }, undefined, { k: "field", id: "ok", name: "Ready", value: "false", label: "No" }), { task: task("a"), was: null }, f)).toBe(true);
  });
  it("a date from the day the step was switched on, and never for finished work", () => {
    const late = step(body({ k: "over" })), tasks = [task("old", { due: "2026-11-20" }), task("new", { due: "2026-12-05" }), task("done", { due: "2026-12-05", column: "done" }), task("later", { due: "2026-12-20" })];
    expect(dueNow(late, facts(tasks)).map((x) => x.task.id)).toEqual(["new"]);
    expect(dueNow({ ...late, on: false }, facts(tasks))).toEqual([]);
    expect(likeNow(late, facts(tasks)).map((t) => t.id)).toEqual(["old", "new"]);
    expect([dateDay({ k: "soon", days: 2 }, task("a", { due: "2026-12-12" }), f), dateDay({ k: "soon", days: 2 }, task("a", { due: "2026-12-13" }), f)]).toEqual([today, null]);
    expect(starts(body({ k: "soon", days: 2 }), { task: task("a", { due: "2026-12-11" }), was: task("a") }, f)).toBe(true);
  });
});

describe("what a step does", () => {
  it("changes only what is not so yet, as one change", () => {
    const b = body({ k: "added" }, [{ k: "due", days: 3 }, { k: "label", label: "New" }, { k: "assign", to: "doer", name: "" }]);
    const d = doingOf(b, task("a", { labels: ["x"] }), facts(), ANA);
    expect(d).toEqual({ set: { due: "2026-12-13", labels: ["x", "New"], assignee: "user:ana" }, comments: [], not: [] });
    expect(didWords(d.set, task("a", { labels: ["x"] }), facts())).toEqual(["given to Ana", "due Dec 13", "label “New” added"]);
    expect(doingOf(b, task("a", { labels: ["new"], due: "2026-12-13", assignee: "user:ana" }), facts(), ANA).set).toEqual({});
  });
  it("tells a person with a mention, and whoever runs it without one", () => {
    const b = body({ k: "over" }, [{ k: "tell", to: "holder", name: "", text: "" }]);
    expect(doingOf(b, task("a", { assignee: "user:bo" }), facts(), ANA).comments).toEqual([{ text: "@{bo} This task is past its date.", did: "told Bo" }]);
    expect(doingOf(b, task("a", { assignee: "user:ana" }), facts(), ANA).comments).toMatchObject([{ self: true, text: "This task is past its date." }]);
    expect(doingOf(b, task("a"), facts(), ANA)).toMatchObject({ comments: [], not: ["No person has it, so nobody was told."] });
  });
  it("does nothing once something it names is gone", () => {
    const b = body({ k: "added" }, [{ k: "due", days: 1 }, { k: "move", to: "gone", name: "Ship" }]);
    expect(missing(b, facts())).toEqual(["The column “Ship” is not on this board any more"]);
    expect(doingOf(b, task("a"), facts(), ANA)).toEqual({ set: {}, comments: [], not: ["The column “Ship” is not on this board any more."] });
  });
  it("puts back only what is still as it left it", () => {
    const set = { due: "2026-12-13", labels: ["New"] }, back = { due: null, labels: [] };
    expect(stillSo(task("a", { due: "2026-12-13", labels: ["New"] }), set, back)).toEqual({ due: null, labels: [] });
    expect(stillSo(task("a", { due: "2026-12-14", labels: ["New"] }), set, back)).toEqual({ labels: [] });
    expect(stillSo(task("a", { due: "2026-12-14" }), set, back)).toBeNull();
  });
});

it("reads as a sentence, and says what is wrong with one that says nothing", () => {
  expect(stepWords(body({ k: "moved", to: "doing", name: "Doing" }, [{ k: "assign", to: "doer", name: "" }, { k: "due", days: 1 }], { k: "person", to: "", name: "" }))).toBe("When a task comes to Doing, and nobody has it, give it to whoever did that and make it due 1 day later.");
  expect([bodyProblem(body({ k: "added" }, [])), bodyProblem(body({ k: "label", label: " " })), bodyProblem(body({ k: "moved", to: "done", name: "Done" }, [{ k: "move", to: "done", name: "Done" }])), bodyProblem(body({ k: "added" }, [{ k: "due", days: 1 }, { k: "due", days: 2 }])), bodyProblem(body({ k: "over" }))])
    .toEqual(["Choose something for it to do.", "Name the label that starts it.", "A task that comes to Done is there already. Choose another column.", "It does the same thing twice. Take one of them away.", null]);
});

it("offers ready-made ones that this board can do, and nothing about people on a personal one", () => {
  for (const personal of [true, false]) {
    const f = facts([], { personal, people: personal ? [] : facts().people }), all = readyMade(f);
    expect(all.length).toBeGreaterThan(3);
    for (const r of all) { expect(missing(r.body, f)).toEqual([]); expect(bodyProblem(r.body)).toBeNull(); }
    if (personal) expect(all.some((r) => r.body.when.k === "person" || r.body.acts.some((a) => a.k === "assign" || a.k === "tell"))).toBe(false);
  }
});

it("keeps out what is not an entry, and drops what is old", () => {
  const s = step(body({ k: "added" })), { id, ...value } = s, ran = (n: number) => ({ id: `ran.${n}`, value: { t: "ran", v: 1, step: id, says: "", task: "a", title: "A", did: [], why: "", end: "not", set: {}, back: {}, by: ANA, at: n } });
  expect([entryProblem(id, value), entryProblem("step.X", value), entryProblem(id, { ...value, acts: [] }), entryProblem(id, { ...value, acts: [{ k: "run", code: "x" }] })].map((p) => p === null)).toEqual([true, false, false, false]);
  const claim = (day: string) => ({ id: claimId(id, "a", day), value: { t: "claim", v: 1, day, at: 1 } });
  const rows = [{ id, value }, claim("2026-01-01"), claim("2026-01-02"), claim("2026-12-09"), ...Array.from({ length: 62 }, (_, n) => ran(n))];
  expect([readSteps(rows).length, readRan(rows)[0]?.id]).toEqual([1, "ran.61"]);
  expect(stale(rows, today, [{ id: "a", due: "2026-01-02" }])).toEqual(["ran.1", "ran.0", "claim.abcd.a.2026-01-01"]);
});
