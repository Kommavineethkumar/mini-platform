// "Hold focus time": which open stretches are long enough, which one is offered, and the block that holds it.
import { describe, expect, it } from "vitest";
import { bestStretch, focusBlock, focusStretches, holdLabel, stretchesSaid } from "../src/holdFocus";
import { labsOf } from "../src/labs";
import { eventProblem, expandEvents, addDays, weekDays, type Person, type ScheduleEvent, type Stored } from "../src/model";

const me: Person = { id: "u1", name: "Rico" };
const asha: Person = { id: "u2", name: "Asha" };
// Wednesday is 7 February 2024.
const on = (d: number, h: number, m = 0) => new Date(2024, 1, d, h, m).getTime();
const stored = (id: string, o: Partial<ScheduleEvent>, mine = false): Stored =>
  ({ id, private: mine, readOnly: false, value: { title: id, kind: "meeting", start: on(7, 9), end: on(7, 10), host: me, attendees: [], ...o } });
const week = weekDays(on(7, 12), 1);
const stretches = (events: Stored[], now: number, who: Person | null = me) =>
  focusStretches(expandEvents(events, { start: week[0] ?? 0, end: addDays(week[6] ?? 0, 1) }), week, who, now);
const inZone = <T,>(zone: string, run: () => T): T => {
  const prior = process.env.TZ;
  process.env.TZ = zone;
  try { return run(); } finally { if (prior === undefined) delete process.env.TZ; else process.env.TZ = prior; }
};

describe("open stretches for focus", () => {
  it("counts from today, on weekdays, and holds at most two hours of one", () => {
    const all = stretches([], on(7, 9, 5));
    expect(all.map((s) => [s.open.start, s.open.end])).toEqual([[on(7, 9, 15), on(7, 18)], [on(8, 8), on(8, 18)], [on(9, 8), on(9, 18)]]);
    expect(all[0]?.hold).toEqual({ start: on(7, 9, 15), end: on(7, 11, 15) });
  });

  it("needs 90 minutes once the start is on a quarter hour, and holds all of a short one", () => {
    const busy = (until: number, from: number) => [
      stored("a", { start: on(7, 8), end: until }), stored("b", { start: from, end: on(7, 18) }),
      stored("rest", { start: on(8, 8), end: on(8, 18) }), stored("rest2", { start: on(9, 8), end: on(9, 18) }),
    ];
    expect(stretches(busy(on(7, 10), on(7, 11, 30)), on(7, 7)).map((s) => s.hold)).toEqual([{ start: on(7, 10), end: on(7, 11, 30) }]);
    expect(stretches(busy(on(7, 10, 5), on(7, 11, 40)), on(7, 7))).toEqual([]);
  });

  it("goes round this person's events and Only me events, not those of others", () => {
    const events = [
      stored("theirs", { host: asha, start: on(8, 8), end: on(8, 18) }),
      stored("invited", { host: asha, attendees: [me], start: on(9, 8), end: on(9, 17) }),
      stored("dentist", { start: on(7, 8), end: on(7, 18) }, true),
    ];
    expect(stretches(events, on(7, 7)).map((s) => s.open.start)).toEqual([on(8, 8)]);
    // On a local schedule everything is this person's, whoever is named as its host.
    expect(stretches(events, on(7, 7), null)).toEqual([]);
  });

  it("goes first to time kept free of meetings, and only where enough of it is open", () => {
    const at = (kept: { start: number; end: number }[], events: Stored[] = []) =>
      focusStretches(expandEvents(events, { start: week[0] ?? 0, end: addDays(week[6] ?? 0, 1) }), week, me, on(7, 7), undefined, kept);
    const friday = { start: on(9, 13), end: on(9, 17) };
    const all = at([friday]);
    expect(all.map((s) => [s.hold.start, !!s.kept])).toEqual([[on(7, 8), false], [on(8, 8), false], [on(9, 13), true]]);
    expect(all[2]).toEqual({ open: { start: on(9, 8), end: on(9, 18) }, hold: { start: on(9, 13), end: on(9, 15) }, kept: true });
    expect(bestStretch(all, null)?.hold.start).toBe(on(9, 13));
    // The day in view still comes first.
    expect(bestStretch(all, on(8, 0))?.hold.start).toBe(on(8, 8));
    // An hour of it is left: the stretch is held as any other.
    expect(at([friday], [stored("a", { start: on(9, 14), end: on(9, 16) })]).some((s) => s.kept)).toBe(false);
  });

  it("counts a repeating event on each of its days, and nothing at the end of the week", () => {
    const daily = stored("lunch", { start: on(1, 12), end: on(1, 13), repeat: "daily" });
    expect(stretches([daily], on(9, 7)).map((s) => s.open)).toEqual([{ start: on(9, 8), end: on(9, 12) }, { start: on(9, 13), end: on(9, 18) }]);
    expect(stretches([], on(9, 16, 45))).toEqual([]);
    expect(stretches([], on(10, 9))).toEqual([]);
  });

  it("offers the longest on the day in view, else the longest of the week, the sooner of two", () => {
    const all = stretches([stored("a", { start: on(7, 12), end: on(7, 13) })], on(7, 7));
    expect(bestStretch(all, null)?.open.start).toBe(on(8, 8));
    expect(bestStretch(all, on(7, 0))?.open.start).toBe(on(7, 13));
    expect(bestStretch(all, on(10, 0))?.open.start).toBe(on(8, 8));
    expect(bestStretch([], null)).toBeUndefined();
  });

  it.each(["America/New_York", "Asia/Kolkata", "Australia/Sydney"])("keeps 8 to 6 on the clock in the week the clocks change in %s", (zone) => inZone(zone, () => {
    for (const day of [new Date(2024, 2, 11), new Date(2024, 3, 8), new Date(2024, 10, 4)]) {
      const days = weekDays(day.getTime(), 0);
      const all = focusStretches([], days, me, day.getTime());
      expect(all).toHaveLength(5);
      expect(all.every((s) => new Date(s.open.start).getHours() === 8 && new Date(s.open.end).getHours() === 18)).toBe(true);
    }
  }));
});

it("the block is an ordinary event with nobody else on it", () => {
  const block = focusBlock(me, { start: on(7, 10), end: on(7, 12) });
  expect(eventProblem(block)).toBeNull();
  expect(block).toMatchObject({ title: "Focus time", attendees: [], host: me });
  expect(block.live).toBeUndefined();
});

it("says how many there are in plain words", () => {
  expect(stretchesSaid(1, "this")).toBe("1 open stretch of 90 minutes or more left this week, around the events you are on.");
  expect(stretchesSaid(3, "shown")).toBe("3 open stretches of 90 minutes or more in the week shown, around the events you are on.");
  expect(stretchesSaid(0, "this")).toBe("No open stretch of 90 minutes or more left this week.");
  expect(holdLabel({ start: on(7, 13), end: on(7, 15) }, false)).toMatch(/13:00 – 15:00$/);
});

it("only a plain true turns the lab on", () => {
  expect(labsOf({ labsHoldFocus: true })).toMatchObject({ holdFocus: true, findTime: false });
  expect(labsOf({ labsHoldFocus: "yes" }).holdFocus).toBe(false);
});
