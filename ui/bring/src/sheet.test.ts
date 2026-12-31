// @vitest-environment node
// Workbooks as spreadsheets write them, and ones made to be trouble.
import { describe, expect, it } from "vitest";
import { parseCsv } from "./csv";
import { readTableText, readWorkbook, tableText } from "./sheet";
import { zipFile } from "./zip";

const bytes = (b64: string): Uint8Array => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
/** Written by openpyxl: two sheets, the second with days, a time, a cell that looks like a formula and 0.1 + 0.2. */
const OPENPYXL = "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";

const SHEET = (rows: string): string => `<?xml version="1.0"?><worksheet xmlns="x"><sheetData>${rows}</sheetData></worksheet>`;
const book = (rows: string, more: Record<string, string> = {}): Uint8Array => zipFile(Object.entries({
  "xl/workbook.xml": '<workbook xmlns:r="r"><sheets><sheet name="One" sheetId="1" r:id="rId1"/></sheets></workbook>',
  "xl/_rels/workbook.xml.rels": '<Relationships><Relationship Id="rId1" Type="t" Target="worksheets/sheet1.xml"/></Relationships>',
  "xl/worksheets/sheet1.xml": SHEET(rows), ...more,
}));
const rowsIn = async (b: Uint8Array): Promise<string[][]> => parseCsv(await tableText(b)).rows;

describe("a workbook as a table", () => {
  it("reads one that a real program wrote, and takes the sheet with the table", async () => {
    const b = await readWorkbook(bytes(OPENPYXL));
    expect(b).toMatchObject({ sheet: "Payments", others: 1 });
    expect(parseCsv(b?.text ?? "").rows).toEqual([
      ["Date", "Description", "Amount"], ["2026-12-03", "Café “Mitte”, table 4", "-12.5"], ["2026-12-04 18:30", "=cmd|'/c'", "0.3"], ["2026-12-05", "12.345", "12.3450"],
    ]);
  });
  it("knows days by the cell's format, in both calendars, and leaves other numbers alone", async () => {
    const styles = '<styleSheet><numFmts><numFmt numFmtId="170" formatCode="[$-409]d\\-mmm\\-yy;@"/><numFmt numFmtId="171" formatCode="&quot;day&quot; 0.00"/><numFmt numFmtId="172" formatCode="[Red]#,##0"/></numFmts><cellStyleXfs><xf numFmtId="14"/></cellStyleXfs><cellXfs><xf numFmtId="0"/><xf numFmtId="14"/><xf numFmtId="170"/><xf numFmtId="171"/><xf numFmtId="172"/><xf numFmtId="20"/></cellXfs></styleSheet>';
    const cells = '<row r="1"><c r="A1"><v>46359</v></c><c r="B1" s="1"><v>46359</v></c><c r="C1" s="2"><v>46359</v></c><c r="D1" s="3"><v>46359</v></c><c r="E1" s="4"><v>5</v></c><c r="F1" s="5"><v>0.5</v></c></row>';
    expect(await rowsIn(book(cells, { "xl/styles.xml": styles }))).toEqual([["46359", "2026-12-03", "2026-12-03", "46359", "5", "12:00"]]);
    const from1904 = '<workbook xmlns:r="r"><workbookPr date1904="1"/><sheets><sheet name="One" r:id="rId1"/></sheets></workbook>';
    expect((await rowsIn(book(cells, { "xl/styles.xml": styles, "xl/workbook.xml": from1904 })))[0]?.[1]).toBe("2030-12-04");
  });
  it("keeps the seconds of a time, and the hours of a length of time that is longer than a day", async () => {
    const styles = '<styleSheet><numFmts><numFmt numFmtId="170" formatCode="[h]:mm"/></numFmts><cellXfs><xf numFmtId="0"/><xf numFmtId="45"/><xf numFmtId="21"/><xf numFmtId="46"/><xf numFmtId="170"/><xf numFmtId="20"/></cellXfs></styleSheet>';
    const run = 1530 / 86_400, week = 26.25 / 24;
    const cells = `<row r="1"><c r="A1" s="1"><v>${run}</v></c><c r="B1" s="2"><v>${run}</v></c><c r="C1" s="3"><v>${week}</v></c><c r="D1" s="4"><v>${week}</v></c><c r="E1" s="5"><v>0.4375</v></c></row>`;
    expect(await rowsIn(book(cells, { "xl/styles.xml": styles }))).toEqual([["00:25:30", "00:25:30", "26:15:00", "26:15:00", "10:30"]]);
  });
  it("puts cells where they belong when some are missing, and takes every kind of text", async () => {
    const shared = '<sst><si><t>Rent &amp; more</t></si><si><r><t>two</t></r><r><t xml:space="preserve"> parts</t></r><rPh><t>no</t></rPh></si></sst>';
    const cells = '<row r="2"><c r="C2" t="s"><v>0</v></c><c r="E2" t="s"><v>1</v></c></row><row r="5"><c r="A5" t="inlineStr"><is><t>in &lt;b&gt;</t></is></c><c r="B5" t="b"><v>1</v></c><c r="C5" t="str"><f>A1&amp;"x"</f><v>sum</v></c><c r="D5" t="e"><v>#REF!</v></c><c r="E5"/></row>';
    expect(await rowsIn(book(cells, { "xl/sharedStrings.xml": shared }))).toEqual([["", "", "Rent & more", "", "two parts"], ["in <b>", "TRUE", "sum", "", ""]]);
  });
  it("passes over hidden sheets, and a link out of the file", async () => {
    const two = '<workbook xmlns:r="r"><sheets><sheet name="Secret" state="veryHidden" r:id="a"/><sheet name="Out" r:id="b"/><sheet name="Shown" r:id="c"/></sheets></workbook>';
    const rels = '<Relationships><Relationship Id="a" Target="worksheets/sheet2.xml"/><Relationship Id="b" Target="https://example.com/x.xml" TargetMode="External"/><Relationship Id="c" Target="/xl/worksheets/sheet1.xml"/></Relationships>';
    const b = await readWorkbook(book('<row><c t="str"><v>yes</v></c></row>', { "xl/workbook.xml": two, "xl/_rels/workbook.xml.rels": rels, "xl/worksheets/sheet2.xml": SHEET('<row><c t="str"><v>hidden</v></c></row>') }));
    expect(b).toEqual({ text: "yes\r\n", sheet: "Shown", others: 0 });
  });
});

describe("files that are something else, or trouble", () => {
  it("takes plain text as it is, and a web page that a bank called .xls", async () => {
    expect(await tableText(new TextEncoder().encode("a,b\r\n1,2\r\n"))).toBe("a,b\r\n1,2\r\n");
    const page = "<html><style>td{}</style><body><table><tr><th>Date</th><th>Amount</th></tr><tr><td> 03/12/2026&nbsp;</td><td align=right>1,200.50</td></tr></table><script>alert(1)</script>";
    expect(await rowsIn(new TextEncoder().encode(page))).toEqual([["Date", "Amount"], ["03/12/2026", "1,200.50"]]);
  });
  it("says what to do with an old Excel file, a PDF and a damaged one", async () => {
    await expect(tableText(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]))).rejects.toThrow("save it as .xlsx or CSV");
    await expect(tableText(new TextEncoder().encode("%PDF-1.7"))).rejects.toThrow("This is a PDF.");
    await expect(tableText(book("").slice(0, 200))).rejects.toThrow("damaged");
    await expect(tableText(book(""))).rejects.toThrow("This spreadsheet is empty.");
    await expect(tableText(zipFile([["a.txt", "x"]]))).rejects.toThrow();
  });
  it("refuses entities of its own, and more text than an import can hold", async () => {
    await expect(tableText(book("<row/>", { "xl/sharedStrings.xml": '<!DOCTYPE x [<!ENTITY a "aaaa">]><sst/>' }))).rejects.toThrow("damaged");
    const shared = `<sst><si><t>${"x".repeat(32_000)}</t></si></sst>`, cells = Array.from({ length: 400 }, () => '<row><c t="s"><v>0</v></c><c t="s"><v>0</v></c></row>').join("");
    await expect(tableText(book(cells, { "xl/sharedStrings.xml": shared }))).rejects.toThrow("more than Mini can bring in at once");
  });
  it("checks the size before it reads, and lets a workbook be larger than text", async () => {
    let read = false;
    const file = (name: string, size: number) => ({ name, size, arrayBuffer: async () => { read = true; return new TextEncoder().encode("a,b").buffer as ArrayBuffer; } });
    await expect(readTableText(file("a.csv", 2_000_000), 1_000_000)).rejects.toThrow("larger than 1 MB");
    expect(read).toBe(false);
    expect(await readTableText(file("a.xlsx", 2_000_000), 1_000_000)).toBe("a,b");
    await expect(readTableText(file("a.xlsx", 30_000_000), 1_000_000)).rejects.toThrow("larger than 20 MB");
  });
});
