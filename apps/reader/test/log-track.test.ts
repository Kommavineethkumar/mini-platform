// What counts as reading: leafing through and time away do not (log/track.ts), and what it comes to by day, week and PDF (log/model.ts).
import { describe, expect, it } from "vitest";
import { dayRead, EMPTY_MONTH, finished, firstDay, joined, pagesIn, readEnough, readLogSettings, readMonth, spentWords, spokenTime, totals, weekRead, weekStart, weekWords, withDone, withReading, withoutDone, type Log } from "../src/log/model";
import { Tracker, longest, quickest, usual } from "../src/log/track";
import { pagesShown, wordsOn } from "../src/log/useReadingLog";

const s = 1000, min = 60 * s;

describe("a page in front of the person", () => {
  it("counts the time and the page once it can have been read", () => {
    const t = new Tracker();
    t.show([3], 400, 0);
    t.show([4], 400, 100 * s);
    expect(t.take(100 * s)).toEqual({ ms: 100 * s, r: [3, 3] });
  });
  it("counts nothing for leafing through", () => {
    const t = new Tracker();
    for (let p = 1; p <= 40; p++) t.show([p], 400, p * 3 * s);
    t.pause(41 * 3 * s);
    expect(t.take(200 * s)).toBeNull();
  });
  it("counts the time of a page that was only looked over, but not the page", () => {
    const t = new Tracker();
    t.show([3], 500, 0);
    t.show([4], 500, 20 * s);
    expect(t.take(20 * s)).toEqual({ ms: 20 * s, r: [] });
  });
  it("counts what a page usually takes when the person went away from it", () => {
    const t = new Tracker();
    t.show([3], 230, 0);
    expect(t.take(3 * 60 * min)).toEqual({ ms: 1 * min, r: [3, 3] });
    // Hours later they are back, and read on.
    t.touch(3 * 60 * min + 5 * s);
    expect(t.take(3 * 60 * min + 5 * s)).toBeNull();
    t.show([4], 230, 3 * 60 * min + 30 * s);
    expect(t.take(3 * 60 * min + 30 * s)?.ms).toBe(25 * s);
  });
  it("counts a slow reader in full once there is a sign of them", () => {
    const t = new Tracker();
    t.show([3], 230, 0);
    expect(t.take(2 * min)?.ms).toBe(1 * min);
    t.touch(2 * min);
    expect(t.take(2 * min)?.ms).toBe(1 * min);
  });
  it("counts nothing while the view is hidden, and goes on afterwards", () => {
    const t = new Tracker();
    t.show([3], 230, 0);
    t.pause(30 * s);
    t.touch(5 * min);
    t.resume(10 * min);
    t.pause(10 * min + 10 * s);
    expect(t.take(60 * min)?.ms).toBe(40 * s);
  });
  it("takes both pages of a pair, and a scan by the clock alone", () => {
    const t = new Tracker();
    t.show([4, 5], null, 0);
    t.show([6, 7], null, 30 * s);
    expect(t.take(30 * s)).toEqual({ ms: 30 * s, r: [4, 5] });
    expect([quickest(null), quickest(600), usual(230), longest(10_000)]).toEqual([8 * s, 60 * s, min, 10 * min]);
  });
  it("starts from nothing for another PDF", () => {
    const t = new Tracker();
    t.show([1], 230, 0);
    t.reset();
    t.show([1], 230, 10 * s);
    expect(t.take(12 * s)).toBeNull();
  });
});

describe("the log", () => {
  const row = (p: string, ms: number, r: number[], n = 10) => ({ p, t: p.toUpperCase(), n, ms, r });
  const dec = withReading(withReading(withReading(EMPTY_MONTH, "2026-12-24", row("a", 10 * min, [1, 3])), "2026-12-24", row("a", 5 * min, [3, 5])), "2026-12-26", row("b", 30 * min, [1, 2]));
  const nov = withReading(EMPTY_MONTH, "2026-11-30", row("a", 20 * min, [5, 6]));
  const log: Log = new Map([["2026-12", dec], ["2026-11", nov]]);
  it("joins ranges and counts a page once a day", () => {
    expect(joined([5, 6, 1, 3, 4, 4, 9, 9])).toEqual([1, 6, 9, 9]);
    expect(pagesIn([1, 6, 9, 9])).toBe(7);
    expect(dayRead(log, "2026-12-24")).toMatchObject({ ms: 15 * min, pages: 5 });
    expect(dayRead(log, "2026-12-25")).toMatchObject({ ms: 0, pages: 0, docs: [] });
  });
  it("adds up each PDF over the months, under the name it has now", () => {
    expect(totals(log).map((d) => [d.path, d.ms / min, d.read, d.day])).toEqual([["a", 35, 6, "2026-12-24"], ["b", 30, 2, "2026-12-26"]]);
    expect(totals(log, (p) => (p === "a" ? "b" : p)).map((d) => [d.path, d.ms / min])).toEqual([["b", 65]]);
    expect(firstDay(log)).toBe("2026-11-30");
  });
  it("knows the week, whichever day it starts on", () => {
    expect([1, 7, 6].map((f) => weekStart("2026-12-26", f))).toEqual(["2026-12-21", "2026-12-20", "2026-12-26"]);
    expect(weekRead(log, "2026-12-21").map((d) => d.ms / min)).toEqual([0, 0, 0, 15, 0, 30, 0]);
    expect([weekWords("2026-12-21", "2026-12-21"), weekWords("2026-12-14", "2026-12-21")]).toEqual(["This week", "Last week"]);
  });
  it("keeps what was finished, once a day for each PDF", () => {
    const at = new Date(2026, 11, 26, 9).getTime(), d = { p: "a", t: "A", n: 10, at };
    const m = withDone(withDone(dec, d), { ...d, at: at + 5 });
    expect(finished(new Map([["2026-12", m]])).map((x) => x.at)).toEqual([at + 5]);
    expect(withoutDone(m, "a", at + 5).done).toEqual([]);
    expect([readEnough([1, 4], 10), readEnough([1, 5], 10), readEnough([1, 1], 1)]).toEqual([false, true, true]);
  });
  it("reads what is stored row by row", () => {
    expect(readMonth({ v: 1, days: { "26": [row("a", 5, [1, 2]), row("b", -1, [1, 2]), row("c", 5, [4, 2]), null], "40": [row("a", 5, [1, 2])] }, done: [{ p: "a", at: 5 }, { p: 3 }] }))
      .toEqual({ days: { "26": [row("a", 5, [1, 2]), row("c", 5, [])] }, done: [{ p: "a", t: "", n: 0, at: 5 }] });
    expect(readLogSettings({ goal: { kind: "minutes", n: 20 }, off: 1 })).toEqual({ goal: { kind: "minutes", n: 20 } });
    expect(readLogSettings({ goal: { kind: "streaks", n: 20 }, off: true })).toEqual({ off: true });
  });
  it("says a time in words", () => {
    expect([0, 20 * s, 12 * min, 65 * min, 180 * min].map(spentWords)).toEqual(["0 min", "Under a minute", "12 min", "1 h 5 min", "3 h"]);
    expect([65 * min, 20 * s].map(spokenTime)).toEqual(["1 hour 5 minutes", "under a minute"]);
  });
  it("knows which pages are in front", () => {
    expect([pagesShown(4, 9, "none"), pagesShown(4, 9, "two"), pagesShown(9, 9, "two"), pagesShown(1, 9, "cover"), pagesShown(5, 9, "cover")]).toEqual([[4], [3, 4], [9], [1], [4, 5]]);
    expect([wordsOn([30, 10, 0]), wordsOn([0, 0]), wordsOn(null)]).toEqual([[20, 10, 0], null, null]);
  });
});
