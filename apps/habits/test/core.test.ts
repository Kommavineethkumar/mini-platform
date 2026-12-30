import { describe, expect, it } from "vitest";
import { bestRun, dayView, dayWords, dueToday, type Habit, habitView, historyView, howOften, last30, Marks, pressed, readHabit, readPage, runNow, runText, sinceStart, stateOn, stepOf, storeHabit, tally, todayWords, withMark, type YearPage } from "../src/core";
import { dateText, dayOf, localDay, longDate, mondayOf, parseDate, weekdayOf, yearOf } from "../src/days";
import { type Change, changed, changedBack, edited, newHabit, paused, pausedFrom, pausedUntil, skipped, stopped, ticked } from "../src/edits";

const D = (date: string): number => { const n = parseDate(date); if (n === null) throw new Error(date); return n; };
/** Thursday 24 December 2026. */
const TODAY = D("2026-12-24");
/** The marks of a habit from a list of days: "2026-12-01" is one, "2026-12-01=5" an amount, "2026-12-01-" a skipped day. */
function marks(...days: string[]): Marks { return marksFrom(1, ...days); }
function marksFrom(week: number, ...days: string[]): Marks {
  const pages = new Map<number, YearPage>();
  for (const d of days) {
    const day = D(d.slice(0, 10)), y = yearOf(day);
    pages.set(y, withMark(pages.get(y) ?? readPage(null), day, d.endsWith("-") ? { n: 0, skip: true } : { n: Number(d.slice(11)) || 1, skip: false }));
  }
  const out = new Marks(week);
  for (let y = 2026; y >= Math.min(2019, ...pages.keys()); y--) out.add(y, pages.get(y) ?? readPage(null));
  return out;
}
const range = (from: string, to: string): string[] => Array.from({ length: D(to) - D(from) + 1 }, (_, i) => dateText(D(from) + i));
const habit = (input: Parameters<typeof newHabit>[0] = {}, today = TODAY): Habit => newHabit({ name: "Read", from: "2026-01-01", ...input }, "h1", today, 1);

describe("days", () => {
  it("knows real dates, leap days and weekdays", () => {
    expect(parseDate("2028-02-29")).toBe(dayOf(2028, 2, 29));
    for (const bad of ["2026-02-29", "2026-13-01", "2026-1-1", "", 5, null, undefined, "today"]) expect(parseDate(bad), String(bad)).toBeNull();
    expect(dateText(D("2028-02-28") + 1)).toBe("2028-02-29");
    expect(dateText(D("2026-12-31") + 1)).toBe("2027-01-01");
    expect(weekdayOf(TODAY)).toBe(3);
    expect(dateText(mondayOf(TODAY))).toBe("2026-12-21");
    expect(weekdayOf(D("1969-12-31"))).toBe(2);
    expect(longDate(TODAY, TODAY)).toBe("Thursday 24 December");
    expect(longDate(D("2025-03-01"), TODAY)).toBe("Saturday 1 March 2025");
  });
  it("steps one day at a time through every clock change of a year", () => {
    const zone = process.env.TZ, seen = new Set<number>();
    for (const tz of ["America/New_York", "Europe/London", "Asia/Kolkata", "America/Santiago"]) {
      process.env.TZ = tz;
      for (let i = 0; i < 366; i++) for (const hour of [0, 3, 23]) { const n = localDay(new Date(2026, 0, 1 + i, hour, 30)); expect(n).toBe(dayOf(2026, 1, 1) + i); seen.add(n); }
    }
    if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone;
    expect(seen.size).toBe(366);
  });
});

describe("when a habit is due", () => {
  it("every day, on chosen weekdays, and never before it starts", () => {
    expect(dueToday(habit(), marks(), TODAY)).toBe(true);
    expect(dueToday(habit({ days: ["thu"] }), marks(), TODAY)).toBe(true);
    expect(dueToday(habit({ days: ["fri"] }), marks(), TODAY)).toBe(false);
    expect(dueToday(habit({ from: "2026-12-25" }), marks(), TODAY)).toBe(false);
  });
  it("a number of times a week stops asking once the other days reached it, and today's own tick keeps its place", () => {
    const h = habit({ times: 3 });
    expect(dueToday(h, marks("2026-12-21", "2026-12-22"), TODAY)).toBe(true);
    expect(dueToday(h, marks("2026-12-21", "2026-12-22", "2026-12-24"), TODAY)).toBe(true);
    expect(dueToday(h, marks("2026-12-21", "2026-12-22", "2026-12-23"), TODAY)).toBe(false);
    // Last week's do not count for this one.
    expect(dueToday(h, marks("2026-12-18", "2026-12-19", "2026-12-20"), TODAY)).toBe(true);
    expect(habitView(h, marks("2026-12-22"), TODAY).note).toBe("1 of 3 this week");
  });
  it("says each day's state", () => {
    const h = habit({ days: ["mon", "tue", "wed", "thu"], amount: 8, unit: "glasses" }), m = marks("2026-12-21=8", "2026-12-22=5", "2026-12-16-");
    const state = (d: string) => stateOn(h, m, D(d), TODAY);
    expect([state("2026-12-21"), state("2026-12-22"), state("2026-12-23"), state("2026-12-24"), state("2026-12-20"), state("2026-12-16"), state("2025-12-01")])
      .toEqual(["done", "partly", "notdone", "open", "off", "skipped", "off"]);
  });
});

describe("runs", () => {
  it("counts back from today, and today not yet done does not end it", () => {
    const days = range("2026-12-12", "2026-12-23");
    expect(runNow(habit(), marks(...days), TODAY)).toEqual({ count: 12, unit: "days" });
    expect(runNow(habit(), marks(...days, "2026-12-24"), TODAY).count).toBe(13);
    expect(runNow(habit(), marks(...days.slice(0, -1)), TODAY).count).toBe(0);
    expect(runText({ count: 12, unit: "days" })).toBe("12 days in a row");
    expect(runText({ count: 1, unit: "weeks" })).toBe("1 week");
    expect(runText({ count: 0, unit: "days" })).toBe("");
  });
  it("days that are not due never end a run", () => {
    const h = habit({ days: ["mon", "wed", "fri"] });
    expect(runNow(h, marks("2026-12-14", "2026-12-16", "2026-12-18", "2026-12-21", "2026-12-23"), TODAY)).toEqual({ count: 5, unit: "times" });
    expect(runNow(h, marks("2026-12-14", "2026-12-18", "2026-12-21", "2026-12-23"), TODAY).count).toBe(3);
  });
  it("a skipped day keeps the run and does not add to it; part of an amount ends it", () => {
    expect(runNow(habit(), marks("2026-12-20", "2026-12-21-", "2026-12-22", "2026-12-23"), TODAY).count).toBe(3);
    const water = habit({ amount: 8 });
    expect(runNow(water, marks("2026-12-21=8", "2026-12-22=7", "2026-12-23=9"), TODAY).count).toBe(1);
    expect(runNow(water, marks("2026-12-22=8", "2026-12-23=8", "2026-12-24=3"), TODAY).count).toBe(2);
  });
  it("a pause keeps the run, however long", () => {
    const on = paused(habit(), true, D("2026-10-01")), m = marks(...range("2026-09-20", "2026-09-30"));
    expect(runNow(on, m, TODAY).count).toBe(11);
    expect(habitView(on, m, TODAY)).toMatchObject({ status: "paused", today: { due: false, state: "paused" }, note: "Paused since Thursday 1 October" });
    const back = paused(on, false, D("2026-12-23"));
    expect(back.pauses).toEqual([{ from: D("2026-10-01"), to: D("2026-12-23") }]);
    expect(runNow(back, m, D("2026-12-23")).count).toBe(11);
    expect(runNow(back, m, TODAY).count).toBe(0);
    expect(paused(paused(habit(), true, TODAY), false, TODAY).pauses).toEqual([]);
  });
  it("can pause up to a day, and starts by itself on it, or before when asked", () => {
    const off = pausedUntil(habit(), "2027-01-04", TODAY), m = marks(...range("2026-12-15", "2026-12-23"));
    expect(habitView(off, m, TODAY)).toMatchObject({ status: "paused", pausedUntil: "2027-01-04", note: "Paused until Monday 4 January", run: { count: 9 } });
    expect(habitView(off, m, D("2027-01-04"))).toMatchObject({ status: "active", run: { count: 9 }, today: { due: true } }); expect(habitView(off, m, D("2027-01-04"))).not.toHaveProperty("pausedUntil");
    expect(pausedUntil(off, "2026-12-27", D("2026-12-26")).pauses).toEqual([{ from: TODAY, to: D("2026-12-27") }]);
    expect(paused(off, false, D("2026-12-26")).pauses).toEqual([{ from: TODAY, to: D("2026-12-26") }]); expect(paused(off, false, TODAY).pauses).toEqual([]);
    expect(pausedUntil(paused(habit(), true, D("2026-12-20")), "2027-01-04", TODAY).pauses).toEqual([{ from: D("2026-12-20"), to: D("2027-01-04") }]);
    for (const day of ["2026-12-24", "soon", "2029-01-01"]) expect(() => pausedUntil(habit(), day, TODAY)).toThrow();
  });
  it("can pause from a later day, and is kept up until then", () => {
    const away = pausedFrom(habit(), "2027-01-04", "2027-01-11", TODAY), m = marks(...range("2026-12-15", "2026-12-24"));
    expect(habitView(away, m, TODAY)).toMatchObject({ status: "active", nextPause: { from: "2027-01-04", until: "2027-01-11" }, run: { count: 10 }, note: "10 days in a row · paused from Monday 4 January" });
    expect(habitView(away, m, D("2027-01-04"))).toMatchObject({ status: "paused", pausedUntil: "2027-01-11" }); expect(habitView(away, m, D("2027-01-04"))).not.toHaveProperty("nextPause");
    expect(habitView(away, m, D("2027-01-11"))).toMatchObject({ status: "active", today: { due: true } });
    // One is planned at a time, it can be called off, and it can have no end.
    expect(pausedFrom(away, "2027-02-01", undefined, TODAY).pauses).toEqual([{ from: D("2027-02-01") }]);
    expect(paused(away, false, TODAY).pauses).toEqual([]);
    // One that is on now leaves it alone, unless it reaches into it; starting again today does too.
    const both = pausedUntil(away, "2026-12-28", TODAY);
    expect(both.pauses).toEqual([{ from: TODAY, to: D("2026-12-28") }, { from: D("2027-01-04"), to: D("2027-01-11") }]);
    expect(paused(both, false, D("2026-12-26")).pauses).toEqual([{ from: TODAY, to: D("2026-12-26") }, { from: D("2027-01-04"), to: D("2027-01-11") }]);
    expect(pausedUntil(away, "2027-01-06", TODAY).pauses).toEqual([{ from: TODAY, to: D("2027-01-06") }]);
    // Today is an ordinary pause.
    expect(pausedFrom(habit(), "2026-12-24", "2027-01-04", TODAY)).toEqual(pausedUntil(habit(), "2027-01-04", TODAY));
    for (const [from, until] of [["2026-12-23", "2027-01-04"], ["2027-01-04", "2027-01-04"], ["2027-01-04", "2026-12-28"], ["soon", undefined]]) expect(() => pausedFrom(habit(), from, until, TODAY)).toThrow();
    expect(() => pausedFrom(paused(habit(), true, TODAY), "2027-01-04", undefined, TODAY)).toThrow("paused then already"); expect(() => pausedFrom(stopped(habit(), true, TODAY), "2027-01-04", undefined, TODAY)).toThrow("is stopped");
  });
  it("says since when it is paused when Start again was taken back", () => {
    const back = paused(paused(paused(habit(), true, D("2026-12-20")), false, TODAY), true, TODAY);
    expect(habitView(back, marks(), TODAY).note).toBe("Paused since Sunday 20 December");
  });
  it("a pause planned for later is still planned when the habit was stopped and is tracked again", () => {
    const planned = pausedFrom(habit(), "2027-01-10", undefined, TODAY), on = stopped(stopped(planned, true, TODAY), false, D("2026-12-28"));
    expect(on.pauses).toEqual([{ from: TODAY, to: D("2026-12-28") }, { from: D("2027-01-10") }]);
    expect(habitView(on, marks(), D("2026-12-28"))).toMatchObject({ status: "active", nextPause: { from: "2027-01-10" } });
    // Begun while it was stopped, it is over: tracking it again is what the person asked for.
    expect(habitView(stopped(stopped(planned, true, TODAY), false, D("2027-01-12")), marks(), D("2027-01-12"))).toMatchObject({ status: "active" });
  });
  it("counts weeks for a number of times a week; the week that is on does not end it, and a week with a day off is not held against it", () => {
    const h = habit({ times: 2 });
    const three = ["2026-11-30", "2026-12-06", "2026-12-08", "2026-12-09", "2026-12-14", "2026-12-20"];
    expect(runNow(h, marks(...three), TODAY)).toEqual({ count: 3, unit: "weeks" });
    expect(runNow(h, marks(...three, "2026-12-21", "2026-12-24"), TODAY).count).toBe(4);
    expect(runNow(h, marks("2026-11-30", "2026-12-06", "2026-12-14", "2026-12-20"), TODAY).count).toBe(1);
    expect(runNow(h, marks("2026-11-30", "2026-12-06", "2026-12-09-", "2026-12-14", "2026-12-20"), TODAY).count).toBe(2);
    expect(habitView(h, marks(...three), TODAY).note).toBe("0 of 2 this week · 3 weeks in a row");
  });
  it("crosses the end of the year and a leap day, and says when it needs an older year", () => {
    const h = habit({ from: "2023-12-01" }), today = D("2024-03-01");
    const pages = (y: number) => [...range("2023-12-10", "2024-02-29")].filter((d) => d.startsWith(String(y))).reduce((p, d) => withMark(p, D(d), { n: 1, skip: false }), readPage(null));
    const m = new Marks().add(2024, pages(2024));
    runNow(h, m, today);
    expect(m.short).toBe(true);
    m.add(2023, pages(2023));
    expect(runNow(h, m, today).count).toBe(22 + 31 + 29);
    expect(m.short).toBe(false);
  });
  it("finds the best run, and counts days ticked from before it was tracked", () => {
    const h = habit({ from: "2026-12-10" });
    const m = marks(...range("2026-12-01", "2026-12-14"), "2026-12-20", "2026-12-23");
    expect(bestRun(h, m, TODAY)).toEqual({ count: 14, unit: "days" });
    expect(runNow(h, m, TODAY).count).toBe(1);
    expect(bestRun(habit({ times: 1 }), marks("2026-11-02", "2026-11-10", "2026-11-20", "2026-12-24"), TODAY).count).toBe(3);
    expect(bestRun(habit(), marks(), TODAY).count).toBe(0);
  });
  it("a new rule holds from the day it is made, so days before keep theirs", () => {
    const m = marks("2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18", "2026-12-21", "2026-12-23");
    const daily = habit({ from: "2026-12-14" });
    expect(runNow(daily, m, TODAY).count).toBe(1);
    const changed = edited(daily, { days: ["mon", "wed", "fri"] }, D("2026-12-19"));
    expect(changed.plans).toHaveLength(2);
    expect(runNow(changed, m, TODAY).count).toBe(7);
    // Saving a form again with a start that is long ago is not a new start date.
    const old = habit({ from: "2017-06-01" });
    expect(edited(old, { name: "Read more", from: "2017-06-01" }, D("2030-01-01")).name).toBe("Read more");
    // Changed again on the same day: one rule, not two.
    expect(edited(changed, { times: 2 }, D("2026-12-19")).plans).toHaveLength(2);
    expect(edited(changed, { days: ["fri", "mon", "wed"] }, TODAY).plans).toBe(changed.plans);
  });
  it("starting again after a stop keeps the run from before it", () => {
    const m = marks(...range("2026-11-20", "2026-11-30"));
    const off = stopped(habit(), true, D("2026-12-01"));
    expect(habitView(off, m, TODAY)).toMatchObject({ status: "stopped", today: { due: false }, note: "Stopped on Tuesday 1 December" });
    const again = stopped(off, false, TODAY);
    expect(again.stopped).toBeUndefined();
    expect(runNow(again, m, TODAY).count).toBe(11);
    // Stopped by mistake and taken up again the same day: nothing is different, a pause that was on included.
    const resting = paused(habit(), true, D("2026-12-20"));
    expect(stopped(stopped(resting, true, TODAY), false, TODAY)).toEqual(resting);
    // Stopped while paused: one stretch away, and it comes back active.
    const both = stopped(stopped(paused(habit(), true, D("2026-11-25")), true, D("2026-12-01")), false, TODAY);
    expect(both.pauses).toEqual([{ from: D("2026-11-25"), to: TODAY }]);
  });
});

describe("the last 30 days", () => {
  it("counts done of the days that asked, without today until it is done", () => {
    const done = range("2026-11-24", "2026-12-15");
    expect(habitView(habit(), marks(...done), TODAY).last30).toEqual({ done: 22, of: 30, text: "22 of 30" });
    expect(last30(habit(), marks(...done, "2026-12-24"), TODAY)).toEqual({ done: 22, of: 30 });
    expect(last30(habit(), marks(...done, "2026-12-20-"), TODAY)).toEqual({ done: 22, of: 29 });
    expect(last30(habit({ days: ["sun"] }), marks("2026-12-06"), TODAY)).toEqual({ done: 1, of: 4 });
    expect(habitView(habit({ from: "2026-12-24" }), marks(), TODAY).last30.text).toBe("0 days");
    expect(habitView(habit({ times: 3 }), marks("2026-12-06", "2026-12-07"), TODAY).last30).toEqual({ done: 2, text: "2 days" });
  });
});

describe("in words", () => {
  it("says how often", () => {
    const words = (d: Parameters<typeof newHabit>[0]) => howOften(habit(d).plans[0] as Habit["plans"][number]);
    expect(words({})).toBe("Every day");
    expect(words({ days: ["fri", "mon", "wed"] })).toBe("Mon, Wed and Fri");
    expect(words({ days: ["mon", "tue", "wed", "thu", "fri"] })).toBe("Monday to Friday");
    expect(words({ days: ["sun"] })).toBe("Every Sunday");
    expect(words({ days: ["sat", "sun"] })).toBe("Saturday and Sunday");
    expect(words({ times: 1 })).toBe("Once a week");
    expect(words({ times: 4, amount: 20, unit: "minutes" })).toBe("4 times a week, 20 minutes");
    expect(words({ amount: 8 })).toBe("Every day, 8 times");
    expect(words({ days: ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] })).toBe("Every day");
  });
  it("says where today stands in one line", () => {
    const note = (h: Habit, ...m: string[]) => habitView(h, marks(...m), TODAY).note;
    expect(note(habit())).toBe("Every day");
    expect(note(habit({ amount: 8, unit: "glasses" }), "2026-12-24=5")).toBe("5 of 8 glasses");
    expect(note(habit(), "2026-12-22", "2026-12-23", "2026-12-24-")).toBe("Skipped today · 2 days in a row");
    expect(note(habit({ days: ["fri"] }))).toBe("Next tomorrow");
    expect(note(habit({ days: ["thu", "wed"] }), "2026-12-24")).toBe("Wed and Thu");
    expect(note(habit({ days: ["mon"] }))).toBe("Next on Monday");
    expect(note(habit({ from: "2027-01-01" }))).toBe("Starts on Friday 1 January");
    expect(note(paused(habit(), true, TODAY))).toBe("Paused today");
  });
  it("calls a free day of a times-a-week habit not done, never not due", () => {
    const h = habitView(habit({ times: 3, from: "2026-12-01" }), marks("2026-12-21", "2026-12-22", "2026-12-23"), TODAY);
    const words = (date: string) => dayWords({ date, state: "off", amount: 0 }, h, TODAY);
    expect([words("2026-12-15"), words("2026-11-15")]).toEqual(["Tuesday 15 December: not done", "Sunday 15 November: not due"]);
    expect(todayWords(h)).toBe("3 of 3 this week");
    expect(todayWords(habitView(habit({ days: ["fri"] }), marks(), TODAY))).toBe("Not due today");
  });
  it("counts the day over the habits that are due, with skipped ones apart", () => {
    const at = (state: string, due = true) => ({ today: { due, state, amount: 0 } }) as Parameters<typeof tally>[0][number];
    expect(tally([at("done"), at("done"), at("open"), at("partly"), at("off", false)]).text).toBe("2 of 4 done");
    expect(tally([at("done"), at("skipped")]).text).toBe("1 of 1 done, 1 skipped");
    expect(tally([at("skipped")]).text).toBe("1 skipped");
    expect(tally([at("off", false)]).text).toBe("Nothing due today");
  });
  it("shows a press at once, without knowing the ticks", () => {
    const v = habitView(habit({ amount: 2 }), marks(), TODAY);
    expect(pressed(v, 1).today).toEqual({ due: true, state: "partly", amount: 1 });
    expect(pressed(v, 2).today.state).toBe("done");
    expect(pressed(v, -1).today).toEqual({ due: true, state: "open", amount: 0 });
  });
});

describe("history", () => {
  it("goes from the person's own first day, and keeps a run that was longer in weeks from Monday", () => {
    const h = habit({ times: 2, from: "2026-11-30" });
    expect(historyView(h, marksFrom(7), TODAY, 2)).toMatchObject({ from: "2026-12-13" });
    expect(historyView(h, marksFrom(6), TODAY, 1)).toMatchObject({ from: "2026-12-19" });
    // Twice in each week from Monday; from Sunday, the week of 6 December has only one.
    const days = ["2026-12-01", "2026-12-06", "2026-12-08", "2026-12-13", "2026-12-15", "2026-12-20"];
    expect(runNow(h, marks(...days), TODAY).count).toBe(3);
    expect(runNow(h, marksFrom(7, ...days), TODAY).count).toBe(3);
    expect(bestRun(h, marksFrom(7, ...days), TODAY).count).toBe(3);
    // And one that is longer from Sunday counts too.
    const sundays = ["2026-12-06", "2026-12-07", "2026-12-13", "2026-12-14", "2026-12-20", "2026-12-21"];
    expect([runNow(h, marks(...sundays), TODAY).count, runNow(h, marksFrom(7, ...sundays), TODAY).count]).toEqual([2, 3]);
  });
  it("is whole weeks from a Monday to today, with a sentence for the picture", () => {
    const h = habit({ from: "2026-12-01" }), out = historyView(h, marks("2026-12-01", "2026-12-02", "2026-12-23-"), TODAY, 13);
    expect(out.from).toBe("2026-09-28");
    expect(out.days).toHaveLength(12 * 7 + 4);
    expect(out.text).toBe("In the last 13 weeks: done on 2 days, skipped on 1 day and not done on 20 days.");
    expect(out.more).toBe(false);
    expect(historyView(h, marks("2026-01-05"), TODAY, 2).more).toBe(true);
    expect(sinceStart(out)[0]?.date).toBe("2026-11-30");
    expect(sinceStart(historyView(habit({ from: "2026-12-24" }), marks(), TODAY, 13))).toHaveLength(25);
    expect(historyView(habit(), marks(), TODAY, 1).text).toContain("This week:");
  });
});

describe("what is stored", () => {
  it("comes back as it was", () => {
    const h = stopped(paused(edited(habit({ from: "2026-11-01", unit: "pages", amount: 10 }), { days: ["mon", "fri"] }, TODAY), true, TODAY), true, TODAY);
    expect(readHabit(JSON.parse(JSON.stringify(storeHabit(h))))).toEqual(h);
  });
  it("is read with care when it is junk", () => {
    for (const junk of [null, 5, "x", [], {}, { id: "a" }, { id: "a", name: " ", from: "2026-01-01" }, { id: "a", name: "A", from: "soon" }]) expect(readHabit(junk)).toBeNull();
    const h = readHabit({ id: "a", name: "A\nB", from: "2026-01-01", plans: [null, { every: "days", days: [9, "x"], amount: -4, times: 99 }], pauses: [{ from: "x" }, 3], stopped: 7 });
    expect(h).toEqual({ id: "a", name: "A B", from: D("2026-01-01"), plans: [{ from: D("2026-01-01"), every: "day", days: [], times: 0, amount: 1, unit: "" }], pauses: [], created: 0 });
    expect(readPage({ days: { "0101": 1, x: 2, "0102": -1, "0103": "5" }, skipped: ["0104", 5, "0104"] })).toEqual({ v: 1, days: { "0101": 1 }, skipped: ["0104"] });
    expect(readPage([])).toEqual({ v: 1, days: {}, skipped: [] });
  });
});

describe("ticks", () => {
  const h = habit(), water = habit({ amount: 8 }), none = { n: 0, skip: false };
  it("marks done, adds one of an amount, sets, corrects and takes back", () => {
    expect(ticked(h, TODAY, none, {})).toEqual({ n: 1, skip: false });
    expect(ticked(h, TODAY, { n: 1, skip: false }, {})).toEqual({ n: 1, skip: false });
    expect(ticked(water, TODAY, { n: 3, skip: false }, {}).n).toBe(4);
    expect(ticked(water, TODAY, { n: 8, skip: false }, { add: 1 }).n).toBe(9);
    expect(ticked(water, TODAY, { n: 1, skip: false }, { add: -5 }).n).toBe(0);
    expect(ticked(water, TODAY, { n: 9, skip: false }, { done: true }).n).toBe(9);
    expect(ticked(water, TODAY, { n: 2, skip: true }, { done: true })).toEqual({ n: 8, skip: false });
    expect(ticked(water, TODAY, { n: 2, skip: false }, { done: false })).toEqual(none);
  });
  it("a skip keeps part of an amount and replaces a tick", () => {
    expect(skipped(water, TODAY, { n: 3, skip: false }, true, TODAY)).toEqual({ n: 3, skip: true });
    expect(skipped(water, TODAY, { n: 3, skip: true }, false, TODAY)).toEqual({ n: 3, skip: false });
    expect(skipped(h, TODAY, { n: 1, skip: false }, true, TODAY)).toEqual({ n: 0, skip: true });
    expect(() => skipped(h, D("2025-01-01"), none, true, TODAY)).toThrow("Read started on Thursday 1 January, so there is nothing to skip before it.");
  });
  it("an extra done day off the plan adds to the run and to the last 30 days", () => {
    const m = marks("2026-12-20", "2026-12-21"), sundays = habit({ days: ["sun"] });
    expect(runNow(sundays, m, TODAY).count).toBe(2);
    expect(dayView(sundays, m, D("2026-12-21"), TODAY).state).toBe("done");
    expect(last30(sundays, m, TODAY)).toEqual({ done: 2, of: 5 });
  });
});

it("whatever is changed, the way back that is offered puts the habit back, and there nearly always is one", () => {
  let seed = 7;
  const any = (n: number) => { seed = (seed * 1103515245 + 12345) % 2 ** 31; return Math.floor((seed / 2 ** 31) * n); };
  const pick = <T>(l: readonly T[]) => l[any(l.length)] as T;
  let changes = 0, none = 0;
  for (let k = 0; k < 400; k++) {
    let today = TODAY, h = newHabit({ name: "A", ...pick([{}, { days: ["mon"] }, { times: 3 }, { amount: 8, unit: "pages" }]) }, "h", today, 1);
    for (let i = 0; i < 5; i++) {
      today += any(8);
      const first = today + 1 + any(9), change = pick<Change>([
        { paused: true }, { paused: false }, { pausedUntil: dateText(first) }, { pausedFrom: dateText(first) }, { pausedFrom: null }, { pausedFrom: dateText(first), pausedUntil: dateText(first + 1 + any(5)) },
        { stopped: true }, { stopped: false }, { name: pick(["A", "B"]) }, { times: 1 + any(5) }, { days: ["tue"] }, { every: "day" }, { from: dateText(today - any(20)) }, { ticksWith: { app: pick(["none", "focus"] as const) } },
      ]);
      let next: Habit;
      try { next = changed(h, change, today); } catch { continue; }
      const undo = changedBack(h, next, today);
      changes++;
      if (undo === undefined) none++;
      if (undo) {
        const { id: _, ...asked } = undo.input, back = changed(next, asked, today), see = (x: Habit) => ({ ...habitView(x, marks(), today), note: "" });
        // Stopped again, it is stopped from today; a pause taken up again says so in its note.
        if (asked.stopped !== true) expect(see(back), JSON.stringify([change, asked])).toEqual(see(h));
      }
      h = next;
    }
  }
  expect(changes).toBeGreaterThan(1500);
  expect(none / changes).toBeLessThan(0.005);
});

describe("how many one press adds", () => {
  it.each([[1, 1], [8, 1], [30, 1], [100, 1], [150, 10], [500, 50], [2000, 250], [5000, 500], [10_000, 1000], [100_000, 10_000]])("of %i is %i", (aim, by) => { expect(stepOf(aim)).toBe(by); });
});
