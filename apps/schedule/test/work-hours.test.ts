// "My working hours" (Labs): what is kept, what it says in words, and that every offer of time in Schedule goes by it, and by
// the common hours when none are set.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { workDaysOf } from "../../focus/src/focusGoal";
import { dayLoads, weekSaid } from "../src/dayLoad";
import { openTogether } from "../src/everyonesDay";
import { fitsWorkDay, timesThatSuit } from "../src/findTime";
import { fitTasks, nextOpen } from "../src/fitTasks";
import { openStretches, spacedTimes } from "../src/freeTime";
import { focusStretches } from "../src/holdFocus";
import { freeLeft, workDay } from "../src/lengths";
import { MINUTE, addDays, dayKey, startOfDay, type Occurrence, type Person, type ScheduleEvent } from "../src/model";
import { openTimesFor } from "../src/openTime";
import { openTimes, workingDays } from "../src/shareFree";
import { weekWent } from "../src/weekWent";
import {
  COMMON, draftHours, dropGroup, hoursFor, hoursIn, hoursOf, hoursProblem, hoursSaid, hoursShort, joinGroup, lunchIdle, mayReadHours, ownHours, parseHours, pressDay, pressLunch, reachesOn, restOf, sameHours,
  setGroup, timesBetween, usualOf, withFrom, withTo, workSpans, worksOn, type Reach, type WorkHours,
} from "../src/workHours";

const zone = process.env.TZ;
afterEach(() => { if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone; });

/** February 2024: Sunday is the 4th, Monday the 5th. */
const at = (d: number, h: number, m = 0) => new Date(2024, 1, d, h, m).getTime();
const H = 60;
const r = (from: number, to: number): Reach => ({ from: from * H, to: to * H });
const week = (sun: Reach | null, mon: Reach | null, tue: Reach | null, wed: Reach | null, thu: Reach | null, fri: Reach | null, sat: Reach | null, lunch: Reach | null = null): WorkHours => ({ days: [sun, mon, tue, wed, thu, fri, sat], lunch });
const ten = r(10, 19);
/** Ten to seven, Sunday to Thursday, with lunch from one to two, and Wednesday until noon. */
const rosa = week(ten, ten, ten, r(10, 12), ten, null, null, r(13, 14));
/** Nine to six with the Wednesday off. */
const noWed = week(null, r(9, 18), r(9, 18), null, r(9, 18), r(9, 18), null);

const me: Person = { id: "u1", name: "Rico" };
const ev = (start: number, end: number, title = "Event"): Occurrence => ({
  id: `${start}`, eventId: `${start}`, value: { title, kind: "meeting", start, end, host: me, attendees: [] } satisfies ScheduleEvent, day: dayKey(start), repeating: false, private: false, readOnly: false,
});
const said = (list: { start: number; end: number }[]) => list.map((s) => {
  const f = (t: number) => { const d = new Date(t); return `${d.getDate()} ${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}`; };
  return `${f(s.start)}-${f(s.end).split(" ")[1]}`;
});

describe("what is kept", () => {
  it("reads back exactly what was written", () => {
    for (const h of [rosa, noWed, COMMON]) expect(parseHours(JSON.parse(JSON.stringify(h)))).toEqual(h);
  });

  it("counts anything that is not hours as none set, never as other hours", () => {
    const bad: unknown[] = [
      undefined, null, "9-5", 7, [], {}, { days: [] }, { days: Array(7).fill(null), lunch: null }, { days: Array(6).fill(r(9, 17)) }, { days: Array(8).fill(r(9, 17)) },
      { ...noWed, days: noWed.days.map((d, i) => (i === 1 ? { from: 18 * H, to: 9 * H } : d)) }, { ...noWed, days: noWed.days.map((d, i) => (i === 1 ? { from: -60, to: 9 * H } : d)) },
      { ...noWed, days: noWed.days.map((d, i) => (i === 1 ? { from: 22 * H, to: 30 * H } : d)) }, { ...noWed, days: noWed.days.map((d, i) => (i === 1 ? { from: 9.5, to: 600 } : d)) },
      { ...noWed, days: noWed.days.map((d, i) => (i === 1 ? "off" : d)) }, { ...noWed, lunch: { from: 13 * H, to: 12 * H } }, { ...noWed, lunch: "noon" },
      { ...noWed, days: noWed.days.map((d, i) => (i === 1 ? r(12, 13) : d)), lunch: r(12, 13) },
    ];
    for (const v of bad) expect(parseHours(v)).toBeNull();
  });

  it("is not looked at while the switch is off, or is anything but a plain yes", () => {
    expect(hoursOf({ labsWorkHours: true, workingHours: rosa })).toEqual(rosa);
    for (const s of [{ workingHours: rosa }, { labsWorkHours: false, workingHours: rosa }, { labsWorkHours: "true", workingHours: rosa }, { labsWorkHours: true }, null, undefined]) expect(hoursOf(s)).toBeNull();
  });
});

describe("a day of it", () => {
  it("takes lunch out of the middle, off the edge, and leaves a day it does not touch alone", () => {
    expect(reachesOn(rosa, 1)).toEqual([r(10, 13), r(14, 19)]);
    expect(reachesOn(rosa, 3)).toEqual([r(10, 12)]);
    expect(reachesOn({ ...noWed, lunch: r(17, 18) }, 1)).toEqual([r(9, 17)]);
    expect(reachesOn({ ...noWed, lunch: r(9, 10) }, 1)).toEqual([r(10, 18)]);
    expect(reachesOn({ ...noWed, lunch: r(8, 10) }, 1)).toEqual([r(10, 18)]);
    expect(reachesOn(rosa, 5)).toEqual([]);
    expect(restOf(rosa, 1)).toEqual([r(0, 10), r(13, 14), r(19, 24)]);
    expect(restOf(rosa, 5)).toEqual([r(0, 24)]);
    expect(restOf(week(null, r(0, 24), null, null, null, null, null), 1)).toEqual([]);
  });

  it("goes by the hours most days have, for a day off that is asked for", () => {
    expect(usualOf(rosa)).toEqual(ten);
    expect(said(workSpans(at(9, 0), rosa))).toEqual([]);
    expect(said(workSpans(at(9, 0), rosa, true))).toEqual(["9 10:00-13:00", "9 14:00-19:00"]);
    expect(worksOn(at(9, 0), rosa)).toBe(false);
    expect(worksOn(at(4, 0), rosa)).toBe(true);
    // As Hold focus and Fit my tasks always did for a Saturday.
    expect(said(workSpans(at(10, 0), COMMON, true))).toEqual(["10 8:00-18:00"]);
  });

  it("may end at midnight, which is the start of the next day", () => {
    const late = week(null, r(14, 24), null, null, null, null, null);
    expect(workDay(at(5, 0), late)).toEqual({ from: at(5, 14), to: at(6, 0) });
    expect(hoursFor(late, { from: "2024-02-05", to: "2024-02-05" }, at(5, 9)).days[0]?.hours).toEqual([{ start: "2024-02-05T14:00", end: "2024-02-06T00:00" }]);
  });
});

describe("in words", () => {
  const o = { hour12: true, weekStart: 1 } as const;
  it("says the days as a run, round the end of the week too, and those that differ", () => {
    expect(hoursSaid(COMMON, o)).toBe("8 AM to 6 PM, Monday to Friday");
    expect(hoursSaid(rosa, { ...o, lunch: true })).toBe("10 AM to 7 PM, Sunday to Thursday, but 10 AM to 12 PM on Wednesday, with lunch 1 PM to 2 PM");
    expect(hoursSaid(noWed, o)).toBe("9 AM to 6 PM, Monday, Tuesday, Thursday and Friday");
    expect(hoursSaid(week(r(9, 17), r(9, 17), r(9, 17), r(9, 17), r(9, 17), r(9, 17), r(9, 17)), o)).toBe("9 AM to 5 PM, every day");
    expect(hoursSaid(week(null, r(16, 24), null, null, null, null, r(9, 12)), o)).toBe("4 PM to midnight, Monday and Saturday, but 9 AM to 12 PM on Saturday");
  });
  it("is short in a menu", () => {
    expect(hoursShort(noWed, o)).toBe("9 AM to 6 PM, Monday, Tuesday, Thursday and Friday");
    expect(hoursShort(rosa, o)).toBe("10 AM to 7 PM on most days");
    expect(hoursShort(week(r(9, 17), r(9, 17), r(9, 17), r(9, 17), r(9, 17), r(9, 17), r(9, 17)), o)).toBe("9 AM to 5 PM, every day of the week");
  });
  it("names the days in the order of the person's week, on their own clock", () => {
    const two = week(r(9, 17), null, null, r(9, 17), null, null, null);
    expect(hoursSaid(two, { hour12: false, weekStart: 1 })).toBe("09:00 to 17:00, Wednesday and Sunday");
    expect(hoursSaid(two, { hour12: false, weekStart: 0 })).toBe("09:00 to 17:00, Sunday and Wednesday");
  });
});

describe("filling it in", () => {
  it("starts from the common hours, and changes every day at once", () => {
    const d = draftHours(null);
    expect(hoursIn(d)).toEqual(COMMON);
    expect(hoursIn({ ...d, usual: r(9, 17) }).days).toEqual([null, r(9, 17), r(9, 17), r(9, 17), r(9, 17), r(9, 17), null]);
  });
  it("comes back as it was kept, days with other hours in groups", () => {
    for (const h of [rosa, noWed, COMMON, week(null, ten, r(9, 12), r(9, 12), ten, ten, null)]) expect(hoursIn(draftHours(h))).toEqual(h);
    expect(draftHours(week(null, ten, r(9, 12), r(9, 12), ten, ten, null)).groups).toEqual([{ days: [2, 3], at: r(9, 12) }]);
  });
  it("gives a day its own hours, copies them to another, and gives the usual ones back", () => {
    let d = ownHours(draftHours(noWed), 1);
    d = setGroup(d, 0, r(9, 13));
    d = joinGroup(d, 0, 5);
    expect(hoursIn(d).days).toEqual([null, r(9, 13), r(9, 18), null, r(9, 18), r(9, 13), null]);
    // A day off that gets them is worked from then on.
    expect(hoursIn(joinGroup(d, 0, 6)).days[6]).toEqual(r(9, 13));
    expect(hoursIn(joinGroup(d, 0, 5)).days[5]).toEqual(r(9, 18));
    expect(hoursIn(dropGroup(d, 0))).toEqual(noWed);
    // Into one group is out of the other.
    const two = joinGroup(setGroup(ownHours(d, 2), 1, r(10, 12)), 1, 1);
    expect(two.groups).toEqual([{ days: [5], at: r(9, 13) }, { days: [2, 1], at: r(10, 12) }]);
  });
  it("loses nothing when a day is pressed off and on again", () => {
    const d = draftHours(rosa);
    expect(hoursIn(pressDay(d, 3)).days[3]).toBeNull();
    expect(hoursIn(pressDay(pressDay(d, 3), 3))).toEqual(rosa);
  });
  it("keeps the end when the start moves, or the length when the end would come first, and never goes past midnight", () => {
    expect(withFrom(r(9, 18), 10 * H)).toEqual(r(10, 18));
    expect(withFrom(r(9, 12), 14 * H)).toEqual(r(14, 17));
    expect(withFrom(r(9, 18), 22 * H)).toEqual(r(22, 24));
    expect(withTo(r(9, 18), 8 * H)).toEqual({ from: 9 * H, to: 9 * H + 30 });
    expect(timesBetween(9 * H, 10 * H, 9 * H + 7)).toEqual([540, 547, 555, 570, 585, 600]);
  });
  it("starts lunch where it counts, and says when it does not or takes a whole day", () => {
    expect(pressLunch(draftHours(noWed)).lunch).toEqual(r(12, 13));
    const evening = pressLunch(draftHours(week(null, r(14, 22), null, null, null, null, null)));
    expect(evening.lunch).toEqual({ from: 17 * H + 30, to: 18 * H + 30 });
    expect(lunchIdle(evening)).toBe(false);
    expect(lunchIdle({ ...evening, lunch: r(9, 10) })).toBe(true);
    expect(hoursProblem({ ...week(null, ten, r(12, 14), null, null, null, null), lunch: r(12, 14) })).toBe("Lunch takes all of Tuesday. Make it shorter, or move it.");
    expect(hoursProblem({ days: Array(7).fill(null), lunch: null })).toBe("Keep at least one working day.");
  });
  it("tells the same hours from others", () => {
    expect(sameHours(rosa, JSON.parse(JSON.stringify(rosa)))).toBe(true);
    expect(sameHours(rosa, { ...rosa, lunch: null })).toBe(false);
    expect(sameHours(null, null)).toBe(true);
    expect(sameHours(rosa, null)).toBe(false);
  });
});

describe("every offer of time", () => {
  const sunday = at(4, 8);
  it("open stretches: Sunday to Thursday, the half day, and nothing on the days off", () => {
    const on = (d: number, busy: Occurrence[] = []) => said(openStretches(busy.map((o) => o.value), at(d, 0), 0, false, rosa));
    expect(on(4)).toEqual(["4 10:00-13:00", "4 14:00-19:00"]);
    expect(on(7)).toEqual(["7 10:00-12:00"]);
    expect([on(9), on(10)]).toEqual([[], []]);
    // Over lunch and past it: what is left on either side.
    expect(on(5, [ev(at(5, 12), at(5, 15))])).toEqual(["5 10:00-12:00", "5 15:00-19:00"]);
    expect(said(openStretches([], at(5, 0), at(5, 13, 20), false, rosa))).toEqual(["5 14:00-19:00"]);
  });
  it("the next times, Find a time and the action another app asks", () => {
    const next = { length: H * MINUTE, from: sunday, now: sunday, days: 7, most: 6 };
    expect(said(spacedTimes({ busy: [], ...next, hours: rosa }))).toEqual(["4 10:00-11:00", "4 12:00-13:00", "5 10:00-11:00", "5 12:00-13:00", "6 10:00-11:00", "6 12:00-13:00"]);
    expect(said(timesThatSuit({ occurrences: [], people: [me], me, length: 4 * H * MINUTE, fromDay: sunday, now: sunday, hours: noWed }))).toEqual(["5 9:00-13:00", "5 13:00-17:00", "6 9:00-13:00", "6 13:00-17:00"]);
    expect(openTimesFor([], { minutes: 60, limit: 1 }, sunday, me, false, rosa).times).toEqual([{ start: "2024-02-04T10:00", end: "2024-02-04T11:00" }]);
    // Longer than either side of lunch, though not than the day.
    expect(fitsWorkDay(5 * H * MINUTE, sunday, rosa)).toBe(true);
    expect(fitsWorkDay(6 * H * MINUTE, sunday, rosa)).toBe(false);
  });
  it("Fit my tasks: never on a day off or over lunch, on a day off only when that day is asked for", () => {
    const task = (id: string, minutes: number, due?: string) => ({ id, minutes, ...(due ? { due } : {}) });
    const f = fitTasks({ tasks: [task("a", 120), task("b", 120), task("c", 120)], busy: [], blocks: [], now: at(6, 12), hours: noWed });
    expect(said(f.placed)).toEqual(["6 12:00-14:00", "6 14:15-16:15", "8 9:00-11:00"]);
    const lunch = fitTasks({ tasks: [task("a", 180)], busy: [], blocks: [], now: at(5, 9), hours: rosa });
    expect(said(lunch.placed)).toEqual(["5 10:00-13:00"]);
    const day = fitTasks({ tasks: [task("a", 60)], busy: [], blocks: [], now: at(5, 9), only: at(9, 0), hours: rosa });
    expect(said(day.placed)).toEqual(["9 10:00-11:00"]);
    // Due on the day off: before it, not on it.
    expect(said(fitTasks({ tasks: [task("a", 60, "2024-02-07")], busy: [], blocks: [], now: at(6, 17, 30), hours: noWed }).placed)).toEqual([]);
    expect(said(nextOpen({ lengths: [60 * MINUTE], busy: [], blocks: [], now: at(6, 17, 30), hours: noWed }).flatMap((s) => s ?? []))).toEqual(["8 9:00-10:00"]);
  });
  it("Hold focus time", () => {
    const days = [4, 5, 6, 7, 8, 9, 10].map((d) => at(d, 0));
    expect(said(focusStretches([], days, me, sunday, { ...rosa, lunch: null }).map((s) => s.open))).toEqual(["4 10:00-19:00", "5 10:00-19:00", "6 10:00-19:00", "7 10:00-12:00", "8 10:00-19:00"]);
  });
  it("Copy my free times: the next working days are the person's", () => {
    expect(workingDays(at(6, 12), 3, noWed).map(dayKey)).toEqual(["2024-02-06", "2024-02-08", "2024-02-09"]);
    expect(workingDays(at(8, 19, 30), 2, rosa).map(dayKey)).toEqual(["2024-02-11", "2024-02-12"]);
    expect(said(openTimes({ occurrences: [ev(at(7, 9), at(7, 11))], days: [at(7, 0)], me, shortest: 30, now: sunday, hours: rosa }))).toEqual(["7 11:00-12:00"]);
    // A value that broke the rule of one working day ends all the same.
    expect(workingDays(at(6, 12), 3, { days: Array(7).fill(null), lunch: null })).toEqual([]);
  });
  it("How full each day is: out of the hours worked, without lunch", () => {
    const days = [4, 5, 6, 7, 8, 9, 10].map((d) => at(d, 0));
    const loads = dayLoads([ev(at(5, 12), at(5, 15)), ev(at(9, 10), at(9, 12))], days, me, sunday, rosa);
    expect(loads.map((l) => [dayKey(l.day).slice(-2), l.booked / 3_600_000, l.of / 3_600_000])).toEqual([["04", 0, 8], ["05", 2, 8], ["06", 0, 8], ["07", 0, 2], ["08", 0, 8]]);
    const full = [ev(at(5, 10), at(5, 18)), ev(at(6, 10), at(6, 12))];
    // Lunch does not keep a day from being open.
    expect(weekSaid(dayLoads(full, days, me, at(5, 9), rosa), full, me, at(5, 9), rosa)).toBe("Today is the fullest day; Wednesday is open.");
  });
  it("Where the week went: the hours worked, and the longest open stretch in them", () => {
    const w = weekWent({ occurrences: [ev(at(5, 9), at(5, 15))], week: at(4, 0), me, declined: () => false, now: at(20, 0), hours: rosa });
    expect([w.workHours / 3_600_000, w.worked / 3_600_000]).toEqual([4 * 8 + 2, 4]);
    expect(said(w.open ? [w.open] : [])).toEqual(["4 14:00-19:00"]);
  });
  it("time left today, without lunch", () => {
    expect(freeLeft([], at(5, 0), at(5, 12), rosa) / 3_600_000).toBe(6);
    expect(workDay(at(7, 0), rosa).to).toBe(at(7, 12));
  });
  it("views with several people's calendars keep the common hours", () => {
    expect(said(openTogether([{ person: me, me: true, events: [], busy: [], away: false }], at(5, 0), at(5, 7)))).toEqual(["5 8:00-18:00"]);
  });
});

describe("with none set", () => {
  it("is Monday to Friday, 8 AM to 6 PM, everywhere", () => {
    const days = Array.from({ length: 7 }, (_, i) => at(4 + i, 0));
    expect(days.flatMap((d) => said(openStretches([], d, 0)))).toEqual([5, 6, 7, 8, 9].map((d) => `${d} 8:00-18:00`));
    expect(workingDays(at(9, 18), 1).map(dayKey)).toEqual(["2024-02-12"]);
    expect(workDay(at(10, 0))).toEqual({ from: at(10, 8), to: at(10, 18) });
    expect(freeLeft([], at(10, 0), at(10, 9))).toBe(9 * 3_600_000);
  });
});

describe("the days the clocks change", () => {
  beforeEach(() => { process.env.TZ = "America/New_York"; });
  it("a day keeps its hours on the clock, and one stretch is an hour shorter only when it holds the change", () => {
    const early = week(r(1, 6), r(9, 17), null, null, null, null, null);
    // 2024-03-10: 2 AM is skipped. 2024-11-03: 1 AM comes twice.
    const spring = new Date(2024, 2, 10).getTime(), fall = new Date(2024, 10, 3).getTime();
    const hoursOn = (d: number, h: WorkHours) => workSpans(d, h).map((s) => [new Date(s.start).getHours(), new Date(s.end).getHours(), (s.end - s.start) / 3_600_000]);
    expect(hoursOn(spring, early)).toEqual([[1, 6, 4]]);
    expect(hoursOn(fall, early)).toEqual([[1, 6, 6]]);
    expect(hoursOn(spring, week(ten, null, null, null, null, null, null, r(13, 14)))).toEqual([[10, 13, 3], [14, 19, 5]]);
    // Hours that only exist in the hour that is skipped leave nothing, not a stretch that ends before it starts.
    expect(workSpans(spring, week({ from: 120, to: 180 }, null, null, null, null, null, null)).every((s) => s.end > s.start)).toBe(true);
    expect(workingDays(new Date(2024, 2, 9, 12).getTime(), 2, week(ten, ten, null, null, null, null, null)).map(dayKey)).toEqual(["2024-03-10", "2024-03-11"]);
    expect(hoursFor(week(ten, null, null, null, null, null, null), { from: "2024-03-10", to: "2024-03-10" }, spring).days[0]?.hours).toEqual([{ start: "2024-03-10T10:00", end: "2024-03-10T19:00" }]);
  });
});

describe("for the other apps", () => {
  it("answers the days asked for, a week when none are, and at most a month", () => {
    const out = hoursFor(rosa, { from: "2024-02-07", to: "2024-02-09" }, at(5, 9));
    expect(out).toEqual({ own: true, days: [
      { day: "2024-02-07", off: false, hours: [{ start: "2024-02-07T10:00", end: "2024-02-07T12:00" }] },
      { day: "2024-02-08", off: false, hours: [{ start: "2024-02-08T10:00", end: "2024-02-08T13:00" }, { start: "2024-02-08T14:00", end: "2024-02-08T19:00" }] },
      { day: "2024-02-09", off: true, hours: [] },
    ] });
    expect(hoursFor(rosa, undefined, at(5, 9)).days.map((d) => d.day)).toEqual(Array.from({ length: 7 }, (_, i) => dayKey(addDays(startOfDay(at(5, 0)), i))));
    expect(hoursFor(rosa, { from: "2024-02-01", to: "2025-02-01" }, at(5, 9)).days).toHaveLength(31);
    expect(hoursFor(rosa, { from: "2024-02-09", to: "2024-02-07" }, at(5, 9)).days).toEqual([]);
    expect(hoursFor(rosa, { from: "x", to: 5 }, at(5, 9)).days).toHaveLength(7);
    expect(hoursFor(null, { from: "2024-02-09", to: "2024-02-10" }, at(5, 9))).toEqual({ own: false, days: [{ day: "2024-02-09", off: false, hours: [{ start: "2024-02-09T08:00", end: "2024-02-09T18:00" }] }, { day: "2024-02-10", off: true, hours: [] }] });
  });
  it("is what Focus's goal for the week reads", () => {
    const work = workDaysOf(hoursFor(rosa, { from: "2024-02-05", to: "2024-02-11" }, at(5, 9)));
    expect([...work].map(([d, w]) => [d.slice(-2), w.works])).toEqual([["05", true], ["06", true], ["07", true], ["08", true], ["09", false], ["10", false], ["11", true]]);
    expect(work.get("2024-02-07")?.ends).toBe(at(7, 12));
    // The common hours say nothing about when the day ends.
    expect(workDaysOf(hoursFor(null, { from: "2024-02-05", to: "2024-02-05" }, at(5, 9))).get("2024-02-05")).toEqual({ works: true });
  });
  it("is given to four of Mini's apps and to the person, never to an assistant or anyone else", () => {
    for (const appId of ["dev.mini.focus", "dev.mini.capital", "dev.mini.teamboard", "dev.mini.dashboard"]) {
      expect(mayReadHours({ kind: "app", appId })).toBe(true);
      expect(mayReadHours({ kind: "app", appId }, "task-1")).toBe(false);
      expect(mayReadHours({ kind: "agent", appId })).toBe(false);
    }
    expect(mayReadHours({ kind: "user" })).toBe(true);
    for (const a of [undefined, { kind: "app" }, { kind: "app", appId: "dev.mini.agent" }, { kind: "app", appId: "dev.mini.recipes" }, { kind: "app", appId: "dev.mini.people" }, { kind: "external", appId: "cli" }]) expect(mayReadHours(a)).toBe(false);
    expect(mayReadHours({ kind: "user" }, "task-1")).toBe(false);
  });
});
