// "While a meeting is on" (during.ts): which meeting, which point, and what is said near the end.
import { describe, expect, it } from "vitest";
import { NOTHING, type Decided, type NextStep } from "../src/cameOfIt";
import { duringOf, onNow } from "../src/during";
import type { Occurrence, ScheduleEvent } from "../src/model";
import type { TalkPoint } from "../src/talk";

const at = (h: number, m = 0) => new Date(2024, 1, 7, h, m).getTime();
const occ = (id: string, start: number, end: number, more: Partial<Occurrence> = {}, value: Partial<ScheduleEvent> = {}) =>
  ({ id, eventId: id, day: "2024-02-07", private: false, repeating: false, value: { title: id, kind: "meeting", start, end, host: { id: "u1", name: "Rico" }, attendees: [], ...value }, ...more }) as unknown as Occurrence;
const point = (id: string, done = false) => ({ id, text: id, done }) as unknown as TalkPoint;

describe("the meeting that is on", () => {
  it("is the person's own that began last, never a private one, a whole day or a task's time", () => {
    const list = [
      occ("early", at(9), at(11)), occ("late", at(10), at(11)), occ("soon", at(10, 40), at(11)), occ("over", at(9), at(10, 30)),
      occ("mine", at(10, 20), at(11), { private: true }), occ("day", at(10, 15), at(18)), occ("task", at(10, 25), at(11), {}, { about: { task: "t" } } as unknown as Partial<ScheduleEvent>),
    ];
    expect(onNow(list, at(10, 30), () => true)?.id).toBe("late");
    expect(onNow(list, at(10, 30), (o) => o.id === "early")?.id).toBe("early");
    expect(onNow(list, at(8), () => true)).toBeNull();
  });
});

describe("what its card says", () => {
  const left = { outcomes: [{ id: "o" } as unknown as Decided], steps: [{ id: "s" }, { id: "t" }] as unknown as NextStep[] };
  it("is at the first point that is open, also when a later one was done first", () => {
    expect(duringOf({ points: [point("a", true), point("b"), point("c", true), point("d")], left, end: at(11), now: at(10) })).toMatchObject({ at: { id: "b" }, after: { id: "d" }, done: 2, count: 4, kept: "1 decision, 2 next steps", late: "" });
    expect(duringOf({ points: [point("a", true)], left: NOTHING, end: at(11), now: at(10, 58) })).toEqual({ at: null, after: null, done: 1, count: 1, kept: "", pace: "", late: "" });
  });
  it("shares out the time that is left over the points that are", () => {
    const pace = (points: TalkPoint[], now: number) => duringOf({ points, left: NOTHING, end: at(11), now }).pace;
    expect([pace([point("a", true), point("b"), point("c"), point("d")], at(10, 35)), pace([point("a")], at(10)), pace([point("a"), point("b")], at(10, 56))]).toEqual(["About 8 min each", "", ""]);
    expect(pace(Array.from({ length: 9 }, (_, i) => point(String(i))), at(10, 53))).toBe("Under a minute each");
  });
  it("says what is open in the last five minutes", () => {
    const late = (now: number, points = [point("a"), point("b")]) => duringOf({ points, left: NOTHING, end: at(11), now }).late;
    expect([late(at(10, 54)), late(at(10, 55)), late(at(10, 59) + 30_000), late(at(10, 58), [point("a")])]).toEqual(["", "Ends in 5 minutes. 2 points still open.", "Ends in a minute. 2 points still open.", "Ends in 2 minutes. 1 point still open."]);
  });
});
