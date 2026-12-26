import { describe, expect, it } from "vitest";
import type { Row } from "../src/core";
import { bounds, byDay, headline, heldWords, look, lookFacts, lookText, monthWeeks, moved, periodFromParams, quietWords, stepPeriod, valueVersus, versus, yearQuarters } from "../src/months/monthsModel";

let n = 0;
const hour = (date: string, extra: object = {}): Row => ({ id: `h${n++}`, date, startTime: "09:00", intention: "Write", category: "Learning", status: "completed", score: 3, ...extra });
const of = (rows: Row[], period: string, today: string, category = "") => look(byDay(rows), period, today, category);

describe("months and years", () => {
  it("knows where a month ends and steps over a year", () => {
    expect(bounds("2028-02")).toEqual({ from: "2028-02-01", to: "2028-02-29" });
    expect(bounds("2026-12").to).toBe("2026-12-31");
    expect([stepPeriod("2026-01", -1), stepPeriod("2026-12", 1), stepPeriod("2026-03", -15), stepPeriod("2026", -1)]).toEqual(["2025-12", "2027-01", "2024-12", "2025"]);
  });
  it("sets a month still going on beside the same days of the one before", () => {
    const l = of([hour("2026-11-02"), hour("2026-11-30"), hour("2026-12-01"), hour("2026-12-02", { score: 5 })], "2026-12", "2026-12-10");
    expect(l.before).toMatchObject({ count: 1, whole: false, none: false });
    expect(headline(l)).toBe("2 hours in December so far");
    expect(versus(l)).toBe("1 more than in the same days of November.");
    expect(valueVersus(l)).toBe("1.0 higher than in the same days of November");
  });
  it("sets a month that is over beside all of the one before, also a shorter one", () => {
    const l = of([hour("2026-02-28"), hour("2026-02-01"), hour("2026-03-31")], "2026-03", "2026-12-10");
    expect(versus(l)).toBe("1 fewer than in February.");
    // Mar 30 has no day of its own in February: all of February counts.
    expect(of([hour("2026-02-28"), hour("2026-03-30")], "2026-03", "2026-03-30").before).toMatchObject({ count: 1, whole: true });
  });
  it("compares nothing with a time before Capital was used", () => {
    const l = of([hour("2026-12-05")], "2026-12", "2026-12-10");
    expect(versus(l)).toBe("There is nothing from November to compare with.");
    expect([moved(l), valueVersus(l)]).toEqual(["", ""]);
  });
  it("finds the longest run and the days without an hour, not before the first one and not today", () => {
    const l = of(["2026-12-03", "2026-12-04", "2026-12-07", "2026-12-08", "2026-12-09"].map((d) => hour(d)), "2026-12", "2026-12-11");
    expect(l.run).toEqual({ from: "2026-12-07", to: "2026-12-09", days: 3 });
    expect(l.quiet.days).toEqual(["2026-12-05", "2026-12-06", "2026-12-10"]);
    expect(quietWords(l, "2026-12-11")).toBe("3 days without an hour, 2 of them at the weekend.");
  });
  it("names the best results once each, the highest first", () => {
    const l = of([hour("2026-12-01", { score: 4, output: "Draft" }), hour("2026-12-02", { score: 5 }), hour("2026-12-03", { score: 5, output: "Cover" }), hour("2026-12-04", { score: 4, output: "draft" }), hour("2026-12-05", { score: 3, output: "Notes" })], "2026-12", "2026-12-31");
    expect(l.best.map((h) => h.output ?? h.intention)).toEqual(["Cover", "Write", "draft"]);
  });
  it("counts one category when asked, and still says where all the time went", () => {
    const l = of([hour("2026-12-01"), hour("2026-12-01", { category: "Artifact Creation" }), hour("2026-12-02", { category: "From an old backup" })], "2026-12", "2026-12-31", "Learning");
    expect(l.closed).toHaveLength(1);
    expect(l.went.map((c) => [c.category, c.hours]).sort()).toEqual([["Artifact Creation", 1], ["Learning", 1], ["Something else", 1]]);
  });
  it("draws whole weeks of a month, and every day of a year once", () => {
    const weeks = monthWeeks("2026-12", 1);
    expect([weeks.length, weeks[0]?.[0], weeks.at(-1)?.[6]]).toEqual([5, "2026-11-30", "2027-01-03"]);
    const quarters = yearQuarters(byDay([hour("2026-01-01"), hour("2026-03-31"), hour("2026-04-01"), hour("2026-12-31"), hour("2025-12-31"), hour("2027-01-01")]), "2026", 1);
    const all = quarters.flatMap((q) => q.weeks);
    expect([all[0]?.from, all.at(-1)?.to, all.reduce((a, w) => a + w.closed.length, 0)]).toEqual(["2026-01-01", "2026-12-31", 4]);
    expect(quarters.map((q) => q.closed)).toEqual([2, 1, 0, 1]);
  });
  it("says a day in words", () => {
    expect(heldWords([hour("2026-12-01", { score: 4 }), hour("2026-12-01", { score: 5 }), hour("2026-12-01", { status: "planned" })])).toBe("2 hours: 2 of learning, average value 4.5 of 5, 1 still open");
    expect([heldWords([]), heldWords([hour("2026-12-01", { status: "planned" })], true)]).toEqual(["no hours", "1 planned"]);
  });
  it("goes out as text and to the Agent with the same sums", () => {
    const rows = [hour("2026-11-03"), hour("2026-12-01", { score: 5, output: "Draft" }), hour("2026-12-02")];
    expect(lookText(of(rows, "2026-12", "2027-01-05"), "2027-01-05")).toContain("December 2026\n2 hours in December. 1 more than in November.\nAverage value 4 of 5.\n\nWhere the time went\n- Learning: 2 hours (1 before)\n\nBest results\n- Draft (Dec 1, 2026, value 5 of 5)");
    expect(lookFacts(rows, "2026-12", "2027-01-05")).toMatchObject({ closed: 2, averageValue: 4, before: { period: "2026-11", closed: 1, sameDaysOnly: false }, longestRun: { days: 2 } });
  });
  it("opens where a link says, and nowhere else", () => {
    expect([{ months: true }, { months: "2026-12" }, { months: "2026" }, { months: "2026-13" }, { months: "12" }, null].map(periodFromParams)).toEqual([true, "2026-12", "2026", undefined, undefined, undefined]);
  });
  it("reads twenty thousand hours at once", () => {
    const rows = Array.from({ length: 20_000 }, (_, i) => hour(new Date(Date.UTC(2020, 0, 1 + (i % 2500))).toISOString().slice(0, 10)));
    const at = performance.now(), days = byDay(rows);
    look(days, "2026", "2026-12-26"); yearQuarters(days, "2026", 1);
    expect(performance.now() - at).toBeLessThan(1500);
  });
});
