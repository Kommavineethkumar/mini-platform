// Cover details in a PDF (Labs): the look through a file's bytes. Each of these hides a name in a way that a plain search misses; if
// one of them were not found, a copy that still held it would be called clean.
import { describe, expect, it } from "vitest";
import { deflateSync } from "node:zlib";
import { needle } from "../src/cover/match";
import { leaksIn } from "../src/cover/pdf/check";
import { letterOf } from "../src/cover/pdf/content";
import { must, onePage, stream, type Body } from "./cover-kit";

const zoe = must(needle("Zoë Łukasz")), ann = must(needle("Hanna Berg")), acc = must(needle("41778830"));
/** Where it was found; the same bytes seen once more as they lie are left out. */
const where = (b: Uint8Array, look = ann) => { const all = [...new Set(leaksIn(b, [look]).map((l) => l.where))].sort(), read = all.filter((w) => w === "text" || w === "string" || w === "name"); return read.length ? read : all; };
const utf16 = (s: string) => `<FEFF${[...s].map((c) => c.charCodeAt(0).toString(16).padStart(4, "0")).join("")}>`;
const wide = (s: string) => s.replace(/./gs, (c) => String.fromCharCode(c.charCodeAt(0) >> 8, c.charCodeAt(0) & 255));

const a85 = (s: string) => { let out = ""; for (let i = 0; i < s.length; i += 4) { const part = s.slice(i, i + 4).padEnd(4, "\0"); let v = [...part].reduce((n, c) => n * 256 + c.charCodeAt(0), 0), five = ""; for (let k = 0; k < 5; k++) { five = String.fromCharCode(33 + (v % 85)) + five; v = Math.floor(v / 85); } out += five.slice(0, s.slice(i, i + 4).length + 1); } return out; };

describe("a name in a file is found", () => {
  it("written out", () => { expect(where(onePage("BT /F1 12 Tf 50 700 Td (For Hanna Berg) Tj ET"))).toContain("text"); });
  it("split over several strings, moves and kerning", () => {
    expect(where(onePage("BT /F1 12 Tf 50 700 Td (Han) Tj (na) Tj 40 0 Td (Be) Tj <7267> Tj ET"))).toEqual(["text"]);
    expect(where(onePage("BT /F1 12 Tf 50 700 Td [(Ha) 20 (n) -5 (na) -300 (B) 60 (erg)] TJ ET"))).toEqual(["text"]);
  });
  it("in a page's program that is cut in two in the middle of it", () => {
    const b = onePage("", [stream("", "BT /F1 12 Tf 50 700 Td (Han) Tj"), stream("", "(na Berg) Tj ET")]), s = Buffer.from(b).toString("latin1").replace("/Contents 4 0 R", "/Contents [6 0 R 7 0 R]");
    expect(where(Uint8Array.from(Buffer.from(s, "latin1")))).toEqual(["text"]);
  });
  it("in a drawing of its own, and in one inside that", () => {
    const inner = stream("/Type /XObject /Subtype /Form /BBox [0 0 9 9] /Resources << /Font << /F1 5 0 R >> >>", "BT /F1 12 Tf (Hanna Berg) Tj ET"), outer = stream("/Type /XObject /Subtype /Form /BBox [0 0 9 9] /Resources << /XObject << /B 6 0 R >> >>", "/B Do");
    expect(where(onePage("/A Do", [inner, outer], "", "", "/XObject << /A 7 0 R >>"))).toEqual(["text"]);
  });
  it("in letters only a table explains", () => {
    const map = stream("", "1 begincodespacerange <0000> <FFFF> endcodespacerange 2 beginbfchar <0001> <005A> <0002> <006F> endbfchar 2 beginbfrange <0003> <0004> [<00EB> <0020>] <0005> <0005> <0141> endbfrange 5 beginbfchar <0006> <0075> <0007> <006B> <0008> <0061> <0009> <0073> <000A> <007A> endbfchar");
    const font: Body[] = [map, "<< /Type /Font /Subtype /Type0 /BaseFont /ABCDEF+X /Encoding /Identity-H /ToUnicode 6 0 R /DescendantFonts [8 0 R] >>", "<< /Type /Font /Subtype /CIDFontType2 /BaseFont /ABCDEF+X /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> >>"];
    expect(where(onePage("BT /F2 12 Tf <0001000200030004000500060007000800090 00A> Tj ET", font, "", "", "/Font << /F2 7 0 R >>").slice(), zoe)).toEqual(["text"]);
  });
  it("in a comment, a form field, a bookmark, a link and the file's details, in both alphabets a PDF has", () => {
    for (const s of ["(Hanna Berg)", "<48616E6E61 2042657267>", utf16("Hanna Berg"), "(Hanna\\040\\102erg)"]) expect(where(onePage("", [`<< /Type /Annot /Subtype /Text /Rect [0 0 9 9] /Contents ${s} >>`], "/Annots [6 0 R]")), s).toContain("string");
    expect(where(onePage("", [`<< /Title (Zo\\353 \\225ukasz) >>`]), zoe)).toEqual(["string"]);
    expect(where(onePage("", [`<< /Title ${utf16("Statement for Zoë Łukasz")} >>`]), zoe)).toEqual(["string"]);
    expect(where(onePage("", [`<< /S /URI /URI (mailto:hanna.berg@post.example) >>`]))).toEqual(["string"]);
  });
  it("in what a tagged PDF says instead of the page's own words", () => { expect(where(onePage("/Span << /ActualText (Hanna Berg) >> BDC BT /F1 12 Tf (xx) Tj ET EMC"))).toEqual(["string"]); });
  it("in a name, as a layer or a field has", () => { expect(where(onePage("", ["<< /Hanna#20Berg 1 >>"]))).toContain("name"); });
  it("in XMP, plain and in two bytes a letter", () => {
    const x = "<x:xmpmeta><dc:creator><rdf:li>Hanna Berg</rdf:li></dc:creator></x:xmpmeta>";
    expect(where(onePage("", [stream("/Type /Metadata /Subtype /XML", x, false)]))).toContain("stream");
    expect(where(onePage("", [stream("/Type /Metadata /Subtype /XML", wide(x))]))).toContain("stream");
    expect(where(onePage("", [stream("/Type /Metadata /Subtype /XML", '<rdf:Description pdf:Author="Hanna Berg"/>')]))).toContain("stream");
  });
  it("in an object packed with others", () => { expect(where(onePage("", [stream("/Type /ObjStm /N 2 /First 10", "8 0 9 11   << /A 1 >> << /Title (Hanna Berg) >>")]))).toContain("string"); });
  it("in an older version of the file, whatever its newest one says", () => {
    const b = onePage("BT /F1 12 Tf (Hanna Berg) Tj ET", [], "", "", "", { more: { 4: stream("", "BT /F1 12 Tf (Nobody) Tj ET") } });
    expect(where(b)).toEqual(["text"]);
  });
  it("in a file attached to it, in a picture's own notes, behind the end of a stream and packed in other ways", () => {
    expect(where(onePage("", [stream("/Type /EmbeddedFile", "name,number\nHanna Berg,1")]))).toContain("stream");
    expect(where(onePage("", [stream("/Subtype /Image /Width 1 /Height 1 /Filter /DCTDecode", "\xff\xd8\xff\xe1\0\x10ExifHanna Berg\xff\xd9", false)]))).toContain("bytes");
    const packed = deflateSync(Buffer.from("BT ET")), tail = Buffer.concat([packed, Buffer.from("Hanna Berg")]);
    expect(where(onePage("", [stream("/Filter /FlateDecode", new Uint8Array(tail), false)]))).toContain("bytes");
    expect(where(onePage("", [stream("/Filter /ASCIIHexDecode", `${Buffer.from("BT (Hanna Berg) Tj ET").toString("hex")}>`, false)]))).toContain("text");
    // "BT (Hanna) Tj ET", five signs to four bytes.
    expect(where(onePage("", [stream("/Filter /ASCII85Decode", `${a85("BT (Hanna Berg) Tj ET")}~>`, false)]))).toContain("text");
  });
  it("a number in groups", () => { expect(where(onePage("BT /F1 12 Tf (4177) Tj ( 8830) Tj ET"), acc)).toEqual(["text"]); });
});

describe("what is not a leak", () => {
  it("a clean file, and other people's names", () => { expect(where(onePage("BT /F1 12 Tf (Johanna Bergman and Hannah) Tj ET"))).toEqual([]); });
  it("figures of the file's own making", () => { expect(where(onePage("41778830 0 0 1 0 0 cm 0 0 41778830 9 re f"), acc)).toEqual([]); });
  it("text the person left to be read, but nowhere else", () => {
    const b = onePage("BT /F1 12 Tf (Hanna Berg) Tj ET"), titled = onePage("BT /F1 12 Tf (Hanna Berg) Tj ET", ["<< /Title (Hanna Berg) >>"]), shown = new Set([ann.solid]);
    expect(leaksIn(b, [ann], shown)).toEqual([]);
    expect(leaksIn(titled, [ann], shown).map((l) => l.where)).toContain("string");
  });
});
it("knows letters by the names fonts give them", () => { expect(["Lslash", "edieresis", "uni0141", "u1F600", "a.alt", "zacute", "g123"].map(letterOf)).toEqual(["Ł", "ë", "Ł", "😀", "a", "ź", undefined]); });
