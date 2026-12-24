import { describe, expect, it } from "vitest";
import type { Health, Update } from "../src/core";
import { healthWeeks, summary, weekLabel, weekName, weekStart, worthShowing } from "../src/weeks";

const at = (y: number, m: number, d: number, h = 12, min = 0) => new Date(y, m - 1, d, h, min).getTime();
const up = (createdAt: number, health: Health = "on_track", extra: Partial<Update> = {}): Update => ({ id: String(createdAt), createdAt, health, body: "text", ...extra });
const day = (t: number) => { const d = new Date(t); return [d.getFullYear(), d.getMonth() + 1, d.getDate(), d.getHours(), d.getDay()]; };
const WED = at(2026, 12, 16);
const code = { o: "on_track", r: "at_risk", x: "off_track" } as const;
/** One letter a week, oldest first, this week last: o on track, r at risk, x off track, . none. */
const weeksFrom = (letters: string, now = WED) => healthWeeks([...letters].flatMap((c, i) => (c in code ? [up(weekStart(now, i - 7) + 3_600_000, code[c as keyof typeof code])] : [])), now, false);
const date = (t: number) => new Date(t).toLocaleDateString(undefined, { day: "numeric", month: "short" });

describe("weeks", () => {
  it("start on Monday at local midnight, across both clock changes and new year", () => {
    for (const now of [at(2026, 3, 29, 23), at(2026, 3, 30, 0), at(2026, 10, 25, 1), at(2026, 11, 1, 23), at(2027, 1, 3, 23, 59), at(2027, 1, 4, 0)]) {
      const weeks = healthWeeks([], now, false);
      expect(weeks).toHaveLength(8);
      for (const [i, w] of weeks.entries()) {
        expect(day(w.start).slice(3)).toEqual([0, 1]);
        if (weeks[i + 1]) expect(w.end).toBe(weeks[i + 1]?.start);
      }
      expect(now >= (weeks[7]?.start ?? Infinity) && now < (weeks[7]?.end ?? 0)).toBe(true);
    }
    expect(day(weekStart(at(2027, 1, 3, 23, 59)))).toEqual([2026, 12, 28, 0, 1]);
    expect(day(weekStart(at(2027, 1, 4)))).toEqual([2027, 1, 4, 0, 1]);
  });
  it("puts Sunday night and Monday morning in different weeks", () => {
    const weeks = healthWeeks([up(at(2026, 12, 14, 0), "at_risk"), up(at(2026, 12, 13, 23, 59), "off_track")], WED, false);
    expect(weeks.slice(6).map(w => w.health)).toEqual(["off_track", "at_risk"]);
  });
  it("goes by the last check-in of the week, whatever the order of the list, and says when they differed", () => {
    const weeks = healthWeeks([up(at(2026, 12, 14), "off_track"), up(at(2026, 12, 15), "at_risk"), up(at(2026, 12, 7)), up(at(2026, 12, 8))], WED, false);
    expect(weeks.slice(6).map(w => [w.health, w.count, w.differed])).toEqual([["on_track", 2, false], ["at_risk", 2, true]]);
    const [last, current] = weeks.slice(6);
    if (!last || !current) throw new Error("Missing weeks");
    expect(weekLabel(current, WED)).toBe("This week: At risk, by the last of 2 check-ins, which differed");
    expect(weekLabel(last, WED)).toBe(`Week of ${date(at(2026, 12, 7))}: On track, by the last of 2 check-ins`);
  });
  it("does not count what Mini posts by itself, nor a time still to come", () => {
    const weeks = healthWeeks([up(WED, "at_risk", { title: "Weekly check 2026-W51: all clear" }), up(WED - 1, "at_risk", { title: "Release · One", body: "Release snapshot captured. 1 of 2 tasks complete" }), up(at(2026, 12, 21), "off_track"), up(at(2026, 12, 14))], WED, true);
    expect(weeks[7]).toMatchObject({ health: "on_track", count: 1, differed: false });
  });
  it("does not call a week empty when its check-ins may not be loaded", () => {
    const full = Array.from({ length: 50 }, (_, i) => up(at(2026, 12, 2) + i * 60_000));
    const weeks = healthWeeks(full, WED, true);
    expect(weeks.map(w => w.known)).toEqual([false, false, false, false, false, true, true, true]);
    expect(weeks.map(w => weekLabel(w, WED))[4]).toContain("Older than the check-ins shown here");
    expect(healthWeeks(full.slice(1), WED, true).every(w => w.known)).toBe(true);
  });
  it("needs two weeks with check-ins", () => {
    expect(worthShowing(weeksFrom(".......o"))).toBe(false);
    expect(worthShowing(weeksFrom(".o.....o"))).toBe(true);
  });
  it("names a week of last year with its year", () => {
    const [w] = weeksFrom("........", at(2027, 1, 6)).slice(6);
    if (!w) throw new Error("Missing week");
    expect(weekName(w, at(2027, 1, 6))).toContain("2026");
  });
});

it.each([
  [".ooooorr", "At risk for two weeks, after five on track."],
  ["oooooooo", "On track in all eight weeks."],
  ["..oooroo", "On track for two weeks, after one at risk."],
  ["...ooox.", "Off track last week, after three weeks on track. No check-in yet this week."],
  ["......ox", "Off track this week, after a week on track."],
  ["..oo..rr", "At risk for two weeks, after two weeks with no check-in."],
  ["......oo", "On track for two weeks."],
  ["..rroo..", `On track for two weeks up to the week of ${date(weekStart(WED, -2))}, after two at risk. No check-in in the two weeks since.`],
  ["o...r...", `At risk in the week of ${date(weekStart(WED, -3))}, after three weeks with no check-in. No check-in in the three weeks since.`],
])("says %s in one sentence", (letters, words) => { expect(summary(weeksFrom(letters), WED)).toBe(words); });
it("does not speak of weeks that are not loaded", () => {
  expect(summary(healthWeeks(Array.from({ length: 50 }, (_, i) => up(at(2026, 12, 9) + i * 60_000)).concat(up(WED)), WED, true), WED)).toBe("On track for two weeks.");
  expect(summary([], WED)).toBe("");
});
