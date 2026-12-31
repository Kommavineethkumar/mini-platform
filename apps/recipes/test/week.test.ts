// "Your week of routines" (Labs): seven days in the device's own time, right over daylight saving and midnight.
import { describe, expect, it } from "vitest";
import type { RunRecord, ScheduleForm } from "../src/core";
import { type Clock, type WeekRoutine, bandWords, clashWords, dayStarts, planWeek } from "../src/week";

const LA: Clock = { zone: "America/Los_Angeles", tz: -480 };
const UTC: Clock = { tz: 0 };
const HOUR = 3_600_000;
const r = (id: string, schedule: ScheduleForm, o: Partial<WeekRoutine> = {}): WeekRoutine => ({ id, label: id.toUpperCase(), enabled: true, schedule, tzOffsetMinutes: 0, ...o });
const run = (at: number, o: Partial<RunRecord> = {}): RunRecord => ({ id: `run${at}`, recipeId: "x", at, durationMs: 1, via: "schedule", status: "ok", summary: "", steps: [], ...o });
const times = (w: ReturnType<typeof planWeek>) => w.days.map((d) => d.entries.map((e) => `${e.time} ${e.label}${e.ran ? ` ${e.ran}` : ""}`));
/** Wednesday 9 December 2026, 10:00 UTC. */
const WED = Date.UTC(2026, 11, 9, 10);

describe("days", () => {
  it("start at local midnight, with a 25 hour and a 23 hour day where the clocks change", () => {
    const back = dayStarts(LA, Date.UTC(2026, 9, 31, 20)); // 31 October; clocks go back on 1 November 2026
    expect(back.map((t, i) => (i ? (t - (back[i - 1] as number)) / HOUR : 0)).slice(1)).toEqual([24, 25, 24, 24, 24, 24, 24]);
    const on = dayStarts(LA, Date.UTC(2026, 2, 7, 20)); // clocks go forward on 8 March 2026
    expect(on.map((t, i) => (i ? (t - (on[i - 1] as number)) / HOUR : 0)).slice(1)).toEqual([24, 23, 24, 24, 24, 24, 24]);
  });
  it("are named across a month and a year, from today on this device and not in UTC", () => {
    const w = planWeek([], LA, Date.UTC(2026, 11, 30, 3)); // still 29 December in Los Angeles
    expect(w.days.map((d) => d.name)).toEqual(["Today", "Tomorrow", "Thu 31 Dec", "Fri 1 Jan", "Sat 2 Jan", "Sun 3 Jan", "Mon 4 Jan"]);
    expect(w.now).toBe("19:00");
  });
  it("a day whose midnight never happens still starts once and has the right name", () => {
    const beirut: Clock = { zone: "Asia/Beirut", tz: 120 }; // 29 March 2026: 00:00 becomes 01:00
    const w = planWeek([r("a", { kind: "daily", at: "00:30", timeZone: "Asia/Beirut" })], beirut, Date.UTC(2026, 2, 27, 10));
    expect(w.days[2]?.name).toBe("Sun 29 Mar");
    expect(times(w).slice(0, 4)).toEqual([[], ["00:30 A"], ["01:00 A"], ["00:30 A"]]);
  });
});

describe("times", () => {
  it("a daily time stays at its wall clock over a change of the clocks, once a day", () => {
    for (const from of [Date.UTC(2026, 9, 30, 20), Date.UTC(2026, 2, 6, 20)]) {
      const w = planWeek([r("a", { kind: "daily", at: "09:00", timeZone: "America/Los_Angeles" })], LA, from);
      expect(times(w)).toEqual([[], ...Array.from({ length: 6 }, () => ["09:00 A"])]);
    }
  });
  it("another zone's routine is put on this device's day and says its own clock", () => {
    const w = planWeek([r("a", { kind: "days", days: [1], at: "09:00", timeZone: "Asia/Tokyo" })], LA, Date.UTC(2026, 11, 9, 20));
    const i = w.days.findIndex((d) => d.entries.length);
    expect(w.days[i]?.name).toBe("Sun 13 Dec"); // Monday morning in Tokyo
    expect(w.days[i]?.entries).toEqual([{ id: "a", label: "A", at: Date.UTC(2026, 11, 14), time: "16:00", own: "09:00 in Tokyo" }]);
    const same = planWeek([r("a", { kind: "daily", at: "09:00", timeZone: "Europe/Paris" })], { zone: "Europe/Berlin", tz: 60 }, WED);
    expect(same.days[1]?.entries[0]?.own).toBeUndefined();
  });
  it("weekdays leave the weekend empty, and a time at midnight belongs to the day it starts", () => {
    expect(times(planWeek([r("a", { kind: "weekdays", at: "09:00" })], UTC, WED)).map((d) => d.length)).toEqual([0, 1, 1, 0, 0, 1, 1]);
    expect(times(planWeek([r("a", { kind: "daily", at: "00:00" })], UTC, WED)).map((d) => d.length)).toEqual([0, 1, 1, 1, 1, 1, 1]);
  });
  it("earlier today shows what ran and how it ended, by hand or not, and nothing from yesterday", () => {
    const h = [run(WED - HOUR, { status: "error" }), run(WED - 2 * HOUR, { via: "manual" }), run(WED - 11 * HOUR)];
    const w = planWeek([r("a", { kind: "daily", at: "18:00" }, { history: h })], UTC, WED);
    expect(times(w)[0]).toEqual(["08:00 A ok", "09:00 A error", "18:00 A"]);
    expect(w.days[0]?.entries[0]?.byHand).toBe(true);
  });
  it("a schedule that is not valid, or has no routines, breaks nothing", () => {
    const w = planWeek([r("a", { kind: "daily", at: "99:00" }), r("b", { kind: "minutes", every: 0 }), r("c", { kind: "days", at: "09:00", days: [] })], UTC, WED);
    expect(w.days.every((d) => !d.entries.length && !d.bands.length)).toBe(true);
  });
});

describe("routines that repeat all day", () => {
  it("are one band a day, counted, with what is left of today", () => {
    const w = planWeek([r("a", { kind: "minutes", every: 15 })], UTC, WED);
    expect(w.days.flatMap((d) => d.entries)).toEqual([]);
    expect(w.days.map((d) => d.bands[0]?.count)).toEqual([55, 96, 96, 96, 96, 96, 96]); // 10:15 to 23:45, then all day
    expect(bandWords(w.days[1]?.bands[0] as never, false)).toBe("Every 15 minutes, 96 times");
    expect(bandWords(w.days[0]?.bands[0] as never, true)).toBe("Every 15 minutes, 55 more times today");
  });
  it("count from the host's own next run, and a 25 hour day has more", () => {
    const at = Date.UTC(2026, 9, 31, 20);
    const w = planWeek([r("a", { kind: "hours", every: 1 }, { host: { nextAt: at + 20 * 60_000 } })], LA, at);
    expect(w.days.slice(0, 3).map((d) => d.bands[0]?.count)).toEqual([11, 25, 24]);
    // A next run the host has not caught up on moves on by whole steps.
    const late = planWeek([r("a", { kind: "hours", every: 6 }, { host: { nextAt: WED - 7 * HOUR } })], UTC, WED);
    expect(late.days[0]?.bands[0]?.count).toBe(2); // 15:00 and 21:00
  });
  it("say how many earlier today did not finish, and have words for one and none", () => {
    const w = planWeek([r("a", { kind: "minutes", every: 5 }, { history: [run(WED - 1000, { status: "error" }), run(WED - 2000), run(WED - 20 * HOUR, { status: "error" })] })], UTC, WED);
    expect(w.days.map((d) => d.bands[0]?.failed)).toEqual([1, 0, 0, 0, 0, 0, 0]);
    const b = { id: "a", label: "A", every: "Every hour", failed: 0, kept: 10 };
    expect([bandWords({ ...b, count: 1 }, true), bandWords({ ...b, count: 0, failed: 2 }, true), bandWords({ ...b, count: 1 }, false), bandWords({ ...b, count: 1440 }, false)])
      .toEqual(["Every hour, once more today", "Every hour, no more today. 2 of the last 10 runs did not finish", "Every hour, once", "Every hour, 1,440 times"]);
  });
  it("a few times a day or less are entries at their times", () => {
    expect(times(planWeek([r("a", { kind: "hours", every: 12 })], UTC, WED)).map((d) => d.length)).toEqual([1, 2, 2, 2, 2, 2, 2]);
    expect(times(planWeek([r("a", { kind: "hours", every: 72 }, { host: { nextAt: WED + HOUR } })], UTC, WED)).map((d) => d.length)).toEqual([1, 0, 0, 1, 0, 0, 1]);
  });
});

describe("the rest", () => {
  it("counts paused routines and leaves them out; lists events and patterns apart", () => {
    const w = planWeek([
      r("a", { kind: "daily", at: "18:00" }, { enabled: false, history: [run(WED - HOUR)] }),
      r("b", { kind: "daily", at: "18:00" }, { triggerOnEvent: "teamboard.task.assigned" }),
      r("c", { kind: "cron", cron: "*/10 9-10 * * 1-5" }, { host: { nextAt: WED + 23 * HOUR } }),
      r("d", { kind: "cron", cron: "*/5 9 1 * *" }, { host: { nextAt: WED + 23 * 24 * HOUR }, triggerOnEvent: "acme.thing.done" }),
    ], UTC, WED);
    expect([w.paused, w.on]).toEqual([1, 3]);
    expect(JSON.stringify(w.days)).not.toContain('"A"');
    expect(w.events).toEqual([{ id: "b", label: "B", what: "Board: a task is given to a bot" }, { id: "d", label: "D", what: "acme: acme.thing.done" }]);
    expect(w.patterns.map((p) => p.id)).toEqual(["c", "d"]);
    expect(times(w)[1]).toEqual(["09:00 C", "18:00 B"]);
    expect(times(w).flat().filter((x) => x.endsWith("D"))).toEqual([]);
  });
  it("a custom schedule that runs a few times a day has every run in the week", () => {
    const w = planWeek([r("c", { kind: "cron", cron: "0 9,18 * * 1-5" }, { host: { nextAt: WED + 8 * HOUR } })], UTC, WED);
    expect(w.patterns).toEqual([]);
    expect(times(w)).toEqual([["18:00 C"], ["09:00 C", "18:00 C"], ["09:00 C", "18:00 C"], [], [], ["09:00 C", "18:00 C"], ["09:00 C", "18:00 C"]]);
  });
  it("three routines within five minutes are said once for the week; two, or a band, are not", () => {
    const daily = (id: string, at: string) => r(id, { kind: "daily", at });
    const w = planWeek([daily("a", "09:00"), daily("b", "09:03"), daily("c", "09:05"), daily("d", "09:06"), daily("e", "20:00"), daily("f", "20:01"), r("g", { kind: "minutes", every: 1 })], UTC, WED);
    expect(w.clashes).toHaveLength(1);
    expect(w.clashes[0]?.routines.map((x) => x.id)).toEqual(["a", "b", "c"]);
    expect(clashWords(w.clashes[0] as never)).toBe("“A”, “B” and “C” start within five minutes of each other, at about 09:00 on 6 days this week.");
    // The same routine twice is not two routines, and a run that already ended is not to come.
    expect(planWeek([daily("a", "09:00"), daily("b", "09:01")], UTC, WED).clashes).toEqual([]);
    expect(planWeek(["a", "b", "c"].map((id) => r(id, { kind: "days", days: [0], at: "09:00" }, { history: [run(WED - HOUR)] })), UTC, WED).clashes.map((c) => c.days)).toEqual([["Sun 13 Dec"]]);
  });
  it("a crowd just across midnight is still one, and a long list of names is cut", () => {
    const w = planWeek(["a", "b", "c", "d", "e", "f"].map((id, i) => r(id, { kind: "days", days: i < 2 ? [4] : [5], at: i < 2 ? "23:58" : "00:01" })), UTC, WED);
    expect(w.clashes[0]?.routines).toHaveLength(6);
    expect(clashWords(w.clashes[0] as never)).toBe("“A”, “B”, “C”, “D” and 2 more start within five minutes of each other, at about 23:58 tomorrow.");
  });
});
