// Figures and days that once came out wrong, each as a person would meet it: from the file or the typed words to what is shown.
import { describe, expect, it } from "vitest";
import { answer, read, say } from "../src/ask";
import { csvBytes, newTable, openTable, withCells, xlsxBytes } from "../src/file/index";
import { compareTables } from "../src/match";
import type { FileSheet } from "../src/types";
import { scaleOf, shortNumber } from "../src/view/chartMath";
import { read as readWork } from "../src/work/read";
import { book, zip } from "./fileKit";

const table = async (columns: string[], rows: string[][]): Promise<FileSheet> => (await newTable({ columns, rows }, { dayFirst: true })).sheet(0);
const named = (cells: readonly string[]): string[][] => cells.map((c, i) => [`n${i}`, c]);
const total = (s: FileSheet, of: "sum" | "average" = "sum"): string => answer(s, { measure: { of, column: 1 }, only: [] }).all.shown;
const asked = (s: FileSheet, words: string, now = new Date(2026, 4, 31, 23, 30).getTime()): { says: string; shown: string; sure: boolean } => {
  const r = read(s, words, now), q = r.question;
  return { says: q ? say(s, q).map((p) => p.text).join("") : "", shown: q ? answer(s, q).all.shown : "", sure: r.sure };
};
const texts = (s: FileSheet): string[] => Array.from({ length: s.rows }, (_, r) => s.text(r, 1)), keys = (s: FileSheet): (number | null)[] => Array.from({ length: s.rows }, (_, r) => s.key(r, 1));

describe("a table saved as a workbook", () => {
  it("shows a figure with a comma for the point as what it is, whatever stands beside it", async () => {
    const kg = await table(["Item", "Weight"], named(["1,250 kg", "0,500 kg", "2,75 kg"])), saved = await (await openTable(await xlsxBytes(kg, "t"), "t.xlsx")).sheet(0);
    expect(keys(kg)).toEqual([1.25, 0.5, 2.75]);
    expect([texts(saved), keys(saved)]).toEqual([["1.250 kg", "0.500 kg", "2.75 kg"], [1.25, 0.5, 2.75]]);
    const part = await table(["Item", "Part"], named(["12,500%", "7,5%"]));
    expect(texts(await (await openTable(await xlsxBytes(part, "t"), "t.xlsx")).sheet(0))).toEqual(["12.500%", "7.5%"]);
    // And a point that only sets thousands apart brings no decimals along.
    const euro = await table(["Item", "Price"], named(["1.250 €", "2,50 €"]));
    expect(texts(await (await openTable(await xlsxBytes(euro, "t"), "t.xlsx")).sheet(0))).toEqual(["1,250 €", "2.50 €"]);
  });
});

describe("lakhs in a workbook", () => {
  it("are amounts that add up, not codes", async () => {
    const rupees = '[>=10000000]"₹"##\\,##\\,##\\,##0.00;[>=100000]"₹"##\\,##\\,##0.00;"₹"##,##0.00', cell = (r: number, v: number, s: number): string => `<row r="${r}"><c r="A${r}" t="inlineStr"><is><t>n${r}</t></is></c><c r="B${r}" s="${s}"><v>${v}</v></c></row>`;
    const sheet = async (format: string, values: number[]): Promise<FileSheet> => (await openTable(zip(book(`<row r="1"><c r="A1" t="inlineStr"><is><t>Who</t></is></c><c r="B1" t="inlineStr"><is><t>Amount</t></is></c></row>${values.map((v, i) => cell(i + 2, v, 1)).join("")}`, { formats: [format] })), "t.xlsx")).sheet(0);
    const s = await sheet(rupees, [123456.5, 99.25, 23456789]);
    expect(texts(s)).toEqual(["₹1,23,456.50", "₹99.25", "₹2,34,56,789.00"]);
    expect(s.columns[1]).toMatchObject({ kind: "number", adds: true, look: { prefix: "₹", decimals: 2 } });
    expect(asked(s, "total amount")).toEqual({ says: "Add up Amount", shown: "₹2,35,80,344.75", sure: true });
    // Dashes and brackets between the figures still make a code of them.
    expect((await sheet("000\\-0000", [5550199, 5550188])).columns[1].adds).toBe(false);
    expect((await sheet("##\\-####", [550199, 550188])).columns[1].adds).toBe(false);
  });
});

describe("very small figures", () => {
  it("are added up and compared with all of their digits", async () => {
    const mine = await table(["Id", "BTC"], [["a", "0.00000012"], ["b", "0.00000033"]]), theirs = await table(["Id", "BTC"], [["a", "0.00000045"], ["b", "0.00000033"]]);
    expect(total(mine)).toBe("0.00000045");
    const c = await compareTables(mine, theirs, { mine: 0, theirs: 0 });
    expect([[...c.changed.mine], [...c.same.mine]]).toEqual([[0], [1]]);
  });
  it("have an axis that tells its steps apart", () => {
    const ticks = (high: number): string[] => scaleOf([high]).ticks.map((t) => shortNumber(t));
    expect(ticks(0.0074)).toEqual(["0", "0.0025", "0.005", "0.0075"]);
    expect(ticks(0.0004)).toEqual(["0", "0.0002", "0.0004"]);
    expect(ticks(0.9)).toEqual(["0", "0.5", "1"]);
  });
});

describe("one percentage among amounts", () => {
  const amounts = [...Array.from({ length: 20 }, () => "$50"), "$200", "10%"];
  it("does not make percentages of them all, and is not added to them", async () => {
    const s = await table(["Who", "Amount"], named(amounts));
    expect(s.columns[1]).toMatchObject({ kind: "number", adds: true, look: { prefix: "$", percent: false } });
    expect(s.key(21, 1)).toBeNull();
    expect(asked(s, "total amount")).toEqual({ says: "Add up Amount", shown: "$1,200", sure: true });
    expect(answer(s, { measure: { of: "sum", column: 1 }, only: [] }).left).toEqual({ empty: 0, other: 1 });
    const bare = await table(["Who", "Amount"], named(amounts.map((a) => a.replace("$", "")))), again = await (await openTable(await xlsxBytes(bare, "t"), "t.xlsx")).sheet(0);
    expect([total(bare), total(again)]).toEqual(["1,200", "1,200"]);
    expect([total(await (await openTable(csvBytes(bare), "t.csv")).sheet(0)), total(withCells(bare, new Map([["21:1", "10"]])))]).toEqual(["1,200", "1,210"]);
  });
  it("leaves a column of percentages alone, also where noughts and some others have no sign", async () => {
    const s = await table(["Who", "Off"], named([...Array.from({ length: 20 }, () => "0"), "10%", "20%"]));
    expect(s.columns[1].look.percent).toBe(true);
    expect(total(s, "average")).toBe("1.36%");
    expect((await table(["Who", "Off"], named(["5", "10%", "20%", "7.5"]))).columns[1].look.percent).toBe(true);
  });
});

describe("a figure typed with a comma for the point", () => {
  it("is not taken for hundreds of times as much", async () => {
    const s = await table(["Who", "Amount"], named(["12,50", "7,10", "1.300,00", "20,00"]));
    expect(asked(s, "count rows where amount is over 12,50")).toEqual({ says: "Count the rows, only where Amount is 12.51 or more", shown: "2", sure: true });
    expect(asked(s, "count rows where amount is over 1,250")).toMatchObject({ says: "Count the rows, only where Amount is over 1,250", shown: "1" });
    expect(asked(s, "count rows where amount is over 1,00,000.50")).toMatchObject({ says: "Count the rows, only where Amount is 100,000.51 or more" });
    // Four and five, most likely: that is asked about and not answered.
    expect(asked(s, "count rows where amount is 4,5").sure).toBe(false);
    const b = (words: string): unknown => { const w = readWork(s, words).work; return w?.do === "math" ? w.b : w?.do === "when" ? w.test : w; };
    expect(["amount plus 12,50%", "amount times 0,125", "amount plus 1,250", "amount plus 1,00,000"].map(b)).toEqual([{ n: 12.5, percent: true }, { n: 0.125 }, { n: 1250 }, { n: 100_000 }]);
    expect(b("'High' when amount is over 12,50, otherwise 'Low'")).toEqual({ is: "between", from: 12.5, over: true });
  });
});

describe("days near the end of a month", () => {
  const RENT = [["2024-02-29", "1"], ["2026-02-27", "10"], ["2026-02-28", "20"], ["2026-03-01", "40"], ["2026-03-02", "80"], ["2026-05-31", "160"]];
  const rent = (): Promise<FileSheet> => table(["Date", "Amount"], RENT);
  it("goes back to the last day of a shorter month, not past it", async () => {
    expect(asked(await rent(), "total amount in the last 3 months")).toMatchObject({ says: "Add up Amount, only from 28 Feb 2026 to 31 May 2026", shown: "300" });
    expect(asked(await rent(), "total amount in the last 2 years", new Date(2028, 1, 29, 12).getTime()).says).toBe("Add up Amount, only from 28 Feb 2026 to 29 Feb 2028");
    expect(asked(await rent(), "total amount in the last 3 months", new Date(2026, 5, 2, 12).getTime()).says).toBe("Add up Amount, only from 2 Mar 2026 to 2 Jun 2026");
  });
  it("finds 29 February in a year that has one", async () => {
    expect(asked(await rent(), "total amount on 29 february")).toMatchObject({ says: "Add up Amount, only on 29 Feb 2024", shown: "1" });
    expect(asked(await table(["Date", "Amount"], RENT.slice(1)), "total amount on 29 february")).toMatchObject({ says: "Add up Amount, only on 29 Feb 2024", shown: "0" });
    expect(asked(await rent(), "total amount from 27 to 29 february")).toMatchObject({ says: "Add up Amount, only from 27 Feb 2026 to 28 Feb 2026", shown: "30" });
  });
});
