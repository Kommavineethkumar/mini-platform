// Rows and columns taken out of, put into and renamed in Excel files: what names a cell by its place follows it, and a change
// that cannot be followed is refused. linked.xlsx is by openpyxl: figures per row, a total, a second sheet, a name, a chart, rules,
// a list of choices and a filter that all speak of the first sheet. What is asserted here was checked with LibreOffice, which
// works the same totals out of the saved files.
import { describe, expect, it } from "vitest";
import { cellsOf, newTable, openTable, withChanges, xlsxBytes } from "../src/file/index";
import { formulaTo, Moves } from "../src/file/moves";
import type { FileSheet, SheetChanges } from "../src/types";
import { book, fixture, unzip, zip } from "./fileKit";

const grid = (s: FileSheet): string[][] => [s.columns.map((c) => c.name), ...Array.from({ length: s.rows }, (_, r) => s.columns.map((_c, c) => s.text(r, c)))];
const names = ["Item", "Qty", "Price", "Total", "Shop"], cols = (...list: number[]) => list.map((col) => ({ col, name: names[col] ?? "Paid" }));
const lemon = [{ row: 6, col: 0, text: "lemon" }, { row: 6, col: 1, text: "10" }];
type Change = Omit<SheetChanges, "sheet" | "cells"> & { cells?: SheetChanges["cells"] };
async function change(bytes: Uint8Array, c: Change) {
  const t = await openTable(bytes, "a.xlsx", { dayFirst: true }), all: SheetChanges = { sheet: 0, cells: [], ...c }, base = await t.sheet(0);
  expect(await t.refuses?.(all)).toBeNull();
  const saved = await t.save([all]), again = await (await openTable(saved, "a.xlsx", { dayFirst: true })).sheet(0);
  expect(grid(again)).toEqual(grid(withChanges(base, { ...all, cells: cellsOf(all) })));
  const parts = unzip(saved), xml = (name: string): string => parts.get(name)?.text ?? "";
  return { again, xml, sheet: xml("xl/worksheets/sheet1.xml"), parts };
}
const refused = async (bytes: Uint8Array, c: Change): Promise<string | null | undefined> => {
  const t = await openTable(bytes, "a.xlsx", { dayFirst: true }), all: SheetChanges = { sheet: 0, cells: [], ...c }, why = await t.refuses?.(all);
  await expect(t.save([all])).rejects.toMatchObject({ code: "cannot-save", message: why });
  return why;
};

describe("a formula after rows were moved", () => {
  const to = (f: string, rows: Moves, row = 9, col = 3): string => formulaTo(f, { own: true, row, col }, { shift: { rows, cols: new Moves([]) }, sheet: "my list", names: new Set() });
  it("follows the cells it names and leaves alone what only looks like one", () => {
    const less = new Moves([4]);
    expect(to("B9*$C$9+LOG10(A5)", less)).toBe("B8*$C$8+LOG10(A4)");
    expect(to('IF(A5="B5",Other!B5,\'My List\'!B5)', less)).toBe('IF(A4="B5",Other!B5,\'My List\'!B4)');
    expect(to("SUM(D2:D8)+SUM(A:A)+SUM(5:6)", less)).toBe("SUM(D2:D7)+SUM(A:A)+SUM(4:5)");
    expect(to("SUM(Orders[Total])+Tax_5", less)).toBe("SUM(Orders[Total])+Tax_5");
  });
  it("is refused where it uses a row that goes, or works out where to look", () => {
    const less = new Moves([4]);
    for (const f of ["B4+1", "SUM(B4:B4)", "INDIRECT(\"B5\")", "SUM(OFFSET(B2,1,0))", "SUM(One:Three!B2)"]) expect(() => to(f, less), f).toThrow(/formula/);
  });
  it("adds up a row put in at the end of its list, and not one below other rows", () => {
    const at = (line: number, edge: boolean) => new Moves([], [{ at: line, count: 1, edge }]);
    expect(to("SUM(D2:D8)", at(9, true))).toBe("SUM(D2:D9)");
    expect(to("SUM(D2:D8)", at(2, true))).toBe("SUM(D2:D9)");
    expect(to("SUM(D2:D6)", at(7, false))).toBe("SUM(D2:D6)");
  });
  it("keeps the lists that one total goes through side by side, or each word would go with the figure of another row", () => {
    const at = (line: number) => new Moves([], [{ at: line, count: 1, edge: true }]);
    for (const line of [2, 9]) {
      expect(to('SUMIF(A2:A8,"Food",D2:D8)', at(line), 10)).toBe('SUMIF(A2:A9,"Food",D2:D9)');
      expect(to("SUMPRODUCT($B$2:$B$8,D2:D8)", at(line), 10)).toBe("SUMPRODUCT($B$2:$B$9,D2:D9)");
    }
    // A list of other rows, and one of another sheet at the same place, say nothing about it.
    expect(to("SUM(D2:D8)+SUM(B4:B8)", at(9), 10)).toBe("SUM(D2:D9)+SUM(B4:B8)");
    expect(to("SUM(Other!D2:D8)+SUM(B2:B8)", at(9), 10)).toBe("SUM(Other!D2:D8)+SUM(B2:B8)");
  });
});

describe("a workbook with rows and columns changed", () => {
  it("moves every formula, name, rule, filter and chart along with a row taken out", async () => {
    const { sheet, xml, again } = await change(fixture("linked.xlsx"), { rows: [[0, 1], [2, 4]] });
    expect(again.formula(4, 3)).toBe("SUM(D2:D5)");
    expect(again.formula(1, 3)).toBe("B3*C3");
    expect(sheet).toMatch(/<autoFilter ref="A1:E5"/);
    expect(sheet).toMatch(/sqref="B2:B5"/);
    expect(sheet).toMatch(/<hyperlink ref="A3"|<hyperlink [^>]*ref="A3"/);
    const other = xml("xl/worksheets/sheet2.xml");
    for (const f of ["SUM('My Orders'!D2:D5)", "'My Orders'!B4+B1"]) expect(other).toContain(f);
    expect(xml("xl/workbook.xml")).toContain("'My Orders'!$B$2:$B$5");
    expect(xml("xl/workbook.xml")).toMatch(/fullCalcOnLoad="1"/);
    expect(xml("xl/charts/chart1.xml")).toMatch(/\$B\$2:\$B\$5/);
  });

  it("puts a row in where it is wanted, and right over the total it is added up too", async () => {
    const mid = await change(fixture("linked.xlsx"), { cells: lemon, rows: [[0, 2], [6, 1], [2, 4]] });
    expect([mid.again.text(2, 0), mid.again.formula(3, 3), mid.again.formula(6, 3)]).toEqual(["lemon", "B5*C5", "SUM(D2:D7)"]);
    const end = await change(fixture("linked.xlsx"), { cells: lemon, rows: [[0, 5], [6, 1], [5, 1]] });
    expect([end.again.text(5, 0), end.again.formula(6, 1)]).toEqual(["lemon", "SUM(B2:B7)"]);
    expect(end.xml("xl/worksheets/sheet2.xml")).toContain("SUM('My Orders'!D2:D7)");
  });

  it("renames a column and puts one in at the end", async () => {
    const { again } = await change(fixture("linked.xlsx"), { columns: [...cols(0, 1, 2, 3), { col: 4, name: "Store & co" }, { col: 5, name: "Paid" }], cells: [{ row: 0, col: 5, text: "yes" }] });
    expect(again.columns.map((c) => c.name)).toEqual(["Item", "Qty", "Price", "Total", "Store & co", "Paid"]);
    expect([again.text(0, 5), again.formula(5, 3)]).toEqual(["yes", "SUM(D2:D6)"]);
  });

  it("says why, and writes nothing, when something uses what would go", async () => {
    const linked = fixture("linked.xlsx");
    expect(await refused(linked, { rows: [[0, 3], [4, 2]] })).toBe("A formula in this workbook uses what you are taking out."); // the second sheet uses B5
    expect(await refused(linked, { columns: cols(1, 2, 3, 4) })).toMatch(/^A chart in this workbook/);
    expect(await refused(linked, { columns: cols(0, 2, 3, 4) })).toMatch(/^A formula in this workbook/);
  });

  const row = (n: number, ...cells: string[]): string => `<row r="${n}">${cells.map((c, i) => `<c r="${"ABCD"[i]}${n}"${c.startsWith("<") ? ">" : ' t="inlineStr"><is><t>'}${c}${c.startsWith("<") ? "" : "</t></is>"}</c>`).join("")}</row>`;
  const v = (n: number): string => `<v>${n}</v>`, LIST = row(1, "Name", "Size") + row(2, "a", v(1)) + row(3, "b", v(2)) + row(5, "c", v(3));

  it("writes a group's formula out in each cell, and lets go of the list of formula cells", async () => {
    const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships", made = book(row(1, "Name", "Size", "Twice") + row(2, "a", v(1), '<f t="shared" ref="C2:C4" si="0">B2*2</f><v>2</v>') + row(3, "b", v(2), '<f t="shared" si="0"/><v>4</v>') + row(4, "c", v(3), '<f t="shared" si="0"/><v>6</v>'), { parts: { "xl/calcChain.xml": '<calcChain><c r="C2" i="1"/></calcChain>' } });
    made["xl/_rels/workbook.xml.rels"] = made["xl/_rels/workbook.xml.rels"].replace("</Relationships>", `<Relationship Id="rId9" Type="${REL}/calcChain" Target="calcChain.xml"/></Relationships>`);
    const { sheet, parts, xml } = await change(zip(made), { rows: [[1, 2]] });
    expect(sheet).toContain("<f>B2*2</f>"); expect(sheet).toContain("<f>B3*2</f>"); expect(sheet).not.toContain("shared");
    expect(parts.has("xl/calcChain.xml")).toBe(false);
    expect(xml("xl/_rels/workbook.xml.rels")).not.toContain("calcChain");
  });

  it("keeps lines that are not on screen where they were among the others", async () => {
    const { sheet } = await change(zip(book(LIST)), { rows: [[0, 1], [2, 1]] });
    expect(sheet).toMatch(/<row r="4"><c r="A4"[^>]*><is><t>c</);
  });

  it("refuses for comments, joined cells and things it does not know", async () => {
    const tail = (t: string): Uint8Array => zip(book(LIST, { tail: t })), less = { rows: [[0, 1], [2, 1]] as [number, number][] };
    expect(await refused(tail('<mergeCells count="1"><mergeCell ref="A3:B5"/></mergeCells>'), less)).toMatch(/joined/);
    expect(await refused(tail("<scenarios/>"), less)).toMatch(/belongs to certain cells/);
    expect(await refused(tail('<sheetProtection sheet="1"/>'), less)).toMatch(/protected/);
    const { sheet } = await change(tail('<mergeCells count="2"><mergeCell ref="A5:B5"/><mergeCell ref="A3:B3"/></mergeCells>'), less);
    expect(sheet).toContain('<mergeCells count="1"><mergeCell ref="A4:B4"/></mergeCells>');
  });

  it("refuses a column that holds something above the table", async () => {
    const titled = zip(book(row(1, "Report of all") + row(3, "Name", "Size", "Shop") + row(4, "a", v(1), "x") + row(5, "b", v(2), "y") + row(6, "c", v(3), "z")));
    expect(await refused(titled, { columns: [{ col: 1, name: "Size" }, { col: 2, name: "Shop" }] })).toMatch(/^Row 1, outside this table/);
    const { again } = await change(titled, { columns: [{ col: 0, name: "Name" }, { col: 2, name: "Shop" }] });
    expect(again.text(2, 1)).toBe("z");
  });
});

describe("a table written as an Excel file", () => {
  it("holds figures and dates as such and all else as text, a formula among it", async () => {
    const rows = [["Tea", "$1,204.50", "2026-03-04", "12%", "=1+1", "007"], ["Cake", "$-3.00", "2026-12-31", "4.5%", "+cmd|x", "008"], ["", "", "", "", "", ""]];
    const t = await newTable({ columns: ["Item", "Cost", "Day", "Part", "Note", "Code"], rows }, { dayFirst: true }), bytes = await xlsxBytes(await t.sheet(0), "A/B: list"), xml = unzip(bytes).get("xl/worksheets/sheet1.xml")?.text ?? "";
    const book = await openTable(bytes, "a.xlsx", { dayFirst: true }), s = await book.sheet(0);
    expect(book.sheets).toEqual([{ name: "A B list" }]);
    expect(grid(s)[1]).toEqual(["Tea", "$1,204.50", "2026-03-04", "12%", "=1+1", "007"]);
    expect(s.rows).toBe(2);
    expect(s.columns.map((c) => c.kind)).toEqual(["text", "number", "date", "number", "text", "text"]);
    expect([s.key(0, 1), s.key(0, 2), s.key(1, 3), s.formula(0, 4)]).toEqual([1204.5, Date.UTC(2026, 2, 4), 4.5, null]);
    expect(xml).not.toContain("<f");
  });

  it("keeps a phone number with its plus and a batch such as 12E4 as they are written", async () => {
    const rows = [["+919876543210", "12E4", "+91", "+5"], ["+14155552671", "100", "+1", "-3"], ["+442071838750", "1e5", "+44", "+1,200.50"], ["", "7", "", "1.5e-7"]];
    const t = await newTable({ columns: ["WhatsApp", "Batch", "Country code", "Change"], rows }), s = await (await openTable(await xlsxBytes(await t.sheet(0), "People"), "a.xlsx")).sheet(0);
    expect(grid(s).slice(1).map((r) => r.slice(0, 3))).toEqual(rows.map((r) => r.slice(0, 3)));
    // A change of +5 is a figure all the same.
    expect([0, 1, 2, 3].map((r) => s.key(r, 3))).toEqual([5, -3, 1200.5, 1.5e-7]);
    expect([s.raw?.(0, 0), s.raw?.(0, 1), s.raw?.(1, 1), s.raw?.(0, 3)]).toEqual(["+919876543210", "12E4", 100, 5]);
  });

  it("keeps the seconds of a time that is written in a way Excel does not show", async () => {
    const t = await newTable({ columns: ["At", "Kind"], rows: [["2026-03-04T14:30:15", "in"], ["2026-03-04T14:30:00", "out"], ["2026-03-05T09:05:59", "in"]] }), s = await (await openTable(await xlsxBytes(await t.sheet(0), "Log"), "a.xlsx")).sheet(0);
    expect(grid(s).slice(1).map((r) => r[0])).toEqual(["2026-03-04 14:30:15", "2026-03-04 14:30", "2026-03-05 09:05:59"]);
  });
});
