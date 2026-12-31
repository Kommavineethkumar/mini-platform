// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { isOffice, officeText, OFFICE_LIMITS } from "../src/finder/inside";
import { kindOf } from "../src/kinds/kind";
import { clock, keepPlace, placeKey, placeOf, spoken } from "../src/kinds/media";
import { codeOf, isDateCode, writeCell } from "../src/kinds/numbers";
import { clean, LIMITS, openPack, PackError, parseXml, resolvePart } from "../src/kinds/pack";
import { countIn } from "../src/kinds/SheetView";
import { columnName, cutRows, openBook, sharedWords, sheetText } from "../src/kinds/sheet";
import { readDeck, slideText } from "../src/kinds/slides";
import { type Block, counted, readWord, runsText, wordText } from "../src/kinds/word";
import type { ReadRange } from "../src/kinds/pack";
import { book, deck, notes, numbering, office, rels, shape, styles, word } from "./office-files";

/** The one at `i`, which must be there. */
const nth = <T,>(all: readonly (T | null | undefined)[], i: number): T => { const one = all[i]; if (one === null || one === undefined) throw new Error(`nothing at ${i}`); return one; };
const from = (b: Uint8Array): ReadRange => async (at, n) => b.slice(at, at + n);
const pack = (parts: Record<string, string>) => { const b = office(parts); return openPack(b.length, from(b)); };
const problem = (run: Promise<unknown>) => run.then(() => "none", (e) => e instanceof PackError ? e.problem : String(e));
const doc = async (body: string, more?: Record<string, string>) => readWord(await pack(word(body, more)));
const p = (text: string, pr = "") => `<w:p>${pr ? `<w:pPr>${pr}</w:pPr>` : ""}<w:r><w:t>${text}</w:t></w:r></w:p>`;
const line = (b: Block): string => b.t === "table" ? `[${b.rows.map((r) => r.map((c) => c.blocks.map(line).join("/")).join("|")).join(" ; ")}]` : b.t === "box" ? `box(${b.blocks.map(line).join("/")})` : `${b.t}${b.t === "para" ? "" : b.level}${b.t !== "para" && b.mark ? ` ${b.mark}` : ""}: ${runsText(b.runs)}`;

describe("what a file is", () => {
  it("goes by the ending, whatever its letters", () => {
    expect(kindOf("Contracts/Lease 2026.DOCX")).toEqual({ family: "word", word: "Word document" });
    expect(kindOf("a.m4a")).toMatchObject({ family: "sound", word: "Sound (M4A)", types: ["audio/mp4", "audio/x-m4a"] });
    expect(kindOf("clip.mov")?.types?.[1]).toBe("video/mp4");
    for (const other of ["a.txt", "docx", "a.constructor", "a.docx.zip", ""]) expect(kindOf(other)).toBeUndefined();
  });
  it("says one plain sentence for the older ones and for macros", () => {
    expect(kindOf("a.doc")?.closed).toBe("This is an older kind of Word file. Open it in Word and save it as .docx to read it here.");
    expect(kindOf("a.xlsm")?.closed).toBe("This Excel file can run macros, so Files keeps it closed. Save a copy without macros as .xlsx to read it here.");
  });
});

describe("the parts of a file", () => {
  it("follows a link only to a part of the same file", () => {
    const has = (name: string) => ["word/a.xml", "x.xml"].includes(name);
    expect([resolvePart("word", "a.xml", has), resolvePart("word", "../x.xml", has), resolvePart("word", "/x.xml", has)]).toEqual(["word/a.xml", "x.xml", "x.xml"]);
    for (const bad of ["../../x.xml", "https://a.example/x.xml", "file:///etc/passwd", "..\\x.xml", "a//b", "gone.xml", ""]) expect(resolvePart("word", bad, has)).toBeUndefined();
  });
  it("refuses entities, macros, passwords, two parts of one name and what is no such file", async () => {
    expect(() => parseXml('<!DOCTYPE a [<!ENTITY b "c">]><a>&b;</a>')).toThrow(PackError);
    expect(await problem(pack({ ...word(p("x")), "[Content_Types].xml": '<Types><Override ContentType="application/vnd.ms-word.document.macroEnabled.main+xml"/></Types>' }))).toBe("macro");
    const locked = office(word(p("x")), { flags: 0x801 });
    expect(await problem(openPack(locked.length, from(locked)))).toBe("password");
    const text = new TextEncoder().encode("This is not a Word file at all. ".repeat(40));
    expect(await problem(openPack(text.length, from(text)))).toBe("damaged");
    const twice = office({ "aa.xml": "<a/>", "ab.xml": "<a/>" });
    for (let i = 0; i < twice.length - 6; i++) if (twice[i] === 97 && twice[i + 1] === 98 && twice[i + 2] === 46) twice[i + 1] = 97;
    expect(await problem(openPack(twice.length, from(twice)))).toBe("damaged");
  });
  it("tells a file with a password from an older one", async () => {
    const ole = new Uint8Array(4096);
    ole.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]); ole[30] = 9; ole[48] = 1;
    expect(await problem(openPack(ole.length, from(ole)))).toBe("damaged");
    [..."EncryptedPackage"].forEach((c, i) => { ole[1024 + i * 2] = c.charCodeAt(0); });
    expect(await problem(openPack(ole.length, from(ole)))).toBe("password");
  });
  it("stops at a cap on what it unpacks", async () => {
    const was = { ...LIMITS };
    LIMITS.part = 2000; LIMITS.all = 3000;
    try {
      expect(await problem(doc(p("x".repeat(5000))))).toBe("tooBig");
      const many = await pack({ "a.xml": `<a>${"x".repeat(1500)}</a>`, "b.xml": `<a>${"x".repeat(1600)}</a>` });
      await many.xml("a.xml");
      expect(await problem(many.xml("b.xml"))).toBe("tooBig");
    } finally { Object.assign(LIMITS, was); }
  });
  it("takes out letters nobody can see, and keeps the ones that join", () => {
    expect(clean("in\u202evoice\u200b\u0007 \u{e0041}ok \u{1f468}\u200d\u{1f469} نمی\u200cخواهم")).toBe("invoice ok \u{1f468}\u200d\u{1f469} نمی\u200cخواهم");
  });
});

describe("a Word document", () => {
  const STYLES = styles('<w:style w:styleId="Titel"><w:name w:val="Title"/></w:style><w:style w:styleId="berschrift1"><w:name w:val="heading 1"/><w:rPr><w:b/></w:rPr></w:style><w:style w:styleId="Clause"><w:name w:val="Clause"/><w:basedOn w:val="berschrift1"/></w:style><w:style w:styleId="Strong"><w:name w:val="Strong"/><w:rPr><w:b/></w:rPr></w:style><w:style w:styleId="Loop"><w:name w:val="x"/><w:basedOn w:val="Loop"/></w:style>');
  it("finds headings by what their style is, in any language, and through the style it is based on", async () => {
    const got = await doc(p("Lease", '<w:pStyle w:val="Titel"/>') + p("Scope", '<w:pStyle w:val="berschrift1"/>') + p("Rent", '<w:pStyle w:val="Clause"/>') + p("Words", '<w:pStyle w:val="Loop"/>') + p("Annex", '<w:outlineLvl w:val="1"/>'), STYLES);
    expect(got.blocks.map(line)).toEqual(["heading1: Lease", "heading1: Scope", "heading1: Rent", "para: Words", "heading2: Annex"]);
    expect(got.words).toBe(5);
  });
  it("keeps bold, italic and the like, joins what looks alike, and shows links without following them", async () => {
    const got = await doc('<w:p><w:r><w:t xml:space="preserve">Pay </w:t></w:r><w:r><w:rPr><w:rStyle w:val="Strong"/></w:rPr><w:t>€1,</w:t></w:r><w:r><w:rPr><w:b/></w:rPr><w:t>200</w:t></w:r><w:r><w:rPr><w:b w:val="0"/><w:i/></w:rPr><w:t xml:space="preserve"> monthly</w:t></w:r><w:hyperlink r:id="h"><w:r><w:t> here</w:t></w:r></w:hyperlink><w:hyperlink r:id="j"><w:r><w:t> there</w:t></w:r></w:hyperlink></w:p>', { ...STYLES, "word/_rels/document.xml.rels": rels(["h", "hyperlink", "https://studio.example/pay", true], ["j", "hyperlink", "javascript:alert(1)", true]) });
    expect(got.blocks[0]).toEqual({ t: "para", runs: [{ text: "Pay " }, { b: true, text: "€1,200" }, { i: true, text: " monthly" }, { to: "https://studio.example/pay", text: " here" }, { text: " there" }] });
  });
  it("numbers clauses as Word does", async () => {
    const lvl = (i: number, fmt: string, text: string, more = "") => `<w:lvl w:ilvl="${i}"><w:start w:val="1"/><w:numFmt w:val="${fmt}"/><w:lvlText w:val="${text}"/>${more}</w:lvl>`;
    const num = (id: number, level: number) => `<w:numPr><w:ilvl w:val="${level}"/><w:numId w:val="${id}"/></w:numPr>`;
    const more = { ...numbering(`<w:abstractNum w:abstractNumId="0">${lvl(0, "decimal", "%1.")}${lvl(1, "decimal", "%1.%2")}${lvl(2, "lowerLetter", "(%3)")}</w:abstractNum><w:abstractNum w:abstractNumId="1">${lvl(0, "bullet", "\uf0b7")}</w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num><w:num w:numId="2"><w:abstractNumId w:val="1"/></w:num><w:num w:numId="3"><w:abstractNumId w:val="0"/><w:lvlOverride w:ilvl="0"><w:startOverride w:val="1"/></w:lvlOverride></w:num>`) };
    const got = await doc([p("Term", num(1, 0)), p("Starts", num(1, 1)), p("Rent", num(1, 1)), p("due", num(1, 2)), p("late", num(1, 2)), p("Ends", num(1, 1)), p("Repairs", num(1, 0)), p("Small", num(1, 1)), p("Boiler", num(2, 0)), p("Again", num(3, 0)), p("None", num(9, 0))].join(""), more);
    expect(got.blocks.map(line)).toEqual(["item0 1.: Term", "item1 1.1: Starts", "item1 1.2: Rent", "item2 (a): due", "item2 (b): late", "item1 1.3: Ends", "item0 2.: Repairs", "item1 2.1: Small", "item0: Boiler", "item0 1.: Again", "para: None"]);
    expect(wordText(got)).toContain("1. Term\n  1.1 Starts\n  1.2 Rent\n    (a) due");
    expect([counted(28, "lowerLetter"), counted(1999, "upperRoman"), counted(3, "decimalZero")]).toEqual(["bb", "MCMXCIX", "03"]);
  });
  it("reads tables with cells that span, boxes, notes at the foot, and names a picture", async () => {
    const tc = (text: string, pr = "") => `<w:tc><w:tcPr>${pr}</w:tcPr>${text ? p(text) : "<w:p/>"}</w:tc>`;
    const got = await doc(`<w:tbl><w:tr><w:trPr><w:tblHeader/></w:trPr>${tc("Room", '<w:vMerge w:val="restart"/>')}${tc("Cost", '<w:gridSpan w:val="2"/>')}</w:tr><w:tr>${tc("", "<w:vMerge/>")}${tc("40")}${tc("50")}</w:tr></w:tbl>
      <w:p><w:r><w:t>See</w:t></w:r><w:r><w:footnoteReference w:id="2"/></w:r><w:r><w:drawing><w:docPr descr="Floor plan"/></w:drawing></w:r></w:p>
      <w:p><w:r><w:AlternateContent><w:Choice><w:drawing><w:txbxContent>${p("Boxed")}</w:txbxContent></w:drawing></w:Choice><w:Fallback><w:pict><w:txbxContent>${p("Boxed")}</w:txbxContent></w:pict></w:Fallback></w:AlternateContent></w:r></w:p>`, notes('<w:footnote w:id="2"><w:p><w:r><w:footnoteRef/><w:t>In euros.</w:t></w:r></w:p></w:footnote>'));
    expect(got.blocks[0]).toMatchObject({ t: "table", rows: [[{ head: true, down: 2 }, { head: true, across: 2 }], [{}, {}]] });
    expect(got.blocks.slice(1).map(line)).toEqual(["para: See1[Picture: Floor plan]", "box(para: Boxed)"]);
    expect(got.notes.map((n) => [n.mark, n.blocks.map(line)])).toEqual([["1", ["para: In euros."]]]);
  });
  it("takes the first row of a table for headings only where its style does", async () => {
    const table = (style: string, look: string) => `<w:tbl><w:tblPr><w:tblStyle w:val="${style}"/><w:tblLook ${look}/></w:tblPr><w:tr><w:tc>${p("Room")}</w:tc></w:tr><w:tr><w:tc>${p("Store")}</w:tc></w:tr></w:tbl>`;
    const got = await doc(table("Fancy", 'w:val="04A0"') + table("Fancy", 'w:firstRow="0"') + table("Plain", 'w:firstRow="1"'), styles('<w:style w:type="table" w:styleId="Fancy"><w:name w:val="Fancy"/><w:tblStylePr w:type="firstRow"/></w:style><w:style w:type="table" w:styleId="Plain"><w:name w:val="Table Grid"/></w:style>'));
    expect(got.blocks.map((b) => b.t === "table" && b.rows.map((row) => !!row[0]?.head))).toEqual([[true, false], [false, false], [false, false]]);
  });
  it("leaves removed and hidden words out, and says that they are there", async () => {
    const got = await doc('<w:p><w:r><w:t>Rent </w:t></w:r><w:del><w:r><w:delText>900</w:delText></w:r></w:del><w:ins><w:r><w:t>950</w:t></w:r></w:ins><w:r><w:rPr><w:vanish/></w:rPr><w:t>secret</w:t></w:r></w:p>');
    expect(got.blocks.map(line)).toEqual(["para: Rent 950"]);
    expect([got.changes, got.hidden]).toEqual([true, true]);
  });
  it("shows the words even when the parts beside them are damaged, and an empty document has none", async () => {
    expect((await doc(p("Still here"), { "word/styles.xml": "<w:styles", "word/numbering.xml": "no" })).blocks.map(line)).toEqual(["para: Still here"]);
    expect((await doc("<w:p/>")).blocks).toEqual([]);
    expect(await problem(readWord(await pack({ "a.xml": "<a/>" })))).toBe("damaged");
  });
});

describe("how Excel writes a number", () => {
  it.each([
    [1234.5, "#,##0.00", "1,234.50"], [-1234.5, "#,##0.00", "-1,234.50"], [0.256, "0.0%", "25.6%"], [0.5, "0%", "50%"], [1234.5, '"$"#,##0.00_);[Red]("$"#,##0.00)', "$1,234.50"], [-3, '"$"#,##0.00_);[Red]("$"#,##0.00)', "($3.00)"],
    [1234.5, "[$€-407] #,##0", "€ 1,235"], [1200000, '0.0,,"M"', "1.2M"], [7, "000", "007"], [0.1 + 0.2, "General", "0.3"], [1e21, "General", "1E+21"], [12345678, "0.00E+00", "1.23E+07"], [0, '0;-0;"none"', "none"], [1.005, "0.00", "1.01"],
    [5551234567, "(000) 000-0000", "(555) 123-4567"], [3.5, '0.##" kg"', "3.5 kg"], [3, "0.##", "3"], [0.75, "# ?/?", "0.75"], [150, '[>100]"high";"low"', "high"], [50, '[>100]"high";"low"', "low"], [-0.001, "0.00", "0.00"],
  ])("%s as %s is %s", (n, code, out) => { expect(writeCell(n, code)).toBe(out); });
  it.each([
    [46097, "yyyy-mm-dd", "2026-03-16"], [46097, "d mmmm yyyy", "16 March 2026"], [46097.75, "dd/mm/yy h:mm AM/PM", "16/03/26 6:00 PM"], [46097, "ddd d-mmm", "Mon 16-Mar"], [0.5, "h:mm", "12:00"], [1.25, "[h]:mm", "30:00"], [0.0423611111, "mm:ss", "01:00"], [60, "yyyy-mm-dd", "1900-02-28"], [1, "yyyy-mm-dd", "1900-01-01"],
  ])("%s as the date %s is %s", (n, code, out) => { expect(isDateCode(code)).toBe(true); expect(writeCell(n, code)).toBe(out); });
  it("knows the workbooks that count from 1904, the built-in formats, and a date from a word in quotes", () => {
    expect(writeCell(44635, "yyyy-mm-dd", true)).toBe("2026-03-16");
    expect(codeOf(4, new Map())).toBe("#,##0.00");
    expect(isDateCode('0 "days"')).toBe(false);
    expect(isDateCode(codeOf(14, new Map()))).toBe(true);
    expect(writeCell(46097, "date")).toMatch(/2026/);
  });
});

describe("an Excel workbook", () => {
  const STYLES = '<numFmts><numFmt numFmtId="164" formatCode="yyyy\\-mm\\-dd"/></numFmts><fonts><font/><font><b/></font></fonts><cellXfs><xf numFmtId="0" fontId="0"/><xf numFmtId="164" fontId="0"/><xf numFmtId="4" fontId="1"/></cellXfs>';
  it("shows cells where they stand: words, dates, sums, yes and no, and a formula with no answer", async () => {
    const got = await openBook(await pack(book([{ name: "Budget", rows: '<row r="1"><c r="A1" t="s"><v>1</v></c><c r="C1" t="inlineStr"><is><t>Cost</t></is></c></row><row r="4"><c r="A4" s="1"><v>46097</v></c><c r="B4" t="b"><v>1</v></c><c r="C4" s="2"><f>SUM(C1:C3)</f><v>1234.5</v></c><c r="D4"><f>A4+1</f><v></v></c></row><row r="9"><c r="A9" s="1"/></row>' }], { shared: ["<si><t>no</t></si>", '<si><r><t>What </t></r><r><t>for</t></r><rPh><t>x</t></rPh></si>'], styles: STYLES })));
    const sheet = await got.read(nth(got.sheets, 0));
    expect(sheet.rows.map((r) => r.n)).toEqual([1, 4]);
    expect(nth(sheet.rows, 0).cells[0]).toEqual({ text: "What for" });
    expect(nth(sheet.rows, 1).cells).toEqual([{ text: "2026-03-16", right: true }, { text: "TRUE" }, { text: "1,234.50", right: true, bold: true }, { text: "=A4+1", formula: true }]);
    expect([sheet.columns, sheet.formulas]).toEqual([4, true]);
    expect(sheetText(sheet)).toBe("What for\t\tCost\n2026-03-16\tTRUE\t1,234.50\t=A4+1");
    // Words that only look like a formula are copied as words; what the sheet shows as a formula stays one.
    const said = { ...sheet, columns: 3, rows: [{ n: 1, cells: [{ text: '=HYPERLINK("https://pay.example")' }, { text: "-4" }, { text: "=A4+1", formula: true as const }] }] };
    expect(sheetText(said, true)).toBe(`"'=HYPERLINK(""https://pay.example"")"\t-4\t=A4+1`);
  });
  it("reads 500 rows of a long sheet, counts the rest, and asks only for the words it shows", async () => {
    const rows = Array.from({ length: 1740 }, (_, i) => `<row r="${i + 1}"><c r="A${i + 1}" t="s"><v>${i}</v></c></row>`).join("");
    const got = await openBook(await pack(book([{ name: "Visits", rows: `${rows}<row r="1800" ht="3"/>` }], { shared: Array.from({ length: 1740 }, (_, i) => `<si><t>n${i}</t></si>`) })));
    const sheet = await got.read(nth(got.sheets, 0));
    expect([sheet.rows.length, sheet.moreRows, nth(sheet.rows, 499).cells[0]?.text]).toEqual([500, 1240, "n499"]);
    expect(sharedWords("<sst><si><t>a</t></si><si/><si><t>c</t></si></sst>", new Set([1, 2]))).toEqual(new Map([[1, ""], [2, "c"]]));
    expect(cutRows("<x:worksheet xmlns:x='u'><x:sheetData><x:row><x:c/></x:row><x:row><x:c/></x:row></x:sheetData></x:worksheet>", 1)).toMatchObject({ more: 1, xml: "<x:worksheet xmlns:x='u'><x:sheetData><x:row><x:c/></x:row></x:sheetData></x:worksheet>" });
    expect(cutRows("<worksheet><sheetData/></worksheet>", 5).more).toBe(0);
  });
  it("a sheet that ends in 200,000 rows with nothing but a height, or in marks that never close, is read at once", async () => {
    const filled = '<row r="1"><c r="A1"><v>1</v></c></row>', empty = '<row r="9" spans="1:9" ht="15" customHeight="1"/>';
    const began = performance.now();
    expect(cutRows(`<worksheet><sheetData>${filled.repeat(500)}${empty.repeat(200_000)}${filled}</sheetData></worksheet>`, 500).more).toBe(1);
    const open = book([{ name: "a", before: "<col ".repeat(50_000), rows: filled, after: "<mergeCell ".repeat(50_000) }]);
    await openBook(await pack(open)).then((got) => got.read(nth(got.sheets, 0)));
    expect(performance.now() - began).toBeLessThan(3000);
  });
  it("a sheet that could not be read is read again when asked, and shows its dates as dates", async () => {
    const b = office(book([{ name: "Plan", rows: '<row r="1"><c r="A1" s="1"><v>46097</v></c></row>' }], { styles: STYLES }));
    let down = false;
    const got = await openBook(await openPack(b.length, async (at, n) => { if (down) throw new Error("the disk is busy"); return b.slice(at, at + n); }));
    down = true;
    await expect(got.read(nth(got.sheets, 0))).rejects.toThrow("the disk is busy");
    down = false;
    expect(nth((await got.read(nth(got.sheets, 0))).rows, 0).cells[0]?.text).toBe("2026-03-16");
  });
  it("names hidden sheets, rows and columns, merges cells, and knows a sheet that is a chart", async () => {
    const parts = book([{ name: "Plan", before: '<cols><col min="2" max="2" hidden="1"/></cols>', rows: '<row r="1"><c r="A1"><v>1</v></c></row><row r="2" hidden="1"><c r="A2"><v>2</v></c><c r="B2"><v>3</v></c><c r="C2"><v>4</v></c></row>', after: '<mergeCells><mergeCell ref="A1:C1"/><mergeCell ref="A2:B2"/><mergeCell ref="XFD1:XFD9"/></mergeCells>' }, { name: "Rates", state: "veryHidden", rows: "" }, { name: "Graph", rows: "" }]);
    parts["xl/_rels/workbook.xml.rels"] = rels(["r1", "worksheet", "worksheets/sheet1.xml"], ["r2", "worksheet", "worksheets/sheet2.xml"], ["r3", "chartsheet", "worksheets/sheet3.xml"]);
    const got = await openBook(await pack(parts)), sheet = await got.read(nth(got.sheets, 0));
    expect(got.sheets.map((s) => [s.name, s.hidden, !!s.part])).toEqual([["Plan", false, true], ["Rates", true, true], ["Graph", false, false]]);
    expect([sheet.hiddenRows, [...sheet.hiddenColumns]]).toEqual([1, [1]]);
    expect(nth(sheet.rows, 0).cells).toEqual([{ text: "1", right: true, across: 3 }, null, null]);
    expect(nth(sheet.rows, 1).cells.map((c) => c?.text)).toEqual(["2", "3", "4"]); // never hides a value under a merge
    expect((await got.read(nth(got.sheets, 1))).columns).toBe(0);
  });
  it("a search leaves out sheets that are too much to unpack for it, and says how many, so that they can still be opened", async () => {
    const cell = (w: string) => `<row r="1"><c r="A1" t="inlineStr"><is><t>${w}</t></is></c></row>`;
    const got = await openBook(await pack(book([{ name: "a", rows: cell("tea") }, { name: "b", rows: cell(`tea ${"x".repeat(9000)}`) }, { name: "c", rows: cell("tea and tea") }])));
    expect(await countIn(got, got.sheets, 0, "tea", () => true, 5000)).toEqual({ each: [1, 0, 2], unread: 1, cut: false });
    expect(nth((await got.read(nth(got.sheets, 1))).rows, 0).cells[0]?.text).toContain("tea x");
    expect(await countIn(got, got.sheets, 0, "tea", () => true, 5000)).toMatchObject({ each: [1, 1, 2], unread: 0 });
    expect(await countIn(got, got.sheets, 0, "tea", () => false)).toBeUndefined();
  });
  it("counts columns the way Excel does", () => { expect([0, 25, 26, 701, 702].map(columnName)).toEqual(["A", "Z", "AA", "ZZ", "AAA"]); });
});

describe("PowerPoint slides", () => {
  it("gives each slide its title, lines, table and notes, and names a hidden one", async () => {
    const table = "<p:graphicFrame><a:graphic><a:graphicData><a:tbl><a:tr><a:tc><a:txBody><a:p><a:r><a:t>Day</a:t></a:r></a:p></a:txBody></a:tc><a:tc><a:txBody><a:p/></a:txBody></a:tc></a:tr></a:tbl></a:graphicData></a:graphic></p:graphicFrame>";
    const got = await readDeck(await pack(deck([{ shapes: `${shape("", ["Meet at ten", ">Bring boots"])}${shape("ctrTitle", ["Spring", "trip"])}${shape("sldNum", ["1"])}${shape(undefined, ["gone"], true)}<p:pic/>${table}`, notes: ["Say hello"] }, { shapes: "", hidden: true }])));
    expect(got.slides[0]).toEqual({ n: 1, title: "Spring trip", parts: [{ t: "lines", lines: [{ text: "Meet at ten", level: 0 }, { text: "Bring boots", level: 1 }] }, { t: "table", rows: [["Day", ""]], head: false }], notes: ["Say hello"], hidden: false, pictures: 1 });
    expect(got.slides[1]).toMatchObject({ n: 2, hidden: true, title: "", parts: [] });
    expect(slideText(nth(got.slides, 0))).toBe("Slide 1: Spring trip\nMeet at ten\n  Bring boots\nDay\t\nNotes: Say hello");
  });
  it("a slide that is damaged does not take the others with it", async () => {
    const parts = deck([{ shapes: shape("title", ["One"]) }, { shapes: shape("title", ["Two"]) }]);
    parts["ppt/slides/slide1.xml"] = '<!DOCTYPE a [<!ENTITY b SYSTEM "file:///etc/passwd">]><p:sld/>';
    const got = await readDeck(await pack(parts));
    expect(got.slides.map((s) => [s.n, s.title, !!s.damaged])).toEqual([[1, "", true], [2, "Two", false]]);
  });
});

describe("the words of an Office file, for Find a file", () => {
  const say = (path: string, parts: Record<string, string>, limits = OFFICE_LIMITS) => { const b = office(parts); return officeText(path, b.length, from(b), limits); };
  const rows = (n: number, word: string) => Array.from({ length: n }, (_, i) => `<row r="${i + 1}"><c r="A${i + 1}" t="inlineStr"><is><t>${word} ${i}</t></is></c></row>`).join("");
  it("takes the words of a document, of every sheet with its name, and of the slides with their notes", async () => {
    expect(await say("a.docx", word(p("The rent") + p("is due")))).toEqual({ text: "The rent\n\nis due" });
    expect(await say("a.xlsx", book([{ name: "Costs", rows: rows(1, "Paint") }, { name: "Old", state: "hidden", rows: rows(1, "Tiles") }]))).toEqual({ text: "Costs\nPaint 0\nOld\nTiles 0\n" });
    expect((await say("a.pptx", deck([{ shapes: shape("title", ["Trip"]), notes: ["Say hello"] }]))).text).toContain("Notes: Say hello");
  });
  it("is held to its limits, and says when it read only a part", async () => {
    expect((await say("a.xlsx", book([{ name: "Long", rows: rows(700, "n") }]))).partly).toBe(true);
    const some = await say("a.xlsx", book([{ name: "Small", rows: rows(1, "Paint") }, { name: "Huge", rows: rows(400, "x") }, { name: "Last", rows: rows(1, "Tiles") }]), { ...OFFICE_LIMITS, part: 5000 });
    expect(some).toEqual({ text: "Small\nPaint 0\nHuge\nLast\nTiles 0\n", partly: true });
    expect(await say("a.docx", word(p("word ".repeat(100))), { ...OFFICE_LIMITS, letters: 9 })).toEqual({ text: "word word", partly: true });
    await expect(say("a.docx", word(p("x".repeat(9000))), { ...OFFICE_LIMITS, part: 5000 })).rejects.toThrow("too big");
    expect(["a.docx", "b.PPTX", "a.doc", "a.xlsm", "a.mp3", "a.txt"].map(isOffice)).toEqual([true, true, false, false, false, false]);
  });
});

describe("sound", () => {
  it("writes a length and says it aloud", () => {
    expect([clock(7), clock(760), clock(3725), clock(Number.POSITIVE_INFINITY)]).toEqual(["0:07", "12:40", "1:02:05", ""]);
    expect([spoken(125), spoken(3600), spoken(0)]).toEqual(["2 minutes 5 seconds", "1 hour", "0 seconds"]);
  });
  it("keeps the place in a long recording, and not at its ends, in a short one, or for another file of that name", () => {
    const key = placeKey("w", "call.mp3", 9000);
    keepPlace(key, 700, 1800);
    expect(placeOf(key)).toBe(700);
    expect(placeOf(placeKey("w", "call.mp3", 9001))).toBeUndefined();
    keepPlace(key, 1795, 1800);
    expect(placeOf(key)).toBeUndefined();
    keepPlace(key, 30, 60);
    expect(placeOf(key)).toBeUndefined();
  });
});
