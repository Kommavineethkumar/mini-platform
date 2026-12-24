// "Tidy up" on a workbook: a figure kept as text becomes a number that Excel adds up, in the look its cell had. messy.xlsx is by
// openpyxl; what is asserted of the saved XML here was also read back with openpyxl and added up by LibreOffice.
import { writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { asNumber, openTable, withCells } from "../src/file/index";
import { atFirst, fixOf, look, say } from "../src/tidy/index";
import type { SheetChanges } from "../src/types";
import { book, fixture, unzip, zip } from "./fileKit";
import { changes, fixed } from "./tidyKit";

const open = async (bytes: Uint8Array) => { const file = await openTable(bytes, "a.xlsx", { dayFirst: true }); return { file, sheet: await file.sheet(0) }; };
const cell = (bytes: Uint8Array, ref: string): string => new RegExp(`<c r="${ref}"[^>]*?(?:/>|>.*?</c>)`).exec(unzip(bytes).get("xl/worksheets/sheet1.xml")?.text ?? "")?.[0] ?? "";

describe("figures that a workbook keeps as text", () => {
  it("are found beside real numbers that read the same, and become numbers in the look of their cells", async () => {
    const { file, sheet } = await open(fixture("messy.xlsx")), [f] = (await look(sheet)).filter((x) => x.what === "numbers");
    expect([say.title(sheet, f), say.why(sheet, f)]).toEqual(["4 numbers are kept as text", "Excel leaves them out when it adds up this column. The currency sign goes, as in the other rows."]);
    expect(changes([f])).toEqual(["1,200 > 1200", "300 > 300", "₹450 > 450", "12.50  > 12.50"].filter((x) => x !== "300 > 300"));
    const fix = fixOf(f, atFirst(f));
    expect(fix.is === "cells" && fix.cells.map((c) => c.row)).toEqual([2, 3, 4, 5]);
    const after = fixed(sheet, f);
    // Shown as they will be when the file is opened again.
    expect([2, 3, 4, 5].map((r) => after.text(r, 2))).toEqual(["1,200.00", "300", "450", "12.50"]);
    const saved = await file.save([{ sheet: 0, cells: fix.is === "cells" ? fix.cells : [] }]), again = await open(saved);
    expect([2, 3, 4, 5].map((r) => [again.sheet.text(r, 2), again.sheet.key(r, 2), again.sheet.asWords?.(r, 2)])).toEqual([["1,200.00", 1200, false], ["300", 300, false], ["450", 450, false], ["12.50", 12.5, false]]);
    const style = (ref: string, bytes: Uint8Array) => / s="(\d+)"/.exec(cell(bytes, ref))?.[1];
    for (const [ref, value] of [["C4", "1200"], ["C5", "300"], ["C6", "450"], ["C7", "12.5"]]) { expect(cell(saved, ref)).toMatch(new RegExp(`<v>${value}</v>`)); expect(cell(saved, ref)).not.toContain(" t="); expect(style(ref, saved)).toBe(style(ref, fixture("messy.xlsx"))); }
    expect((await look(again.sheet)).filter((x) => x.what === "numbers")).toEqual([]);
    if (process.env.TIDY_OUT) writeFileSync(process.env.TIDY_OUT, saved);
  });

  it("leaves codes with noughts in front, days, shares and formulas as they are", async () => {
    const row = (n: number, ...c: string[]) => `<row r="${n}">${c.join("")}</row>`, words = (ref: string, t: string, s = 0) => `<c r="${ref}" s="${s}" t="inlineStr"><is><t>${t}</t></is></c>`;
    const rows = [row(1, words("A1", "Amount"), words("B1", "Code"), words("C1", "Share")), ...[2, 3, 4, 5, 6, 7].map((n) => row(n, `<c r="A${n}"><v>${n}</v></c>`, words(`B${n}`, `00${n}`), `<c r="C${n}" s="2"><v>0.${n}</v></c>`)),
      row(8, words("A8", "45", 1), words("B8", "008"), words("C8", "12", 2)), row(9, `<c r="A9" t="str"><f>A8&amp;""</f><v>45</v></c>`, words("B9", "9"), words("C9", "7%", 2))].join("");
    const { sheet } = await open(zip(book(rows, { formats: ["yyyy-mm-dd", "0%"] })));
    expect(sheet.columns.map((c) => c.kind)).toEqual(["number", "text", "number"]);
    expect((await look(sheet)).filter((x) => x.what === "numbers")).toEqual([]);
    expect([sheet.asWords?.(6, 0), sheet.asWords?.(7, 0), sheet.asWords?.(6, 1), sheet.asWords?.(6, 2)]).toEqual([false, false, true, false]);
  });

  it("turn into numbers only when that is asked for", async () => {
    const { file, sheet } = await open(fixture("messy.xlsx")), typed = withCells(sheet, new Map([["3:2", "301"]]));
    expect([typed.text(3, 2), typed.asWords?.(3, 2)]).toEqual(["301", true]);
    expect(withCells(sheet, new Map([["3:2", asNumber("300")]])).asWords?.(3, 2)).toBe(false);
    const saved = await file.save([{ sheet: 0, cells: [{ row: 3, col: 2, text: "301" }] }]);
    expect(cell(saved, "C5")).toContain('t="inlineStr"');
  });
});

describe("rows of a workbook", () => {
  const twice = async (bytes: Uint8Array): Promise<{ why: string | null | undefined; change: SheetChanges; file: Awaited<ReturnType<typeof open>>["file"] }> => {
    const { file, sheet } = await open(bytes), [f] = (await look(sheet)).filter((x) => x.what === "repeated"), fix = fixOf(f, atFirst(f)), gone = new Set(fix.is === "rows" ? fix.rows : []);
    expect(gone).toEqual(new Set([7]));
    const change: SheetChanges = { sheet: 0, cells: [], rows: [[0, 7], [8, 4]] };
    return { file, change, why: await file.refuses?.(change) };
  };
  it("that are there twice can go, and the total on another sheet follows", async () => {
    const { file, change, why } = await twice(fixture("messy.xlsx"));
    expect(why).toBeNull();
    expect(unzip(await file.save([change])).get("xl/worksheets/sheet2.xml")?.text).toContain("SUM(Costs!C2:C12)");
  });
});
