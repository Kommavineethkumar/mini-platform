// A worked-out column in a file: values in a CSV, real formulas with their results in a workbook, and a workbook opened again with
// its columns still working. Every kind of formula was also worked out by LibreOffice from a file whose kept results were taken out,
// over 36 rows with empty, wrong and odd cells: the 1,044 results were those written here.
import { describe, expect, it } from "vitest";
import { cellsOf, newTable, openTable, withChanges, xlsxBytes } from "../src/file/index";
import type { FileSheet, SheetChanges, TableFile, Work } from "../src/types";
import { read, whyValues, withDigits } from "../src/work/index";
import { book, fixture, rowsXml, textOf, unzip, zip } from "./fileKit";
import { csv, ORDERS } from "./workSheet";

const cellsIn = (s: FileSheet) => ({ column: (c: number) => s.columns[c], key: (r: number, c: number) => s.key(r, c), text: (r: number, c: number) => s.text(r, c) });
const rowsIn = (s: FileSheet): number[] => Array.from({ length: s.rows }, (_, r) => r);
const say = (s: FileSheet, words: string): Work => { const { work, note } = read(s, words); if (!work) throw new Error(`${words}: ${note}`); return withDigits(work, cellsIn(s), () => rowsIn(s)); };
const own = (s: FileSheet) => s.columns.map((c, col) => ({ col, name: c.name, ...(c.work ? { work: c.work } : {}) }));
const texts = (s: FileSheet, col: number): string[] => rowsIn(s).map((r) => s.text(r, col));
const why = (s: FileSheet, words: string): string | null => whyValues(say(s, words), cellsIn(s), (r, c) => s.raw?.(r, c), rowsIn(s));
const open = (bytes: Uint8Array): Promise<TableFile> => openTable(bytes, "a.xlsx", { dayFirst: true });
/** Saves a change, checks that the file reads as the screen did, and hands over both. */
async function saved(file: TableFile, change: Omit<SheetChanges, "sheet">): Promise<{ bytes: Uint8Array; file: TableFile; sheet: FileSheet; xml: string }> {
  const all = { sheet: 0, ...change }, shown = withChanges(await file.sheet(0), { ...all, cells: cellsOf(all) });
  expect(await file.refuses?.(all)).toBeNull();
  const bytes = await file.save([all]), next = await open(bytes), sheet = await next.sheet(0);
  expect(sheet.columns.map((c, i) => [c.name, ...texts(sheet, i)])).toEqual(shown.columns.map((c, i) => [c.name, ...texts(shown, i)]));
  return { bytes, file: next, sheet, xml: unzip(bytes).get("xl/worksheets/sheet1.xml")?.text ?? "" };
}
const cell = (xml: string, at: string): string => new RegExp(`<c r="${at}"[^>]*?(?:/>|>.*?</c>)`).exec(xml)?.[0] ?? "";

const FORMATS = ['"$"#,##0.00', "0.0%", "yyyy-mm-dd"];
/** Name, price, pieces, tax, ordered, delivered. The last rows have an empty, a wrong and an odd cell. */
const SHOP = (): Uint8Array => {
  const n = (at: string, v: number, s: number) => `<c r="${at}" s="${s}"><v>${v}</v></c>`, t = (at: string, v: string) => `<c r="${at}" t="inlineStr"><is><t>${v}</t></is></c>`;
  const rows = [["Lin Chen", 120.5, 4, 0.12, 46083, 46090], ["Ana Ruiz", 19.99, 10, 0.05, 46109, 46114], ["Omar", 0.1, 3, 0.2, 46021, null], ["Bo", "n/a", 2, 0.08, 46027, 46027], ["Zoë Li", -12.345, 7, 0.333, 46249, 46402]] as const;
  return zip(book(rowsXml([["Name", "Price", "Pieces [no.]", "Tax", "Ordered", "It's \"done\""]]) + rows.map((r, i) => `<row r="${i + 2}">${r.map((v, c) => (v === null ? "" : typeof v === "string" ? t(`${"ABCDEF"[c]}${i + 2}`, v) : n(`${"ABCDEF"[c]}${i + 2}`, v, [0, 1, 0, 2, 3, 3][c]))).join("")}</row>`).join(""), { formats: FORMATS }));
};

describe("a CSV with a worked-out column", () => {
  it("gets the results as values, and every other byte stays", async () => {
    const file = await csv(ORDERS), s = await file.sheet(0), out = textOf(await file.save([{ sheet: 0, cells: [{ row: 0, col: 3, text: "10" }], columns: [...own(s), { col: 9, name: "Total", work: say(s, "price times stock") }] }]));
    expect(out).toBe(ORDERS.replace("Status\n", "Status,Total\n").replace("$120.50,4,", "$120.50,10,").replace("-09,Paid\n", '-09,Paid,"$1,205.00"\n').replace("02,Open\n", "02,Open,$199.90\n").replace("30,,Paid\n", "30,,Paid,$0.00\n").replace("05,2026-01-05,\n", "05,2026-01-05,,\n"));
  });
  it("gets no row for a result alone", async () => {
    const file = await csv("Name,Mail\nLin,\n"), s = await file.sheet(0), work = say(s, "'Missing' when mail is empty"), columns = [...own(s), { col: 2, name: "Look", work }];
    expect(textOf(await file.save([{ sheet: 0, cells: [], rows: [[0, 3]], columns }]))).toBe("Name,Mail,Look\nLin,,Missing\n");
  });
});

describe("a workbook with a worked-out column", () => {
  it("gets a real formula with its result in every row, in the look of its column", async () => {
    const file = await open(SHOP()), s = await file.sheet(0), { xml, bytes, sheet } = await saved(file, { cells: [], columns: [...own(s), { col: 6, name: "Total", work: say(s, "price times pieces") }] });
    expect([2, 4, 5].map((r) => cell(xml, `G${r}`))).toEqual([
      '<c r="G2" s="1"><f>IF(COUNT(B2,C2)=2,ROUND(B2*C2,2),"")</f><v>482</v></c>',
      '<c r="G4" s="1"><f>IF(COUNT(B4,C4)=2,ROUND(B4*C4,2),"")</f><v>0.3</v></c>',
      '<c r="G5" s="1" t="str"><f>IF(COUNT(B5,C5)=2,ROUND(B5*C5,2),"")</f><v></v></c>',
    ]);
    expect(texts(sheet, 6)).toEqual(["$482.00", "$199.90", "$0.30", "", "-$86.42"]);
    // Excel need not work everything out again, and is not told to.
    expect(unzip(bytes).get("xl/workbook.xml")?.text).not.toContain("fullCalcOnLoad");
  });

  it("opens again with every kind of column still working, and says the same formula twice", async () => {
    const file = await open(SHOP()), s = await file.sheet(0);
    const all = ["price plus 18%", "10% of price", "price minus 5% discount", "price plus tax", "price divided by pieces", "price divided by 3", "pieces minus 7", "tax times pieces", "half of tax", "tax minus 5", "100 - tax", "'x' when price is not between 1 and 50", "share of pieces", "days between ordered and it's \"done\"", "month of ordered", "month and year of ordered", "year of ordered", "weekday of ordered", "first word of name", "last word of name",
      "'High' when price is over 19.99 otherwise 'Low'", "'say \"hi\" & <go>' when name is bo", "1 when pieces is at least 4 otherwise 0", "'M' when ordered is in march 2026 otherwise 'no'", "'none' when it's \"done\" is empty otherwise 'some'", "'a' when tax is over 10% otherwise 'b'", "'i' when name contains li otherwise 'j'", "'w' when ordered is on a monday otherwise 'v'"];
    const works = all.map((w) => say(s, w)), columns = [...own(s), ...works.map((work, i) => ({ col: 6 + i, name: `New ${i}`, work }))], first = await saved(file, { cells: [], columns });
    expect(first.sheet.columns.slice(6).map((c) => c.work)).toEqual(works);
    // Nothing to change: the file is the very same.
    expect(await first.file.save([{ sheet: 0, cells: [{ row: 0, col: 0, text: "Lin Chen" }] }])).toHaveLength(first.bytes.length);
    expect(first.sheet.foreign).toBe(false);
  });

  it("goes on following after it was opened again, and only what differs is written", async () => {
    const file = await open(SHOP()), s = await file.sheet(0), one = await saved(file, { cells: [], columns: [...own(s), { col: 6, name: "Total", work: say(s, "price times pieces") }] });
    const two = await saved(one.file, { cells: [{ row: 1, col: 2, text: "3" }, { row: 5, col: 0, text: "New" }, { row: 5, col: 1, text: "2" }, { row: 5, col: 2, text: "4" }] });
    expect(texts(two.sheet, 6)).toEqual(["$482.00", "$59.97", "$0.30", "", "-$86.42", "$8.00"]);
    expect(cell(two.xml, "G7")).toBe('<c r="G7" s="1"><f>IF(COUNT(B7,C7)=2,ROUND(B7*C7,2),"")</f><v>8</v></c>');
    expect(two.xml.slice(two.xml.indexOf('<row r="4"'), two.xml.indexOf('<row r="7"'))).toBe(one.xml.slice(one.xml.indexOf('<row r="4"'), one.xml.indexOf("</sheetData>")));
    expect(two.sheet.columns[6].work).toBeDefined();
  });

  it("covers the rows there are in a share, wherever rows were put in and taken out", async () => {
    const file = await open(SHOP()), s = await file.sheet(0), one = await saved(file, { cells: [], columns: [...own(s), { col: 6, name: "Share", work: say(s, "share of pieces") }] });
    expect(cell(one.xml, "G2")).toContain("SUM(C$2:C$6)");
    // One row above all, one below all, and the second one gone.
    const two = await saved(one.file, { cells: [{ row: 5, col: 2, text: "5" }, { row: 6, col: 2, text: "9" }], rows: [[5, 1], [0, 1], [2, 3], [6, 1]] });
    expect([cell(two.xml, "G2"), texts(two.sheet, 6)]).toEqual(['<c r="G2" s="4"><f>IF(COUNT(C2)=1,IF(ROUND(SUM(C$2:C$7),10)=0,"",ROUND(C2/SUM(C$2:C$7),3)),"")</f><v>0.167</v></c>', ["16.7%", "13.3%", "10.0%", "6.7%", "23.3%", "30.0%"]]);
    expect(two.sheet.columns[6].work).toEqual({ do: "share", col: 2, digits: 1 });
  });

  it("keeps the results, without a formula, when a column it was worked out from is taken out", async () => {
    const file = await open(SHOP()), s = await file.sheet(0), columns = [...own(s), { col: 6, name: "Total", work: say(s, "price times pieces") }];
    const { xml, sheet } = await saved(file, { cells: [], columns: columns.filter((c) => c.col !== 1) });
    expect([xml.includes("<f>"), cell(xml, "F2"), sheet.columns[5].work]).toEqual([false, '<c r="F2" s="4"><v>482</v></c>', undefined]);
    // The same where the column was in the file as a formula by then: nothing of it is refused.
    const again = await saved(file, { cells: [], columns }), gone = await saved(again.file, { cells: [], columns: own(again.sheet).filter((c) => c.col !== 1) });
    expect([gone.xml.includes("<f>"), texts(gone.sheet, 5)[0]]).toEqual([false, "$482.00"]);
  });

  it("stands beside the formulas, names and charts of a workbook without touching them", async () => {
    const file = await open(fixture("linked.xlsx")), s = await file.sheet(0), was = unzip(fixture("linked.xlsx")), { bytes, sheet } = await saved(file, { cells: [], columns: [...own(s), { col: 5, name: "With tax", work: say(s, "qty times price") }] });
    expect(sheet.formula(0, 3)).toBe("B2*C2");
    expect(unzip(bytes).get("xl/worksheets/sheet2.xml")?.text).toBe(was.get("xl/worksheets/sheet2.xml")?.text);
    expect(sheet.foreign).toBe(true);
  });

  it("tells Excel's own table of the new column, and refuses a second one of the same name", async () => {
    const table = { "xl/tables/table1.xml": '<table ref="A1:C3" id="1" name="T"><autoFilter ref="A1:C3"/><tableColumns count="3"><tableColumn id="1" name="Item"/><tableColumn id="2" name="Qty"/><tableColumn id="3" name="Price"/></tableColumns></table>', "xl/worksheets/_rels/sheet1.xml.rels": '<Relationships><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/table" Target="../tables/table1.xml"/></Relationships>' };
    const file = await open(zip(book(rowsXml([["Item", "Qty", "Price"], ["a", 2, 3], ["b", 4, 5]]), { tail: '<tableParts count="1"><tablePart r:id="rId1"/></tableParts>', parts: table }))), s = await file.sheet(0), work = say(s, "qty times price");
    const { bytes } = await saved(file, { cells: [], columns: [...own(s), { col: 3, name: 'A & "B"', work }] }), xml = unzip(bytes).get("xl/tables/table1.xml")?.text;
    expect([xml?.includes('ref="A1:D3"'), xml?.includes('name="A &amp; &quot;B&quot;"')]).toEqual([true, true]);
    expect(await file.refuses?.({ sheet: 0, cells: [], columns: [...own(s), { col: 3, name: "qty", work }] })).toMatch(/already has a column called/);
  });
});

describe("where Excel would come to another result", () => {
  const sheet = async (rows: (string | number | null)[][]): Promise<{ file: TableFile; s: FileSheet }> => { const file = await open(zip(book(rowsXml(rows)))); return { file, s: await file.sheet(0) }; };
  it("writes the results and says why", async () => {
    const { file, s } = await sheet([["Price", "Name", "Second"], [10, "Lin", "Chen"], ["12", " Bo ", "Berg"], [3, "Jo", "Li"]]);
    expect(why(s, "price times 2")).toBe("Some cells of “Price” hold a number as text, so Excel gets the results and no formula.");
    expect(why(s, "join name and second")).toMatch(/^Excel reads some cells of “Name” in another way/);
    const { xml, sheet: t } = await saved(file, { cells: [], columns: [...own(s), { col: 3, name: "Twice", work: say(s, "price times 2") }, { col: 4, name: "Both", work: say(s, "join name and second") }] });
    expect([xml.includes("<f>"), texts(t, 3), texts(t, 4)]).toEqual([false, ["20", "24", "6"], ["Lin Chen", "Bo Berg", "Jo Li"]]);
  });
  it("knows a day kept as text, a share of a long table, and a number that is shown another way", async () => {
    const day = await sheet([["Ordered", "Name"], ["2026-03-04", "Lin Chen"], ["2026-03-05", "Bo Berg"]]);
    expect(why(day.s, "month of ordered")).toMatch(/hold a date as text/);
    const { s } = await sheet([["Name", "Pieces"], ["Lin", 1.5], ["Bo", 2]]), long = Object.create(s, { rows: { value: 30_000 } }) as FileSheet;
    expect(whyValues({ do: "share", col: 1, digits: 1 }, cellsIn(s), () => 1, rowsIn(long))).toMatch(/^This table is long/);
    expect(why(s, "join name and pieces")).toMatch(/in another way/);
    expect(why(s, "pieces times 2")).toBeNull();
  });
  it("does not take a formula of the person's own for one of these", async () => {
    const row = (r: number, f: string, v: string) => `<row r="${r}"><c r="A${r}"><v>${r}</v></c><c r="B${r}"><f>${f}</f><v>${v}</v></c></row>`, head = rowsXml([["a", "b"]]);
    const works = async (rows: string) => !!(await (await open(zip(book(head + rows)))).sheet(0)).columns[1].work;
    const f = (r: number) => `IF(COUNT(A${r})=1,ROUND(A${r}*2,4),"")`;
    expect(await works(row(2, f(2), "4") + row(3, f(3), "6"))).toBe(true);
    expect(await works(row(2, f(2), "4") + row(3, "A3*2", "6"))).toBe(false); // one row is another
    expect(await works(row(2, f(2), "4") + row(3, f(2), "4"))).toBe(false); // looks at another row
    expect(await works(row(2, f(2), "4") + row(3, f(3), "7"))).toBe(false); // the result kept is not ours
    expect(await works(row(2, "A2*2", "4") + row(3, "A3*2", "6"))).toBe(false);
  });
});

describe("a new table saved as Excel", () => {
  it("has the formula, and is opened again with it", async () => {
    const s = await (await newTable({ columns: ["Item", "Price", "Qty", "Total"], rows: [["Tea", "$3.50", "2", "$7.00"], ["", "", "", ""], ["Cup", "$4.00", "", ""]], works: [[3, { do: "math", op: "times", a: { col: 1 }, b: { col: 2 }, digits: 2 }]] })).sheet(0);
    expect([s.formula(0, 3), s.columns[3].work !== undefined]).toEqual(["Price times Qty", true]);
    const bytes = await xlsxBytes(withChanges(s, { cells: new Map([["2:2", "5"]]) }), "Shop"), t = await (await open(bytes)).sheet(0);
    expect([texts(t, 3), !!t.columns[3].work, cell(unzip(bytes).get("xl/worksheets/sheet1.xml")?.text ?? "", "D3")]).toEqual([["$7.00", "$20.00"], true, '<c r="D3" s="3"><f>IF(COUNT(B3,C3)=2,ROUND(B3*C3,2),"")</f><v>20</v></c>']);
  });
});
