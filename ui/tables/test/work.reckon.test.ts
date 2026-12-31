// What a worked-out column gives, against results worked out by hand.
import { beforeAll, describe, expect, it } from "vitest";
import { withChanges } from "../src/file/index";
import type { FileSheet, Work } from "../src/types";
import { read, usesOf, withDigits, workWords } from "../src/work/index";
import { round } from "../src/work/reckon";
import { orders, sheetFrom } from "./workSheet";

const [CUSTOMER, , PRICE, STOCK, AMOUNT, RATE, ORDERED, DELIVERED, STATUS] = [0, 1, 2, 3, 4, 5, 6, 7, 8];
let s: FileSheet;
beforeAll(async () => { s = await orders(); });
const added = (sheet: FileSheet, work: Work, name = "New"): FileSheet => withChanges(sheet, { cells: new Map(), columns: [...sheet.columns.map((c, col) => ({ col, name: c.name })), { col: sheet.columns.length, name, work }] });
const texts = (sheet: FileSheet, col: number): string[] => Array.from({ length: sheet.rows }, (_, r) => sheet.text(r, col));
const gives = (work: Work, sheet = s): string[] => texts(added(sheet, work), sheet.columns.length);
const math = (op: Extract<Work, { do: "math" }>["op"], a: number | { n: number; percent?: boolean }, b: number | { n: number; percent?: boolean }, digits = 2): Work => ({ do: "math", op, a: typeof a === "number" ? { col: a } : a, b: typeof b === "number" ? { col: b } : b, digits });

describe("sums", () => {
  it("multiplies money by pieces, and leaves a row empty where one of them is no number", () => {
    expect(gives(math("times", PRICE, STOCK))).toEqual(["$482.00", "$199.90", "$0.00", ""]);
  });
  it("gives nothing for a division by zero or by an empty cell", () => {
    expect(gives(math("by", AMOUNT, STOCK))).toEqual(["$370.50", "$19.99", "", ""]);
    expect(gives(math("by", AMOUNT, { n: 0 }))).toEqual(["", "", "", ""]);
  });
  it("puts a percentage on, takes it off, and takes a part, whether it is typed or in a column", () => {
    expect(gives(math("plus", AMOUNT, { n: 18, percent: true }))).toEqual(["$1,748.76", "$235.88", "$88.50", ""]);
    expect(gives(math("minus", AMOUNT, { n: 10, percent: true }))).toEqual(["$1,333.80", "$179.91", "$67.50", ""]);
    expect(gives(math("of", { n: 10, percent: true }, AMOUNT))).toEqual(["$148.20", "$19.99", "$7.50", ""]);
    // 1482 with 12% on it, 199.90 with 5%.
    expect(gives(math("plus", AMOUNT, RATE))).toEqual(["$1,659.84", "$209.90", "$84.00", ""]);
    expect(gives(math("times", AMOUNT, RATE))).toEqual(["$177.84", "$10.00", "$9.00", ""]);
    expect(gives(math("times", RATE, { n: 50, percent: true }, 1))).toEqual(["6.0%", "2.5%", "6.0%", "4.0%"]);
  });
  it("takes a bare number put on a percentage or taken off it for one too", () => {
    const cells = { column: (c: number) => s.columns[c], key: s.key.bind(s), text: s.text.bind(s) };
    const asked = (words: string): [string, string[]] => { const w = withDigits(read(s, words).work as Work, cells, () => [0, 1, 2, 3]); return [workWords(w, cells.column), gives(w)]; };
    expect(asked("rate minus 5")).toEqual(["Rate minus 5%", ["7%", "0%", "7%", "3%"]]);
    expect(asked("rate + 1.5")).toEqual(["Rate plus 1.5%", ["13.5%", "6.5%", "13.5%", "9.5%"]]);
    expect(asked("100 - rate")).toEqual(["100% minus Rate", ["88%", "95%", "88%", "92%"]]);
    // Times is no more and no less of it.
    expect(asked("rate times 2")[0]).toBe("Rate times 2");
    expect(asked("price minus 5")[0]).toBe("Price minus 5");
  });
  it("never shows what a computer leaves behind the point", async () => {
    const t = await sheetFrom("a,b\n0.1,0.2\n1.005,1\n-2.5,2.5\n3,0.7\n");
    expect(gives(math("plus", 0, 1, 6), t)).toEqual(["0.3", "2.005", "0.0", "3.7"]);
    expect(gives(math("times", 0, { n: 3 }, 6), t)).toEqual(["0.3", "3.015", "-7.5", "9"]);
    expect([round(1.005, 2), round(2.675, 2), round(-1.005, 2), round(29.985, 2), Object.is(round(-0.001, 2), 0)]).toEqual([1.01, 2.68, -1.01, 29.99, true]);
  });
  it("adds up later to exactly what is read", () => {
    const t = added(s, math("by", AMOUNT, { n: 7 }));
    expect(texts(t, 9)).toEqual(["$211.71", "$28.56", "$10.71", ""]);
    expect([0, 1, 2, 3].map((r) => t.key(r, 9))).toEqual([211.71, 28.56, 10.71, null]);
    expect([t.columns[9].kind, t.columns[9].look.prefix, t.columns[9].adds]).toEqual(["number", "$", true]);
  });
  it("writes figures as the file does: commas for points, and lakhs", async () => {
    const eu = await sheetFrom("Preis;Stück\n1.250,40;2\n3,50;3\n"), inr = await sheetFrom('Amount,Units\n"₹1,20,000",3\n"₹5,000",2\n');
    expect(gives(math("times", 0, 1, 4), eu)).toEqual(["2500,80", "10,50"]);
    expect(gives(math("times", 0, 1), inr)).toEqual(["₹3,60,000", "₹10,000"]);
    // What it wrote is read back as the same number.
    expect(added(inr, math("times", 0, 1)).key(0, 2)).toBe(360000);
  });
  it("gives no unit to money divided by money", async () => {
    expect(gives(math("by", PRICE, AMOUNT))).toEqual(["0.08", "0.1", "1", ""]);
  });
});

describe("shares, dates, words and either-or", () => {
  it("gives each row its part of the whole, of the rows there are", () => {
    // 1482 + 199.90 + 75 = 1756.90
    expect(gives({ do: "share", col: AMOUNT, digits: 1 })).toEqual(["84.4%", "11.4%", "4.3%", ""]);
    const work: Work = { do: "share", col: AMOUNT, digits: 1 }, fewer = withChanges(s, { cells: new Map(), rows: [[1, 3]], columns: [...s.columns.map((c, col) => ({ col, name: c.name })), { col: 9, name: "Share", work }] });
    expect(texts(fewer, 9)).toEqual(["72.7%", "27.3%", ""]);
  });
  it("gives nothing where the whole comes to nothing", async () => {
    expect(gives({ do: "share", col: 0, digits: 1 }, await sheetFrom("a,b\n0.1,x\n0.2,y\n-0.3,z\n"))).toEqual(["", "", ""]);
  });
  it("counts whole days, back as well as forward, over a leap day", async () => {
    expect(gives({ do: "days", from: ORDERED, to: DELIVERED })).toEqual(["7", "5", "", "0"]);
    expect(gives({ do: "days", from: 0, to: 1 }, await sheetFrom("a,b\n2024-02-28,2024-03-01\n2026-01-10,2026-01-08\n2026-01-01 23:30,2026-01-02 00:10\n"))).toEqual(["2", "-2", "1"]);
  });
  it("names the month, the year and the day of the week", () => {
    const part = (p: Extract<Work, { do: "part" }>["part"]) => gives({ do: "part", part: p, col: ORDERED });
    expect(part("month")).toEqual(["March", "March", "December", "January"]);
    expect(part("monthyear")).toEqual(["March 2026", "March 2026", "December 2025", "January 2026"]);
    expect(part("year")).toEqual(["2026", "2026", "2025", "2026"]);
    expect(part("weekday")).toEqual(["Monday", "Saturday", "Tuesday", "Monday"]);
  });
  it("joins two cells, and leaves out what stands between when one is empty", () => {
    expect(gives({ do: "join", a: CUSTOMER, b: STATUS, between: ", " })).toEqual(["Lin Chen, Paid", "Ana Maria Ruiz, Open", "Omar Said, Paid", "Bo"]);
  });
  it("takes the first or the last word", () => {
    expect(gives({ do: "word", which: "first", col: CUSTOMER })).toEqual(["Lin", "Ana", "Omar", "Bo"]);
    expect(gives({ do: "word", which: "last", col: CUSTOMER })).toEqual(["Chen", "Ruiz", "Said", "Bo"]);
  });
  it("writes one thing or another, and nothing where there is nothing to go by", () => {
    const over: Work = { do: "when", col: AMOUNT, test: { is: "between", from: 199.9, over: true }, say: "High", other: "Low" };
    expect(gives(over)).toEqual(["High", "Low", "Low", ""]);
    expect(gives({ ...over, test: { is: "between", from: 199.9 } })).toEqual(["High", "High", "Low", ""]);
    expect(gives({ do: "when", col: STATUS, test: { is: "none", values: ["paid"] }, say: "To do", other: "" })).toEqual(["", "To do", "", ""]);
    expect(gives({ do: "when", col: DELIVERED, test: { is: "empty" }, say: "Late", other: "" })).toEqual(["", "", "Late", ""]);
    const t = added(s, { do: "when", col: STOCK, test: { is: "between", from: 4 }, say: "1", other: "0" });
    expect([texts(t, 9), t.columns[9].kind, t.key(0, 9)]).toEqual([["1", "1", "0", "0"], "number", 1]);
  });
  it("works one column out from another that is worked out", () => {
    const columns = [...s.columns.map((c, col) => ({ col, name: c.name })), { col: 9, name: "With tax", work: math("plus", 10, { n: 10, percent: true }) }, { col: 10, name: "Total", work: math("times", PRICE, STOCK) }];
    const t = withChanges(s, { cells: new Map(), columns });
    expect([texts(t, 9), texts(t, 10)]).toEqual([["$530.20", "$219.89", "$0.00", ""], ["$482.00", "$199.90", "$0.00", ""]]);
    expect(usesOf(t.columns[9].work as Work)).toEqual([10]);
  });
});

describe("while the table changes", () => {
  const work = math("times", PRICE, STOCK), columns = () => [...s.columns.map((c, col) => ({ col, name: c.name })), { col: 9, name: "Total", work }];
  it("follows a cell it uses, and a new row", () => {
    const t = withChanges(s, { cells: new Map([["0:3", "10"], ["3:2", "$2"], ["4:2", "$5"], ["4:3", "3"]]), columns: columns() });
    expect(texts(t, 9)).toEqual(["$1,205.00", "$199.90", "$0.00", "$6.00", "$15.00"]);
  });
  it("goes on with a column that has another name, and keeps its results when one is taken out", () => {
    const named = columns().map((c) => (c.col === PRICE ? { ...c, name: "Cost" } : c)), t = withChanges(s, { cells: new Map(), columns: named });
    expect([texts(t, 9)[0], t.formula(0, 9)]).toEqual(["$482.00", "Cost times Stock"]);
    const gone = withChanges(s, { cells: new Map([["0:3", "10"]]), columns: columns().filter((c) => c.col !== PRICE) });
    expect([texts(gone, 8), gone.formula(0, 8)]).toEqual([["$1,205.00", "$199.90", "$0.00", ""], "a column that was removed times Stock"]);
  });
});
