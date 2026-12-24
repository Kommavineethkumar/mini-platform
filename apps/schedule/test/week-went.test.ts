// "Where the week went": what counts as this person's time, how it is added up, and what is said for a week that is over,
// going on or ahead.
import { describe, expect, it } from "vitest";
import { labsOf } from "../src/labs";
import { addDays, expandEvents, type Occurrence, type Person, type ScheduleEvent, type Stored } from "../src/model";
import { USUAL, type WorkHours } from "../src/workHours";
import { LINES, covered, weekWent, wentGoesBy, wentSaid, wentText } from "../src/weekWent";

const me: Person = { id: "u1", name: "Rico" }, asha: Person = { id: "u2", name: "Asha" };
const HOUR = 3_600_000;
// Monday is 5 February 2024.
const on = (d: number, h = 0, m = 0) => new Date(2024, 1, d, h, m).getTime();
const stored = (title: string, o: Partial<ScheduleEvent>, isPrivate = false): Stored =>
  ({ id: `${title}/${o.start}`, private: isPrivate, readOnly: false, value: { title, kind: "meeting", start: on(6, 9), end: on(6, 10), host: me, attendees: [], ...o } });
const at = (title: string, d: number, from: number, to: number, o: Partial<ScheduleEvent> = {}, isPrivate = false) => stored(title, { start: on(d, from), end: on(d, to), ...o }, isPrivate);
const went = (events: Stored[], now: number, o: { week?: number; who?: Person | null; declined?: (o: Occurrence) => boolean; hours?: WorkHours } = {}) => {
  const week = o.week ?? on(5);
  const occurrences = expandEvents(events, { start: addDays(week, -7), end: addDays(week, 7) });
  return weekWent({ occurrences, week, me: o.who === undefined ? me : o.who, declined: o.declined ?? (() => false), now, hours: o.hours ?? USUAL });
};
const inZone = <T,>(zone: string, run: () => T): T => {
  const prior = process.env.TZ;
  process.env.TZ = zone;
  try { return run(); } finally { if (prior === undefined) delete process.env.TZ; else process.env.TZ = prior; }
};
const goesBy = { onlyMe: "counted", answers: "read", offline: false, week: on(5), now: on(12, 9), hour12: true, hours: USUAL } as const;

it("counts each moment once", () => {
  expect(covered([{ start: 0, end: 10 }, { start: 5, end: 8 }, { start: 9, end: 12 }, { start: 20, end: 30 }], 2, 25)).toBe(15);
  expect(covered([], 0, 10)).toBe(0);
});

describe("a week that is over", () => {
  const events = [
    at("Planning", 5, 9, 11), at("Review", 5, 10, 12), // an hour of both
    at("Standup", 6, 9, 10, { repeat: "daily" }), at("standup ", 9, 15, 16),
    at("Asha alone", 6, 13, 17, { host: asha }), at("With Asha", 7, 13, 14, { host: asha, attendees: [me] }), at("Gym", 7, 19, 21, {}, true),
    at("Before", 1, 9, 12),
  ];
  const w = went(events, on(12, 9));
  it("adds up this person's own hours, those in working hours, and the week before", () => {
    // Planning and Review 3, Standup 6 days, standup 1, With Asha 1, Gym 2.
    expect([w.state, w.total / HOUR, w.before / HOUR]).toEqual(["over", 13, 3]);
    // Without the weekend's two and the evening's two.
    expect([w.worked / HOUR, w.workHours / HOUR]).toEqual([9, 50]);
    expect(w.open).toEqual({ start: on(6, 10), end: on(6, 18) });
  });
  it("groups a series and the same title, whatever the case, longest first", () => {
    expect(w.lines.map((l) => [l.title, l.ms / HOUR, l.times])).toEqual([["Standup", 7, 7], ["Gym", 2, 1], ["Planning", 2, 1], ["Review", 2, 1], ["With Asha", 1, 1]]);
    expect([w.shared, w.ownCounted, w.long]).toEqual([true, true, false]);
  });
  it("says it in plain sentences", () => {
    expect(wentSaid(w, on(12, 9), true)).toEqual([
      "13 hr in events.", "10 hr more than the week before (3 hr).", "9 hr of the 50 hr of working hours was in events.",
      "The longest open stretch in working hours was Tuesday 10 AM – 6 PM, 8 hr.",
    ]);
    const by = wentGoesBy(w, goesBy);
    expect(by).toContain("Counts the events you host or are on and your Only me events");
    expect(by).toContain("so the lines can come to more than the total");
    expect(by).toContain("Events you answered Can’t are left out.");
    expect(wentText({ title: "Where the week went: Feb 5 – 11", said: ["13 hr in events."], w, goesBy: "Counts yours." }))
      .toBe("Where the week went: Feb 5 – 11\n\n13 hr in events.\n\n- Standup: 7 hr, 7 times\n- Gym: 2 hr\n- Planning: 2 hr\n- Review: 2 hr\n- With Asha: 1 hr\n\nCounts yours.");
  });
  it("leaves out what was declined, and counts everything where the schedule is this person's", () => {
    expect(went(events, on(12, 9), { declined: (o) => o.value.title === "With Asha" }).lines.map((l) => l.title)).not.toContain("With Asha");
    expect(went(events, on(12, 9), { who: null }).total / HOUR).toBe(17);
  });
});

describe("a week that is not over", () => {
  const events = [at("Standup", 5, 9, 10), at("Long one", 7, 9, 12), at("Later", 8, 9, 12), at("Old", 0, 9, 10), at("Old later", 1, 9, 17)];
  it("counts up to now, beside the same part of the week before", () => {
    // Wednesday, an hour into the long one. A week earlier only what was before Wednesday 10 AM counts (31 January, 9 to 10).
    const w = went(events, on(7, 10));
    expect([w.state, w.total / HOUR, w.before / HOUR, w.workHours / HOUR, w.worked / HOUR]).toEqual(["now", 2, 1, 22, 2]);
    expect(w.lines.map((l) => l.title)).toEqual(["Long one", "Standup"]);
    expect(wentSaid(w, on(7, 10), true).slice(0, 3)).toEqual([
      "2 hr in events so far, up to Wednesday 10 AM.", "1 hr more than at the same point of the week before (1 hr).", "2 hr of the 22 hr of working hours so far was in events.",
    ]);
  });
  it("compares to the minute while an event goes on", () => {
    const now = on(7, 9, 30) + 45_000;
    expect(wentSaid(went([at("Standup", 1, 9, 10, { repeat: "daily", start: on(1, 9) - 7 * 24 * HOUR, end: on(1, 10) - 7 * 24 * HOUR })], now), now, true)[1]).toBe("The same as at the same point of the week before.");
  });
  it("says that no working hours have passed early on Monday", () => {
    expect(wentSaid(went([], on(5, 7)), on(5, 7), true)).toEqual(["No time in events so far, up to Monday 7 AM.", "The week before had none by then either.", "No working hours have passed yet."]);
  });
  it("calls a week ahead planned", () => {
    const w = went([at("Plan", 13, 9, 11), at("Now", 7, 9, 10)], on(7, 10), { week: on(12) });
    expect(wentSaid(w, on(7, 10), true)).toEqual([
      "2 hr planned in events.", "The week before comes to 1 hr, with what is still planned in it.", "2 hr of the 50 hr of working hours is in events.",
      "The longest open stretch in working hours is Monday 8 AM – 6 PM, 10 hr.",
    ]);
  });
});

it("counts only working hours of an event that lasts for days, and says so", () => {
  const w = went([stored("Conference", { start: on(8, 12), end: on(10, 17) }), at("Dinner", 8, 19, 21)], on(12, 9));
  // Thursday from noon and Friday; the night and Saturday are not hours in an event.
  expect([w.total / HOUR, w.worked / HOUR, w.long]).toEqual([18, 16, true]);
  expect(wentGoesBy(w, goesBy)).toContain("lasts a day or longer, only working hours count");
});

it("counts the part of an event that is in the week", () => {
  expect(went([stored("Night", { start: on(4, 22), end: on(5, 2) })], on(12, 9))).toMatchObject({ total: 2 * HOUR, before: 2 * HOUR });
});

it("names a few and sums up the rest", () => {
  const events = Array.from({ length: LINES + 2 }, (_, i) => at(`Event ${i}`, 5 + (i % 5), 8 + i % 9, 9 + i % 9));
  const w = went(events, on(12, 9));
  expect([w.lines.length, w.rest]).toEqual([LINES - 1, { titles: 3, ms: 3 * HOUR }]);
  expect(went(events.slice(2), on(12, 9)).lines).toHaveLength(LINES);
});

it("says when nothing was on, and when nothing was left open", () => {
  expect(wentSaid(went([], on(12, 9)), on(12, 9), true).slice(0, 3)).toEqual(["No time in events.", "The week before had none either.", "None of the 50 hr of working hours was in events."]);
  expect(wentSaid(went([at("All of it", 5, 0, 23, { repeat: "daily" })], on(12, 9)), on(12, 9), true)[3]).toBe("No open time was left in working hours.");
});

it("says when answers are missing or too old, and when Only me events are not counted", () => {
  const w = went([], on(12, 9));
  expect(wentGoesBy(w, { ...goesBy, answers: "missing" })).toContain("Your answers could not be read");
  expect(wentGoesBy(w, { ...goesBy, now: on(100) })).toContain("only kept for 30 days");
  expect(wentGoesBy(w, { ...goesBy, onlyMe: "missing", offline: true })).toMatch(/could not be opened, so they are not counted\. You are offline/);
  expect(wentGoesBy(w, { ...goesBy, onlyMe: "none", answers: "none" })).toMatch(/^Counts every event on this schedule, by the times/);
});

it("is right in a week the clocks change", () => {
  for (const [zone, y, m, d] of [["America/New_York", 2024, 2, 4], ["America/New_York", 2024, 9, 28], ["Europe/Rome", 2024, 2, 25]] as const) inZone(zone, () => {
    const day = new Date(y, m, d).getTime();
    const clockAt = (n: number, h: number) => new Date(y, m, d + n, h).getTime();
    const e: Stored = stored("Standup", { repeat: "daily", start: clockAt(-7, 9), end: clockAt(-7, 10) });
    const w = went([e], clockAt(8, 9), { week: day });
    expect([zone, w.total / HOUR, w.before / HOUR, w.worked / HOUR, w.workHours / HOUR]).toEqual([zone, 7, 7, 5, 50]);
  });
});

it("goes by the person's own working hours, without the break and days off", () => {
  const hours: WorkHours = { days: USUAL.days.map((_, d) => ({ on: d < 5, from: 600, to: 1140 })), rest: { from: 780, to: 840 } };
  const w = went([at("Long lunch", 6, 12, 15), at("Friday", 9, 10, 12), stored("Conference", { start: on(7, 9), end: on(8, 15) })], on(12, 9), { hours });
  // Sunday to Thursday, eight hours each. The conference takes Wednesday whole and four hours of Thursday; Tuesday's lunch hour is no working time.
  expect([w.workHours / HOUR, w.worked / HOUR]).toEqual([40, 14]);
  expect(w.open).toEqual({ start: on(5, 14), end: on(5, 19) });
  expect(wentGoesBy(w, { ...goesBy, hours })).toContain("Your working hours are Sunday to Thursday, 10 AM to 7 PM; 1 PM to 2 PM kept free.");
});

it("starts off", () => {
  expect(labsOf({}).weekWent).toBe(false);
  expect(labsOf({ labsWeekWent: true }).weekWent).toBe(true);
});
