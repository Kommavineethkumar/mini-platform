// What leaves Tables: the rows on screen in their order, or the summary, in each kind of file, opened again where Tables can open it.
import type { FileSheet } from "@mini/tables";
import { newTable, openTable } from "@mini/tables/file";
import { cross } from "@mini/tables/ask";
import { describe, expect, it } from "vitest";
import { bytesOf, copied, fields, json, markdown } from "../src/out/files";
import { type OutSheet, summaryOut, tableOut } from "../src/out/sheets";
import { type Asked, linesOf } from "../src/views/summary/asked";
import { strFromU8 } from "./bytes";

const sheet = async (columns: string[], rows: string[][]): Promise<FileSheet> => (await newTable({ columns, rows }, { dayFirst: true })).sheet(0);
const again = async (s: OutSheet, format: "xlsx" | "csv") => (await openTable(await bytesOf(s, format, "Out"), `out.${format}`, { dayFirst: true })).sheet(0);
const texts = (s: FileSheet) => Array.from({ length: s.rows }, (_, r) => s.columns.map((_, c) => s.text(r, c)));
const ROWS = [["Rail", "2026-03-02", "$1,204.50", "yes", "12%"], ["=1+1", "2026-03-04", "-$20.00", "no", "7.5%"], ["Cafe | bar\nnext *day*", "", "$3.25", "", ""], ["@sum(A1)", "2026-04-01", "$10.00", "yes", "100%"], ["-2+3 or so", "2026-04-02", "", "no", "0%"]];
const spent = () => sheet(["What", "Date", "Amount", "Paid", "Part"], ROWS);

describe("the table as a file", () => {
  it("has the rows on screen in their order, with figures and days as such, in Excel", async () => {
    const s = await spent(), back = await again(tableOut(s, [3, 1, 0]), "xlsx");
    expect(texts(back)).toEqual([ROWS[3], ROWS[1], ROWS[0]]);
    expect(back.columns.map((c) => c.kind)).toEqual(["text", "date", "number", "yesno", "number"]);
    expect([back.key(2, 2), back.raw?.(2, 2), back.raw?.(1, 4), back.key(2, 1)]).toEqual([1204.5, 1204.5, 0.075, Date.UTC(2026, 2, 2)]);
    expect([back.formulas, back.formula(1, 0)]).toEqual([false, null]);
  });
  it("never has a formula that was only text, in CSV and on the clipboard", async () => {
    const s = tableOut(await spent(), [0, 1, 2, 3, 4]), csv = strFromU8(await bytesOf(s, "csv", "Out")), cells = copied(s, "csv");
    for (const text of [csv, cells.text, cells.html]) { expect(text).toContain("'=1+1"); expect(text).toContain("'@sum(A1)"); expect(text).toContain("'-2+3 or so"); expect(text).toContain("-$20.00"); expect(text).not.toContain("'-$20.00"); }
    expect(texts(await again(s, "csv"))[2][0]).toBe("Cafe | bar\nnext *day*");
  });
  it("is a table in Markdown and values in JSON", async () => {
    const all = await spent(), few = tableOut(all, [1, 0], [2, 0]);
    expect([few.columns.map((c) => c.name), few.text(0, 0), few.text(1, 1)]).toEqual([[all.columns[2].name, all.columns[0].name], all.text(1, 2), all.text(0, 0)]);
    const s = tableOut(await spent(), [2, 0]);
    expect(markdown(s).split("\n").slice(0, 3)).toEqual(["| What | Date | Amount | Paid | Part |", "| --- | --- | ---: | --- | ---: |", "| Cafe \\| bar<br>next \\*day\\* |  | $3.25 |  |  |"]);
    expect(JSON.parse(json(s))).toEqual([{ What: "Cafe | bar\nnext *day*", Date: null, Amount: 3.25, Paid: null, Part: null }, { What: "Rail", Date: "2026-03-02", Amount: 1204.5, Paid: true, Part: 0.12 }]);
    expect(JSON.parse(json(tableOut(await sheet(["WhatsApp", "Change"], [["+919876543210", "+5"]]), [0])))).toEqual([{ WhatsApp: "+919876543210", Change: 5 }]);
    expect(fields(["A", "A 2", "A", "A"])).toEqual(["A", "A 2", "A 3", "A 4"]);
  });
});

describe("the summary as a file", () => {
  const made = async (totals: boolean, asked: Partial<Asked> = {}) => {
    const s = await sheet(["Kind", "Shop", "Date", "Amount"], [["Food", "Cafe", "2026-03-02", "$10.25"], ["Food", "Market", "2026-04-02", "$5.00"], ["Rent", "Office", "2026-03-09", "$100.00"]]);
    const a: Asked = { rows: [{ column: 0 }, { column: 1 }], across: { column: 2, every: "month" }, figures: [{ measure: { of: "sum", column: 3 } }], sort: { name: true, down: false }, folded: { all: false, but: ["Rent"] }, shade: false, ...asked }, x = cross(s, a, [0, 1, 2]);
    return summaryOut(s, a, x, linesOf(x, a), totals);
  };
  it("has the lines on screen with their totals, and figures that count on in Excel", async () => {
    const back = await again(await made(true), "xlsx");
    expect(back.columns.map((c) => c.name)).toEqual(["Kind", "Shop", "Mar 2026", "Apr 2026", "Total"]);
    expect(texts(back)).toEqual([["Food", "Total", "$10.25", "$5.00", "$15.25"], ["Food", "Cafe", "$10.25", "", "$10.25"], ["Food", "Market", "", "$5.00", "$5.00"], ["Rent", "Total", "$100.00", "", "$100.00"], ["Total", "", "$110.25", "$5.00", "$115.25"]]);
    expect(back.raw?.(4, 4)).toBe(115.25);
  });
  it("can go without totals, so that nothing is counted twice, and holds parts as such", async () => {
    expect(texts(await again(await made(false), "csv"))).toEqual([["Food", "Cafe", "$10.25", ""], ["Food", "Market", "", "$5.00"], ["Rent", "Total", "$100.00", ""]]);
    const parts = await again(await made(true, { rows: [{ column: 0 }], figures: [{ measure: { of: "sum", column: 3 }, part: "all" }] }), "xlsx");
    expect(parts.raw?.(0, 3)).toBeCloseTo(15.25 / 115.25, 12);
    expect(parts.text(2, 3)).toBe("100.0%");
  });
});
