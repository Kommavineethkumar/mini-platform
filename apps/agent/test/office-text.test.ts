// @vitest-environment happy-dom
// Reading the words out of Word, Excel and PowerPoint files (office-text). The zips are built here, small, with node:zlib.
import { deflateRawSync } from "node:zlib";
import { afterEach, describe, expect, it, vi } from "vitest";
import { OFFICE_ERRORS, isOfficeName, readOfficeFile, resolvePart } from "../src/ui/officeText";

const te = new TextEncoder();
const MB = 1024 * 1024;

type ZipOpts = { encrypted?: boolean; zip64?: boolean; disks?: boolean; lie?: boolean; stored?: boolean };

/** A small zip writer: local headers, a central directory and the end record. The reader does not check checksums, so they stay 0. */
function zip(files: Record<string, string | Uint8Array>, o: ZipOpts = {}): Uint8Array {
  const parts: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  const u16 = (v: DataView, at: number, n: number) => v.setUint16(at, n, true);
  const u32 = (v: DataView, at: number, n: number) => v.setUint32(at, n >>> 0, true);
  for (const [path, body] of Object.entries(files)) {
    const name = te.encode(path);
    const raw = typeof body === "string" ? te.encode(body) : body;
    const data: Uint8Array = o.stored ? raw : deflateRawSync(raw);
    const flags = 0x0800 | (o.encrypted ? 1 : 0);
    const method = o.stored ? 0 : 8;
    const usize = o.lie ? 1 : raw.length;
    const local = new Uint8Array(30 + name.length);
    const lv = new DataView(local.buffer);
    u32(lv, 0, 0x04034b50); u16(lv, 4, 20); u16(lv, 6, flags); u16(lv, 8, method); u32(lv, 18, data.length); u32(lv, 22, usize); u16(lv, 26, name.length);
    local.set(name, 30);
    const cen = new Uint8Array(46 + name.length);
    const cv = new DataView(cen.buffer);
    u32(cv, 0, 0x02014b50); u16(cv, 4, 20); u16(cv, 6, 20); u16(cv, 8, flags); u16(cv, 10, method);
    u32(cv, 20, o.zip64 ? 0xffffffff : data.length); u32(cv, 24, usize); u16(cv, 28, name.length); u32(cv, 42, offset);
    cen.set(name, 46);
    parts.push(local, data);
    central.push(cen);
    offset += local.length + data.length;
  }
  const size = central.reduce((n, c) => n + c.length, 0);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  u32(ev, 0, 0x06054b50); u16(ev, 4, o.disks ? 1 : 0); u16(ev, 8, central.length); u16(ev, 10, central.length); u32(ev, 12, size); u32(ev, 16, offset);
  const all = [...parts, ...central, end];
  const out = new Uint8Array(all.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of all) { out.set(p, at); at += p.length; }
  return out;
}

const file = (bytes: Uint8Array, name?: string) => (name ? new File([bytes as unknown as BlobPart], name) : new Blob([bytes as unknown as BlobPart]));
const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const CT = `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/></Types>`;
const REL_NS = "http://schemas.openxmlformats.org/package/2006/relationships";
const OD = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const rels = (items: { id: string; type: string; target: string; external?: boolean }[]) =>
  `${XML}<Relationships xmlns="${REL_NS}">${items.map((r) => `<Relationship Id="${r.id}" Type="${OD}/${r.type}" Target="${r.target}"${r.external ? ' TargetMode="External"' : ""}/>`).join("")}</Relationships>`;

// ---- Word
const WNS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" xmlns:wps="http://schemas.microsoft.com/office/word/2010/wordprocessingShape"';
const para = (t: string, style?: string) => `<w:p>${style ? `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>` : ""}<w:r><w:t>${t}</w:t></w:r></w:p>`;
const docXml = (body: string) => `${XML}<w:document ${WNS}><w:body>${body}</w:body></w:document>`;
const docx = (body: string, extra: Record<string, string | Uint8Array> = {}, o: ZipOpts = {}) =>
  zip({ "[Content_Types].xml": CT, "word/document.xml": docXml(body), ...extra }, o);

// ---- Excel
const SNS = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
const col = (i: number) => { let s = ""; for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s; return s; };
const cell = (ref: string, v: string, t?: string) => `<c r="${ref}"${t ? ` t="${t}"` : ""}><v>${v}</v></c>`;
const inline = (ref: string, v: string) => `<c r="${ref}" t="inlineStr"><is><t>${v}</t></is></c>`;
const row = (n: number, ...cells: string[]) => `<row r="${n}">${cells.join("")}</row>`;
type Sheet = { name: string; rows: string; part?: number; state?: string };
const sheetXml = (rows: string) => `${XML}<worksheet ${SNS}><sheetData>${rows}</sheetData></worksheet>`;
function xlsx(sheets: Sheet[], shared: string[] = [], o: { abs?: boolean; noRels?: boolean } = {}, extra: Record<string, string | Uint8Array> = {}) {
  const files: Record<string, string | Uint8Array> = { "[Content_Types].xml": CT };
  files["xl/workbook.xml"] = `${XML}<workbook ${SNS}><sheets>${sheets.map((s, i) => `<sheet name="${s.name}" sheetId="${i + 1}"${s.state ? ` state="${s.state}"` : ""} r:id="rId${i + 1}"/>`).join("")}</sheets></workbook>`;
  if (!o.noRels) files["xl/_rels/workbook.xml.rels"] = rels(sheets.map((s, i) => ({ id: `rId${i + 1}`, type: "worksheet", target: `${o.abs ? "/xl/" : ""}worksheets/sheet${s.part ?? i + 1}.xml` })));
  if (shared.length) files["xl/sharedStrings.xml"] = `${XML}<sst ${SNS}>${shared.map((s) => `<si><t>${s}</t></si>`).join("")}</sst>`;
  sheets.forEach((s, i) => { files[`xl/worksheets/sheet${s.part ?? i + 1}.xml`] = sheetXml(s.rows); });
  return zip({ ...files, ...extra });
}

// ---- PowerPoint
const PNS = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
const shape = (paras: string, ph?: string, hidden?: boolean) => `<p:sp><p:nvSpPr><p:cNvPr id="2" name="Shape"${hidden ? ' hidden="1"' : ""}/><p:cNvSpPr/><p:nvPr>${ph ? `<p:ph type="${ph}"/>` : ""}</p:nvPr></p:nvSpPr><p:txBody>${paras}</p:txBody></p:sp>`;
const apara = (t: string) => `<a:p><a:r><a:t>${t}</a:t></a:r></a:p>`;
const slideXml = (lines: string[], show?: string, spTree?: string) => `${XML}<p:sld ${PNS}${show ? ` show="${show}"` : ""}><p:cSld><p:spTree>${spTree ?? shape(lines.map(apara).join(""))}</p:spTree></p:cSld></p:sld>`;
type Slide = { n: number; lines: string[]; show?: string; notes?: string; spTree?: string };
function pptx(slides: Slide[], o: { order?: number[]; target?: (n: number) => string; notesTarget?: (n: number) => string; noList?: boolean; external?: number[] } = {}) {
  const files: Record<string, string | Uint8Array> = { "[Content_Types].xml": CT };
  const order = o.order ?? slides.map((s) => s.n);
  const target = o.target ?? ((n: number) => `slides/slide${n}.xml`);
  // r:id goes first: happy-dom drops a prefixed attribute that has a plain `id` next to it (real files have both, and browsers keep both).
  files["ppt/presentation.xml"] = `${XML}<p:presentation ${PNS}>${o.noList ? "" : `<p:sldIdLst>${order.map((n) => `<p:sldId r:id="rId${n}" id="${255 + n}"/>`).join("")}</p:sldIdLst>`}</p:presentation>`;
  files["ppt/_rels/presentation.xml.rels"] = rels(order.map((n) => ({ id: `rId${n}`, type: "slide", target: target(n), external: o.external?.includes(n) })));
  for (const s of slides) {
    files[`ppt/slides/slide${s.n}.xml`] = slideXml(s.lines, s.show, s.spTree);
    if (s.notes !== undefined) {
      files[`ppt/slides/_rels/slide${s.n}.xml.rels`] = rels([
        { id: "rId1", type: "slideLayout", target: "../slideLayouts/slideLayout1.xml" },
        { id: "rId2", type: "notesSlide", target: (o.notesTarget ?? ((n) => `../notesSlides/notesSlide${n}.xml`))(s.n) },
      ]);
      files[`ppt/notesSlides/notesSlide${s.n}.xml`] =
        `${XML}<p:notes ${PNS}><p:cSld><p:spTree>${shape("", "sldImg")}${shape(apara(s.notes), "body")}${shape(`<a:p><a:fld type="slidenum"><a:t>‹#›</a:t></a:fld></a:p>`, "sldNum")}</p:spTree></p:cSld></p:notes>`;
    }
  }
  return zip(files);
}

afterEach(() => vi.unstubAllGlobals());

describe("word", () => {
  it("paragraphs come out one per line, in order", async () => {
    const r = await readOfficeFile(file(docx(para("First") + para("Second") + para("Third")), "notes.docx"));
    expect(r.kind).toBe("word");
    expect(r.text).toBe("First\nSecond\nThird");
    expect(r.cutFrom).toBeUndefined();
  });

  it("a Heading 1 paragraph gets '# ' and a normal paragraph does not", async () => {
    const r = await readOfficeFile(file(docx(para("Report", "Heading1") + para("Plain") + para("Big", "Title")), "a.docx"));
    expect(r.text).toBe("# Report\nPlain\n# Big");
  });

  it("a 2x2 table gives two lines with cells joined by a tab", async () => {
    const tc = (t: string) => `<w:tc>${para(t)}</w:tc>`;
    const body = `<w:tbl><w:tr>${tc("A1")}${tc("B1")}</w:tr><w:tr>${tc("A2")}<w:tc>${para("B2")}${para("more")}</w:tc></w:tr></w:tbl>`;
    const r = await readOfficeFile(file(docx(body), "t.docx"));
    expect(r.text).toBe("A1\tB1\nA2\tB2 more");
  });

  it("deleted text (w:del) and the Fallback copy of a text box are not repeated", async () => {
    const box = (t: string) => `<w:txbxContent><w:p><w:r><w:t>${t}</w:t></w:r></w:p></w:txbxContent>`;
    const body =
      `<w:p><w:r><w:t>Kept</w:t></w:r><w:del><w:r><w:t>Removed</w:t></w:r></w:del><w:del><w:r><w:delText>Gone</w:delText></w:r></w:del></w:p>` +
      `<w:p><w:r><mc:AlternateContent><mc:Choice Requires="wps"><w:drawing><wps:txbx>${box("Box")}</wps:txbx></w:drawing></mc:Choice><mc:Fallback><w:pict>${box("Box")}</w:pict></mc:Fallback></mc:AlternateContent></w:r></w:p>`;
    const r = await readOfficeFile(file(docx(body), "a.docx"));
    expect(r.text).toBe("Kept\nBox");
  });

  it("a paragraph with a tab and a line break keeps them as a tab and a space", async () => {
    const body = `<w:p><w:pPr><w:tabs><w:tab w:val="left" w:pos="720"/></w:tabs></w:pPr><w:r><w:t>a</w:t><w:tab/><w:t>b</w:t><w:br/><w:t>c</w:t></w:r></w:p>`;
    expect((await readOfficeFile(file(docx(body), "a.docx"))).text).toBe("a\tb c");
  });

  it("a run with w:rPr/w:vanish is left out, while w:vanish w:val=\"0\" is kept", async () => {
    const run = (v: string, t: string) => `<w:r><w:rPr>${v}</w:rPr><w:t>${t}</w:t></w:r>`;
    const body = `<w:p><w:r><w:t>seen </w:t></w:r>${run("<w:vanish/>", "secret")}${run('<w:vanish w:val="0"/>', "shown")}${run('<w:vanish w:val="true"/>', "hidden2")}</w:p>`;
    expect((await readOfficeFile(file(docx(body), "a.docx"))).text).toBe("seen shown");
  });
});

describe("sheet", () => {
  it("shared strings, an inline string, a number, TRUE/FALSE and an empty column line up under '## Sheet name'", async () => {
    const rows =
      row(1, cell("A1", "0", "s"), cell("B1", "1", "s"), cell("D1", "2", "s")) +
      row(2, inline("A2", "Bolt"), cell("B2", "3.5"), cell("C2", "1", "b"), cell("D2", "0", "b")) +
      row(3, cell("A3", "abc", "str"), cell("B3", "#DIV/0!", "e"));
    const r = await readOfficeFile(file(xlsx([{ name: "Data", rows }], ["Name", "Qty", "Label"]), "a.xlsx"));
    expect(r.kind).toBe("sheet");
    expect(r.text).toBe("## Data\nName\tQty\t\tLabel\nBolt\t3.5\tTRUE\tFALSE\nabc\t#DIV/0!");
  });

  it("names come from workbook.xml and rels, so sheet2.xml named 'Totals' is listed under 'Totals' even when it comes first", async () => {
    const r = await readOfficeFile(file(xlsx([{ name: "Totals", part: 2, rows: row(1, inline("A1", "T")) }, { name: "Data", part: 1, rows: row(1, inline("A1", "D")) }]), "a.xlsx"));
    expect(r.text).toBe("## Totals\nT\n## Data\nD");
  });

  it("a hidden and a veryHidden sheet are not in the output, and the visible sheets still are", async () => {
    const mk = (name: string, v: string, state?: string): Sheet => ({ name, state, rows: row(1, inline("A1", v)) });
    const r = await readOfficeFile(file(xlsx([mk("Open", "one"), mk("Salaries", "pay", "hidden"), mk("Deep", "deeper", "veryHidden"), mk("Last", "four", "visible")]), "a.xlsx"));
    expect(r.text).toBe("## Open\none\n## Last\nfour");
  });

  it("250 rows give 200 lines and then '50 more rows'; a row with 40 cells keeps 30 columns", async () => {
    const rows = Array.from({ length: 250 }, (_, i) => row(i + 1, cell(`A${i + 1}`, String(i + 1)))).join("");
    const lines = (await readOfficeFile(file(xlsx([{ name: "Long", rows }]), "a.xlsx"))).text.split("\n");
    expect(lines).toHaveLength(202);
    expect(lines[1]).toBe("1");
    expect(lines[200]).toBe("200");
    expect(lines[201]).toBe("50 more rows");
    const wide = row(1, ...Array.from({ length: 40 }, (_, i) => cell(`${col(i)}1`, String(i))));
    const cols = (await readOfficeFile(file(xlsx([{ name: "Wide", rows: wide }]), "a.xlsx"))).text.split("\n")[1]?.split("\t") ?? [];
    expect(cols).toHaveLength(30);
    expect(cols[29]).toBe("29");
  });

  it("a line break inside a cell stays in its row", async () => {
    const r = await readOfficeFile(file(xlsx([{ name: "S", rows: row(1, inline("A1", "two\nlines"), inline("B1", "next")) }]), "a.xlsx"));
    expect(r.text).toBe("## S\ntwo lines\tnext");
  });
});

describe("slides", () => {
  it("with files slide1, slide2, slide10 and no slide list the output is Slide 1, 2, 3 in numeric order", async () => {
    const r = await readOfficeFile(file(pptx([{ n: 1, lines: ["one"] }, { n: 10, lines: ["ten"] }, { n: 2, lines: ["two"] }], { noList: true }), "a.pptx"));
    expect(r.kind).toBe("slides");
    expect(r.text).toBe("## Slide 1\none\n## Slide 2\ntwo\n## Slide 3\nten");
  });

  it("when presentation.xml puts slide2 first, its text comes first", async () => {
    const r = await readOfficeFile(file(pptx([{ n: 1, lines: ["A", "A2"] }, { n: 2, lines: ["B"] }], { order: [2, 1] }), "a.pptx"));
    expect(r.text).toBe("## Slide 1\nB\n## Slide 2\nA\nA2");
  });

  it("a slide with show=\"0\" is left out and keeps its number, so the slide after it is still Slide 3", async () => {
    const r = await readOfficeFile(file(pptx([{ n: 1, lines: ["A"] }, { n: 2, lines: ["B"], show: "0" }, { n: 3, lines: ["C"] }]), "a.pptx"));
    expect(r.text).toBe("## Slide 1\nA\n## Slide 3\nC");
  });

  it("a shape, a group and a picture hidden in the Selection Pane are not read; visible ones next to them are", async () => {
    const group = `<p:grpSp><p:nvGrpSpPr><p:cNvPr id="9" name="G" hidden="1"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>${shape(apara("inside hidden group"))}</p:grpSp>`;
    const pic = `<p:pic><p:nvPicPr><p:cNvPr id="8" name="P" hidden="true"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr><p:txBody>${apara("hidden picture text")}</p:txBody></p:pic>`;
    const tree = shape(apara("visible")) + shape(apara("secret"), undefined, true) + group + pic + shape(apara("also visible"));
    const r = await readOfficeFile(file(pptx([{ n: 1, lines: [], spTree: tree }]), "a.pptx"));
    expect(r.text).toBe("## Slide 1\nvisible\nalso visible");
  });

  it("a notes slide adds a 'Notes:' line and the slide-number placeholder text is not included", async () => {
    const r = await readOfficeFile(file(pptx([{ n: 1, lines: ["A"], notes: "Say hello" }]), "a.pptx"));
    expect(r.text).toBe("## Slide 1\nA\nNotes: Say hello");
    expect(r.text).not.toContain("‹#›");
  });
});

describe("rels", () => {
  it("an absolute target orders and names sheets and slides correctly", async () => {
    const x = await readOfficeFile(file(xlsx([{ name: "Totals", part: 2, rows: row(1, inline("A1", "T")) }, { name: "Data", part: 1, rows: row(1, inline("A1", "D")) }], [], { abs: true }), "a.xlsx"));
    expect(x.text).toBe("## Totals\nT\n## Data\nD");
    const p = await readOfficeFile(file(pptx([{ n: 1, lines: ["A"] }, { n: 2, lines: ["B"] }], { order: [2, 1], target: (n) => `/ppt/slides/slide${n}.xml` }), "a.pptx"));
    expect(p.text).toBe("## Slide 1\nB\n## Slide 2\nA");
  });

  it("a ../notesSlides/ target and an absolute one both find the notes", async () => {
    const slides = [{ n: 1, lines: ["A"], notes: "Up one" }];
    expect((await readOfficeFile(file(pptx(slides, { notesTarget: (n) => `../notesSlides/notesSlide${n}.xml` }), "a.pptx"))).text).toContain("Notes: Up one");
    expect((await readOfficeFile(file(pptx(slides, { notesTarget: (n) => `/ppt/notesSlides/notesSlide${n}.xml` }), "a.pptx"))).text).toContain("Notes: Up one");
  });

  it.each([
    ["climbs out of the zip", (n: number) => `../../../etc/passwd${n}`],
    ["climbs above the root", (n: number) => `../../ppt/slides/slide${n}.xml`],
    ["uses a backslash", (n: number) => `slides\\slide${n}.xml`],
    ["is an http: address", (n: number) => `http://example.com/slide${n}.xml`],
    ["is a file: address", (n: number) => `file:///ppt/slides/slide${n}.xml`],
    ["is not in the file", (n: number) => `slides/missing${n}.xml`],
  ])("a target that %s is ignored and reading falls back to numeric order", async (_why, target) => {
    const r = await readOfficeFile(file(pptx([{ n: 1, lines: ["A"] }, { n: 2, lines: ["B"] }], { order: [2, 1], target }), "a.pptx"));
    expect(r.text).toBe("## Slide 1\nA\n## Slide 2\nB");
  });

  it("an External relationship is never looked up", async () => {
    const r = await readOfficeFile(file(pptx([{ n: 1, lines: ["A"] }, { n: 2, lines: ["B"] }], { order: [2, 1], external: [2] }), "a.pptx"));
    expect(r.text).toBe("## Slide 1\nA");
  });

  it("a workbook whose rels cannot be used still reads, in numeric sheet order", async () => {
    const r = await readOfficeFile(file(xlsx([{ name: "One", rows: row(1, inline("A1", "x")) }, { name: "Two", rows: row(1, inline("A1", "y")) }], [], { noRels: true }), "a.xlsx"));
    expect(r.text).toBe("## One\nx\n## Two\ny");
  });

  it("a workbook with a hidden sheet and no usable rels does not guess", async () => {
    const r = readOfficeFile(file(xlsx([{ name: "One", rows: row(1, inline("A1", "x")) }, { name: "Gone", state: "hidden", rows: row(1, inline("A1", "secret")) }], [], { noRels: true }), "a.xlsx"));
    await expect(r).rejects.toThrow(OFFICE_ERRORS.none);
  });
});

describe("cut, label and names", () => {
  const cutLine = (n: number) => `\n[cut: only the first ${n} characters of this file are shown]`;

  it("output over maxChars is exactly maxChars long, ends with the cut line, and cutFrom is the full length", async () => {
    const x = "x".repeat(80);
    const r = await readOfficeFile(file(docx(para(x) + para(x)), "a.docx"), 100);
    expect(r.text).toHaveLength(100);
    expect(r.text.endsWith(cutLine(100))).toBe(true);
    expect(r.cutFrom).toBe(161);
    const whole = await readOfficeFile(file(docx(para("short")), "a.docx"), 100);
    expect(whole.cutFrom).toBeUndefined();
  });

  it("reading stops once the output is past the limit, and cutFrom still says it was cut", async () => {
    const x = "x".repeat(80);
    const r = await readOfficeFile(file(docx(Array.from({ length: 50 }, () => para(x)).join("")), "a.docx"), 100);
    expect(r.text).toHaveLength(100);
    expect(r.cutFrom).toBeGreaterThan(100);
    expect(r.cutFrom).toBeLessThan(50 * 80);
  });

  it("the label is the file name; a nameless Blob gets 'Office file'", async () => {
    expect((await readOfficeFile(file(docx(para("a")), "Q3 report.docx"))).label).toBe("Q3 report.docx");
    expect((await readOfficeFile(file(docx(para("a"))))).label).toBe("Office file");
  });

  it("isOfficeName knows the three kinds", () => {
    expect(["a.docx", "B.XLSX", "c.pptx"].every(isOfficeName)).toBe(true);
    expect(["a.doc", "a.pdf", "docx"].some(isOfficeName)).toBe(false);
  });
});

describe("refused", () => {
  const ole = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, ...new Array(100).fill(0)]);

  it("a zero-byte file says 'This file is empty.'", async () => {
    await expect(readOfficeFile(file(new Uint8Array(0), "a.docx"))).rejects.toThrow("This file is empty.");
  });

  it("an OLE header says it is an older file or one with a password", async () => {
    await expect(readOfficeFile(file(ole, "old.doc"))).rejects.toThrow(/older Office file or one protected with a password/);
  });

  it("a file with a PNG header says only Word, Excel and PowerPoint files can be read", async () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
    await expect(readOfficeFile(file(png, "a.docx"))).rejects.toThrow(OFFICE_ERRORS.type);
  });

  it("a zip that is not an Office file says the same", async () => {
    await expect(readOfficeFile(file(zip({ "readme.txt": "hi" }), "a.zip"))).rejects.toThrow(OFFICE_ERRORS.type);
  });

  it("a .docm name, and a zip whose [Content_Types].xml says macroEnabled, are refused with the macro sentence", async () => {
    await expect(readOfficeFile(file(docx(para("a")), "a.docm"))).rejects.toThrow(OFFICE_ERRORS.macro);
    await expect(readOfficeFile(file(docx(para("a")), "a.xlsm"))).rejects.toThrow(OFFICE_ERRORS.macro);
    const ct = CT.replace("</Types>", '<Override PartName="/word/document.xml" ContentType="application/vnd.ms-word.document.macroEnabled.main+xml"/></Types>');
    await expect(readOfficeFile(file(docx(para("a"), { "[Content_Types].xml": ct }), "a.docx"))).rejects.toThrow(OFFICE_ERRORS.macro);
  });

  it("an entry with the encrypted flag says it is protected with a password", async () => {
    await expect(readOfficeFile(file(docx(para("a"), {}, { encrypted: true }), "a.docx"))).rejects.toThrow("This file is protected with a password, so it can't be read.");
  });

  it("zip64 markers and a multi-disk end record are refused", async () => {
    await expect(readOfficeFile(file(docx(para("a"), {}, { zip64: true }), "a.docx"))).rejects.toThrow(OFFICE_ERRORS.packing);
    await expect(readOfficeFile(file(docx(para("a"), {}, { disks: true }), "a.docx"))).rejects.toThrow(OFFICE_ERRORS.packing);
  });

  it("a zip with 2,001 entries is refused", async () => {
    const many = Object.fromEntries(Array.from({ length: 2001 }, (_, i) => [`f${i}.txt`, ""]));
    await expect(readOfficeFile(file(zip(many, { stored: true }), "a.docx"))).rejects.toThrow(OFFICE_ERRORS.tooMany);
  });

  it("a file over 15 MB is refused without reading it", async () => {
    const big = new Blob([new Uint8Array(15 * MB + 1)]);
    const read = vi.spyOn(big, "arrayBuffer");
    await expect(readOfficeFile(big)).rejects.toThrow("This file is larger than 15 MB. Save a smaller copy, then try again.");
    expect(read).not.toHaveBeenCalled();
  });

  it("a part that inflates past 20 MB is refused even though its header says it is tiny", async () => {
    const spaces = new Uint8Array(21 * MB).fill(32);
    const bytes = zip({ "[Content_Types].xml": CT, "word/document.xml": spaces }, { lie: true });
    expect(bytes.length).toBeLessThan(MB);
    await expect(readOfficeFile(file(bytes, "a.docx"))).rejects.toThrow("This file is too big to open once unpacked.");
  });

  it("three 15 MB parts that together pass 40 MB are refused", async () => {
    const part = (n: number) => `${XML}<worksheet ${SNS}><sheetData>${" ".repeat(15 * MB)}</sheetData></worksheet><!-- ${n} -->`;
    const rows = Array.from({ length: 3 }, (_, i) => ({ name: `S${i + 1}`, rows: "" }));
    const bytes = xlsx(rows, [], {}, { "xl/worksheets/sheet1.xml": part(1), "xl/worksheets/sheet2.xml": part(2), "xl/worksheets/sheet3.xml": part(3) });
    await expect(readOfficeFile(file(bytes, "a.xlsx"))).rejects.toThrow("This file is too big to open once unpacked.");
  }, 30_000);

  it("a part holding <!DOCTYPE or <!ENTITY is refused as damaged, not parsed", async () => {
    const evil = (decl: string) => docx("", { "word/document.xml": `${XML}${decl}<w:document ${WNS}><w:body>${para("&x;")}</w:body></w:document>` });
    await expect(readOfficeFile(file(evil('<!DOCTYPE d [<!ENTITY x "boom">]>'), "a.docx"))).rejects.toThrow(OFFICE_ERRORS.damaged);
    await expect(readOfficeFile(file(evil('<!ENTITY x "boom">'), "a.docx"))).rejects.toThrow(OFFICE_ERRORS.damaged);
  });

  it("broken XML says the file is damaged; no text, or only hidden text, says no text was found", async () => {
    await expect(readOfficeFile(file(docx("", { "word/document.xml": `${XML}<w:document ${WNS}><w:body><w:p>` }), "a.docx"))).rejects.toThrow("This file is damaged.");
    await expect(readOfficeFile(file(docx("<w:p/>"), "a.docx"))).rejects.toThrow("No text was found in this file.");
    await expect(readOfficeFile(file(docx('<w:p><w:r><w:rPr><w:vanish/></w:rPr><w:t>x</w:t></w:r></w:p>'), "a.docx"))).rejects.toThrow("No text was found in this file.");
  });

  it("without DecompressionStream the message is \"This window can't open this file.\"", async () => {
    vi.stubGlobal("DecompressionStream", undefined);
    await expect(readOfficeFile(file(docx(para("a")), "a.docx"))).rejects.toThrow("This window can't open this file.");
  });
});

describe("safe", () => {
  it("a docx with an external hyperlink and an embedded object still reads, and nothing is fetched", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const extra = {
      "word/_rels/document.xml.rels": rels([
        { id: "rId1", type: "hyperlink", target: "http://example.com/steal", external: true },
        { id: "rId2", type: "oleObject", target: "embeddings/oleObject1.bin" },
        { id: "rId3", type: "image", target: "https://example.com/pixel.png", external: true },
      ]),
      "word/embeddings/oleObject1.bin": new Uint8Array([1, 2, 3]),
    };
    const r = await readOfficeFile(file(docx(para("Still here"), extra), "a.docx"));
    expect(r.text).toBe("Still here");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("control characters in a paragraph are stripped from the text", async () => {
    const r = await readOfficeFile(file(docx(para("a\u007Fb\u0085cd")), "a.docx"));
    expect(r.text).toBe("abcd");
  });

  it("tag characters, bidi overrides and zero-width marks are removed from paragraphs and cells; ZWJ and ZWNJ stay", async () => {
    const ZWJ = String.fromCharCode(0x200d), ZWNJ = String.fromCharCode(0x200c);
    const invisible = String.fromCodePoint(0xe0049, 0xe0047) + String.fromCharCode(0x202e, 0x200b, 0x2060, 0xfeff, 0x2066, 0x200f);
    const w = await readOfficeFile(file(docx(para(`a${invisible}b`) + para(`x${ZWJ}y${ZWNJ}z`)), "a.docx"));
    expect(w.text).toBe(`ab\nx${ZWJ}y${ZWNJ}z`);
    const s = await readOfficeFile(file(xlsx([{ name: `S${invisible}`, rows: row(1, inline("A1", `p${invisible}q`)) }]), "a.xlsx"));
    expect(s.text).toBe("## S\npq");
  });
});

describe("limits on cells, sheets and the text limit", () => {
  it("21 sheets give 20 and then '1 more sheet'; 22 give '2 more sheets'", async () => {
    const mk = (n: number) => Array.from({ length: n }, (_, i) => ({ name: `S${i + 1}`, rows: row(1, inline("A1", `v${i + 1}`)) }));
    const a = (await readOfficeFile(file(xlsx(mk(21)), "a.xlsx"))).text.split("\n");
    expect(a).toContain("## S20");
    expect(a).not.toContain("## S21");
    expect(a[a.length - 1]).toBe("1 more sheet");
    const b = (await readOfficeFile(file(xlsx(mk(22)), "a.xlsx"))).text.split("\n");
    expect(b[b.length - 1]).toBe("2 more sheets");
  });

  it("201 rows end with '1 more row'", async () => {
    const rows = Array.from({ length: 201 }, (_, i) => row(i + 1, cell(`A${i + 1}`, String(i + 1)))).join("");
    const lines = (await readOfficeFile(file(xlsx([{ name: "L", rows }]), "a.xlsx"))).text.split("\n");
    expect(lines).toHaveLength(202);
    expect(lines[201]).toBe("1 more row");
  });

  it("a 1 MB shared string used by 3,000 cells gives short cells and stays within the limit", async () => {
    const rows = Array.from({ length: 100 }, (_, i) => row(i + 1, ...Array.from({ length: 30 }, (_, c) => cell(`${col(c)}${i + 1}`, "0", "s")))).join("");
    const r = await readOfficeFile(file(xlsx([{ name: "Big", rows }], ["x".repeat(MB)]), "a.xlsx"));
    const cells = r.text.split("\n")[1]?.split("\t") ?? [];
    expect(cells).toHaveLength(30);
    expect(cells.every((c) => c.length <= 500)).toBe(true);
    expect(r.text.length).toBeLessThanOrEqual(40_000);
    expect(r.cutFrom).toBeDefined();
  });

  it("cells that repeat a column are ignored, and a row is not read past 120 cells", async () => {
    const rows = row(1, ...Array.from({ length: 150 }, () => cell("A1", "x")), cell("B1", "late"));
    const r = await readOfficeFile(file(xlsx([{ name: "S", rows }]), "a.xlsx"));
    expect(r.text).toBe("## S\nx");
  });

  it.each([10, 20, 50, 70])("with maxChars %i the text is never longer than maxChars, and cutFrom says it was cut", async (max) => {
    const r = await readOfficeFile(file(docx(para("y".repeat(200))), "a.docx"), max);
    expect(r.text.length).toBeLessThanOrEqual(max);
    expect(r.cutFrom).toBe(200);
    if (max < 50) expect(r.text).toBe("y".repeat(max));
  });
});

/** Offsets of the central directory entries of a zip made by zip() (no comment, no extra fields). */
function centralOffsets(bytes: Uint8Array): number[] {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const end = bytes.length - 22;
  let p = v.getUint32(end + 16, true);
  const at: number[] = [];
  for (let i = 0, n = v.getUint16(end + 10, true); i < n; i++) {
    at.push(p);
    p += 46 + v.getUint16(p + 28, true) + v.getUint16(p + 30, true) + v.getUint16(p + 32, true);
  }
  return at;
}

describe("zip edge cases", () => {
  it("a docx whose entries are stored, not deflated, reads", async () => {
    const r = await readOfficeFile(file(docx(para("Stored text"), {}, { stored: true }), "a.docx"));
    expect(r.text).toBe("Stored text");
  });

  it("an entry packed with a method other than stored or deflate (bzip2) says it is packed in a way Mini can't read", async () => {
    const b = docx(para("a"));
    const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
    for (const at of centralOffsets(b)) v.setUint16(at + 10, 12, true);
    await expect(readOfficeFile(file(b, "a.docx"))).rejects.toThrow(OFFICE_ERRORS.packing);
  });

  it("two entries with the same name are refused as damaged", async () => {
    const name = "word/document.xmX";
    const b = docx(para("a"), { [name]: "x" });
    b[(centralOffsets(b)[2] ?? 0) + 46 + te.encode(name).length - 1] = "l".charCodeAt(0);
    await expect(readOfficeFile(file(b, "a.docx"))).rejects.toThrow(OFFICE_ERRORS.damaged);
  });

  it("an entry whose local header points past the end of the file is refused as damaged", async () => {
    const b = docx(para("a"));
    new DataView(b.buffer, b.byteOffset, b.byteLength).setUint32((centralOffsets(b)[0] ?? 0) + 42, b.length + 100, true);
    await expect(readOfficeFile(file(b, "a.docx"))).rejects.toThrow(OFFICE_ERRORS.damaged);
  });
});

describe("resolvePart", () => {
  const known = new Set(["ppt/slides/a.xml", "ppt/a.xml", "ppt/x.xml", "a/b"]);
  const has = (n: string) => known.has(n);

  it("'.', '..' and a leading slash resolve against the part's folder or the zip root", () => {
    expect(resolvePart("ppt/slides", "./a.xml", has)).toBe("ppt/slides/a.xml");
    expect(resolvePart("ppt/slides", "../a.xml", has)).toBe("ppt/a.xml");
    expect(resolvePart("ppt/slides", "/ppt/x.xml", has)).toBe("ppt/x.xml");
  });

  it("an empty segment, an empty target, a climb above the root and a name not in the zip give nothing", () => {
    expect(resolvePart("", "a//b", has)).toBeUndefined();
    expect(resolvePart("ppt", "a//b", has)).toBeUndefined();
    expect(resolvePart("ppt/slides", "", has)).toBeUndefined();
    expect(resolvePart("ppt", "../../a.xml", has)).toBeUndefined();
    expect(resolvePart("ppt/slides", "missing.xml", has)).toBeUndefined();
  });
});

describe("streaming cap", () => {
  it("a part far past the cap is cancelled while it streams, not read to the end", async () => {
    type Reader = { read: () => Promise<ReadableStreamReadResult<Uint8Array>>; cancel: () => Promise<void> };
    const proto = ReadableStreamDefaultReader.prototype as unknown as Reader;
    const read = proto.read;
    let pulled = 0;
    const readSpy = vi.spyOn(proto, "read").mockImplementation(async function (this: Reader) {
      const r = await read.call(this);
      if (!r.done) pulled += r.value.length;
      return r;
    });
    const cancelSpy = vi.spyOn(proto, "cancel");
    try {
      const bytes = zip({ "[Content_Types].xml": CT, "word/document.xml": new Uint8Array(60 * MB).fill(32) }, { lie: true });
      await expect(readOfficeFile(file(bytes, "a.docx"))).rejects.toThrow(OFFICE_ERRORS.unpackedBig);
      expect(cancelSpy).toHaveBeenCalled();
      expect(pulled).toBeGreaterThan(MB);
      expect(pulled).toBeLessThan(30 * MB);
    } finally {
      readSpy.mockRestore();
      cancelSpy.mockRestore();
    }
  }, 30_000);
});
