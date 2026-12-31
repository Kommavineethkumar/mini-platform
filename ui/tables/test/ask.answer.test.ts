// The figures: exact, honest about what was left out, and always made of the rows they say they are made of.
import { describe, expect, it } from "vitest";
import { answer, find, fits, keep, order, read, showDate, showNumber, values } from "../src/ask";
import type { Column, Measure, Question, Sheet } from "../src/types";
import { attendance, bank, budget, contacts, date, type Head, id, money, number, orders, sheetOf, survey, yesno } from "./askSheet";

const seeded = (x: number) => (n: number): number => { x = (x * 48271) % 2147483647; return x % n; };
const one = (head: Head, cells: string[]): Sheet => sheetOf([head], cells.map((c) => [c]));
const total = (sheet: Sheet, of: "sum" | "average" | "middle" | "lowest" | "highest" | "different" = "sum") => answer(sheet, { measure: { of, column: 0 }, only: [] });
/** A sheet whose numbers are given as they are, as a workbook gives them, whatever its cells show. */
const raw = (keys: (number | null)[], look: Partial<Column["look"]> = {}): Sheet => ({ columns: [{ name: "N", kind: "number", adds: true, look: { prefix: "", suffix: "", decimals: 2, percent: false, ...look } }], rows: keys.length, text: (r) => keys[r] === null ? "" : String(keys[r]), key: (r) => keys[r] });
const labels = (sheet: Sheet, q: Question): [string, number | null][] => answer(sheet, q).groups.map((g) => [g.label, g.value]);

describe("sums", () => {
  it("makes 0.30 of 0.10 and 0.20, and nothing of what cancels out", () => {
    expect(total(one(money("M"), ["$0.10", "$0.20"])).all).toMatchObject({ value: 0.3, shown: "$0.30" });
    expect(total(one(money("M"), ["$1.10", "$2.20", "−$3.30"])).all).toMatchObject({ value: 0, shown: "$0.00" });
    expect(total(one(money("M"), Array<string>(1000).fill("$0.07"))).all.value).toBe(70);
  });
  it("stays exact past what a double can count, where adding in order would lose the cents", () => {
    // Nine trillion and one cent, a thousand times over: more cents than a double holds exactly.
    const big = raw(Array<number>(1000).fill(9_000_000_000_000.01));
    expect(total(big).all.value).toBe(9_000_000_000_000_010);
    expect(total(raw([9_007_199_254_740_991, 1, 1, -9_007_199_254_740_991])).all.value).toBe(2);
  });
  it("adds up what is in the cells, not what the look of the column rounds them to", () => {
    // Shown as 0.34 each. Rounded first they would make 1.02.
    expect(total(raw([0.335, 0.335, 0.335])).all).toMatchObject({ value: 1.005, shown: "1.01" });
    expect(total(raw(Array<number>(10).fill(0.0000001), { decimals: 7 })).all.value).toBe(0.000001);
    expect(total(raw([1 / 3, 1 / 3, 1 / 3])).all.value).toBe(1);
    expect(total(raw([1e16, 1 / 3, -1e16])).all.value).toBeCloseTo(1 / 3, 12);
  });
  it("agrees with adding in whole cents by hand", () => {
    const next = seeded(11);
    for (let round = 0; round < 50; round++) {
      let cents = 0n;
      const cells = Array.from({ length: 200 }, () => { const c = next(200_000_000) - 100_000_000; cents += BigInt(c); return `${c < 0 ? "-" : ""}$${(Math.abs(c) / 100).toFixed(2)}`; });
      expect(total(one(money("M"), cells)).all.value).toBe(Number(cents) / 100);
    }
  });
});

describe("the other figures", () => {
  it("averages, finds the middle, the ends and what is different", () => {
    const sheet = one(money("M"), ["$1.00", "$2.00", "", "$10.00", "tbc", "$2.00"]);
    expect(total(sheet, "average").all).toMatchObject({ value: 3.75, shown: "$3.75" });
    expect(total(sheet, "middle").all.value).toBe(2);
    expect(total(sheet, "lowest").all.shown).toBe("$1.00");
    expect(total(sheet, "highest").all.shown).toBe("$10.00");
    // "tbc" is something too.
    expect(total(sheet, "different").all.value).toBe(4);
    expect(total(one(number("N", 1), ["0.1", "0.2"]), "middle").all.value).toBe(0.15);
  });
  it("counts what was left out, and why", () => {
    const sheet = one(money("M"), ["$1.00", "", "  ", "tbc"]);
    expect(total(sheet).left).toEqual({ empty: 2, other: 1 });
    expect(total(sheet, "different").left).toEqual({ empty: 2, other: 0 });
    expect(answer(sheet, { measure: { of: "rows" }, only: [] }).left).toEqual({ empty: 0, other: 0 });
    // Only of the rows that are kept.
    expect(answer(sheet, { measure: { of: "sum", column: 0 }, only: [{ column: 0, is: "filled" }] }).left).toEqual({ empty: 0, other: 1 });
  });
  it("has no figure, rather than a nought, where there was nothing to work with", () => {
    const sheet = sheetOf(["Who", money("M")], [["a", ""], ["b", "$2.00"], ["a", "tbc"]]);
    expect(answer(sheet, { measure: { of: "average", column: 1 }, by: { column: 0 }, only: [] }).groups.map((g) => [g.label, g.value, g.shown])).toEqual([["b", 2, "$2.00"], ["a", null, "–"]]);
    expect(answer(sheet, { measure: { of: "sum", column: 1 }, by: { column: 0 }, only: [], order: "least" }).groups.map((g) => g.shown)).toEqual(["$2.00", "–"]);
  });
  it("answers of empty and one-row tables", () => {
    const none = sheetOf(["Who", money("M"), date("D")], []);
    expect(answer(none, { measure: { of: "sum", column: 1 }, by: { column: 2 }, only: [] })).toMatchObject({ all: { value: 0, rows: [] }, groups: [], rows: [] });
    for (const of of ["average", "middle", "lowest", "highest"] as const) expect(answer(none, { measure: { of, column: 1 }, only: [] }).all.shown).toBe("–");
    const single = sheetOf(["Who", money("M"), date("D")], [["a", "$3.00", "2026-03-02"]]);
    expect(labels(single, { measure: { of: "sum", column: 1 }, by: { column: 2 }, only: [] })).toEqual([["2 Mar 2026", 3]]);
    expect(labels(single, { measure: { of: "middle", column: 1 }, by: { column: 1 }, only: [] })).toEqual([["$3.00", 3]]);
  });
  it("gives the earliest and latest date as dates, with the time where the column has one", () => {
    const sheet = one({ name: "When", kind: "date", timed: true }, ["2026-03-02 14:30", "2026-03-01 09:05"]);
    expect(total(sheet, "highest").all.shown).toBe("2 Mar 2026, 14:30");
    expect(total(one(date("When"), ["2026-03-02", "2026-03-01"]), "lowest").all.shown).toBe("1 Mar 2026");
  });
});

describe("groups", () => {
  it("puts words together whatever their case and space, under the way they are written most", () => {
    const sheet = one("City", ["york", "York", " York ", "HULL", "", "York", "  "]);
    expect(labels(sheet, { measure: { of: "rows" }, by: { column: 0 }, only: [] })).toEqual([["York", 4], ["No City", 2], ["HULL", 1]]);
  });
  it("orders by most, by least and by the alphabet, empty cells last there", () => {
    const sheet = one("Item", ["Item 10", "Item 2", "Item 2", "", "apple", "apple", "apple"]);
    const q: Question = { measure: { of: "rows" }, by: { column: 0 }, only: [] };
    expect(labels(sheet, { ...q, order: "least" }).map((l) => l[0])).toEqual(["Item 10", "No Item", "Item 2", "apple"]);
    expect(labels(sheet, { ...q, order: "own" }).map((l) => l[0])).toEqual(["apple", "Item 2", "Item 10", "No Item"]);
  });
  it("keeps months written as words in the order of the year", () => {
    expect(labels(attendance(), { measure: { of: "sum", column: 4 }, by: { column: 2 }, only: [] })).toEqual([["January", 21.5], ["February", 17.5], ["March", 8]]);
    expect(labels(one("Day", ["Wed", "Mon", "Tue", "Mon"]), { measure: { of: "rows" }, by: { column: 0 }, only: [], order: "own" }).map((l) => l[0])).toEqual(["Mon", "Tue", "Wed"]);
  });
  const days = one(date("D"), ["2026-01-05", "2026-01-31", "2026-04-02", "soon", "", "2025-12-28"]);
  it("puts dates in steps, with the months nothing happened in as noughts", () => {
    const q: Question = { measure: { of: "rows" }, by: { column: 0, every: "month" }, only: [] };
    expect(labels(days, q)).toEqual([["Dec 2025", 1], ["Jan 2026", 2], ["Feb 2026", 0], ["Mar 2026", 0], ["Apr 2026", 1], ["Not a date", 1], ["No D", 1]]);
    expect(answer(days, q).groups[2]?.rows).toEqual([]);
    // The months nothing happened in are the ones with the least. An average of nothing is not a nought.
    expect(labels(days, { ...q, order: "least" }).slice(0, 2)).toEqual([["Feb 2026", 0], ["Mar 2026", 0]]);
    expect(labels(days, { ...q, measure: { of: "average", column: 0 } as const, order: "least" }).map((l) => l[0])).not.toContain("Feb 2026");
    expect(labels(days, { ...q, by: { column: 0, every: "quarter" } }).map((l) => l[0]).slice(0, 3)).toEqual(["Q4 2025", "Q1 2026", "Q2 2026"]);
    expect(labels(days, { ...q, by: { column: 0, every: "year" } }).map((l) => l[0]).slice(0, 2)).toEqual(["2025", "2026"]);
    // 28 Dec 2025 was a Sunday, so its week began on the 22nd.
    expect(labels(days, { ...q, by: { column: 0, every: "week" } }).slice(0, 3)).toEqual([["Week of 22 Dec 2025", 1], ["Week of 29 Dec 2025", 0], ["Week of 5 Jan 2026", 1]]);
  });
  it("chooses steps a person can read when none are named", () => {
    const steps = (last: string): string | undefined => labels(one(date("D"), ["2026-01-01", last]), { measure: { of: "rows" }, by: { column: 0 }, only: [] })[0]?.[0];
    expect(["2026-01-20", "2026-02-28", "2026-12-31", "2031-01-01", "2045-01-01"].map(steps)).toEqual(["1 Jan 2026", "Week of 29 Dec 2025", "Jan 2026", "Q1 2026", "2026"]);
  });
  it("does not lay out thousands of quiet days for one mistyped year", () => {
    expect(answer(one(date("D"), ["0206-01-01", "2026-01-01"]), { measure: { of: "rows" }, by: { column: 0, every: "day" }, only: [] }).groups).toHaveLength(2);
  });
  it("takes a letter and the mark on it, kept apart as a Mac keeps them, for the one letter they are", () => {
    const sheet = sheetOf(["City", number("N")], [["Málaga", "1"], ["Ma\u0301laga", "2"], ["Oslo", "3"]]), rows = [0, 1, 2];
    expect(labels(sheet, { measure: { of: "sum", column: 1 }, by: { column: 0 }, only: [], order: "own" })).toEqual([["Málaga", 3], ["Oslo", 3]]);
    for (const typed of ["málaga", "ma\u0301laga"]) {
      expect([find(sheet, typed), keep(sheet, [{ column: 0, is: "has", text: typed }]), keep(sheet, [{ column: 0, is: "none", values: [typed] }])]).toEqual([[0, 1], [0, 1], [2]]);
      expect(read(sheet, `total n in ${typed}`, 0)).toMatchObject({ sure: true, question: { only: [{ column: 0, is: "any", values: ["Málaga"] }] } });
    }
    expect(order(sheet, rows, { column: 0, down: true })).toEqual([2, 0, 1]);
  });
  it("gives a few numbers a group each, and many a few round ranges", () => {
    expect(labels(one(number("Stars"), ["5", "4", "5", "1"]), { measure: { of: "rows" }, by: { column: 0 }, only: [] })).toEqual([["1", 1], ["4", 1], ["5", 2]]);
    const marks = one(number("Marks"), Array.from({ length: 101 }, (_, i) => String(i)));
    const found = labels(marks, { measure: { of: "rows" }, by: { column: 0 }, only: [] });
    expect(found.map((l) => l[0])).toEqual(["0 to 10", "10 to 20", "20 to 30", "30 to 40", "40 to 50", "50 to 60", "60 to 70", "70 to 80", "80 to 90", "90 to 100"]);
    expect(found[9]?.[1]).toBe(11);
    // Years name something: they are never put in ranges.
    expect(labels(one(id("Year"), Array.from({ length: 40 }, (_, i) => String(1990 + i))), { measure: { of: "rows" }, by: { column: 0 }, only: [] })).toHaveLength(40);
  });
  it("does not let one huge number squeeze the rest into one range", () => {
    const sheet = one(money("Price"), [...Array.from({ length: 99 }, (_, i) => `$${i + 1}.50`), "$1000000.00"]);
    const found = labels(sheet, { measure: { of: "rows" }, by: { column: 0 }, only: [] });
    expect(found.length).toBeGreaterThan(5);
    expect(found[found.length - 1]?.[0]).toMatch(/ or more$/);
    expect(found[0]?.[0]).toMatch(/^\$0 to \$\d+$/);
  });
  it("comes to an end with a card number among the amounts, and with numbers too long to count between", () => {
    const small = Array.from({ length: 100 }, (_, i) => String(i + 1)), rows = { of: "rows" } as const;
    for (const far of ["98765432109876543210", "1e300"]) {
      const found = labels(one(number("N"), [...small, far]), { measure: rows, by: { column: 0 }, only: [] });
      expect([found.length, found[0], found.at(-1)]).toEqual([11, ["0 to 10", 9], ["100 or more", 2]]);
      expect(labels(one(number("N"), [...small, `-${far}`]), { measure: rows, by: { column: 0 }, only: [] })[0]).toEqual(["Under 0", 1]);
    }
    // Two neighbours most of the time, and thirty others not far off.
    const long = raw([...Array.from({ length: 1000 }, (_, i) => 1e18 + (i % 2) * 128), ...Array.from({ length: 30 }, (_, i) => 1e18 + i * 128)], { decimals: 0 });
    expect(labels(long, { measure: rows, by: { column: 0 }, only: [] }).reduce((n, [, v]) => n + (v ?? 0), 0)).toBe(1030);
  });
  it("names ranges of very small numbers apart", () => {
    const tiny = raw(Array.from({ length: 41 }, (_, i) => i * 5e-9), { decimals: 9 });
    const names = labels(tiny, { measure: { of: "rows" }, by: { column: 0 }, only: [] }).map((l) => l[0]);
    expect([names.length, names[0], names[4], names[9]]).toEqual([10, "0 to 0.00000002", "0.00000008 to 0.0000001", "0.00000018 to 0.0000002"]);
  });
  it("keeps the edges of small ranges round", () => {
    const sheet = one(number("pH", 2), Array.from({ length: 60 }, (_, i) => (i / 100).toFixed(2)));
    expect(labels(sheet, { measure: { of: "rows" }, by: { column: 0 }, only: [] }).map((l) => l[0])).toEqual(["0 to 0.1", "0.1 to 0.2", "0.2 to 0.3", "0.3 to 0.4", "0.4 to 0.5", "0.5 to 0.6"]);
  });
  it("groups yes and no by what they mean", () => {
    expect(labels(one(yesno("Paid"), ["yes", "Y", "Yes", "Yes", "no", ""]), { measure: { of: "rows" }, by: { column: 0 }, only: [], order: "own" })).toEqual([["Yes", 4], ["no", 1], ["No Paid", 1]]);
  });
  it("works everything else out from its rows, not from its groups", () => {
    const sheet = sheetOf(["Team", "Who", number("N")], [["a", "x", "10"], ["a", "y", "10"], ["b", "x", "1"], ["b", "x", "1"], ["b", "x", "1"], ["c", "x", "9"]]);
    const rest = (measure: Measure) => { const { groups } = answer(sheet, { measure, by: { column: 0 }, only: [], order: "most", top: 1 }); return groups[groups.length - 1]; };
    // Averages of 1 and 9 would average to 5.
    expect(rest({ of: "average", column: 2 })).toEqual({ label: "Everything else", value: 3, shown: "3", rows: [2, 3, 4, 5], rest: true });
    expect(rest({ of: "different", column: 1 })).toMatchObject({ value: 1 });
    expect(answer(sheet, { measure: { of: "rows" }, by: { column: 0 }, only: [], top: 3 }).groups.some((g) => g.rest)).toBe(false);
  });
});

describe("conditions", () => {
  const sheet = budget(), n = (only: Question["only"]): number => keep(sheet, only).length;
  it("keeps the rows that meet them all", () => {
    expect(n([{ column: 1, is: "any", values: [" lin "] }])).toBe(5);
    expect(n([{ column: 1, is: "any", values: ["Lin", "Ana"] }, { column: 3, is: "none", values: ["food"] }])).toBe(4);
    expect(n([{ column: 2, is: "has", text: "LUN" }])).toBe(4);
    expect(n([{ column: 4, is: "between", from: 14.2, to: 48 }])).toBe(3);
    expect(n([{ column: 4, is: "between", to: 9.99 }])).toBe(2);
    expect(n([{ column: 3, is: "empty" }])).toBe(1);
    expect(n([{ column: 3, is: "any", values: ["", "Office"] }])).toBe(3);
    expect(n([{ column: 3, is: "filled" }])).toBe(11);
    expect(n([{ column: 0, is: "between", from: Date.UTC(2026, 2, 1), to: Date.UTC(2026, 3, 1) - 1 }])).toBe(4);
  });
  it("takes yes for an answer however the file writes it", () => {
    const paid = one(yesno("Paid"), ["Y", "yes", "TRUE", "n", "", "maybe"]);
    expect(keep(paid, [{ column: 0, is: "any", values: ["Yes"] }])).toEqual([0, 1, 2]);
    expect(keep(paid, [{ column: 0, is: "none", values: ["y"] }])).toEqual([3, 4, 5]);
  });
});

describe("groups always make up the whole", () => {
  const measures = (sheet: Sheet): Measure[] => [{ of: "rows" }, ...sheet.columns.flatMap((_, column) => (["sum", "average", "middle", "lowest", "highest", "different"] as const).map((of) => ({ of, column })))];
  it.each([["budget", budget()], ["orders", orders()], ["attendance", attendance()], ["survey", survey()], ["bank", bank()], ["contacts", contacts()]] as const)("%s", (_, sheet) => {
    const next = seeded(5);
    let asked = 0;
    for (const measure of measures(sheet)) for (let c = 0; c < sheet.columns.length; c++) for (const top of [undefined, 1, 2]) {
      const f = next(sheet.columns.length), order = (["most", "least", "own", undefined] as const)[next(4)];
      const q = fits(sheet, { measure, by: { column: c }, only: next(2) ? [{ column: f, is: "none", values: [sheet.text(next(sheet.rows), f)] }] : [], order, top });
      if (!q) continue;
      asked++;
      const got = answer(sheet, q), rows = got.groups.flatMap((g) => g.rows);
      expect([...rows].sort((x, y) => x - y)).toEqual([...got.rows]);
      expect(got.rows).toEqual(keep(sheet, q.only));
      for (const g of got.groups) expect([...g.rows].sort((x, y) => x - y)).toEqual([...g.rows]);
      if (measure.of === "rows" || measure.of === "sum") expect(got.groups.reduce((n, g) => n + (g.value ?? 0), 0)).toBeCloseTo(got.all.value ?? 0, 8);
      if (top) expect(got.groups.filter((g) => !g.rest).length).toBeLessThanOrEqual(top);
      expect(got.groups.findIndex((g) => g.rest)).toBe(got.groups.some((g) => g.rest) ? got.groups.length - 1 : -1);
    }
    expect(asked).toBeGreaterThan(20);
  });
});

describe("rows on screen", () => {
  it("sorts words, numbers and dates, what does not fit after what does, empty cells last both ways", () => {
    const sheet = one(number("N"), ["10", "", "9", "tbc", "10", "ask"]);
    const all = [0, 1, 2, 3, 4, 5];
    expect(order(sheet, all, { column: 0, down: false })).toEqual([2, 0, 4, 5, 3, 1]);
    expect(order(sheet, all, { column: 0, down: true })).toEqual([0, 4, 2, 3, 5, 1]);
    expect(order(sheet, [4, 0], null)).toEqual([4, 0]);
    const words = one("W", ["b", "", "Room 10", "room 9", "É", "e", "a", "B"]);
    expect(order(words, [0, 1, 2, 3, 4, 5, 6, 7], { column: 0, down: false })).toEqual([6, 0, 7, 4, 5, 3, 2, 1]);
    expect(order(words, [0, 1, 2, 3, 4, 5, 6, 7], { column: 0, down: true })).toEqual([2, 3, 4, 5, 0, 7, 6, 1]);
  });
  it("sorts many words just as it would a few", () => {
    const next = seeded(3), signs = " _-,;:!?.'\"()[]{}@*/\\&#%`^+<=>|~$0123456789abcXYZ";
    const cells = Array.from({ length: 3_000 }, () => Array.from({ length: next(9) }, () => signs[next(signs.length)]).join("").trim());
    const sheet = one("W", cells), collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
    const slow = cells.map((_, i) => i).sort((a, b) => Number(!cells[a]) - Number(!cells[b]) || collator.compare(cells[a]?.toLowerCase() ?? "", cells[b]?.toLowerCase() ?? "") || a - b);
    expect(order(sheet, cells.map((_, i) => i), { column: 0, down: false })).toEqual(slow);
    // Past 20,000 different words another way of sorting takes over.
    const many = Array.from({ length: 24_000 }, (_, i) => `${"abcdé"[next(5)]}${next(100_000)}${"-_ "[next(3)]}${i % 7}`), at = many.map((_, i) => i);
    expect(order(one("W", many), at, { column: 0, down: true })).toEqual([...at].sort((a, b) => collator.compare(many[b] ?? "", many[a] ?? "") || a - b));
  });
  it("finds rows that hold every word, each in any cell", () => {
    expect(find(budget(), "LUNCH sam")).toEqual([5]);
    expect(find(budget(), "lunch", [0, 1, 2])).toEqual([0]);
    expect(find(budget(), "  ")).toHaveLength(12);
    // "Lin" ends one cell and "Lunch" starts the next: "linlunch" is nowhere.
    expect(find(budget(), "linlunch")).toEqual([]);
  });
  it("lists what a column says, the most common first", () => {
    expect(values(budget(), 3)).toEqual([{ value: "Food", count: 6 }, { value: "Travel", count: 3 }, { value: "Office", count: 2 }, { value: "", count: 1 }]);
    expect(values(budget(), 3, [3, 11])).toEqual([{ value: "Office", count: 1 }, { value: "", count: 1 }]);
    expect(values(budget(), 99)).toEqual([]);
  });
});

describe("figures as written", () => {
  const column = (look: Partial<Column["look"]>, adds = true): Column => ({ name: "N", kind: "number", adds, look: { prefix: "", suffix: "", decimals: 0, percent: false, ...look } });
  it("writes numbers the way their column does", () => {
    expect(showNumber(column({ prefix: "$", decimals: 2 }), 1204.5)).toBe("$1,204.50");
    expect(showNumber(column({ prefix: "$", decimals: 2 }), -30)).toBe("−$30.00");
    expect(showNumber(column({ prefix: "$", decimals: 2 }), -0.001)).toBe("$0.00");
    expect(showNumber(column({ prefix: "₹ " }), 12.5, true)).toBe("₹ 12.50");
    expect(showNumber(column({ prefix: "₹ " }), 12, true)).toBe("₹ 12");
    expect(showNumber(column({ suffix: " €", decimals: 2 }), 3)).toBe("3.00 €");
    expect(showNumber(column({ suffix: " kg", decimals: 1 }), 12)).toBe("12 kg");
    expect(showNumber(column({ suffix: "%", percent: true }), 81.25, true)).toBe("81.25%");
    expect(showNumber(column({}, false), 2026)).toBe("2026");
  });
  it("writes dates and steps of time", () => {
    const at = Date.UTC(2026, 2, 5, 8, 7);
    expect([showDate(at), showDate(at, undefined, true), showDate(at, "day"), showDate(at, "week"), showDate(at, "month"), showDate(at, "quarter"), showDate(at, "year")])
      .toEqual(["5 Mar 2026", "5 Mar 2026, 08:07", "5 Mar 2026", "Week of 2 Mar 2026", "Mar 2026", "Q1 2026", "2026"]);
    expect(showDate(Date.UTC(1969, 11, 31), "week")).toBe("Week of 29 Dec 1969");
    expect(showDate(Number.NaN)).toBe("–");
  });
});
