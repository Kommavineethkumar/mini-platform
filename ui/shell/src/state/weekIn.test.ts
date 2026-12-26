// A week after somebody got a teammate started, as rules: who is told, for how long, and what is said about it.
import { describe, expect, it } from "vitest";
import { doneWord, pressWord, type Hello } from "./firstDay";
import type { Member } from "./newHere";
import { didAll, WEEK_MS, weekFacts, weekSince } from "./weekIn";

const NOW = 1e12, ben: Member = { userId: "ben", name: "Ben", role: "member" }, asha: Member = { userId: "asha", name: "Asha", role: "manager" };
const hello = (o: Partial<Hello> = {}): Hello => ({ id: "hello-ben~asha", seq: 4, to: "ben", by: { id: "asha", name: "Asha" }, at: NOW - WEEK_MS, words: "", task: { id: "t1", title: "Write the plan" }, event: null, ...o });

describe("who is told", () => {
  it("is whoever left the hello, from a week after it and for a week", () => {
    const told = (h: Hello, me = "asha", members = [asha, ben]) => weekSince([h], members, me, NOW).length;
    expect([told(hello()), told(hello({ at: NOW - WEEK_MS + 1 })), told(hello({ at: NOW - 2 * WEEK_MS + 1 })), told(hello({ at: NOW - 2 * WEEK_MS }))]).toEqual([1, 0, 1, 0]);
    // Not another teammate, not for somebody who has left, and not when the day was only got ready.
    expect([told(hello(), "cal"), told(hello(), "asha", [asha]), told(hello({ ahead: true } as Partial<Hello>))]).toEqual([0, 0, 0]);
  });
  it("comes sooner when all first steps were done after the hello", () => {
    const steps = [{ id: "a", text: "Read" }, { id: "b", text: "Ask" }], h = hello({ at: NOW - 1000 }), did = (at: number, ...done: string[]) => ({ who: { id: "ben", name: "Ben" }, done, at });
    expect([didAll(h, steps, did(NOW, "a", "b")), didAll(h, steps, did(NOW, "a")), didAll(h, steps, did(NOW - 2000, "a", "b")), didAll(h, [], did(NOW)), didAll(h, steps, undefined)]).toEqual([true, false, false, false, false]);
    expect(weekSince([h], [asha, ben], "asha", NOW, () => true)).toMatchObject([{ to: ben, early: true }]);
    expect(weekSince([hello()], [asha, ben], "asha", NOW, () => true)).toMatchObject([{ early: false }]);
    expect(weekSince([h], [asha, ben], "cal", NOW, () => true)).toEqual([]);
  });
});

describe("what is said", () => {
  const task = (id: string, column: string, assignee: string | null = "user:ben") => ({ id, title: id === "t1" ? "Write the plan" : id, column, due: null, assignee });
  const steps = [{ id: "a", text: "Read" }, { id: "b", text: "Ask" }], did = (...done: string[]) => ({ who: { id: "ben", name: "Ben" }, done, at: NOW });
  const said = (tasks: ReturnType<typeof task>[], done?: ReturnType<typeof did>, to: Member = ben) => weekFacts(hello(), to, { tasks, done: "done" }, steps, done).join(" ");
  it("is where the first task is, how many steps are done, and what else is theirs", () => {
    expect(said([task("t1", "done")], did("a"))).toBe("“Write the plan” is finished. 1 of 2 first steps are done. No open task is theirs now.");
    expect(said([task("t1", "todo"), task("t2", "todo"), task("t3", "todo")], did("a", "b"))).toBe("“Write the plan” is still open. All of the first steps are done. 2 more open tasks are theirs.");
    expect(weekFacts(hello(), ben, { tasks: [task("t1", "done")], done: "done" }, steps, did("a", "b"), true)).toEqual(["“Write the plan” is finished.", "No open task is theirs now."]);
    expect(said([task("t1", "done"), task("t2", "todo")])).toBe("“Write the plan” is finished. 1 open task is theirs.");
  });
  it("leaves out what is no longer theirs, what is not known, and that nothing is ticked", () => {
    expect(said([task("t1", "todo", "user:cal")], did())).toBe("No open task is theirs now.");
    expect(said([], did("gone"), { ...ben, role: "viewer" })).toBe("");
    expect(weekFacts(hello({ task: null }), ben, null, [], undefined)).toEqual([]);
  });
  it("has its own words in the dialog", () => {
    expect([pressWord({ task: true, time: true, words: false }, true), pressWord({ task: false, time: true, words: false }, true), pressWord({ task: false, time: true, words: false })]).toEqual(["Give the task and set the time", "Set the time", "Set the hello"]);
    expect([doneWord({ task: true, time: true }, "Ben", true), doneWord({ task: true, time: false }, "Ben")]).toEqual(["Ben has a new task and a time with you", "Ben has a first task"]);
  });
});
