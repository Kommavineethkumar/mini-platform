// The person's own working hours: what is kept and refused, how they lie on a day (a break, a day off, a change of clocks, a
// half-hour zone), every place that goes by them, and what other apps are told.
import { describe, expect, it } from "vitest";
import { dayLoads, weekSaid } from "../src/dayLoad";
import { openSaid } from "../src/everyonesDay";
import { fitsWorkDay, timesThatSuit } from "../src/findTime";
import { fitTasks, nextOpen } from "../src/fitTasks";
import { openStretches } from "../src/freeTime";
import { focusStretches } from "../src/holdFocus";
import { freeLeft } from "../src/lengths";
import { MINUTE, addDays, atMinute, dayFromKey, dayKey, startOfDay, weekDays, type Occurrence, type Person, type Span } from "../src/model";
import { openTimesFor } from "../src/openTime";
import { inHours, reachesOf, riverWindow } from "../src/river";
import { openTimes, workingDays } from "../src/shareFree";
import { HOURS_KEY, USUAL, daysWords, dayPart, hoursOf, hoursProblem, hoursSentence, hoursWords, isOwn, longestSpan, mayReadHours, offParts, opensAt, readHours, toKeep, workLength, workSpans, type WorkHours } from "../src/workHours";

const me: Person = { id: "u1", name: "Rico" };
const HOUR = 60;
/** February 2024: the 5th is a Monday. */
const at = (d: number, h: number, m = 0) => new Date(2024, 1, d, h, m).getTime();
/** `on`: the days worked, Sunday is 0. */
const hours = (on: number[], from: number, to: number, rest: [number, number] | null = null, other: Record<number, [number, number]> = {}): WorkHours => ({
  days: [0, 1, 2, 3, 4, 5, 6].map((d) => ({ on: on.includes(d), from: (other[d]?.[0] ?? from) * HOUR, to: (other[d]?.[1] ?? to) * HOUR })),
  rest: rest && { from: rest[0] * HOUR, to: rest[1] * HOUR },
});
/** 10 to 7, Sunday to Thursday, lunch from 1 to 2. */
const late = hours([0, 1, 2, 3, 4], 10, 19, [13, 14]);
/** 9 to 5, and off on Friday afternoon. */
const shortFriday = hours([1, 2, 3, 4, 5], 9, 17, null, { 5: [9, 12] });
const spans = (list: Span[]) => list.map((s) => [s.start, s.end]);
const clocks = (list: Span[]) => list.map((s) => [new Date(s.start), new Date(s.end)].map((d) => `${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}`).join("-"));
const inZone = <T,>(zone: string, run: () => T): T => {
  const prior = process.env.TZ;
  process.env.TZ = zone;
  try { return run(); } finally { if (prior === undefined) delete process.env.TZ; else process.env.TZ = prior; }
};
const event = (start: number, end: number): Occurrence => ({ id: `e${start}`, eventId: `e${start}`, day: dayKey(start), repeating: false, private: false, readOnly: false, value: { title: "Event", kind: "meeting", start, end, host: me, attendees: [] } });

describe("what is kept", () => {
  it("is the usual week, the very same object, for nothing set and for anything that is not a week", () => {
    const week = USUAL.days.map((d) => ({ ...d }));
    for (const bad of [undefined, null, 4, "x", [], {}, { days: "x" }, { days: [] }, { days: week.slice(1) }, { days: week.map((d) => ({ ...d, on: false })) },
      { days: week.map((d) => ({ ...d, from: 1100 })) }, { days: week.map((d) => ({ ...d, to: 1441 })) }, { days: week.map((d) => ({ ...d, from: 480.5 })) }, { days: [...week.slice(1), null] }])
      expect(hoursOf({ [HOURS_KEY]: bad }), JSON.stringify(bad)).toBe(USUAL);
    expect([hoursOf(undefined), hoursOf("x")]).toEqual([USUAL, USUAL]);
    expect(hoursOf({ [HOURS_KEY]: JSON.parse(JSON.stringify(toKeep(late))) })).toEqual(late);
    expect(isOwn(hoursOf({ [HOURS_KEY]: toKeep(late) }))).toBe(true);
    // The usual hours, chosen again, are nothing set.
    expect(toKeep({ days: week, rest: null })).toEqual({});
    // A break that is no break is left out; the week stands.
    expect(hoursOf({ [HOURS_KEY]: { days: late.days, rest: { from: 900, to: 800 } } })).toEqual({ ...late, rest: null });
  });
  it("says why hours cannot be kept", () => {
    expect(hoursProblem(late)).toBeNull();
    expect(hoursProblem(hours([1], 9, 24))).toBeNull(); // midnight ends the day
    expect(hoursProblem(hours([], 9, 17))).toMatch(/at least one day/);
    expect(hoursProblem(hours([1], 22, 6))).toMatch(/after the start\. Hours that run past midnight cannot be kept yet/);
    expect(hoursProblem(hours([1], 9, 17, [14, 13]))).toMatch(/break has to end/);
    expect(hoursProblem(hours([1], 9, 17, [18, 19]))).toMatch(/outside/);
    expect(hoursProblem(hours([1, 5], 9, 17, [12, 13], { 5: [12, 13] }))).toMatch(/leaves no time/);
    // A break one short day does not reach is no trouble.
    expect(hoursProblem(hours([1, 5], 9, 17, [12, 13], { 5: [9, 12] }))).toBeNull();
  });
});

describe("laid on a day", () => {
  it("leaves the break out, and has nothing on a day off unless it is asked for", () => {
    expect(clocks(workSpans(late, at(5, 0)))).toEqual(["10:00-13:00", "14:00-19:00"]);
    expect(workLength(late, at(5, 0))).toBe(8 * HOUR * MINUTE);
    expect(workSpans(late, at(9, 0))).toEqual([]);
    expect(clocks(workSpans(late, at(9, 0), true))).toEqual(["10:00-13:00", "14:00-19:00"]);
    expect(clocks(workSpans(shortFriday, at(9, 0)))).toEqual(["9:00-12:00"]);
    expect(longestSpan(late)).toBe(5 * HOUR * MINUTE);
    expect(spans(workSpans(hours([1], 20, 24), at(5, 0)))).toEqual([[at(5, 20), at(6, 0)]]);
  });
  it("clips a break to the day, at either end", () => {
    expect(clocks(workSpans(hours([1], 9, 17, [8, 10]), at(5, 0)))).toEqual(["10:00-17:00"]);
    expect(clocks(workSpans(hours([1], 9, 17, [16, 18]), at(5, 0)))).toEqual(["9:00-16:00"]);
  });
  it("gives the grid what to shade and where to open", () => {
    expect(offParts(late, at(5, 0))).toEqual([{ from: 0, to: 600 }, { from: 780, to: 840 }, { from: 1140, to: 1440 }]);
    expect(offParts(late, at(9, 0))).toEqual([{ from: 0, to: 1440 }]);
    expect(opensAt(shortFriday, weekDays(at(5, 0)))).toBe(540);
    expect(opensAt(hours([1, 2], 9, 17, null, { 2: [7, 12], 0: [5, 9] }), weekDays(at(5, 0)))).toBe(420);
    expect(opensAt(late, [at(9, 0)])).toBe(600);
    expect(opensAt(USUAL, weekDays(at(5, 0)))).toBe(480);
  });
  for (const zone of ["America/New_York", "Europe/London", "Asia/Kolkata", "Asia/Kathmandu", "Australia/Lord_Howe", "America/St_Johns"]) {
    it(`opens and closes at the same clock time on every day of a year in ${zone}`, () => inZone(zone, () => {
      for (let d = startOfDay(new Date(2024, 0, 1).getTime()), i = 0; i < 366; i++, d = addDays(d, 1))
        expect(clocks(workSpans(late, d))).toEqual(new Date(d).getDay() < 5 ? ["10:00-13:00", "14:00-19:00"] : []);
    }));
  }
  it("counts what is really there of a night in which the clocks change", () => inZone("America/New_York", () => {
    const early = hours([0], 1, 5);
    const forward = dayFromKey("2024-03-10") ?? 0, back = dayFromKey("2024-11-03") ?? 0;
    expect([workLength(early, forward), workLength(early, back)]).toEqual([3 * HOUR * MINUTE, 5 * HOUR * MINUTE]);
  }));
});

describe("everything that offers time goes by them", () => {
  const day = at(5, 0);
  it("splits free time at the break, and starts from now when that is later", () => {
    expect(clocks(openStretches([{ start: at(5, 11), end: at(5, 12) }, { start: at(5, 12, 30), end: at(5, 14, 30) }], day, 0, late))).toEqual(["10:00-11:00", "12:00-12:30", "14:30-19:00"]);
    expect(clocks(openStretches([], day, at(5, 13, 20), late))).toEqual(["14:00-19:00"]);
    expect(clocks(openStretches([], day, at(5, 15, 7), late))).toEqual(["15:07-19:00"]);
    expect(openStretches([], day, at(5, 19), late)).toEqual([]);
  });
  it("Agenda: what is left of today", () => {
    expect(freeLeft([], day, at(5, 12), late)).toBe(6 * HOUR * MINUTE);
    expect(freeLeft([{ start: at(5, 13), end: at(5, 14) }], day, at(5, 9), late)).toBe(8 * HOUR * MINUTE);
    expect(freeLeft([], at(9, 0), at(9, 9), late)).toBe(0);
  });
  it("Find a time: never across the break, on Sunday and not on Friday", () => {
    const o = { occurrences: [], people: [me], me, now: at(8, 18, 30), fromDay: at(8, 0), hours: late };
    expect(timesThatSuit({ ...o, length: HOUR * MINUTE }).map((s) => s.start)).toEqual([at(11, 10), at(11, 12), at(12, 10), at(12, 12)]);
    expect(timesThatSuit({ ...o, length: 4 * HOUR * MINUTE })[0]?.start).toBe(at(11, 14));
    expect([fitsWorkDay(5 * HOUR * MINUTE, late), fitsWorkDay(6 * HOUR * MINUTE, late)]).toEqual([true, false]);
  });
  it("Hold focus time, and Copy my free times", () => {
    expect(clocks(focusStretches([], weekDays(at(5, 0)), me, at(8, 12), late).map((s) => s.open))).toEqual(["14:00-19:00", "10:00-13:00", "14:00-19:00"]);
    expect(workingDays(at(8, 19), 2, late)).toEqual([at(11, 0), at(12, 0)]);
    expect(workingDays(at(9, 12), 1, shortFriday)).toEqual([at(12, 0)]);
    expect(clocks(openTimes({ occurrences: [], days: [at(9, 0)], me, shortest: 60, now: at(9, 9), hours: shortFriday }))).toEqual(["9:00-12:00"]);
  });
  it("Fit my tasks: around the break, and on a day off only when that day is asked for", () => {
    const tasks = [{ id: "a", minutes: 120 }, { id: "b", minutes: 90 }];
    const o = { tasks, busy: [], blocks: [], now: at(5, 11), hours: late };
    expect(clocks(fitTasks(o).placed)).toEqual(["11:00-13:00", "14:00-15:30"]);
    expect(clocks(fitTasks({ ...o, only: at(9, 0) }).placed)).toEqual(["10:00-12:00", "14:00-15:30"]);
    expect(nextOpen({ lengths: [HOUR * MINUTE], busy: [], blocks: [], now: at(8, 18, 30), hours: late })[0]?.start).toBe(at(11, 10));
  });
  it("schedule.time.open.v1", () => {
    expect(openTimesFor([], { minutes: 60, limit: 3 }, at(8, 12, 5), me, false, late).times.map((t) => t.start)).toEqual(["2024-02-08T14:00", "2024-02-11T10:00", "2024-02-11T12:00"]);
  });
  it("How full each day is: the break is not booked time, and a day off has no bar", () => {
    const week = weekDays(at(5, 0)), list = [event(at(5, 10), at(5, 14)), event(at(6, 13), at(6, 14))];
    const loads = dayLoads(list, week, me, at(5, 9), late);
    expect(loads.map((l) => [new Date(l.day).getDay(), l.booked / MINUTE, l.of / MINUTE])).toEqual([[1, 180, 480], [2, 0, 480], [3, 0, 480], [4, 0, 480], [0, 0, 480]]);
    expect(loads[0]?.words).toBe("3 hr booked");
    // A day split by a break can still be open whole.
    expect(weekSaid(loads, list, me, at(5, 9), late)).toBe("Today is the fullest day; tomorrow is open.");
    // An afternoon nobody works is never called open.
    const fri = [event(at(5, 9), at(5, 17)), event(at(6, 9), at(6, 14)), event(at(7, 9), at(7, 14)), event(at(8, 9), at(8, 14)), event(at(9, 9), at(9, 10))];
    expect(weekSaid(dayLoads(fri, week, me, at(5, 8), shortFriday), fri, me, at(5, 8), shortFriday)).toBe("Today is the fullest day.");
  });
  it("Everyone's day, and the River", () => {
    expect(openSaid({ open: 0, day: at(9, 0), now: at(5, 9), hour12: true, hours: late })).toBe("Open time is marked on your working days only.");
    expect(openSaid({ open: 0, day: at(6, 0), now: at(5, 9), hour12: true, hours: late })).toContain("(10 AM to 7 PM)");
    const win = riverWindow([{ from: 9 * HOUR, to: 9.5 * HOUR }], null, dayPart(late, day));
    expect(win).toEqual({ from: 540, to: 1140 });
    const { open } = reachesOf([{ id: "a", title: "A", from: 600, to: 660 }], win);
    expect(inHours(open, offParts(late, day))).toEqual([{ from: 660, to: 780, before: "A" }, { from: 840, to: 1140 }]);
    expect(inHours(open, [])).toBe(open);
    expect(inHours([{ from: 540, to: 660, after: "A" }], offParts(late, day))).toEqual([{ from: 600, to: 660, after: "A" }]);
  });
});

describe("in words", () => {
  it("names the days as a person would, round the week", () => {
    expect([[1, 2, 3, 4, 5], [0, 1, 2, 3, 4, 5, 6], [0, 1, 2, 3, 4], [6, 0, 1, 2, 3], [1, 3, 5], [2, 3], [1, 2, 3, 6], [4]].map(daysWords)).toEqual([
      "weekdays", "every day", "Sunday to Thursday", "Saturday to Wednesday", "Monday, Wednesday and Friday", "Tuesday and Wednesday", "Monday to Wednesday and Saturday", "Thursday"]);
  });
  it("says a week, with what differs and the break", () => {
    expect(hoursWords(USUAL, true)).toBe("weekdays, 8 AM to 6 PM");
    expect(hoursSentence(late, true)).toBe("Sunday to Thursday, 10 AM to 7 PM; 1 PM to 2 PM kept free.");
    expect(hoursWords(shortFriday, false)).toBe("Monday to Thursday, 09:00 to 17:00; Friday, 09:00 to 12:00");
    expect(hoursWords(hours([6], 20, 24), true)).toBe("Saturday, 8 PM to midnight");
  });
});

describe("schedule.hours.read.v1", () => {
  it("answers local times for a range of days, today when none is given", () => {
    expect(readHours(late, undefined, at(5, 9))).toEqual({ own: true, days: [{ day: "2024-02-05", off: false, hours: [{ start: "2024-02-05T10:00", end: "2024-02-05T13:00" }, { start: "2024-02-05T14:00", end: "2024-02-05T19:00" }] }] });
    const usual = readHours(USUAL, { from: "2024-02-09", to: "2024-02-10" }, at(5, 9));
    expect([usual.own, usual.days.map((d) => [d.day, d.off, d.hours.length])]).toEqual([false, [["2024-02-09", false, 1], ["2024-02-10", true, 1]]]);
    expect(readHours(hours([1], 20, 24), {}, at(5, 9)).days[0]?.hours).toEqual([{ start: "2024-02-05T20:00", end: "2024-02-06T00:00" }]);
  });
  it("says the hours as they were set on a day the clocks change", () => inZone("America/New_York", () => {
    expect(readHours(hours([0], 2, 5), { from: "2024-03-10" }, at(5, 9)).days[0]?.hours).toEqual([{ start: "2024-03-10T02:00", end: "2024-03-10T05:00" }]);
  }));
  it("refuses days that are none, and too many", () => {
    for (const bad of [{ from: "soon" }, { from: 4 }, { from: "2024-02-05", to: "2024-02-01" }, { from: "2024-02-01", to: "2024-03-20" }]) expect(() => readHours(USUAL, bad, at(5, 9)), JSON.stringify(bad)).toThrow();
  });
  it("answers the person, the Board, Capital and Focus, and nobody else", () => {
    for (const appId of ["dev.mini.teamboard", "dev.mini.capital", "dev.mini.focus"]) expect(() => mayReadHours({ kind: "app", appId }, undefined)).not.toThrow();
    expect(() => mayReadHours({ kind: "user" }, undefined)).not.toThrow();
    expect(() => mayReadHours({ kind: "user" }, "run_1")).toThrow(/read only by/);
    for (const actor of [{ kind: "app", appId: "com.example.x" }, { kind: "agent", appId: "dev.mini.agent", runId: "run_1" }, { kind: "external", agentId: "x", name: "X" }] as const) expect(() => mayReadHours(actor, undefined)).toThrow(/read only by/);
  });
  it("the worker reads them from Schedule's settings, for this and for open times, in any workspace", async () => {
    const worker = (await import("../src/worker")).default;
    const cap = async (_c: string, op: string) => (op === "list" ? { keys: [] } : { value: undefined });
    const ctx = { actor: { kind: "app", appId: "dev.mini.capital" }, context: { workspace: "local:other" }, settings: { [HOURS_KEY]: toKeep(late) }, cap, invoke: async () => undefined, log: () => {} } as never;
    const real = Date.now;
    Date.now = () => at(8, 18, 30);
    try {
      expect((await worker["schedule.hours.read.v1"]({ from: "2024-02-11" }, ctx)).days[0]).toMatchObject({ off: false, hours: [{ start: "2024-02-11T10:00" }, {}] });
      expect((await worker["schedule.time.open.v1"]({ minutes: 60, limit: 1 }, ctx)).times[0]?.start).toBe("2024-02-11T10:00");
      const agent = { ...(ctx as object), actor: { kind: "agent" }, task: "run_1" } as never;
      await expect(async () => worker["schedule.hours.read.v1"]({}, agent)).rejects.toThrow(/read only by/);
    } finally { Date.now = real; }
  });
});
