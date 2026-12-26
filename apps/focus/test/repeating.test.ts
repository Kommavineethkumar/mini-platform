// A wall-clock time that repeats: the moments of it, through clock changes, week and year turns, and other people's calendars.
import { describe, expect, it } from "vitest";
import { addDays, daysIn, daysWords, isDate, isDays, knowsZone, minutesOf, momentOf, skipping, timesAt, wallAt, WEEKDAYS, weekdayOf, zoneHere, type Repeat } from "../src/repeating";

const NY = "America/New_York", BERLIN = "Europe/Berlin", KOLKATA = "Asia/Kolkata", TOKYO = "Asia/Tokyo", LA = "America/Los_Angeles";
const iso = (ms: number | undefined) => (ms === undefined ? undefined : new Date(ms).toISOString().slice(0, 16));
const ms = (s: string) => Date.parse(`${s}Z`);
const plan = (o: Partial<Repeat> = {}): Repeat => ({ at: 9 * 60 + 30, days: WEEKDAYS, zone: BERLIN, first: "2026-01-01", minutes: 45, skip: [], ...o });
/** The next `n` times from `from` on, each found from the start of the one before, as the page does. */
const following = (r: Repeat, from: string, n: number) => {
  const out: string[] = [];
  for (let now = ms(from), i = 0; i < n; i++) { const t = timesAt(r, now).next; if (!t) break; out.push(`${t.date} ${iso(t.start)?.slice(5)}`); now = t.start; }
  return out;
};

describe("a wall-clock time in a zone", () => {
  it("is read there, whatever zone this computer is in", () => {
    expect(wallAt(ms("2026-06-03T22:15"), KOLKATA)).toEqual({ date: "2026-06-04", at: 3 * 60 + 45 });
    expect(wallAt(ms("2026-06-03T04:00"), NY)).toEqual({ date: "2026-06-03", at: 0 });
    expect(iso(momentOf("2026-06-03", 570, KOLKATA))).toBe("2026-06-03T04:00");
    expect(iso(momentOf("2026-06-03", 570, "UTC"))).toBe("2026-06-03T09:30");
    // Half an hour of summer time, and the far ends of the day line.
    expect(iso(momentOf("2026-01-05", 570, "Australia/Lord_Howe"))).toBe("2026-01-04T22:30");
    expect(iso(momentOf("2026-07-06", 570, "Australia/Lord_Howe"))).toBe("2026-07-05T23:00");
    expect(iso(momentOf("2026-01-05", 0, "Pacific/Kiritimati"))).toBe("2026-01-04T10:00");
    expect(iso(momentOf("2026-01-05", 1439, "Pacific/Pago_Pago"))).toBe("2026-01-06T10:59");
  });
  it("round trips every hour of the days on which clocks change", () => {
    for (const [zone, days] of [[NY, ["2026-03-07", "2026-03-08", "2026-03-09", "2026-10-31", "2026-11-01", "2026-11-02"]], [BERLIN, ["2026-03-28", "2026-03-29", "2026-03-30", "2026-10-24", "2026-10-25", "2026-10-26"]], ["Australia/Lord_Howe", ["2026-04-05", "2026-10-04"]], ["America/Santiago", ["2026-04-04", "2026-04-05", "2026-09-05"]]] as const)
      for (const date of days) for (let at = 0; at < 1440; at += 15) {
        const w = wallAt(momentOf(date, at, zone), zone), gap = w.at !== at;
        // Only the hour that is not there on the day the clocks go forward reads differently.
        if (gap) expect([zone, date, at - (at % 60)]).toEqual(zone === NY ? [NY, "2026-03-08", 120] : zone === BERLIN ? [BERLIN, "2026-03-29", 120] : ["Australia/Lord_Howe", "2026-10-04", 120]);
        else expect(w.date).toBe(date);
      }
  });
  it("a time the clocks jump over is as much later as they moved", () => {
    expect(iso(momentOf("2026-03-08", 150, NY))).toBe("2026-03-08T07:30"); // 2:30 is 3:30 EDT
    expect(iso(momentOf("2026-03-29", 150, BERLIN))).toBe("2026-03-29T01:30"); // 3:30 CEST
    // Midnight itself, where the clocks change then.
    expect(iso(momentOf("2026-09-06", 0, "America/Santiago"))).toBe("2026-09-06T04:00");
  });
  it("a time the clock says twice is the first of the two", () => {
    expect(iso(momentOf("2026-11-01", 90, NY))).toBe("2026-11-01T05:30"); // still EDT
    expect(iso(momentOf("2026-10-25", 150, BERLIN))).toBe("2026-10-25T00:30"); // still CEST
  });
});

describe("the next time", () => {
  it("stays at 9:30 there when the clocks go forward and back", () => {
    expect(following(plan(), "2026-03-26T12:00", 3)).toEqual(["2026-03-27 03-27T08:30", "2026-03-30 03-30T07:30", "2026-03-31 03-31T07:30"]);
    expect(following(plan(), "2026-10-23T04:00", 3)).toEqual(["2026-10-23 10-23T07:30", "2026-10-26 10-26T08:30", "2026-10-27 10-27T08:30"]);
  });
  it("comes once on the day its time is said twice, and once on the day it is not said", () => {
    const night = plan({ at: 150, days: [6, 7, 1].sort() });
    expect(following(night, "2026-10-23T12:00", 4)).toEqual(["2026-10-24 10-24T00:30", "2026-10-25 10-25T00:30", "2026-10-26 10-26T01:30", "2026-10-31 10-31T01:30"]);
    expect(following(night, "2026-03-27T12:00", 3)).toEqual(["2026-03-28 03-28T01:30", "2026-03-29 03-29T01:30", "2026-03-30 03-30T00:30"]);
  });
  it("turns with the week and the year", () => {
    expect(following(plan(), "2026-06-05T07:30", 2)).toEqual(["2026-06-08 06-08T07:30", "2026-06-09 06-09T07:30"]);
    expect(following(plan(), "2026-12-30T12:00", 3)).toEqual(["2026-12-31 12-31T08:30", "2027-01-01 01-01T08:30", "2027-01-04 01-04T08:30"]);
    expect(following(plan({ days: [4] }), "2026-12-24T12:00", 2)).toEqual(["2026-12-31 12-31T08:30", "2027-01-07 01-07T08:30"]);
    expect(following(plan({ days: [2] }), "2028-02-23T12:00", 2)).toEqual(["2028-02-29 02-29T08:30", "2028-03-07 03-07T08:30"]);
  });
  it("begins with its first day, also when that is still to come", () => {
    expect(following(plan({ first: "2026-06-10" }), "2026-06-01T12:00", 2)).toEqual(["2026-06-10 06-10T07:30", "2026-06-11 06-11T07:30"]);
  });
  it("leaves out the days that are skipped, and says which", () => {
    const r = plan({ skip: ["2026-06-04", "2026-06-05", "2026-06-20"] }), at = timesAt(r, ms("2026-06-03T12:00"));
    expect(at.next?.date).toBe("2026-06-08");
    expect(at.skipped.map((t) => [t.date, iso(t.start)])).toEqual([["2026-06-04", "2026-06-04T07:30"], ["2026-06-05", "2026-06-05T07:30"]]);
    // As many as there can be, on one day of the week.
    const skip = Array.from({ length: 20 }, (_, i) => addDays("2026-06-08", 7 * i));
    expect(timesAt(plan({ days: [1], skip }), ms("2026-06-03T12:00")).next?.date).toBe("2026-10-26");
  });
  it("knows the one that is on until its end, also past midnight, and offers the next one beside it", () => {
    const at = (now: string, r = plan()) => { const t = timesAt(r, ms(now)); return [t.running?.date, t.next?.date]; };
    expect(at("2026-06-03T07:29")).toEqual([undefined, "2026-06-03"]);
    expect(at("2026-06-03T07:30")).toEqual(["2026-06-03", "2026-06-04"]);
    expect(at("2026-06-03T08:15")).toEqual([undefined, "2026-06-04"]);
    const late = plan({ at: 23 * 60 + 30, minutes: 90, days: [3], zone: NY });
    expect(at("2026-06-04T04:30", late)).toEqual(["2026-06-03", "2026-06-10"]);
    expect(at("2026-06-03T07:40", plan({ skip: ["2026-06-03"] }))).toEqual([undefined, "2026-06-04"]);
  });
});

describe("as somebody else has it", () => {
  it("falls on another day of the week when midnight is between", () => {
    const evening = plan({ zone: LA, at: 17 * 60 }), t = timesAt(evening, ms("2026-06-01T12:00")).next;
    if (!t) throw new Error("No next time");
    expect([t.date, weekdayOf(t.date), wallAt(t.start, TOKYO).date]).toEqual(["2026-06-01", 1, "2026-06-02"]);
    expect(daysIn(evening, t, LA)).toEqual([1, 2, 3, 4, 5]);
    expect(daysIn(evening, t, TOKYO)).toEqual([2, 3, 4, 5, 6]);
    // The other way round, and over the turn of the week.
    const early = plan({ zone: TOKYO, at: 8 * 60, days: [1, 7] }), first = timesAt(early, ms("2026-06-06T12:00")).next;
    if (!first) throw new Error("No next time");
    expect(first.date).toBe("2026-06-07");
    expect(daysIn(early, first, LA)).toEqual([6, 7]);
  });
  it("moves on their clock when only the planner's clocks change", () => {
    const r = plan({ zone: NY });
    const there = (now: string) => { const t = timesAt(r, ms(now)).next; return t && wallAt(t.start, KOLKATA).at; };
    expect([there("2026-03-05T20:00"), there("2026-03-08T20:00")]).toEqual([20 * 60, 19 * 60]);
  });
});

it("takes only days, zones and times that are real", () => {
  expect(["2026-02-28", "2028-02-29"].every(isDate)).toBe(true);
  expect(["2026-02-29", "2026-13-01", "2026-1-1", "", 3, null].some(isDate)).toBe(false);
  expect([[1], [1, 7]].every(isDays)).toBe(true);
  expect([[], [0], [8], [2, 1], [1, 1], ["1"], [1.5], "1"].some(isDays)).toBe(false);
  expect([knowsZone(BERLIN), knowsZone(zoneHere()), knowsZone("Mars/Base"), knowsZone(""), knowsZone(undefined), knowsZone("x".repeat(65))]).toEqual([true, true, false, false, false, false]);
  expect([minutesOf("09:30"), minutesOf("23:59:00"), minutesOf("24:00"), minutesOf("9:30"), minutesOf("")]).toEqual([570, 1439, null, null, null]);
});

it("keeps skipped days in order, once, and lets those that have passed go", () => {
  expect(skipping(["2026-06-01", "2026-06-09", "2026-06-03"], "2026-06-05", true, "2026-06-03")).toEqual(["2026-06-03", "2026-06-05", "2026-06-09"]);
  expect(skipping(["2026-06-05"], "2026-06-05", true, "2026-06-03")).toEqual(["2026-06-05"]);
  expect(skipping(["2026-06-05"], "2026-06-05", false, "2026-06-03")).toEqual([]);
});

it("says the days in a few words", () => {
  const name = (d: number, style: "long" | "short") => { const n = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"][d - 1] ?? ""; return style === "long" ? n : n.slice(0, 3); };
  const say = (...d: number[]) => daysWords(d, name);
  expect([say(1, 2, 3, 4, 5), say(1, 2, 3, 4, 5, 6, 7), say(1), say(1, 4), say(2, 3, 4, 5, 6)]).toEqual(["every weekday", "every day", "every Monday", "every Monday and Thursday", "every Tue, Wed, Thu, Fri and Sat"]);
  expect(daysWords([1])).toMatch(/^every \S+$/);
});
