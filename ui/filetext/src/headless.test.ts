// The words of Office files and plain texts read as an app's worker reads them: no DOMParser, no DecompressionStream, no Blob.
import { inflateRawSync } from "node:zlib";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { book, deck, notes, office, shape, word } from "../../../apps/files/test/office-files";
import { headKind, OFFICE_ERRORS, officeWords, plainWords } from "./headless";
import { xmlRoot } from "./xml";

const inflate = (data: Uint8Array, most: number) => new Uint8Array(inflateRawSync(data, { maxOutputLength: most }));
const read = (name: string, parts: Record<string, string>, most = 40_000) => officeWords(name, office(parts), most, inflate);
beforeEach(() => { for (const g of ["DOMParser", "DecompressionStream", "ReadableStream", "Blob"]) vi.stubGlobal(g, undefined); });
afterEach(() => { vi.unstubAllGlobals(); });
const p = (t: string) => `<w:p><w:r><w:t>${t}</w:t></w:r></w:p>`;

describe("Office files", () => {
  it("Word, Excel and PowerPoint give their words", async () => {
    const w = await read("a.docx", word(p("Acme &amp; S&#246;hne") + p("Total due £120.00")));
    expect(w).toMatchObject({ kind: "word", cut: false }); expect(w.text).toContain("Acme & Söhne\n"); expect(w.text).toContain("Total due £120.00");
    const s = await read("a.xlsx", book([{ name: "Bills", rows: '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1"><v>12.5</v></c></row>' }], { shared: ["<si><t>Paper</t></si>"] }));
    expect(s.kind).toBe("sheet"); expect(s.text).toMatch(/Bills[\s\S]*Paper[\s\S]*12\.5/);
    const d = await read("a.pptx", deck([{ shapes: shape("title", ["Plans"]) + shape("body", ["One", "Two"]) }]));
    expect(d.kind).toBe("slides"); expect(d.text).toMatch(/Plans[\s\S]*One[\s\S]*Two/);
  });
  it("Excel says a day and a time as they are read, and numbers as they are kept", async () => {
    const formats = [0, 14, 22, 20, 164, 165, 4, 9, 46], own = '<numFmts><numFmt numFmtId="164" formatCode="[$-407]d\\.\\ mmmm\\ yyyy;@"/><numFmt numFmtId="165" formatCode="&quot;Due day &quot;0"/></numFmts>';
    const styles = `${own}<cellXfs>${formats.map((id) => `<xf numFmtId="${id}"/>`).join("")}</cellXfs>`;
    const cells = (values: [style: number, value: string][]) => `<row r="1">${values.map(([s, v], i) => `<c r="${String.fromCharCode(65 + i)}1" s="${s}"><v>${v}</v></c>`).join("")}</row>`;
    const line = async (values: [number, string][], options = {}) => (await read("a.xlsx", book([{ name: "S", rows: cells(values) }], { styles, ...options }))).text.split("\n")[1]?.split("\t");
    expect(await line([[0, "46380"], [1, "46380"], [2, "46380.4375"], [3, "0.4375"], [4, "46380"], [5, "46380"], [6, "1234.5"], [7, "0.2"], [8, "1.5"]]))
      .toEqual(["46380", "2026-12-24", "2026-12-24 10:30", "10:30", "2026-12-24", "46380", "1234.5", "0.2", "36:00"]);
    expect(await line([[1, "44918"]], { pr: '<workbookPr date1904="1"/>' })).toEqual(["2026-12-24"]);
    expect(await line([[1, "1"], [1, "0"], [1, "-5"], [1, "1e99"]])).toEqual(["1900-01-01", "0", "-5", "1e99"]);
    // The styles are damaged: the words are still read.
    expect(await line([[1, "46380"]], { styles: "<cellXfs>" })).toEqual(["46380"]);
  });
  it("an Excel file that is longer, wider or fuller than what is read says so", async () => {
    const at = (i: number) => (i < 26 ? "" : "A") + String.fromCharCode(65 + (i % 26));
    const line = (n: number, cells: number, value = "7") => `<row r="${n}">${Array.from({ length: cells }, (_, i) => `<c r="${at(i)}${n}"><v>${value}</v></c>`).join("")}</row>`;
    const sheet = (rows: string) => read("a.xlsx", book([{ name: "S", rows }]));
    const all = await sheet(line(1, 30)), long = await sheet(Array.from({ length: 250 }, (_, i) => line(i + 1, 1)).join("")), wide = await sheet(line(1, 3) + line(2, 40) + line(3, 35));
    expect([all.cut, long.cut, wide.cut]).toEqual([false, true, true]);
    expect(long.text.split("\n").at(-1)).toBe("50 more rows"); expect(wide.text.split("\n").at(-1)).toBe("10 more columns");
    // Empty cells that only have a colour are no columns.
    expect(await sheet(line(1, 2) + '<row r="2"><c r="AN2" s="0"/></row>')).toMatchObject({ text: "## S\n7\t7", cut: false });
    const full = await sheet(`<row r="1"><c r="A1" t="str"><v>${"word ".repeat(200)}</v></c></row>`);
    expect(full.cut).toBe(true); expect(full.text.endsWith("…")).toBe(true);
  });
  it("Word's fields to fill in are read too, around a cell, a row or a whole part, and a box keeps its lines apart", async () => {
    const tc = (t: string) => `<w:tc>${p(t)}</w:tc>`, sdt = (inner: string) => `<w:sdt><w:sdtPr/><w:sdtContent>${inner}</w:sdtContent></w:sdt>`;
    const table = `<w:tbl><w:tr>${tc("Invoice no.")}${sdt(tc("AC-1042"))}</w:tr>${sdt(`<w:tr>${tc("Paper")}<w:customXml w:element="x">${tc("100.00")}</w:customXml></w:tr>`)}</w:tbl>`;
    const box = `<w:p><w:r><w:t>Seen</w:t></w:r><w:r><w:pict><w:txbxContent>${"<w:p><w:r><w:t>In 2026</w:t><w:noBreakHyphen/><w:t>27</w:t></w:r></w:p>"}${p("and below")}</w:txbxContent></w:pict></w:r></w:p>`;
    const w = await read("a.docx", word(table + `<w:customXml w:element="part">${p("Inside")}</w:customXml>` + box));
    expect(w.text.split("\n")).toEqual(["Invoice no.\tAC-1042", "Paper\t100.00", "Inside", "Seen In 2026-27 and below"]);
  });
  it("Word's footnotes follow the text, numbered as they are in it", async () => {
    const note = (id: number, t: string, type = "") => `<w:footnote ${type} w:id="${id}">${p(t)}</w:footnote>`;
    const parts = word(p("The rent is 900 a month."), notes(note(-1, "x", 'w:type="separator"') + note(1, "Without heating.") + note(2, "From May.")));
    expect((await read("a.docx", parts)).text.split("\n")).toEqual(["The rent is 900 a month.", "Footnote 1: Without heating.", "Footnote 2: From May."]);
    // Damaged ones cost no more than themselves, and it is said.
    expect(await read("a.docx", { ...parts, "word/footnotes.xml": "<w:footnotes" })).toMatchObject({ text: "The rent is 900 a month.", cut: true });
  });
  it("a long one is cut, and says so apart from its words", async () => {
    const r = await read("a.docx", word(Array.from({ length: 300 }, (_, i) => p(`Line ${i} of it`)).join("")), 500);
    expect(r.cut).toBe(true); expect(r.text.length).toBeLessThanOrEqual(520); expect(r.text).not.toContain("[cut");
  });
  it("a damaged one, an older one and one that unpacks to too much fail in words", async () => {
    const good = office(word(p("x")));
    const why = (b: Uint8Array) => officeWords("a.docx", b, 1000, inflate).then(() => "read", (e: Error) => e.message);
    expect(Object.values(OFFICE_ERRORS)).toContain(await why(good.slice(0, 80)));
    expect(Object.values(OFFICE_ERRORS)).toContain(await why(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 1, 2, 3, 4])));
    expect(Object.values(OFFICE_ERRORS)).toContain(await why(office(word(p("a".repeat(20_000_000))))));
  });
});

describe("XML without a browser", () => {
  const tree = (s: string) => xmlRoot(s, 1000, () => {});
  it("reads elements, attributes, entities and CDATA, and past comments", () => {
    const r = tree('<?xml version="1.0"?><!-- <x> --><a b="1 &lt; 2"><c>x &amp; <![CDATA[<y>]]></c><d/></a>');
    expect(r?.attributes).toEqual([{ name: "b", value: "1 < 2" }]); expect(r?.textContent).toBe("x & <y>");
  });
  it("what is no XML is nothing, and one that is cut off or made of entities does not hang", () => {
    expect(tree("hello")).toBeNull();
    const at = Date.now();
    for (const s of ["<a".repeat(50_000), "<a>".repeat(50_000), `<a ${'b="'.repeat(50_000)}`, "<!--".repeat(50_000), "&".repeat(100_000), '<!DOCTYPE l [<!ENTITY a "&b;&b;">]><l>&a;</l>']) tree(s);
    expect(Date.now() - at).toBeLessThan(2000);
  });
});

describe("plain texts", () => {
  it("by their bytes: UTF-8, UTF-16 with its mark, and the old Windows letters", () => {
    expect(plainWords(Buffer.from("Grüße"), true, 99)).toEqual({ kind: "text", text: "Grüße", cut: false });
    expect(plainWords(Buffer.from("\ufeffHi €", "utf16le"), true, 99)?.text).toBe("Hi €");
    expect(plainWords(Uint8Array.from([0x47, 0x72, 0xfc, 0xdf, 0x65, 0x20, 0x80]), true, 99)?.text).toBe("Grüße €");
    expect(plainWords(Uint8Array.from([0, 1, 2, 3, 0, 255, 0, 9]), true, 99)).toBeNull();
  });
  it("a mark for a lost letter that stands in a text does not spoil its other letters", () => {
    expect(plainWords(Buffer.from("Gr\uFFFD\u00dfe f\u00fcr \u20ac 5"), true, 99)?.text).toBe("Gr\uFFFD\u00dfe f\u00fcr \u20ac 5");
  });
  it("cut at the limit, never through a letter", () => { expect(plainWords(Buffer.from("ab😀"), true, 3)).toEqual({ kind: "text", text: "ab", cut: true }); });
  it("the start says what a file is", () => { expect([headKind(Buffer.from("%PDF-1.7")), headKind(Buffer.from("PK\u0003\u0004")), headKind(Buffer.from("hi"))]).toEqual(["pdf", "office", "text"]); });
});
