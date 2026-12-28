// How a next step's task stands on the Board, in words and in each place that lists steps (stepStands.ts, cameOfIt.ts).
import { describe, expect, it } from "vitest";
import { readLeft, stepDone, stepDue, stepId, stepSaid, summaryText, taskId, taskSaid, type NextStep, type TaskOn } from "../src/cameOfIt";
import { followNotes } from "../src/followUp";
import { nextSteps } from "../src/nextSteps";
import { standsOf } from "../src/stepStands";

const START = new Date(2024, 1, 7, 12).getTime(), key = "00000000-0000-0000-0000-000000000001";
const ben = { id: "u2", name: "Ben" }, me = { id: "u1", name: "Rico" };
const place = { event: "a", start: START, of: START };
const board = { board: { columns: [{ id: "todo", name: "To do" }, { id: "doing", name: "Doing" }, { id: "done", name: "Done" }] }, tasks: [
  { id: "t1", title: "Send the notes", columnId: "doing", column: "Doing", due: "2024-02-12" }, { id: "t2", title: "Book it", columnId: "done", column: "Done", due: null }] };
const step = (o: Partial<NextStep> = {}): NextStep => ({ id: "s", text: "Send the notes", who: ben, due: "2024-02-09", by: me.id, name: me.name, at: 1, seq: 1, pending: false, task: null, done: null, ...o });
const on = (o: Partial<TaskOn> = {}): NextStep["task"] => ({ state: "made", id: "t1", on: { column: "Doing", done: false, due: "2024-02-12", ...o } });

describe("reading the Board's answer", () => {
  it("says of each task which column it is in, whether it is finished and when it is due", () => {
    expect([...standsOf(board) ?? []]).toEqual([["t1", { column: "Doing", done: false, due: "2024-02-12" }], ["t2", { column: "Done", done: true, due: null }]]);
    for (const bad of [null, {}, { tasks: "x" }]) expect(standsOf(bad)).toBeNull();
  });
  it("goes with the step it was made from, and a task the Board does not list says nothing", () => {
    const id = stepId(key, ben.id), entries = [{ id, seq: 1, by: ben.id, value: { ...place, text: "Send the notes", at: 1, name: "Ben", who: ben } }, { id: taskId(id), seq: 2, by: me.id, value: { state: "made", name: "Rico", task: "t1" } }];
    const read = (stands: Parameters<typeof readLeft>[4]) => readLeft(entries as never, () => ({ event: "a", day: "2024-02-07", start: START, on: true }) as never, new Map(), START, stands)("a", "2024-02-07").steps[0]?.task;
    expect(read(standsOf(board) ?? undefined)).toEqual({ state: "made", id: "t1", on: { column: "Doing", done: false, due: "2024-02-12" } });
    expect([read(undefined), read(new Map([["t9", { column: "Doing", done: false, due: null }]]))]).toEqual([{ state: "made", id: "t1" }, { state: "made", id: "t1" }]);
  });
});

describe("the words", () => {
  it("names the column, says done, and says no more than it knows", () => {
    expect([taskSaid(undefined), taskSaid({ column: "", done: false, due: null }), taskSaid({ column: "Doing", done: false, due: null }), taskSaid({ column: "Shipped", done: true, due: null })])
      .toEqual(["On the Board", "On the Board", "On the Board: Doing", "Done on the Board"]);
  });
  it("goes by the day the task has, once there is a task that is known", () => {
    expect(stepSaid(step(), me.id)).toBe("Ben, by Fri, Feb 9");
    expect(stepSaid(step({ task: { state: "made", id: "t1" } }), ben.id)).toBe("You, by Fri, Feb 9, on the Board");
    expect(stepSaid(step({ task: on() }), me.id)).toBe("Ben, by Mon, Feb 12, on the Board: Doing");
    expect(stepSaid(step({ task: on({ done: true }) }), me.id)).toBe("Ben, done");
    expect(stepDue(step({ task: on({ due: null }) }))).toBeNull();
  });
  it("is done when somebody ticked it off or the task is finished", () => {
    expect([step(), step({ task: on() }), step({ task: on({ done: true }) }), step({ done: { by: "u1", name: "Rico", at: 1 } })].map(stepDone)).toEqual([false, false, true, true]);
  });
});

describe("where steps are listed", () => {
  const left = { outcomes: [], steps: [step({ id: "1", text: "Finished", task: on({ done: true }) }), step({ id: "2", text: "Going", task: on() })] };
  it("a follow-up is not about what is finished on the Board", () => {
    expect(followNotes({ left, points: [], when: "Wed, Feb 7", visibility: "me" })).toBe("Follows the meeting on Wed, Feb 7.\n\nNext steps from it:\n- Going (Ben, by Mon, Feb 12, on the Board: Doing)");
  });
  it("the text of the meeting says how each stands", () => {
    expect(summaryText({ title: "Planning", when: "Wed", points: [], left, over: true })).toContain("- Finished (Ben, done)\n- Going (Ben, by Mon, Feb 12, on the Board: Doing)");
  });
  it("only what is still open counts as waiting on the Board", () => {
    const of = left.steps.map((s) => ({ step: s, event: "a", day: "2024-02-07", title: "Planning", start: START, hostedBy: me.id }));
    expect(nextSteps(of, ben).onBoard).toBe(1);
  });
});
