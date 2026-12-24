// "Start focus" on a time set aside for a Board task (src/focusTime.ts): when it is offered, and what Focus is opened with.
import { describe, expect, it } from "vitest";
import { focusHere, focusMinutes, focusOpen } from "../src/focusTime";

const at = (day: number, h: number, m = 0) => new Date(2024, 1, day, h, m).getTime();
const about = { app: "dev.mini.teamboard", task: "t1", title: "Write the launch post" };

describe("Start focus", () => {
  const time = { start: at(5, 14), end: at(5, 15) };
  it("is offered from 15 minutes before until 10 minutes are left, with the minutes to the end of the time", () => {
    expect(focusMinutes(about, time, at(5, 13, 44))).toBeNull();
    expect(focusMinutes(about, time, at(5, 13, 45))).toBe(75);
    expect(focusMinutes(about, time, at(5, 14, 12) + 20_000)).toBe(48);
    expect(focusMinutes(about, time, at(5, 14, 50))).toBe(10);
    expect(focusMinutes(about, time, at(5, 14, 51))).toBeNull();
    expect(focusMinutes(about, { start: at(5, 9), end: at(5, 18) }, at(5, 10))).toBe(180);
    expect(focusMinutes({ ...about, app: "dev.mini.notes" }, time, at(5, 14))).toBeNull();
    expect(focusMinutes(undefined, time, at(5, 14))).toBeNull();
    expect(focusMinutes(about, null, at(5, 14))).toBeNull();
  });
  it("sends the task, the place, the minutes and the time it was sent, and nothing else", () => {
    expect(focusOpen(about, 48, { account: "a", org: "a/o", workspace: "a/w", project: undefined }, 5)).toEqual({
      app: "dev.mini.focus", view: "main", params: { task: { id: "t1", title: "Write the launch post", place: { account: "a", org: "a/o", workspace: "a/w" } }, minutes: 48, at: 5 },
    });
  });
  it("needs a Focus that takes a task", () => {
    expect(focusHere({ actions: [{ id: "focus.task.time.v1" }] })).toBe(true);
    for (const x of [null, {}, { actions: "x" }, { actions: [null, { id: "focus.session.start.v1" }] }]) expect(focusHere(x)).toBe(false);
  });
});
