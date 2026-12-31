// Opening and saving Excel files: files made by openpyxl (orders.xlsx) and LibreOffice (stock.xlsx), and small ones written
// here for what those programs do not write. A save is checked part by part: only what had to change may differ.
import { describe, expect, it } from "vitest";
import { openTable, withCells, withChanges } from "../src/file/index";
import type { FileSheet, TableError } from "../src/types";
import { book, bytesOf, fixture, type Parts, rowsXml, textOf, unzip, zip } from "./fileKit";

const open = (bytes: Uint8Array, dayFirst = true) => openTable(bytes, "a.xlsx", { dayFirst });
const only = async (parts: Parts): Promise<FileSheet> => (await open(zip(parts))).sheet(0);
const row = (s: FileSheet, r: number): string[] => s.columns.map((_, c) => s.text(r, c));
type Typed = [row: number, col: number, text: string][];
const cells = (list: Typed) => list.map(([r, col, text]) => ({ row: r, col, text }));
const refusal = async (p: Promise<unknown>): Promise<TableError> => p.then(() => { throw new Error("it was not refused"); }, (e: TableError) => e);
const SHEET = "xl/worksheets/sheet1.xml";
/** The parts that differ, after checking that all the others kept their packed bytes and their place. */
const changed = (before: Uint8Array, after: Uint8Array): string[] => {
  const a = unzip(before), b = unzip(after);
  expect([...b.keys()]).toEqual([...a.keys()]);
  return [...a].filter(([name, p]) => { const q = b.get(name); return !q || p.packed.length !== q.packed.length || p.packed.some((x, i) => x !== q.packed[i]); }).map(([name]) => name).sort();
};

describe("reading a workbook", () => {
  it("reads a sheet made by openpyxl: title passed over, kinds from the formats, hidden sheet left out", async () => {
    const f = await open(fixture("orders.xlsx"));
    expect([f.kind, f.sheets.map((s) => s.name)]).toEqual(["xlsx", ["Orders", "People", "Sum"]]);
    const s = await f.sheet(0);
    expect(s.columns.map((c) => `${c.name} ${c.kind}`)).toEqual(["Date date", "Customer text", "Category text", "Qty number", "Price number", "Total text", "Share number", "Paid yesno"]);
    expect([s.rows, s.formulas, s.whole]).toEqual([20, true, true]);
    expect(row(s, 0)).toEqual(["06/01/2026", "Name 5", "Cake & bread", "2", "$15.50", "", "5%", "TRUE"]);
    expect([s.key(0, 0), s.key(0, 4), s.key(0, 6), s.key(0, 7)]).toEqual([Date.UTC(2026, 0, 6), 15.5, 5, 1]);
    expect(s.formula(0, 5)).toBe("D5*E5");
    expect(s.notes.join(" ")).toMatch(/2 lines above.*One row that is hidden.*no result yet/);
    expect((await f.sheet(1)).columns[1]).toMatchObject({ name: "Joined", kind: "date", timed: true });
    expect(await f.sheet(0)).toBe(s);
  });

  it("says which columns the file hides, as it says it of rows, and counts no empty one", async () => {
    const rows = rowsXml([["Name", "Town", "Pay"], ["Anu", "Pune", 10], ["Bo", "Oslo", 20]]);
    const said = async (cols: string) => { const s = await only(book(rows, { head: `<cols>${cols}</cols>` })); return [s.columns.length, s.notes.join(" ")]; };
    expect(await said('<col min="3" max="3" width="0" hidden="1"/>')).toEqual([3, "One column that is hidden in the file is shown here."]);
    expect(await said('<col min="2" max="16384" hidden="true"/>')).toEqual([3, "2 columns that are hidden in the file are shown here."]);
    expect(await said('<col min="1" max="3" width="12" hidden="0"/><col min="4" max="16384" hidden="1"/>')).toEqual([3, ""]);
  });

  it("reads a sheet made by LibreOffice, with the results of its formulas", async () => {
    const s = await (await open(fixture("stock.xlsx"))).sheet(0);
    expect(row(s, 1)).toEqual(["Coffee", "7", "€ 12.25", "€ 85.75", "29.03.2026"]);
    expect(s.columns[3]).toMatchObject({ kind: "number", adds: true, look: { prefix: "€ ", decimals: 2 } });
    expect(s.formula(1, 3)).toBe("B5*C5");
    expect(s.notes.join(" ")).toContain("The last row adds up the ones above it");
  });

  it("reads every way a cell can be stored, with gaps in rows and columns", async () => {
    const s = await only(book([
      `<row r="2" spans="2:9"><c r="B2" t="s"><v>0</v></c><c r="C2" t="s"><v>1</v></c><c r="E2" t="inlineStr"><is><r><t>Yes</t></r><r><t xml:space="preserve"> no</t></r></is></c><c r="F2" t="s"><v>2</v></c><c r="G2" t="s"><v>3</v></c></row>`,
      `<row r="3"><c r="B3" t="s"><v>4</v></c><c r="C3"><v>1.5</v></c><c r="E3" t="b"><v>1</v></c><c r="F3" t="e"><v>#N/A</v></c><c r="G3" t="str"><f>"a"&amp;"b"</f><v>ab</v></c></row>`,
      `<row r="4"><c r="B4" s="1"/></row><row r="5"/>`,
      `<row r="7"><c r="C7"><v>2E3</v></c><c r="E7" t="b"><v>0</v></c><c r="F7"><v>4</v></c></row>`,
    ].join(""), { formats: ["0.00"], shared: ["<si><t>Name</t></si>", "<si><r><rPr><b/></rPr><t>Am</t></r><r><t>ount</t></r><rPh sb=\"0\" eb=\"1\"><t>READ</t></rPh></si>", "<si><t>Size</t></si>", "<si><t/></si>", "<si><t>a &lt;b&gt; &#x20B9; _x000D_\n_x005F_x0041_</t></si>"] }));
    expect(s.columns.map((c) => c.name)).toEqual(["Name", "Amount", "Yes no", "Size", "Column 5"]);
    expect([row(s, 0), row(s, 1), s.rows]).toEqual([["a <b> ₹ \n_x0041_", "1.5", "TRUE", "#N/A", "ab"], ["", "2000", "FALSE", "4", ""], 2]);
    expect(s.columns.map((c) => c.kind)).toEqual(["text", "number", "yesno", "number", "text"]);
    expect([s.formula(0, 4), s.formula(0, 0)]).toEqual(['"a"&"b"', null]);
  });

  it("reads files whose tags carry a prefix, and dates counted from 1904", async () => {
    const parts = book("", { formats: ["dd/mm/yyyy"] }), pre = (xml: string) => xml.replace(/<(\/?)(\w)/g, "<$1x:$2");
    parts[SHEET] = pre(`<worksheet><sheetData>${rowsXml([["Day", "N"], [44592, 3], [44593, 4]]).replace(/r="A([23])"/g, 'r="A$1" s="1"')}</sheetData></worksheet>`);
    parts["xl/workbook.xml"] = pre(parts["xl/workbook.xml"].replace("<sheets>", '<workbookPr date1904="1"/><sheets>'));
    const bytes = zip(parts, true), f = await open(bytes), s = await f.sheet(0);
    expect([row(s, 0), s.key(1, 0)]).toEqual([["01/02/2026", "3"], Date.UTC(2026, 1, 2)]);
    const saved = await f.save([{ sheet: 0, cells: cells([[1, 0, "05/02/2026"], [2, 1, "7"]]) }]);
    expect(changed(bytes, saved)).toEqual([SHEET]);
    expect(unzip(saved).get(SHEET)?.text).toContain('<x:c r="A3" s="1"><x:v>44596</x:v></x:c>');
    expect(row(await (await open(saved)).sheet(0), 1)).toEqual(["05/02/2026", "4"]);
  });

  it("moves a shared formula along, and shows an array formula in every cell it fills", async () => {
    const s = await only(book([
      rowsXml([["A", "B", "C"]]), `<row r="2"><c r="A2"><v>1</v></c><c r="B2"><f t="shared" ref="B2:B4" si="0">A2*$A$2+SUM(Two!A1)&amp;"A2"</f><v>1</v></c><c r="C2"><f t="array" ref="C2:C3">A2:A3*2</f><v>2</v></c></row>`,
      `<row r="3"><c r="A3"><v>2</v></c><c r="B3"><f t="shared" si="0"/><v>2</v></c><c r="C3"><v>4</v></c></row>`,
    ].join("")));
    expect([s.formula(1, 1), s.formula(1, 2), s.formula(1, 0)]).toEqual(['A3*$A$2+SUM(Two!A2)&"A2"', "A2:A3*2", null]);
  });

  it("refuses files it cannot open, and says what to do", async () => {
    const plain = book(rowsXml([["a"], ["b"]]));
    const say = async (bytes: Uint8Array): Promise<string> => { const e = await refusal(open(bytes)); return `${e.name} ${e.code}: ${e.message}`; };
    expect(await say(zip({ ...plain, "xl/vbaProject.bin": "x" }))).toMatch(/^TableError not-a-table: This file can run macros.*Save a copy as \.xlsx/);
    expect(await say(zip({ mimetype: "x", "content.xml": "<a/>" }))).toMatch(/not-a-table: This is a LibreOffice/);
    expect(await say(zip({ "word/document.xml": "<a/>" }))).toMatch(/not-a-table/);
    const old = new Uint8Array(4096); old.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
    expect(await say(old)).toMatch(/not-a-table: This is an older Excel file/);
    old.set([..."EncryptedPackage"].flatMap((c) => [c.charCodeAt(0), 0]), 1024);
    expect(await say(old)).toMatch(/locked: This file is protected with a password/);
  });

  it("treats the archive as hostile", async () => {
    const good = zip(book(rowsXml([["a"], ["b"]])));
    expect((await refusal(open(good.slice(0, good.length - 30)))).code).toBe("damaged");
    const twice = zip({ ...book(""), "xl/stylez.xml": "<a/>" });
    for (let i = twice.length - 1; i > 0; i--) if (textOf(twice.subarray(i, i + 13)) === "xl/stylez.xml") twice[i + 8] = "s".charCodeAt(0);
    expect((await refusal(open(twice))).code).toBe("damaged");
    expect((await refusal(open(zip({ ...book(""), "xl/workbook.xml": '<!DOCTYPE x [<!ENTITY a "b">]><workbook/>' })))).code).toBe("damaged");
    // A part that unpacks to more than it says, and one that says more than is allowed.
    const lies = async (says: number): Promise<string> => (await refusal(open(zip(book(`<!--${" ".repeat(300_000)}-->`), false, says)))).code;
    expect([await lies(1000), await lies(2 ** 31)]).toEqual(["damaged", "too-big"]);
  });

  it("stops when asked", async () => {
    const stop = new AbortController(), bytes = zip(book(rowsXml([["a", "b"], ...Array.from({ length: 30_000 }, (_, i) => [i, "words"])])));
    const f = await openTable(bytes, "a.xlsx", { signal: stop.signal }), first = f.sheet(0);
    stop.abort();
    expect((await refusal(first)).code).toBe("stopped");
  });
});

describe("saving a workbook", () => {
  const typed: Typed = [[0, 0, "14/02/2026"], [0, 1, "=1+1 & <b>"], [2, 3, "99"], [3, 4, "$1,234.567"], [4, 6, "45%"], [5, 7, "no"], [6, 1, ""], [20, 0, "01/03/2026"], [20, 1, "New"], [20, 4, "3.5"], [20, 6, "10"], [20, 7, "yes"], [21, 1, " "], [22, 1, "Last"]];

  it("gives the same bytes back when nothing was typed, or what was there", async () => {
    const bytes = fixture("orders.xlsx"), f = await open(bytes);
    expect(await f.save([])).toEqual(bytes);
    expect(await f.save([{ sheet: 0, cells: cells([[0, 4, "$15.50"], [25, 0, " "]]) }])).toEqual(bytes);
  });

  it("changes the cells, the sheet's reach and its filter, and nothing else", async () => {
    const bytes = fixture("orders.xlsx"), f = await open(bytes), out = await f.save([{ sheet: 0, cells: cells(typed) }]);
    expect(changed(bytes, out)).toEqual(["xl/workbook.xml", SHEET]);
    const was = unzip(bytes).get(SHEET)?.text ?? "", now = unzip(out).get(SHEET)?.text ?? "", book = unzip(out).get("xl/workbook.xml")?.text ?? "";
    expect(now).toContain('<dimension ref="A1:H26"/>');
    expect(now).toContain('<autoFilter ref="A4:H26"/>');
    expect(now).toMatch(/<c r="B5" s="\d+" t="inlineStr"><is><t xml:space="preserve">=1\+1 &amp; &lt;b&gt;<\/t><\/is><\/c>/);
    expect(now).toMatch(/<c r="E8" s="\d+"><v>1234\.567<\/v><\/c>/);
    expect(now).toMatch(/<c r="H10" s="\d+" t="b"><v>0<\/v><\/c>/);
    expect(now).toMatch(/<c r="B11" s="\d+"\/>/);
    expect(now).toMatch(/<row r="25"><c r="A25" s="(\d+)"><v>46082<\/v><\/c>.*<\/row><row r="26">.*<\/row><\/sheetData>/);
    // Rows no one typed in are the same characters.
    expect(now.slice(now.indexOf('<row r="12"'), now.indexOf('<row r="25"'))).toBe(was.slice(was.indexOf('<row r="12"'), was.indexOf("</sheetData>")));
    expect(book).toContain('fullCalcOnLoad="1"');
    expect(book).toContain("$A$4:$H$26</definedName>");
  });

  it("reads back what was shown before the save", async () => {
    const f = await open(fixture("orders.xlsx")), s = await f.sheet(0), over = withCells(s, new Map(typed.map(([r, c, t]) => [`${r}:${c}`, t])));
    const back = await (await open(await f.save([{ sheet: 0, cells: cells(typed) }]))).sheet(0);
    expect(row(over, 3)[4]).toBe("$1,234.57");
    expect(back.columns).toEqual(over.columns);
    // The new row with nothing in it is not written.
    const rows = Array.from({ length: over.rows }, (_, r) => r).filter((r) => r !== 21);
    expect(back.rows).toBe(rows.length);
    rows.forEach((r, i) => { expect(row(back, i)).toEqual(row(over, r)); expect(back.columns.map((_, c) => back.key(i, c))).toEqual(over.columns.map((_, c) => over.key(r, c))); });
  });

  it("makes a table take in the rows added under it", async () => {
    const bytes = fixture("orders.xlsx"), out = await (await open(bytes)).save([{ sheet: 1, cells: cells([[8, 0, "P8"], [9, 0, "P9"]]) }]);
    expect(changed(bytes, out)).toEqual(["xl/tables/table1.xml", "xl/worksheets/sheet2.xml"]);
    expect(unzip(out).get("xl/tables/table1.xml")?.text.match(/ref="[^"]+"/g)).toEqual(['ref="A1:D11"', 'ref="A1:D11"']);
  });

  it("puts new rows into the empty ones that wait under the table with borders and colours", async () => {
    const bytes = zip(book(`${rowsXml([["a", "b"], ["x", 1]])}<row r="3" ht="20"><c r="A3" s="2"/><c r="B3" s="1"/></row><row r="4"><c r="A4" s="2"/></row>`, { formats: ["0.00", "General"], head: '<dimension ref="A1:B4"/>' }));
    const out = await (await open(bytes)).save([{ sheet: 0, cells: cells([[1, 0, "y"], [2, 1, "2"]]) }]);
    expect(unzip(out).get(SHEET)?.text).toContain('<row r="3" ht="20"><c r="A3" s="2" t="inlineStr"><is><t xml:space="preserve">y</t></is></c><c r="B3" s="1"/></row><row r="4"><c r="A4" s="2"/><c r="B4"><v>2</v></c></row></sheetData>');
    expect(changed(bytes, out)).toEqual([SHEET]);
  });

  it("puts a cell in its place in a row that has gaps, with the style above it", async () => {
    const bytes = zip(book(`${rowsXml([["a", "b", "c"]])}<row r="2" spans="1:1"><c r="A2"><v>1</v></c><c r="B2" s="1"><v>2</v></c><c r="C2"><v>3</v></c></row><row r="3" spans="1:1"><c r="A3"><v>4</v></c><c r="C3"><v>6</v></c></row>`, { formats: ["0.00"] }));
    const f = await open(bytes), out = await f.save([{ sheet: 0, cells: cells([[1, 1, "5"]]) }]);
    expect(unzip(out).get(SHEET)?.text).toContain('<row r="3" spans="1:2"><c r="A3"><v>4</v></c><c r="B3" s="1"><v>5</v></c><c r="C3"><v>6</v></c></row>');
    expect(withCells(await f.sheet(0), new Map([["1:1", "5"]])).text(1, 1)).toBe("5.00");
  });

  it("goes by a cell's own look where it is a plain one, and not by the date or the percentage above it", async () => {
    const bytes = zip(book('<row r="1"><c r="A1" t="inlineStr"><is><t>What</t></is></c><c r="B1" t="inlineStr"><is><t>Value</t></is></c></row><row r="2"><c r="A2" t="inlineStr"><is><t>Rate</t></is></c><c r="B2" s="1"><v>0.1</v></c></row><row r="3"><c r="A3" t="inlineStr"><is><t>Seats</t></is></c><c r="B3"><v>5</v></c></row><row r="4"><c r="A4" t="inlineStr"><is><t>Start</t></is></c><c r="B4" s="2"><v>46082</v></c></row><row r="5"><c r="A5" t="inlineStr"><is><t>Weeks</t></is></c><c r="B5"><v>7</v></c></row><row r="6"><c r="A6" t="inlineStr"><is><t>More</t></is></c><c r="B6"/></row>', { formats: ["0%", "yyyy-mm-dd"] }));
    const f = await open(bytes), typed = cells([[1, 1, "50"], [3, 1, "8"], [4, 1, "2026-05-01"]]), over = withCells(await f.sheet(0), new Map(typed.map((c) => [`${c.row}:${c.col}`, c.text]))), out = await f.save([{ sheet: 0, cells: typed }]);
    expect(unzip(out).get(SHEET)?.text).toContain('<c r="B3"><v>50</v></c>');
    expect(unzip(out).get(SHEET)?.text).toContain('<c r="B5"><v>8</v></c>');
    const back = await (await open(out)).sheet(0), values = (s: FileSheet) => Array.from({ length: s.rows }, (_, r) => s.text(r, 1));
    expect(values(over)).toEqual(["10%", "50", "2026-03-01", "8", "2026-05-01"]);
    expect(values(back)).toEqual(values(over));
  });

  it("stores what was typed only as what it shows", async () => {
    const bytes = zip(book(rowsXml([["Code", "Euro", "Rate"], ["A12", 5, 1], ["B7", 6, 2]]).replace(/<c r="B(\d)">/g, '<c r="B$1" s="1">'), { formats: ["[$€-407]#,##0.00"] }));
    const out = await (await open(bytes)).save([{ sheet: 0, cells: cells([[0, 0, "15"], [0, 1, "$9"], [1, 1, "€7"], [0, 2, "0012"], [1, 2, "1,250"]]) }]), xml = unzip(out).get(SHEET)?.text ?? "";
    const stored = (ref: string): string => /<c [^>]*>(.*?)<\/c>/.exec(xml.slice(xml.indexOf(`<c r="${ref}"`)))?.[1].replace(/<[^v][^>]*>/g, "").replace(/<\/?v>/g, "#") ?? "";
    // Dollars among euros stay as typed, not turned into euros; codes stay text.
    expect(["A2", "B2", "B3", "C2", "C3"].map(stored)).toEqual(["15", "$9", "#7", "0012", "#1250"]);
  });

  it("keeps a phone number typed in with its plus", async () => {
    const f = await open(zip(book(rowsXml([["Name", "Qty"], ["Ann", 5], ["Bo", 6]])))), typed = cells([[0, 1, "+919876543210"], [1, 1, "12E4"], [2, 0, "Cy"], [2, 1, "+7"]]);
    const s = await (await open(await f.save([{ sheet: 0, cells: typed }]))).sheet(0);
    expect([0, 1, 2].map((r) => s.text(r, 1))).toEqual(["+919876543210", "12E4", "7"]);
    expect(withCells(await f.sheet(0), new Map([["0:1", "+919876543210"]])).text(0, 1)).toBe("+919876543210");
  });

  it("does not type over a formula, a joined cell or a protected sheet, and says why", async () => {
    const f = await open(fixture("orders.xlsx"));
    const e = await refusal(f.save([{ sheet: 0, cells: cells([[0, 5, "5"]]) }]));
    expect([e.code, e.message]).toEqual(["cannot-save", "“Total” in row 5 is worked out by a formula, so it can't be typed over. Change it in Excel."]);
    expect(withCells(await f.sheet(0), new Map([["0:5", "5"]])).text(0, 5)).toBe("");
    const tail = async (xml: string, at: Typed): Promise<string> => (await refusal((await open(zip(book(rowsXml([["a", "b"], ["x", 1], ["y", 2]]), { tail: xml })))).save([{ sheet: 0, cells: cells(at) }]))).message;
    expect(await tail('<mergeCells><mergeCell ref="A2:A3"/></mergeCells>', [[1, 0, "z"]])).toContain("joined");
    expect(await tail('<sheetProtection sheet="1"/>', [[1, 0, "z"]])).toContain("protected");
    expect(await tail("", [[0, 5, "z"]])).toBe("This sheet has no such cell.");
    expect(await tail("", [[0, 0, "z".repeat(32_768)]])).toContain("32,767");
  });

  it("knows which cells lie under one they are joined with", async () => {
    const parts = (tail: string) => zip(book(rowsXml([["Region", "Month", "Sold"], ["North", "May", 1], [null, "June", 2], ["South", "May", 3]]), { tail }));
    const s = await (await open(parts('<mergeCells><mergeCell ref="A2:A3"/><mergeCell ref="B4:C4"/></mergeCells>'))).sheet(0), under = (x: FileSheet): string[] => Array.from({ length: x.rows }, (_, r) => x.columns.map((_, c) => (x.joined?.(r, c) ? "x" : ".")).join(""));
    expect(under(s)).toEqual(["...", "x..", "..x"]);
    // The same cells once a row above them is gone, another column stands first and something was typed.
    const now = withChanges(s, { rows: [[1, 2]], columns: [{ col: 2, name: "Sold" }, { col: 0, name: "Region" }], cells: new Map([["1:2", "9"]]) });
    expect(under(now)).toEqual([".x", "x."]);
    expect(under(await (await open(parts(""))).sheet(0))).toEqual(["...", "...", "..."]);
  });

  it("adds a row under the last cells that were joined, where it shows", async () => {
    const line = async (ref: string, at: Typed): Promise<string[]> => {
      const f = await open(zip(book(rowsXml([["a", "b"], ["x", 1], ["y", 2]]), { tail: `<mergeCells><mergeCell ref="${ref}"/></mergeCells>` }))), out = await f.save([{ sheet: 0, cells: cells(at) }]);
      return [...(unzip(out).get(SHEET)?.text ?? "").matchAll(/<row r="(\d+)"/g)].map((m) => m[1]);
    };
    expect(await line("A3:A5", [[2, 0, "z"], [3, 0, "w"]])).toEqual(["1", "2", "3", "6", "7"]);
    // Only the first of the joined cells is typed in, or none of them: the row comes right under the others.
    expect(await line("A4:B4", [[2, 0, "z"]])).toEqual(["1", "2", "3", "4"]);
    expect(await line("A4:B4", [[2, 1, "5"]])).toEqual(["1", "2", "3", "5"]);
  });

  it("asks for the formulas to be worked out again, also when they stand on another sheet", async () => {
    const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
    const two = (other: string): Uint8Array => zip(book(rowsXml([["a"], [1]]), { workbook: `<workbook xmlns:r="${REL}"><sheets><sheet name="One" r:id="rId1"/></sheets><definedNames><definedName name="n">One!A1</definedName></definedNames></workbook>`, parts: { "xl/worksheets/sheet2.xml": other } }));
    const bookAfter = async (other: string): Promise<string> => unzip(await (await open(two(other))).save([{ sheet: 0, cells: cells([[0, 0, "2"]]) }])).get("xl/workbook.xml")?.text ?? "";
    expect(await bookAfter("<worksheet><sheetData/></worksheet>")).not.toContain("calcPr");
    expect(await bookAfter('<worksheet><sheetData><row r="1"><c r="A1"><f>One!A2</f></c></row></sheetData></worksheet>')).toContain('</definedNames><calcPr fullCalcOnLoad="1"/></workbook>');
  });

  it("says that results may be out of date once a figure they use was changed", async () => {
    const f = await open(fixture("stock.xlsx")), said = async (g: typeof f): Promise<boolean> => (await g.sheet(0)).notes.some((n) => n.includes("out of date"));
    expect([await said(f), await said(await open(await f.save([{ sheet: 0, cells: cells([[0, 1, "13"]]) }])))]).toEqual([false, true]);
  });

  it("adds after the real last row of a sheet that is too long to open whole", async () => {
    const rows = `${rowsXml([["a", "b"]])}${Array.from({ length: 200_040 }, (_, i) => `<row r="${i + 2}"><c r="A${i + 2}"><v>${i % 7}</v></c></row>`).join("")}<row r="200050"><c r="A200050" s="0"/></row>`;
    const f = await open(zip(book(rows))), s = await f.sheet(0);
    expect([s.rows, s.whole, s.notes[0]]).toEqual([200_000, false, "Only the first 200,000 rows are open."]);
    const xml = unzip(await f.save([{ sheet: 0, cells: cells([[200_000, 0, "9"]]) }])).get(SHEET)?.text ?? "";
    expect(xml).toContain('</row><row r="200042"><c r="A200042"><v>9</v></c></row><row r="200050">');
  }, 30_000); // Many questions, on machines that may be busy with other work.
});

it("tells a file by its bytes, whatever its name says", async () => {
  expect((await openTable(fixture("stock.xlsx"), "stock.csv")).kind).toBe("xlsx");
  expect((await openTable(bytesOf("a,b\n1,2\n"), "a.xlsx")).kind).toBe("csv");
});
