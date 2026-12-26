// The days in a row that people kept a habit going between them: what is said, and what is remembered of it.
import { describe, expect, it } from "vitest";
import { type Run, runNext, runWords } from "../src/between";
import { parseDate } from "../src/days";
import type { SharedHabit } from "../src/together";

const TODAY = parseDate("2026-12-24") as number; // a Thursday
const daily: SharedHabit = { name: "Walk", every: "day", days: [], times: 0, amount: 1, unit: "" };
/** Done on these days, by how long ago. */
const on = (...back: number[]) => (d: number) => back.includes(TODAY - d);
const last = (n: number, from = 0) => Array.from({ length: n }, (_, i) => i + from);
const run = (from: number, to: number): Run => ({ from: TODAY - from, to: TODAY - to });

describe("days in a row between people", () => {
  it("counts from the days everybody sees, says nothing before three, and does not end while today is not over", () => {
    const say = (did: (d: number) => boolean, was?: Run) => runWords(daily, did, was, TODAY);
    expect(say(on(0, 1))).toBe(""); expect(say(on(0, 1, 2))).toBe("3 days in a row"); expect(say(on(1, 2, 3, 4))).toBe("4 days in a row");
    expect(say(on(2, 3, 4, 5))).toBe(""); expect(say(on(0, 1, 2, 4, 5))).toBe("3 days in a row"); expect(say(() => false)).toBe("");
    // Somebody further east has done tomorrow.
    expect(say(on(-1, 0, 1))).toBe("3 days in a row"); expect(say(on(-1, 1, 2, 3))).toBe("3 days in a row");
  });
  it("goes on from the run that is remembered, but not over a day it can see nobody did", () => {
    const say = (did: (d: number) => boolean, was: Run) => runWords(daily, did, was, TODAY);
    expect(say(on(...last(7)), run(40, 1))).toBe("41 days in a row"); expect(say(on(...last(7)), run(40, 7))).toBe("41 days in a row");
    expect(say(on(...last(7)), run(40, 8))).toBe("7 days in a row"); expect(say(on(0, 1, 2, 4, 5, 6), run(40, 1))).toBe("3 days in a row");
  });
  it("counts only the days it is due, and nothing for one that is so many times a week", () => {
    // Mondays and Thursdays: today, Monday and last Thursday, then two weeks remembered.
    const some: SharedHabit = { ...daily, every: "days", days: ["mon", "thu"] };
    expect(runWords(some, on(0, 3, 7), undefined, TODAY)).toBe("3 times in a row"); expect(runWords(some, on(0, 1, 2), undefined, TODAY)).toBe("");
    expect(runWords(some, on(0, 3), run(21, 3), TODAY)).toBe("7 times in a row");
    const week: SharedHabit = { ...daily, every: "week", times: 3 };
    expect(runWords(week, on(...last(7)), run(40, 1), TODAY)).toBe(""); expect(runNext(week, on(...last(7)), undefined, TODAY)).toBeUndefined(); expect(runNext(week, on(), run(9, 1), TODAY)).toBeNull();
  });
  it("remembers a run from three days on, one day at a time, and puts a day that was taken back right", () => {
    const next = (did: (d: number) => boolean, was?: Run) => runNext(daily, did, was, TODAY);
    expect(next(on(0, 1))).toBeUndefined(); expect(next(on(0, 1, 2))).toEqual(run(2, 0));
    expect(next(on(...last(7)), run(40, 1))).toEqual(run(40, 0)); expect(next(on(...last(7)), run(40, 0))).toBeUndefined();
    expect(next(on(...last(6, 1)), run(40, 0))).toEqual(run(40, 1)); expect(next(on(...last(6, 1)), run(40, 1))).toBeUndefined();
    expect(next(on(1, 2), run(2, 0))).toBeNull(); expect(next(on(0, 1, 2), run(4, 0))).toEqual(run(2, 0));
  });
  it("keeps the run before a missed day until it is too long ago for somebody to fill it in", () => {
    // Nobody is known to have done it three days ago. Then one who was not online did.
    expect(runNext(daily, on(0, 1, 2, 4, 5, 6), run(40, 4), TODAY)).toBeUndefined();
    expect(runNext(daily, on(...last(7)), run(40, 4), TODAY)).toEqual(run(40, 0));
    expect(runNext(daily, on(...last(6)), run(40, 7), TODAY)).toEqual(run(5, 0));
  });
  it("settles on the same for two people in two days, day after day", () => {
    // What each shares goes back 7 days on their own calendar. Bo is a day ahead, and nobody does it on day 30.
    const did = (day: number) => day !== 30 && day >= 1; let was: Run | undefined;
    for (let today = 3; today <= 60; today++) {
      const seen = (d: number) => did(d) && ((d % 2 === 0 && d <= today && d > today - 7) || (d % 2 === 1 && d <= today + 1 && d > today - 6));
      for (let again = 0; ; again++) {
        expect(again).toBeLessThan(5);
        const a = runNext(daily, seen, was, today); if (a !== undefined) was = a ?? undefined;
        const b = runNext(daily, seen, was, today + 1); if (b !== undefined) was = b ?? undefined;
        if (a === undefined && b === undefined) break;
      }
      const n = Number(runWords(daily, seen, was, today).split(" ")[0]) || 0, ahead = (today + 1) % 2 === 1 && did(today) ? 1 : 0;
      // Each is right on every day of the first run, and from the third day of the second.
      expect([today, n]).toEqual([today, today < 30 ? today + (did(today + 1) ? ahead : 0) : today === 30 ? 29 : today - 30 + ahead >= 3 ? today - 30 + ahead : 0]);
    }
    expect(was).toEqual({ from: 31, to: 61 });
  });
});
