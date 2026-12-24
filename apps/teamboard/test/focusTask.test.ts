// "Focus on this" (src/focusTask.ts): what Focus is opened with, how its answer is read, and the words.
import { expect, it } from "vitest";
import { focusHere, focusOpen, focusedWords, readFocused } from "../src/focusTask";

const now = new Date(2026, 11, 3, 9, 30).getTime(), day = (d: number, h = 16) => new Date(2026, 11, d, h).getTime();

it("sends the task, where it is and when it was sent, and nothing else of it", () => {
  const task = { id: "tsk_1", title: " Write\n the launch post ", notes: "Ask Priya about the invoice", due: "2026-12-04" };
  expect(focusOpen(task, { account: "a", org: "a/o", workspace: "a/w1", project: "a/p1" }, now)).toEqual({
    app: "dev.mini.focus", view: "main", params: { task: { id: "tsk_1", title: "Write the launch post", place: { account: "a", org: "a/o", workspace: "a/w1", project: "a/p1" } }, at: now },
  });
  expect(focusOpen(task, { workspace: "local:one", project: undefined }, now).params.task.place).toEqual({ workspace: "local:one" });
});

it("knows a Focus that takes a task from an older one", () => {
  expect(focusHere({ actions: [{ id: "focus.session.start.v1" }, { id: "focus.task.time.v1" }] })).toBe(true);
  for (const x of [undefined, {}, { actions: [{ id: "focus.session.start.v1" }] }, { actions: [null] }]) expect(focusHere(x)).toBe(false);
});

it("reads only a total above zero with a day it can stand by", () => {
  expect(readFocused({ minutes: 100, last: day(1), title: "x" }, now)).toEqual({ minutes: 100, last: day(1) });
  expect(readFocused({ minutes: 100, last: day(1), since: "x" }, now)).toEqual({ minutes: 100, last: day(1) });
  for (const bad of [null, "x", {}, { minutes: 0 }, { minutes: 0, last: day(1) }, { minutes: 5 }, { minutes: 5.5, last: day(1) }, { minutes: 5, last: day(9) }]) expect(readFocused(bad, now)).toBeNull();
});

it("says the time in hours and minutes, and the last day as a person would", () => {
  const said = (minutes: number, last: number, since?: number) => focusedWords({ minutes, last, ...(since ? { since } : {}) }, now);
  expect(said(100, day(1))).toBe("1 h 40 min focused, last on Tuesday");
  expect(said(25, day(3, 9))).toBe("25 min focused, last today");
  expect(said(60, day(2))).toBe("1 h focused, last yesterday");
  expect(said(125, new Date(2026, 10, 20).getTime())).toBe("2 h 5 min focused, last on Nov 20");
  expect(said(125, new Date(2025, 10, 20).getTime())).toBe("2 h 5 min focused, last on Nov 20, 2025");
  expect(said(125, day(1), new Date(2026, 9, 3).getTime())).toBe("2 h 5 min focused since Oct 3, last on Tuesday");
});
