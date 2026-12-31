// Schedules read from the calendar: every month, every few weeks, once (src/calendar.ts, joined to core.ts and worker.ts).
import { afterEach, describe, expect, it, vi } from "vitest";
import { calendarNote, dayInMonth, readDay, readMonthOn, writeMonthOn } from "../src/calendar";
import { type Routine, type RunRecord, type ScheduleForm, KEY, describeSchedule, formatWhen, hostSchedule, localParts, nextRoutinesWidget, nextRuns, prevRun, scheduleFromArgs, validateSchedule, zonedParts } from "../src/core";
import { routinesScreen } from "../src/launcherScreen";
import { keepOnce, onceLine, onceOver, overProblem } from "../src/once";
import { readRoutineStart, whenArgs } from "../src/offer";
import { nextRunOf } from "../src/skip";
import { planWeek } from "../src/week";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";

const must = <T,>(x: T | null | undefined): T => { if (x == null) throw new Error("Missing"); return x; };
const once: ScheduleForm = { kind: "once", date: "2027-01-05", at: "09:00" };
const NY = "America/New_York";
const monthly = (on: string, o: Partial<ScheduleForm> = {}): ScheduleForm => ({ kind: "monthly", on, at: "09:00", ...o });
/** The dates (in UTC) of the next runs of a form without a zone. */
const dates = (f: ScheduleForm, from: number, n: number) => nextRuns(f, 0, from, n).map((t) => new Date(t).toISOString().slice(0, 10));

afterEach(() => { vi.useRealTimers(); });

describe("which day of the month", () => {
  it("reads and writes the words", () => {
    for (const w of ["1", "31", "last day", "first monday", "last friday", "first working day", "last working day"]) { const on = readMonthOn(w); expect(on && writeMonthOn(on)).toBe(w); }
    expect(readMonthOn("the 15th")).toEqual({ by: "date", day: 15 });
    expect(readMonthOn("  Last   Working Day ")).toEqual({ by: "workday", nth: -1 });
    for (const w of ["0", "32", "fifth monday", "second working day", "someday", "", null, {}, "1".repeat(50)]) expect(readMonthOn(w)).toBeNull();
  });
  it("finds the last working day and the first Monday", () => {
    // January 2027 ends on a Sunday, February starts on a Monday.
    expect(dayInMonth({ by: "workday", nth: -1 }, 2027, 1)).toBe(29);
    expect(dayInMonth({ by: "weekday", nth: 1, wd: 1 }, 2027, 2)).toBe(1);
    expect(dayInMonth({ by: "weekday", nth: -1, wd: 0 }, 2027, 1)).toBe(31);
    expect(dayInMonth({ by: "weekday", nth: 4, wd: 0 }, 2027, 1)).toBe(24);
    expect(dayInMonth({ by: "workday", nth: 1 }, 2027, 5)).toBe(3); // 1 May is a Saturday
  });
});

describe("next runs", () => {
  it("runs on the last day where a month has no 31st, and on 28 February when there is no 29th", () => {
    expect(dates(monthly("31"), Date.UTC(2027, 0, 31, 10), 4)).toEqual(["2027-02-28", "2027-03-31", "2027-04-30", "2027-05-31"]);
    expect(dates(monthly("29"), Date.UTC(2027, 1, 1), 1)).toEqual(["2027-02-28"]);
    expect(dates(monthly("29"), Date.UTC(2028, 1, 1), 1)).toEqual(["2028-02-29"]);
    expect(calendarNote(monthly("31"))).toBe("In shorter months it runs on the last day.");
    expect(calendarNote(monthly("29"))).toContain("not in a leap year");
    expect(calendarNote(monthly("28"))).toBeNull();
  });
  it("gives sixteen months for the host, over a year's end", () => {
    const all = dates(monthly("1"), Date.UTC(2026, 11, 24), 16);
    expect(all).toHaveLength(16);
    expect([all[0], all[1], all[15]]).toEqual(["2027-01-01", "2027-02-01", "2028-04-01"]);
  });
  it("keeps 09:00 at 09:00 across daylight saving, for a month and for two weeks", () => {
    const wall = (t: number) => { const p = zonedParts(t, NY); return `${p.m}/${p.d} ${p.h}:${p.min}`; };
    const from = Date.UTC(2027, 1, 20);
    const m = nextRuns(monthly("last day", { timeZone: NY }), 0, from, 2);
    expect(m.map(wall)).toEqual(["2/28 9:0", "3/31 9:0"]);
    expect(m.map((t) => new Date(t).getUTCHours())).toEqual([14, 13]);
    const w = nextRuns({ kind: "weeks", every: 2, date: "2027-03-02", at: "09:00", timeZone: NY }, 0, from, 2);
    expect(w.map(wall)).toEqual(["3/2 9:0", "3/16 9:0"]);
    expect(w.map((t) => new Date(t).getUTCHours())).toEqual([14, 13]);
  });
  it("counts the weeks from the chosen day, long past or still to come", () => {
    const f: ScheduleForm = { kind: "weeks", every: 2, date: "2026-12-08", at: "09:00" };
    expect(dates(f, Date.UTC(2026, 11, 22, 8), 2)).toEqual(["2026-12-22", "2027-01-05"]);
    expect(dates(f, Date.UTC(2026, 11, 22, 9), 2)).toEqual(["2027-01-05", "2027-01-19"]);
    expect(dates({ ...f, every: 4, date: "2027-06-01" }, Date.UTC(2026, 11, 22), 2)).toEqual(["2027-06-01", "2027-06-29"]);
  });
  it("runs once, and knows the slot a run belongs to", () => {
    const f: ScheduleForm = { kind: "once", date: "2027-01-05", at: "14:30" };
    expect(nextRuns(f, 60, Date.UTC(2026, 11, 24), 3)).toEqual([Date.UTC(2027, 0, 5, 13, 30)]);
    expect(nextRuns(f, 60, Date.UTC(2027, 0, 5, 13, 30), 3)).toEqual([]);
    expect(prevRun(f, 60, Date.UTC(2027, 0, 5, 18))).toBe(Date.UTC(2027, 0, 5, 13, 30));
    expect(prevRun(f, 60, Date.UTC(2027, 0, 5, 13))).toBeUndefined();
    expect(prevRun(monthly("31"), 0, Date.UTC(2027, 2, 1))).toBe(Date.UTC(2027, 1, 28, 9));
    expect(prevRun({ kind: "weeks", every: 3, date: "2027-01-01", at: "09:00" }, 0, Date.UTC(2027, 0, 30))).toBe(Date.UTC(2027, 0, 22, 9));
  });
});

describe("every 2, 3, 6 or 12 months", () => {
  const apart = (on: string, every: number, date: string, o: Partial<ScheduleForm> = {}) => monthly(on, { every, date, ...o });
  it("leaves out the months between, over a year's end, from a month long past", () => {
    expect(dates(apart("first monday", 3, "2025-01-20"), Date.UTC(2026, 11, 24), 5)).toEqual(["2027-01-04", "2027-04-05", "2027-07-05", "2027-10-04", "2028-01-03"]);
    expect(dates(apart("4", 12, "2020-05-01"), Date.UTC(2027, 4, 4, 9), 2)).toEqual(["2028-05-04", "2029-05-04"]); // this year's is just over
    expect(dates(apart("4", 12, "2020-05-01"), Date.UTC(2027, 4, 4, 8), 1)).toEqual(["2027-05-04"]);
    expect(dates(apart("1", 2, "2026-12-24"), Date.UTC(2026, 11, 24), 3)).toEqual(["2027-02-01", "2027-04-01", "2027-06-01"]);
    expect(dates(apart("1", 6, "2026-03-01"), Date.UTC(2026, 11, 24), 2)).toEqual(["2027-03-01", "2027-09-01"]);
  });
  it("starts in the month it counts from when that is still to come, and has no run before it", () => {
    const f = apart("15", 3, "2027-08-31");
    expect(dates(f, Date.UTC(2026, 11, 24), 2)).toEqual(["2027-08-15", "2027-11-15"]);
    expect(prevRun(f, 0, Date.UTC(2027, 7, 15, 8))).toBeUndefined();
    expect(prevRun(f, 0, Date.UTC(2027, 7, 15, 9))).toBe(Date.UTC(2027, 7, 15, 9));
  });
  it("month ends: the 31st, 29 February, the last weekday", () => {
    expect(dates(apart("31", 3, "2026-11-01"), Date.UTC(2026, 11, 1), 4)).toEqual(["2027-02-28", "2027-05-31", "2027-08-31", "2027-11-30"]);
    expect(dates(apart("29", 12, "2024-02-29"), Date.UTC(2026, 11, 1), 2)).toEqual(["2027-02-28", "2028-02-29"]);
    expect(dates(apart("last friday", 6, "2027-01-01"), Date.UTC(2026, 11, 24), 3)).toEqual(["2027-01-29", "2027-07-30", "2028-01-28"]);
  });
  it("keeps 09:00 at 09:00 across daylight saving, and gives the host sixteen dates years ahead", () => {
    const f = apart("last day", 3, "2027-02-01", { timeZone: NY }), from = Date.UTC(2027, 1, 20);
    expect(nextRuns(f, 0, from, 2).map((t) => { const p = zonedParts(t, NY); return [p.m, p.d, p.h, new Date(t).getUTCHours()]; })).toEqual([[2, 28, 9, 14], [5, 31, 9, 13]]);
    const slots = hostSchedule(f, 0, from).args.calendarSlots as number[];
    expect(slots).toHaveLength(16);
    expect(zonedParts(must(slots[15]), NY)).toMatchObject({ y: 2030, m: 11, d: 30, h: 9 });
  });
  it("knows the run it missed: the last month it runs in, not the month before", () => {
    expect(prevRun(apart("5", 3, "2026-01-01"), 0, Date.UTC(2027, 2, 20))).toBe(Date.UTC(2027, 0, 5, 9));
    expect(prevRun(apart("5", 12, "2026-12-01"), 0, Date.UTC(2027, 0, 1))).toBe(Date.UTC(2026, 11, 5, 9));
  });
  it("skipping its next run comes back a quarter later, and a year on for one that runs once a year", () => {
    const skipped = (f: ScheduleForm, nextAt: number, now: number) => nextRunOf({ enabled: true, schedule: f, tzOffsetMinutes: 0, skipUntil: nextAt + 1, host: { nextAt } }, now);
    expect(skipped(apart("1", 3, "2027-01-01"), Date.UTC(2027, 0, 1, 9), Date.UTC(2026, 11, 24))).toBe(Date.UTC(2027, 3, 1, 9));
    expect(skipped(apart("1", 12, "2027-01-01"), Date.UTC(2027, 0, 1, 9), Date.UTC(2026, 11, 24))).toBe(Date.UTC(2028, 0, 1, 9));
  });
  it("says it plainly, with what a short month does only where one is among its months", () => {
    expect(describeSchedule(apart("first monday", 3, "2027-01-01"))).toBe("Every 3 months on the first Monday at 09:00");
    expect(describeSchedule(apart("4", 12, "2027-05-20"))).toBe("Every year on 4 May at 09:00");
    expect(describeSchedule(apart("last working day", 12, "2027-06-01"))).toBe("Every year on the last working day of June at 09:00");
    expect(describeSchedule(monthly("15", { every: 1 }))).toBe("On the 15th of each month at 09:00");
    expect(calendarNote(apart("31", 6, "2027-01-01"))).toBeNull(); // January and July have one
    expect(calendarNote(apart("31", 3, "2027-01-01"))).toBe("In shorter months it runs on the last day.");
    expect(calendarNote(apart("29", 3, "2027-01-01"))).toBeNull();
    expect(calendarNote(apart("29", 3, "2027-02-01"))).toContain("not in a leap year");
    expect(calendarNote(apart("29", 12, "2024-02-01"))).toBe("In a year without 29 February it runs on the 28th.");
    expect(calendarNote(apart("31", 12, "2027-06-01"))).toBe("June is shorter, so it runs on its last day.");
    expect(calendarNote(apart("31", 12, "2027-05-01"))).toBeNull();
  });
  it("refuses another number of months, and one that does not say which it counts from", () => {
    expect(validateSchedule(apart("1", 5, "2027-01-01"))).toBe("Every 1, 2, 3, 6 or 12 months.");
    expect(validateSchedule(monthly("1", { every: 3 }))).toBe("Choose the month it counts from.");
    expect([nextRuns(apart("1", 0, "2027-01-01"), 0, 0), prevRun(monthly("1", { every: 3 }), 0, 0), describeSchedule(monthly("1", { every: 3 }))]).toEqual([[], undefined, "Not set"]);
  });
  it("takes an agent's months, and says what is missing", () => {
    expect(scheduleFromArgs({ monthly: "first monday", months: 3, from: "2027-01-01" })).toEqual({ kind: "monthly", on: "first monday", at: "09:00", every: 3, date: "2027-01-01" });
    expect(scheduleFromArgs({ monthly: "4", months: 1, from: "2027-01-01" })).toEqual({ kind: "monthly", on: "4", at: "09:00" });
    expect(() => scheduleFromArgs({ monthly: "4", months: 12 })).toThrow("give from");
    expect(() => scheduleFromArgs({ monthly: "4", months: 4, from: "2027-01-01" })).toThrow("Every 1, 2, 3, 6 or 12 months.");
    expect(() => scheduleFromArgs({ daily: "09:00", months: 3 })).toThrow("goes with monthly");
  });
  it("runs, missed, once: a window two months after it is not one of its own", async () => {
    vi.useFakeTimers({ now: Date.UTC(2026, 11, 24), toFake: ["Date"] });
    const f = fakeCtx({ cas: true, actions: [{ id: "notes.create.v1", appId: "dev.mini.notes", sideEffect: "local" }], invoke: () => ({ id: "n_1" }) });
    await worker["recipes.save.v1"]({ recipe: { title: "Tax", mode: "ask", actions: ["notes.create.v1"], steps: [{ action: "notes.create.v1", input: { text: "x" } }] } as never }, f.ctx);
    const { routine } = await worker["recipes.routine.create.v1"]({ recipeId: "tax", monthly: "5", months: 3, from: "2027-01-01", tzOffsetMinutes: 0 } as never, f.ctx);
    expect(routine.schedule).toEqual({ kind: "monthly", on: "5", at: "09:00", every: 3, date: "2027-01-01" });
    expect(f.sched.get(routine.id)).toMatchObject({ missed: "once", catchUp: true });
    expect(f.sched.get(routine.id).calendarSlots.slice(0, 2)).toEqual([Date.UTC(2027, 0, 5, 9), Date.UTC(2027, 3, 5, 9)]);
    // Mini was closed over its day: the host starts that window late, and the routine goes on in April.
    vi.setSystemTime(Date.UTC(2027, 1, 20, 12));
    const fire = () => worker["recipes.routine.fire.v1"]({ routineId: routine.id, scheduledFor: Date.UTC(2027, 0, 5, 9) }, f.ctx);
    expect((await fire()).status).toBe("ok");
    expect((await fire()).status).toBe("skipped");
    expect(f.invoked).toHaveLength(1);
    expect(f.sched.get(routine.id).calendarSlots[0]).toBe(Date.UTC(2027, 3, 5, 9));
  });
});

describe("words and checks", () => {
  it("says the schedule plainly", () => {
    expect(describeSchedule(monthly("15"))).toBe("On the 15th of each month at 09:00");
    expect(describeSchedule(monthly("first monday"))).toBe("On the first Monday of each month at 09:00");
    expect(describeSchedule(monthly("last working day"))).toBe("On the last working day of each month at 09:00");
    expect(describeSchedule({ kind: "weeks", every: 2, date: "2027-01-05", at: "09:00" })).toBe("Every 2 weeks on Tuesday at 09:00");
    expect(describeSchedule({ kind: "once", date: "2027-01-05", at: "09:00" })).toBe("Once, on Tuesday 5 January 2027 at 09:00");
  });
  it("refuses what is not a day, and never throws on a stored form that lost its fields", () => {
    expect(validateSchedule({ kind: "monthly", at: "09:00" })).toBe("Choose which day of the month.");
    expect(validateSchedule({ kind: "once", date: "2027-02-30", at: "09:00" })).toBe("Choose the day it runs.");
    expect(validateSchedule({ kind: "weeks", every: 0, date: "2027-02-01", at: "09:00" })).toBe("Every 1 to 52 weeks.");
    expect(validateSchedule({ kind: "once", date: "2027-02-01" })).toBe("Pick a time like 08:30.");
    expect(readDay("2027-13-01")).toBeNull();
    const broken = { kind: "weeks" } as ScheduleForm;
    expect([nextRuns(broken, 0, 0), prevRun(broken, 0, 0), describeSchedule(broken)]).toEqual([[], undefined, "Not set"]);
  });
  it("shows a date for a run a week or more ago, and the year for one far off", () => {
    const now = Date.UTC(2026, 11, 24, 12);
    expect(formatWhen(Date.UTC(2026, 10, 30, 9), 0, now)).toBe("Mon 30 Nov 09:00");
    expect(formatWhen(Date.UTC(2027, 0, 5, 9), 0, now)).toBe("Tue 5 Jan 09:00");
    expect(formatWhen(Date.UTC(2028, 0, 5, 9), 0, now)).toBe("Wed 5 Jan 2028 09:00");
  });
  it("takes an agent's arguments, one way of saying when at a time", () => {
    expect(scheduleFromArgs({ monthly: "Last working day", at: "17:00" })).toEqual({ kind: "monthly", on: "last working day", at: "17:00" });
    expect(scheduleFromArgs({ monthly: 15 })).toEqual({ kind: "monthly", on: "15", at: "09:00" });
    expect(scheduleFromArgs({ weeks: 2, from: "2027-01-05", at: "08:00" })).toEqual({ kind: "weeks", every: 2, date: "2027-01-05", at: "08:00" });
    expect(scheduleFromArgs({ once: "2027-01-05" })).toEqual({ kind: "once", date: "2027-01-05", at: "09:00" });
    expect(() => scheduleFromArgs({ monthly: "sometimes" })).toThrow(/day of the month/);
    expect(() => scheduleFromArgs({ weeks: 2 })).toThrow("give from, the first day it runs");
    expect(() => scheduleFromArgs({ monthly: "1", daily: "09:00" })).toThrow(/exactly one/);
  });
});

describe("a recipe offered with a schedule", () => {
  const kinds: ScheduleForm[] = [monthly("last working day"), monthly("first monday", { every: 3, date: "2027-01-01" }), { kind: "weeks", every: 2, date: "2027-01-05", at: "08:00" }, once];
  it("carries the calendar choices there and back, and drops one that is not whole", () => {
    for (const f of kinds) {
      expect(scheduleFromArgs(whenArgs(f) as Record<string, unknown>)).toEqual(f);
      expect(readRoutineStart({ schedule: { ...f, extra: "x" } })).toEqual({ schedule: f });
    }
    expect(readRoutineStart({ schedule: { kind: "monthly", on: "someday", at: "09:00" } })).toEqual({});
    // Every 3 months, of what: dropped rather than taken for every month.
    expect(readRoutineStart({ schedule: { kind: "monthly", on: "1", at: "09:00", every: 3 } })).toEqual({});
  });
});

describe("the host's side", () => {
  it("is given the exact dates, with or without a zone", () => {
    const from = Date.UTC(2026, 11, 24);
    const plain = hostSchedule(monthly("1"), 330, from);
    expect(plain).toMatchObject({ zoned: true, tzOffsetMinutes: 330, args: { cron: "0 9 1 1 *" } });
    expect(plain.args.calendarSlots).toHaveLength(16);
    const once = hostSchedule({ kind: "once", date: "2027-01-05", at: "09:00", timeZone: NY }, 0, from);
    expect(once).toMatchObject({ tzOffsetMinutes: -300, args: { calendarSlots: [Date.UTC(2027, 0, 5, 14)] } });
    // Over: it keeps its day, so the host wakes the routine and the routine can say so.
    expect(hostSchedule({ kind: "once", date: "2020-01-05", at: "09:00" }, 0, from).args.calendarSlots).toEqual([Date.UTC(2020, 0, 5, 9)]);
  });
});

const NOW = Date.UTC(2027, 0, 5, 9, 0, 1);
async function onceRoutine(over: { fail?: boolean; respectFocus?: boolean; focus?: () => unknown } = {}) {
  vi.useFakeTimers();
  vi.setSystemTime(NOW - 86_400_000);
  const f = fakeCtx({ actions: [{ id: "notes.create.v1", appId: "dev.mini.notes", sideEffect: "local" }], invoke: (a) => { if (a.startsWith("focus.")) return over.focus?.(); if (over.fail) throw new Error("Notes is off"); return { id: "n_1" }; } });
  await worker["recipes.save.v1"]({ recipe: { title: "Remind", mode: "ask", actions: ["notes.create.v1"], steps: [{ action: "notes.create.v1", input: { text: "x" } }] } as never }, f.ctx);
  const { routine } = await worker["recipes.routine.create.v1"]({ recipeId: "remind", once: "2027-01-05", at: "09:00", tzOffsetMinutes: 0, respectFocus: over.respectFocus }, f.ctx);
  vi.setSystemTime(NOW);
  const kept = () => f.store.get(KEY.routine + routine.id) as Routine;
  const fire = (input: Record<string, unknown> = {}) => worker["recipes.routine.fire.v1"]({ routineId: routine.id, scheduledFor: Date.UTC(2027, 0, 5, 9), ...input }, f.ctx);
  const toasts = () => f.caps.filter((c) => c.capability === "notify").map((c) => c.args.text as string);
  const runs = () => f.invoked.filter((i) => i.action === "notes.create.v1").length;
  return { ...f, id: routine.id, kept, fire, toasts, runs };
}

describe("a window the host starts again, because Mini stopped before it had an answer", () => {
  async function monthlyRoutine(invoke: (n: number) => unknown) {
    vi.useFakeTimers({ now: NOW - 86_400_000, toFake: ["Date"] });
    let n = 0;
    const f = fakeCtx({ cas: true, actions: [{ id: "notes.create.v1", appId: "dev.mini.notes", sideEffect: "local" }], invoke: () => invoke(++n) });
    await worker["recipes.save.v1"]({ recipe: { title: "Rent", mode: "ask", actions: ["notes.create.v1"], steps: [{ action: "notes.create.v1", input: { text: "x" } }, { action: "notes.create.v1", input: { text: "y" } }] } as never }, f.ctx);
    const { routine } = await worker["recipes.routine.create.v1"]({ recipeId: "rent", monthly: "5", at: "09:00", tzOffsetMinutes: 0 } as never, f.ctx);
    vi.setSystemTime(NOW);
    const fire = (at = Date.UTC(2027, 0, 5, 9)) => worker["recipes.routine.fire.v1"]({ routineId: routine.id, scheduledFor: at }, f.ctx);
    return { ...f, id: routine.id, fire, runs: () => f.invoked.length, history: () => (f.store.get(KEY.history + routine.id) ?? []) as RunRecord[] };
  }
  it("does not do its steps a second time when that run was over", async () => {
    const r = await monthlyRoutine(() => ({ id: "n_1" }));
    await r.fire();
    expect((await r.fire()).status).toBe("skipped");
    expect(r.runs()).toBe(2);
    expect(r.history().map((h) => h.status)).toEqual(["ok"]);
    vi.setSystemTime(Date.UTC(2027, 1, 5, 9));
    await r.fire(Date.UTC(2027, 1, 5, 9)); // the next month is another one
    expect(r.runs()).toBe(4);
  });
  it("keeps the run that was cut off, from where it can go on, and goes on with the next dates", async () => {
    const r = await monthlyRoutine((n) => (n === 1 ? { id: "n_1" } : new Promise(() => undefined))); // Mini stops during the second step
    void r.fire();
    await vi.waitFor(() => expect(r.runs()).toBe(2));
    r.sched.delete(r.id);
    vi.setSystemTime(NOW + 60_000);
    await r.fire();
    expect(r.runs()).toBe(2);
    expect(r.history()).toHaveLength(1);
    expect(r.history()[0]).toMatchObject({ status: "partial", summary: expect.stringContaining("The steps before it are done."), retry: { step: 1 } });
    expect(r.sched.get(r.id).calendarSlots[0]).toBe(Date.UTC(2027, 1, 5, 9));
  });
});

describe("a one-time routine", () => {
  it("runs, turns itself off and says so", async () => {
    const r = await onceRoutine();
    expect(r.sched.get(r.id)).toMatchObject({ enabled: true, missed: "once", calendarSlots: [Date.UTC(2027, 0, 5, 9)] });
    expect((await r.fire()).status).toBe("ok");
    expect(r.kept()).toMatchObject({ enabled: false, ranOnce: NOW });
    expect(r.kept().pausedReason).toBeUndefined();
    expect(r.sched.get(r.id).enabled).toBe(false);
    expect(r.toasts()).toEqual(["Remind: 1/1 step done. It was to run once, so it is off now."]);
    expect(onceLine(r.kept())).toBe("It ran, so it is off now");
    // delivered again: it does not run a second time
    await r.fire();
    expect(r.runs()).toBe(1);
  });
  it("is off after a run that failed too, and that run needs a look", async () => {
    const r = await onceRoutine({ fail: true });
    await expect(r.fire()).rejects.toThrow(/Notes is off/);
    expect(r.kept()).toMatchObject({ enabled: false, ranOnce: NOW });
    const { routines } = await worker["recipes.routines.list.v1"]({}, r.ctx);
    const w = nextRoutinesWidget(routines, () => "Remind", {}, NOW);
    expect(w.items?.[0]).toMatchObject({ tint: "danger", subtitle: expect.stringContaining("Failed.") });
    expect(w.actions?.[0]).toMatchObject({ id: "recipes.routine.run.v1", label: "Run again" });
  });
  it("a Run now before its day leaves it on, and its one run cannot be skipped", async () => {
    const r = await onceRoutine();
    await expect(worker["recipes.routine.skip.v1"]({ id: r.id }, r.ctx)).rejects.toThrow("runs one time only");
    vi.setSystemTime(NOW - 3_600_000);
    await r.fire({ manual: true });
    expect(r.kept()).toMatchObject({ enabled: true });
    expect(r.kept().ranOnce).toBeUndefined();
  });
  it("says it was missed when its day went by without a run", async () => {
    const r = await onceRoutine();
    vi.setSystemTime(NOW + 30 * 3_600_000);
    await r.fire({ calendarRefresh: true, scheduledFor: NOW });
    expect(r.runs()).toBe(0);
    expect(r.kept()).toMatchObject({ enabled: false, pausedReason: "Missed: Mini could not run it on Tuesday 5 January 2027 at 09:00." });
    expect(r.toasts()).toEqual(["Remind did not run. Missed: Mini could not run it on Tuesday 5 January 2027 at 09:00."]);
    await expect(worker["recipes.routine.resume.v1"]({ id: r.id }, r.ctx)).rejects.toThrow("Its one date is over.");
  });
  it("held back by Focus, it stays on and runs when the session ends", async () => {
    let on = true;
    const r = await onceRoutine({ respectFocus: true, focus: () => (on ? { status: "active", remainingSeconds: 5400 } : { status: "idle" }) });
    expect((await r.fire()).note).toBe("Deferred during Focus");
    expect(r.kept().enabled).toBe(true);
    vi.setSystemTime(NOW + 3_600_000);
    await r.fire({ calendarRefresh: true, scheduledFor: NOW }); // the host's hourly wake finds it still waiting
    expect(r.kept().enabled).toBe(true);
    on = false;
    vi.setSystemTime(NOW + 5_460_000);
    expect((await r.fire({ deferred: true, scheduledFor: undefined })).status).toBe("ok");
    expect(r.runs()).toBe(1);
    expect(r.kept()).toMatchObject({ enabled: false, ranOnce: NOW + 5_460_000 });
  });
  it("cannot be made for a time that is over", async () => {
    const r = await onceRoutine();
    await expect(worker["recipes.routine.create.v1"]({ recipeId: "remind", once: "2027-01-05", at: "08:00", tzOffsetMinutes: 0 }, r.ctx)).rejects.toThrow("That time has passed.");
    expect([...r.store.keys()].filter((k) => k.startsWith(KEY.routine))).toHaveLength(1);
  });
  it("a new date turns it on again; anything else leaves it as it is", () => {
    const off = { schedule: once, tzOffsetMinutes: 0, enabled: false, ranOnce: NOW } as Routine;
    expect(onceOver(off, NOW)).toBe(true);
    const later = keepOnce(off, { ...off, schedule: { ...once, date: "2027-02-05" }, skipUntil: 9 }, NOW);
    expect(later).toMatchObject({ enabled: true });
    expect([later.ranOnce, later.skipUntil]).toEqual([undefined, undefined]);
    expect(keepOnce(off, { ...off, label: "New name" }, NOW)).toMatchObject({ enabled: false, ranOnce: NOW, label: "New name" });
    const paused = { ...off, schedule: monthly("1"), ranOnce: undefined, skipUntil: 9 } as Routine; // the person paused it
    expect(keepOnce(paused, { ...paused, schedule: monthly("2") }, NOW)).toMatchObject({ enabled: false, skipUntil: 9 });
    expect(overProblem(once, 0, NOW)).toBe("That time has passed. Choose a later one.");
  });
});

describe("what lists routines", () => {
  const base = { recipeId: "x", inputs: {}, tzOffsetMinutes: 0, notify: "toast", allow: [], createdAt: 1, updatedAt: 1 } as const;
  const rt = (o: Partial<Routine> & { host?: { nextAt: number } }) => ({ id: "r", label: "R", enabled: true, schedule: once, ...base, ...o }) as unknown as Routine & { host?: { nextAt: number } };
  it("never takes the host's wake-up of a one-time routine for a run", () => {
    expect(nextRunOf(rt({ host: { nextAt: NOW + 3_600_000 } }), NOW)).toBeUndefined();
    expect(nextRunOf(rt({ host: { nextAt: Date.UTC(2027, 0, 5, 9) } }), NOW - 7_200_000)).toBe(Date.UTC(2027, 0, 5, 9));
  });
  it("puts them on their day in the week, and a finished one is not called paused", () => {
    const week = planWeek([rt({ id: "a", schedule: monthly("7") }), rt({ id: "b", schedule: { kind: "weeks", every: 2, date: "2026-12-25", at: "10:00" } }), rt({ id: "c", enabled: false, ranOnce: NOW })], { tz: 0 }, NOW);
    expect(week.days.flatMap((d) => d.entries.map((e) => `${d.name} ${e.time} ${e.id}`))).toEqual(["Thu 7 Jan 09:00 a", "Fri 8 Jan 10:00 b"]);
    expect(week.paused).toBe(0);
  });
  it("leaves a finished one out of what runs next, and offers no Resume for it in the launcher", () => {
    const done = rt({ enabled: false, ranOnce: NOW });
    expect(nextRoutinesWidget([done], () => "R", {}, NOW).kind).toBe("empty");
    const screen = routinesScreen([done], () => "R", NOW) as { items: { tags?: { text: string }[]; actions?: { title: string }[] }[] };
    expect(screen.items[0]?.tags?.map((t) => t.text)).toEqual(["Ran once"]);
    expect(screen.items[0]?.actions?.map((a) => a.title)).toEqual(["Open routine", "Run now", "Delete routine"]);
  });
  it("reads the wall clock of a routine without a zone at its fixed offset", () => {
    const [t = 0] = nextRuns(monthly("1"), 330, Date.UTC(2026, 11, 24), 1);
    expect(localParts(t, 330)).toMatchObject({ m: 1, d: 1, h: 9, min: 0 });
  });
});
