// Shares, the biggest few, limits on groups, newest first, days of the week, two periods side by side and the average of a month:
// the figures, and the sentences that say them.
import { describe, expect, it } from "vitest";
import { answer, fits, keep, mended, modelAnswer, modelRequest, say, showPart, showPeriod } from "../src/ask";
import type { Answer, Filter, Question, Sheet } from "../src/types";
import { attendance, budget, contacts, date, money, number, orders, sheetOf, staff, survey } from "./askSheet";

const d = (iso: string): number => Date.parse(`${iso}T00:00:00Z`), DAY = 86_400_000;
const days = (from: string, to = from): { from: number; to: number } => ({ from: d(from), to: d(to) + DAY - 1 });
const said = (sheet: Sheet, q: Question): string => say(sheet, q).map((p) => p.text).join("");
/** Asks what the sheet can be asked, and nothing else. */
const ask = (sheet: Sheet, q: Question): Answer => { expect(fits(sheet, q)).toEqual(q); return answer(sheet, q); };
const amount = { of: "sum", column: 4 } as const, rows = { of: "rows" } as const;
const brief = (a: Answer): [string, string, string | undefined][] => a.groups.map((g) => [g.label, g.shown, g.partShown]);

describe("shares", () => {
  it("gives each group's part of the whole beside its figure", () => {
    const a = ask(budget(), { measure: amount, by: { column: 3 }, only: [], share: true });
    expect(brief(a)).toEqual([["Travel", "$311.75", "48%"], ["Food", "$198.55", "30%"], ["Office", "$138.99", "21%"], ["No Category", "$4.20", "under 1%"]]);
    expect(a.groups.reduce((n, g) => n + (g.part ?? 0), 0)).toBeCloseTo(1, 10);
    expect(a.unshared).toBeUndefined();
  });
  it("never makes nothing of something, nor everything of nearly everything", () => {
    expect([0, 0.0001, 0.00999, 0.01, 0.235, 0.99, 0.9901, 0.99999, 1].map(showPart)).toEqual(["0%", "under 1%", "under 1%", "1%", "24%", "99%", "over 99%", "over 99%", "100%"]);
  });
  it("takes the whole of the rows that are kept, and everything else its own part", () => {
    const a = ask(budget(), { measure: rows, by: { column: 1 }, only: [{ column: 3, is: "any", values: ["Food"] }], order: "most", top: 1, share: true });
    expect(brief(a)).toEqual([["Lin", "4", "67%"], ["Everything else", "2", "33%"]]);
  });
  it("still takes the whole of all of it when a limit leaves groups out", () => {
    const a = ask(budget(), { measure: amount, by: { column: 3 }, only: [], share: true, groupsWhere: { from: 150 } });
    expect(a.groups.map((g) => g.partShown)).toEqual(["48%", "30%"]);
  });
  it("gives no shares where some of it is below zero, and says why; all of it below zero is a whole like any other", () => {
    const sheet = (cells: string[]): Sheet => sheetOf(["Kind", money("M")], cells.map((c, i) => [String.fromCharCode(97 + i), c]));
    const q: Question = { measure: { of: "sum", column: 1 }, by: { column: 0 }, only: [], share: true };
    const mixed = ask(sheet(["$50.00", "-$20.00", "$10.00"]), q);
    expect(mixed.unshared).toBe("mixed");
    expect(mixed.groups.every((g) => g.part === undefined && g.partShown === undefined)).toBe(true);
    expect(brief(ask(sheet(["-$30.00", "-$10.00"]), { ...q, order: "least" })).map((g) => g[2])).toEqual(["75%", "25%"]);
    expect(ask(sheet(["$0.00", "$0.00"]), q).unshared).toBe("nothing");
    // A refund inside a group that is still above zero only makes the group smaller.
    expect(ask(sheetOf(["Kind", money("M")], [["a", "$10.00"], ["a", "-$4.00"], ["b", "$2.00"]]), q).groups.map((g) => g.partShown)).toEqual(["75%", "25%"]);
  });
  it("marks the group that was asked about, however it is written, an empty one too", () => {
    const a = ask(budget(), { measure: amount, by: { column: 2 }, only: [], share: true, mark: ["LUNCH"] });
    expect(a.groups.filter((g) => g.marked).map((g) => [g.label, g.partShown])).toEqual([["Lunch", "8%"]]);
    expect(ask(budget(), { measure: rows, by: { column: 3 }, only: [], mark: [""] }).groups.find((g) => g.marked)?.label).toBe("No Category");
  });
});

describe("the rows with the highest or lowest value", () => {
  it("keeps just those rows, in that order, and counts or measures them", () => {
    const five: Question = { measure: rows, only: [], pick: { column: 4, down: true, top: 5 } }, a = ask(budget(), five);
    expect(a.rows.map((r) => budget().text(r, 4))).toEqual(["$240.00", "$129.00", "$86.10", "$61.35", "$48.00"]);
    expect(a.all).toMatchObject({ value: 5, label: "All of these rows" });
    expect(a.all.rows).toEqual(a.rows);
    expect(ask(budget(), { ...five, measure: amount }).all.shown).toBe("$564.45");
    expect(ask(budget(), { ...five, measure: amount, by: { column: 3 } }).groups.map((g) => [g.label, g.shown])).toEqual([["Travel", "$288.00"], ["Food", "$147.45"], ["Office", "$129.00"]]);
  });
  it("picks among the rows the conditions keep, by date as well", () => {
    const a = ask(budget(), { measure: rows, only: [{ column: 1, is: "any", values: ["Lin"] }], pick: { column: 0, down: true, top: 2 } });
    expect(a.rows).toEqual([10, 7]);
    expect(ask(budget(), { measure: rows, only: [], pick: { column: 0, down: false, top: 1 } }).rows).toEqual([0]);
  });
  it("says which rows are level with the last one", () => {
    // Four prices of $75, $75, $310, $310; two lamps at $20.
    const a = ask(orders(), { measure: rows, only: [], pick: { column: 7, down: true, top: 1 } });
    expect(a.rows).toEqual([2]);
    expect(a.tied).toEqual({ rows: [5], shown: "$310.00" });
    expect(ask(orders(), { measure: rows, only: [], pick: { column: 7, down: true, top: 2 } }).tied).toBeUndefined();
    expect(ask(orders(), { measure: rows, only: [], pick: { column: 1, down: false, top: 1 } }).tied).toEqual({ rows: [1], shown: "3 Nov 2025" });
  });
  it("never picks a row with nothing there, and keeps what there is when there are too few", () => {
    const a = ask(orders(), { measure: rows, only: [], pick: { column: 2, down: true, top: 50 } });
    expect(a.rows).toEqual([4, 3, 2, 0, 1]);
    expect(a.tied).toBeUndefined();
  });
  it("picks what sorting every row would have put first", () => {
    let x = 9;
    const next = (n: number): number => { x = (x * 48271) % 2147483647; return x % n; };
    const sheet = sheetOf([number("N")], Array.from({ length: 500 }, () => [next(9) ? String(next(60) - 20) : ""])), key = (r: number): number => sheet.key(r, 0) ?? 0;
    for (const down of [true, false]) for (const top of [1, 7, 40, 400, 499]) {
      const all = keep(sheet, [{ column: 0, is: "filled" }]).sort((a, b) => (down ? key(b) - key(a) : key(a) - key(b)) || a - b), a = ask(sheet, { measure: rows, only: [], pick: { column: 0, down, top } });
      expect(a.rows).toEqual(all.slice(0, top));
      expect(a.tied?.rows ?? []).toEqual(all.slice(top).filter((r) => key(r) === key(all[top - 1] ?? -1)));
    }
  });
});

describe("a limit on groups", () => {
  it("keeps the groups whose own figure lies there, and says what it left out", () => {
    const a = ask(budget(), { measure: amount, by: { column: 1 }, only: [], groupsWhere: { from: 150.01 } });
    expect(a.groups.map((g) => [g.label, g.shown])).toEqual([["Ana", "$378.99"]]);
    expect(a.dropped).toEqual({ groups: 2, rows: 9 });
    // The rows are still those the conditions keep.
    expect(a.all.rows).toHaveLength(12);
    expect(ask(budget(), { measure: rows, by: { column: 3 }, only: [], groupsWhere: { to: 2 } }).groups.map((g) => g.label)).toEqual(["Office", "No Category"]);
    expect(ask(budget(), { measure: rows, by: { column: 3 }, only: [], groupsWhere: { from: 1 } }).dropped).toBeUndefined();
  });
  it("puts only the groups inside the limit together as everything else", () => {
    const a = ask(budget(), { measure: amount, by: { column: 2 }, only: [], groupsWhere: { from: 20 }, order: "most", top: 2 });
    expect(a.groups.map((g) => [g.label, g.shown])).toEqual([["Hotel", "$240.00"], ["Groceries", "$147.45"], ["Everything else", "$251.85"]]);
  });
  it("knows a month with nothing in it as a month under 100, whatever the order", () => {
    const sheet = sheetOf([date("Day"), money("M")], [["2026-01-05", "$150.00"], ["2026-03-05", "$20.00"]]);
    for (const order of ["own", "most", "least"] as const) expect(ask(sheet, { measure: { of: "sum", column: 1 }, by: { column: 0, every: "month" }, only: [], order, groupsWhere: { to: 99.99 } }).groups.map((g) => g.label).sort()).toEqual(["Feb 2026", "Mar 2026"]);
  });
  it("leaves out a group without a figure", () => {
    expect(ask(attendance(), { measure: { of: "average", column: 4 }, by: { column: 5 }, only: [], groupsWhere: { from: 0 } }).groups.map((g) => g.label)).toEqual(["No Reason"]);
  });
});

describe("the latest first", () => {
  it("turns the order of time round and leaves what has no date at the end", () => {
    const sheet = sheetOf([date("D")], [["2026-01-05"], [""], ["2026-03-02"], ["soon"]]);
    expect(ask(sheet, { measure: rows, by: { column: 0, every: "month" }, only: [], order: "latest" }).groups.map((g) => [g.label, g.value])).toEqual([["Mar 2026", 1], ["Feb 2026", 0], ["Jan 2026", 1], ["Not a date", 1], ["No D", 1]]);
  });
  it("is for dates, and for months written as words", () => {
    expect(ask(attendance(), { measure: rows, by: { column: 2 }, only: [], order: "latest" }).groups.map((g) => g.label)).toEqual(["March", "February", "January"]);
    expect(fits(budget(), { measure: rows, by: { column: 1 }, order: "latest" })).toBeNull();
    expect(fits(budget(), { measure: rows, by: { column: 0, every: "weekday" }, order: "latest" })).toBeNull();
  });
});

describe("dates that are not one stretch", () => {
  const march = { column: 0, is: "outside", ...days("2026-03-01", "2026-03-31") } as const;
  it("leaves a stretch out, and with it makes up the whole", () => {
    const sheet = sheetOf([date("Day"), number("N")], [["2026-02-28", "1"], ["2026-03-01", "2"], ["2026-03-31", "4"], ["2026-04-01", "8"], ["", "16"]]);
    expect(keep(sheet, [march])).toEqual([0, 3, 4]);
    expect(keep(sheet, [{ column: 1, is: "outside", from: 2, to: 8 }])).toEqual([0, 4]);
  });
  it("keeps the days of the week that are asked for", () => {
    // 5 and 19 January 2026 were Mondays, 14 March and 18 April Saturdays, 1 March a Sunday.
    expect(keep(budget(), [{ column: 0, is: "weekday", days: [0] }])).toEqual([0, 1, 2]);
    expect(keep(budget(), [{ column: 0, is: "weekday", days: [5, 6] }])).toEqual([4, 5, 9, 10]);
    expect(keep(sheetOf([date("D")], [[""], ["1969-12-28"]]), [{ column: 0, is: "weekday", days: [6] }])).toEqual([1]);
  });
  it("groups by the day of the week, Monday first, quiet days too in every order", () => {
    const q: Question = { measure: rows, by: { column: 0, every: "weekday" }, only: [] };
    expect(ask(budget(), q).groups.map((g) => [g.label, g.value])).toEqual([["Monday", 3], ["Tuesday", 1], ["Wednesday", 1], ["Thursday", 1], ["Friday", 2], ["Saturday", 3], ["Sunday", 1]]);
    const monday = sheetOf([date("D")], [["2026-01-05"], ["2026-01-06"]]);
    expect(ask(monday, { ...q, order: "least" }).groups[0]).toMatchObject({ label: "Wednesday", value: 0 });
    // Nobody who asks about weekends wants to be told that nothing happened on Monday.
    expect(ask(budget(), { ...q, only: [{ column: 0, is: "weekday", days: [5, 6] }] }).groups.map((g) => g.label)).toEqual(["Saturday", "Sunday"]);
  });
});

describe("two stretches of time side by side", () => {
  const of: [{ from: number; to: number }, { from: number; to: number }] = [days("2026-03-01", "2026-03-31"), days("2026-04-01", "2026-04-30")];
  it("gives both figures and the difference, in words and in percent", () => {
    const a = ask(budget(), { measure: amount, only: [], compare: { column: 0, of } });
    expect(a.groups.map((g) => [g.label, g.shown, g.rows])).toEqual([["Mar 2026", "$288.95", [4, 5, 6, 7]], ["Apr 2026", "$190.35", [8, 9]]]);
    expect(a.rows).toEqual([4, 5, 6, 7, 8, 9]);
    expect(a.change).toEqual({ value: -98.6, shown: "$98.60 less", percent: "34%", words: "Apr 2026 comes to $98.60 less than Mar 2026 (34%)." });
    expect(ask(budget(), { measure: rows, only: [], compare: { column: 0, of } }).change).toEqual({ value: -2, shown: "2 fewer", percent: "50%", words: "Apr 2026 has 2 fewer than Mar 2026 (50%)." });
    expect(ask(budget(), { measure: { of: "average", column: 4 }, only: [], compare: { column: 0, of } }).change?.shown).toBe("$22.94 higher");
  });
  it("puts the earlier one first whichever was named first, and refuses days that are in both", () => {
    expect(fits(budget(), { measure: rows, compare: { column: 0, of: [of[1], of[0]] } })).toEqual({ measure: rows, only: [], compare: { column: 0, of } });
    expect(fits(budget(), { measure: rows, compare: { column: 0, of: [of[0], days("2026-03-31", "2026-04-30")] } })).toBeNull();
  });
  it("has no percent from nothing, from below zero, or between percentages, and no difference from no figure", () => {
    const sheet = (a: string, b: string, head = money("M")): Answer => ask(sheetOf([date("Day"), head], [["2026-03-02", a], ["2026-04-02", b]]), { measure: { of: "average", column: 1 }, only: [], compare: { column: 0, of } });
    expect(sheet("$0.00", "$5.00").change).toEqual({ value: 5, shown: "$5.00 higher", words: "Apr 2026 is $5.00 higher than Mar 2026." });
    expect(sheet("-$5.00", "$5.00").change?.percent).toBeUndefined();
    expect(sheet("40%", "50%", { name: "R", kind: "number", percent: true }).change).toEqual({ value: 10, shown: "10 points higher", words: "Apr 2026 is 10 points higher than Mar 2026." });
    expect(sheet("$5.00", "$5.00").change).toEqual({ value: 0, shown: "the same", words: "Apr 2026 is the same as Mar 2026: $5.00." });
    expect(sheet("", "$5.00").change).toEqual({ value: null, shown: "–", words: "There is nothing to compare: Mar 2026 has no figure." });
  });
  it("finds no speck between sums that are the same", () => {
    const sheet = sheetOf([date("Day"), money("M")], [["2026-03-02", "$0.10"], ["2026-03-03", "$0.20"], ["2026-04-02", "$0.30"], ["2026-04-03", "$0.10"]]);
    expect(ask(sheet, { measure: { of: "sum", column: 1 }, only: [], compare: { column: 0, of } }).change).toMatchObject({ value: 0.1, shown: "$0.10 more", percent: "33%" });
  });
  it("calls a stretch by its shortest name", () => {
    expect([days("2026-01-01", "2026-03-31"), days("2025-01-01", "2025-12-31"), days("2026-04-13", "2026-04-19"), days("2026-04-13"), days("2026-04-01", "2026-04-20")].map(showPeriod)).toEqual(["Q1 2026", "2025", "Week of 13 Apr 2026", "13 Apr 2026", "1 Apr 2026 to 20 Apr 2026"]);
  });
});

describe("the average of the groups", () => {
  it("is of what each month adds up to, over the quiet ones as well", () => {
    const a = ask(budget(), { measure: amount, by: { column: 0, every: "month" }, only: [], mean: true });
    expect(a.mean).toEqual({ value: 653.49 / 5, shown: "$130.70", groups: 5, out: 0 });
    expect(a.groups).toHaveLength(5);
    const gap = sheetOf([date("Day"), money("M")], [["2026-01-05", "$10.00"], ["2026-04-02", "$20.00"], ["", "$99.00"]]);
    expect(ask(gap, { measure: { of: "sum", column: 1 }, by: { column: 0, every: "month" }, only: [], mean: true }).mean).toEqual({ value: 7.5, shown: "$7.50", groups: 4, out: 1 });
    // The longest stretch is not drawn day by day, and is still counted.
    const long = sheetOf([date("Day")], [["2000-01-01"], ["2019-12-31"], ["2019-12-31"]]);
    expect(ask(long, { measure: rows, by: { column: 0, every: "day" }, only: [], mean: true }).mean?.groups).toBe(7305);
  });
  it("gives counts their digits, and counts a person anew each month", () => {
    expect(ask(budget(), { measure: rows, by: { column: 0, every: "month" }, only: [], mean: true }).mean).toMatchObject({ value: 2.4, shown: "2.4" });
    expect(ask(attendance(), { measure: { of: "different", column: 0 }, by: { column: 2 }, only: [], mean: true }).mean).toMatchObject({ value: 3, shown: "3", groups: 3 });
    expect(ask(contacts(), { measure: rows, by: { column: 3 }, only: [], mean: true }).mean?.value).toBe(2);
  });
  it("is no average of averages, of days of the week, or of some of the groups", () => {
    for (const q of [{ measure: { of: "average", column: 4 }, by: { column: 1 } }, { measure: amount, by: { column: 0, every: "weekday" } }, { measure: amount, by: { column: 1 }, top: 2 }, { measure: amount, by: { column: 1 }, groupsWhere: { from: 1 } }, { measure: amount }]) expect(fits(budget(), { ...q, mean: true })).toBeNull();
  });
});

describe("the sentence", () => {
  const sheet = budget(), food: Filter = { column: 3, is: "any", values: ["Food"] }, spring = { column: 0, is: "between", ...days("2026-03-01", "2026-04-30") } as const;
  const of: [{ from: number; to: number }, { from: number; to: number }] = [days("2026-03-01", "2026-03-31"), days("2026-04-01", "2026-04-30")];
  it.each<[string, Question]>([
    ["Share of the total Amount for each Category", { measure: amount, by: { column: 3 }, only: [], share: true }],
    ["Share of the rows for each Paid, most first, with Yes marked", { measure: rows, by: { column: 5 }, only: [], share: true, order: "most", mark: ["Yes"] }],
    ["Share of the total Amount for each What, only from 1 Mar 2026 to 30 Apr 2026, with Lunch and Hotel marked", { measure: amount, by: { column: 2 }, only: [spring], share: true, mark: ["Lunch", "Hotel"] }],
    ["Show the 5 rows with the highest Amount", { measure: rows, only: [], pick: { column: 4, down: true, top: 5 } }],
    ["Show the row with the lowest Amount among those where Category is Food", { measure: rows, only: [food], pick: { column: 4, down: false, top: 1 } }],
    ["Show the 10 rows with the latest Date among those where Category is Food, and from 1 Mar 2026 to 30 Apr 2026", { measure: rows, only: [food, spring], pick: { column: 0, down: true, top: 10 } }],
    ["Show the 2 rows with the earliest Date among those from 1 Mar 2026 to 30 Apr 2026", { measure: rows, only: [spring], pick: { column: 0, down: false, top: 2 } }],
    ["Add up Amount, from the 3 rows with the highest Amount", { measure: amount, only: [], pick: { column: 4, down: true, top: 3 } }],
    ["Count the rows for each Category, from the 3 rows with the highest Amount, most first", { measure: rows, by: { column: 3 }, only: [], pick: { column: 4, down: true, top: 3 }, order: "most" }],
    ["Add up Amount for each Person, then keep only results over $100", { measure: amount, by: { column: 1 }, only: [], groupsWhere: { from: 100.01 } }],
    ["Count the rows for each Category, only where Paid is yes, then keep only results of 2 or less, most first", { measure: rows, by: { column: 3 }, only: [{ column: 5, is: "any", values: ["Yes"] }], groupsWhere: { to: 2 }, order: "most" }],
    ["Average of Amount for each Person, then keep only results over $50", { measure: { of: "average", column: 4 }, by: { column: 1 }, only: [], groupsWhere: { from: 50.000001 } }],
    ["Count the rows for each Person, then keep only results from 2 to 4", { measure: rows, by: { column: 1 }, only: [], groupsWhere: { from: 2, to: 4 } }],
    ["Add up Amount for each month of Date, latest first", { measure: amount, by: { column: 0, every: "month" }, only: [], order: "latest" }],
    ["Add up Amount, only where Date is not from 1 Mar 2026 to 30 Apr 2026", { measure: amount, only: [{ ...spring, is: "outside" }] }],
    ["Add up Amount, only where Amount is not from $10 to $20", { measure: amount, only: [{ column: 4, is: "outside", from: 10, to: 20 }] }],
    ["Add up Amount, only where Date is on a Saturday or Sunday", { measure: amount, only: [{ column: 0, is: "weekday", days: [5, 6] }] }],
    ["Add up Amount, only where Date is on a day from Monday to Friday", { measure: amount, only: [{ column: 0, is: "weekday", days: [0, 1, 2, 3, 4] }] }],
    ["Count the rows for each day of the week of Date, Monday first", { measure: rows, by: { column: 0, every: "weekday" }, only: [], order: "own" }],
    ["Add up Amount, comparing Mar 2026 with Apr 2026, only where Category is Food", { measure: amount, only: [food], compare: { column: 0, of } }],
    ["On average for each month of Date, the sum of Amount", { measure: amount, by: { column: 0, every: "month" }, only: [], mean: true }],
    ["On average for each week of Date, the number of rows, only where Category is Food", { measure: rows, by: { column: 0, every: "week" }, only: [food], mean: true }],
    ["On average for each Category, the number of different values of Person", { measure: { of: "different", column: 1 }, by: { column: 3 }, only: [], mean: true }],
  ])("%s", (words, q) => { expect(said(sheet, q)).toBe(words); expect(fits(sheet, q)).toEqual(q); });
  it("names the column two stretches are taken from when there is more than one", () => {
    expect(said(orders(), { measure: rows, only: [], compare: { column: 2, of } })).toBe("Count the rows, comparing Mar 2026 with Apr 2026 by Ship date");
  });
  it("leaves out what the answer leaves out", () => {
    // The person pressed "Average" in a question about shares, and "for each" in one about two months.
    const q: Question = { measure: { of: "average", column: 4 }, by: { column: 3 }, only: [], share: true, mean: true };
    expect(said(sheet, q)).toBe("Average of Amount for each Category");
    expect(answer(sheet, q).groups.some((g) => g.part !== undefined)).toBe(false);
    expect(answer(sheet, q).mean).toBeUndefined();
    expect(mended(sheet, q)).toEqual({ measure: q.measure, by: q.by, only: [] });
    expect(mended(sheet, { measure: amount, by: { column: 3 }, only: [], compare: { column: 0, of } })).toEqual({ measure: amount, by: { column: 3 }, only: [] });
    expect(mended(sheet, { measure: amount, by: { column: 1 }, only: [], order: "latest", share: true, top: 3 })).toEqual({ measure: amount, by: { column: 1 }, only: [], share: true, top: 3 });
  });
});

describe("a question from outside that asks too much", () => {
  const by = { column: 1 };
  it.each<[string, unknown]>([
    ["a share of an average", { measure: { of: "average", column: 4 }, by, share: true }], ["a share of one answer", { measure: rows, share: true }], ["a share that is no yes or no", { measure: rows, by, share: "yes" }],
    ["the first of a column of words", { measure: rows, pick: { column: 1, down: true, top: 3 } }], ["the first none", { measure: rows, pick: { column: 4, down: true, top: 0 } }], ["the first five of nothing said which way", { measure: rows, pick: { column: 4, top: 5 } }],
    ["a limit on groups without groups", { measure: rows, groupsWhere: { from: 1 } }], ["a limit without ends", { measure: rows, by, groupsWhere: {} }], ["a limit back to front", { measure: rows, by, groupsWhere: { from: 3, to: 1 } }], ["a limit on dates", { measure: { of: "highest", column: 0 }, by, groupsWhere: { from: 1 } }],
    ["days there are not", { measure: rows, only: [{ column: 0, is: "weekday", days: [7] }] }], ["no days", { measure: rows, only: [{ column: 0, is: "weekday", days: [] }] }], ["days of words", { measure: rows, only: [{ column: 1, is: "weekday", days: [1] }] }],
    ["outside of nothing", { measure: rows, only: [{ column: 0, is: "outside" }] }], ["three stretches", { measure: rows, compare: { column: 0, of: [days("2026-01-01"), days("2026-01-02"), days("2026-01-03")] } }],
    ["two stretches of words", { measure: rows, compare: { column: 1, of: [days("2026-01-01"), days("2026-01-02")] } }], ["two stretches for each person", { measure: rows, by, compare: { column: 0, of: [days("2026-01-01"), days("2026-01-02")] } }], ["marks that are no words", { measure: rows, by, mark: [3] }],
  ])("refuses %s", (_, q) => { expect(fits(budget(), q)).toBeNull(); });
  it("lets percentages have limits and firsts, though no shares", () => {
    expect(fits(survey(), { measure: { of: "average", column: 3 }, by: { column: 1 }, groupsWhere: { from: 60 } })).not.toBeNull();
    expect(fits(survey(), { measure: rows, pick: { column: 3, down: true, top: 2 } })).not.toBeNull();
    expect(answer(staff(), { measure: rows, only: [], pick: { column: 6, down: false, top: 1 } }).rows).toEqual([2]);
  });
});

describe("the model", () => {
  const reply = (o: unknown): Question | null => modelAnswer(budget(), JSON.stringify(o)), sum = { of: "sum", column: "Amount" };
  it("is told of everything a question can hold", () => {
    const { system } = modelRequest(budget(), "x");
    for (const word of ["share", "mark", "pick", "groupsWhere", "compare", "mean", "latest", "outside", "weekday"]) expect(system).toContain(`"${word}"`);
  });
  it("may answer with any of it, by names, values and dates of the sheet", () => {
    expect(reply({ measure: sum, by: { column: "What" }, share: true, mark: ["lunch"] })).toEqual({ measure: amount, by: { column: 2 }, only: [], share: true, mark: ["Lunch"] });
    expect(reply({ measure: { of: "rows" }, pick: { column: "Amount", down: true, top: 5 } })).toEqual({ measure: rows, only: [], pick: { column: 4, down: true, top: 5 } });
    expect(reply({ measure: sum, by: { column: "Person" }, groupsWhere: { from: 100 } })).toEqual({ measure: amount, by: { column: 1 }, only: [], groupsWhere: { from: 100 } });
    expect(reply({ measure: sum, compare: { column: "Date", of: [{ from: "2026-04-01", to: "2026-04-30" }, { from: "2026-03-01", to: "2026-03-31" }] } })).toEqual({ measure: amount, only: [], compare: { column: 0, of: [days("2026-03-01", "2026-03-31"), days("2026-04-01", "2026-04-30")] } });
    expect(reply({ measure: sum, by: { column: "Date", every: "month" }, mean: true, only: [{ column: "Date", is: "weekday", days: ["Saturday", "Sunday"] }, { column: "Date", is: "outside", from: "2026-03-01", to: "2026-03-31" }] }))
      .toEqual({ measure: amount, by: { column: 0, every: "month" }, only: [{ column: 0, is: "weekday", days: [5, 6] }, { column: 0, is: "outside", ...days("2026-03-01", "2026-03-31") }], mean: true });
  });
  it.each<[string, unknown]>([
    ["a mark in no cell", { measure: sum, by: { column: "What" }, share: true, mark: ["Yacht"] }], ["a mark without groups", { measure: sum, mark: ["Lunch"] }], ["a day that is none", { measure: sum, only: [{ column: "Date", is: "weekday", days: ["Caturday"] }] }], ["one more key in a pick", { measure: { of: "rows" }, pick: { column: "Amount", down: true, top: 5, by: "x" } }],
    ["one more key in a limit", { measure: sum, by: { column: "Person" }, groupsWhere: { from: 1, over: 2 } }], ["a period that does not exist", { measure: sum, compare: { column: "Date", of: [{ from: "2026-02-01", to: "2026-02-31" }, { from: "2026-03-01", to: "2026-03-31" }] } }], ["one period", { measure: sum, compare: { column: "Date", of: [{ from: "2026-02-01", to: "2026-02-28" }] } }],
  ])("is refused: %s", (_, o) => { expect(reply(o)).toBeNull(); });
});
