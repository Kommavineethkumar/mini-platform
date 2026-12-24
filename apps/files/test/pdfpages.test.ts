// Arrange PDF pages (Labs): the reader and writer of PDFs, the pages on the table, and what is said of them. Every PDF here
// is built by hand, and what comes out is opened again with pdf.js.
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
import { deflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import * as pdfjsModule from "../../reader/vendor/pdfjs/pdf.min.mjs";
import { between, byName, canGoIn, cutUp, hintsFor, keepOnly, leaveOut, moveTo, newName, pagesOf, partNames, putBack, step, turn, unchanged, whichPages, type Deck, type Source } from "../src/pdfpages/deck";
import { arrange, factsOf, hasNotes, pageShape, type Take } from "../src/pdfpages/pdf/arrange";
import { inflate } from "../src/pdfpages/pdf/inflate";
import { digits, isDict, latin, nameOf, PdfProblem, Pieces, type Text, words, type Dict } from "../src/pdfpages/pdf/objects";
import { PdfFile } from "../src/pdfpages/pdf/open";
import { Parser } from "../src/pdfpages/pdf/parse";
import { isEmpty, printOf, sideOf, type Raster, type Seen } from "../src/pdfpages/see";
import { writePdf } from "../src/papers/pdf";

interface PdfJs { getDocument(o: Record<string, unknown>): { promise: Promise<{ numPages: number; getPage(n: number): Promise<{ rotate: number; view: number[]; getTextContent(): Promise<{ items: { str?: string }[] }>; getAnnotations(): Promise<Record<string, unknown>[]> }>; getOutline(): Promise<{ title: string; dest: unknown; items: unknown[] }[] | null>; getFieldObjects(): Promise<Record<string, { value: unknown }[]> | null>; getAttachments(): Promise<unknown>; getJSActions(): Promise<unknown> }> }; GlobalWorkerOptions: { workerSrc: string } }
const pdfjs = pdfjsModule as unknown as PdfJs;
pdfjs.GlobalWorkerOptions.workerSrc = pathToFileURL(resolve(import.meta.dirname, "../../reader/vendor/pdfjs/pdf.worker.min.mjs")).href;
const opened = (bytes: Uint8Array) => pdfjs.getDocument({ data: bytes.slice(), isEvalSupported: false, useSystemFonts: false, verbosity: 0, useWorkerFetch: false, disableFontFace: true }).promise;

const raw = (text: string) => Uint8Array.from(text, (c) => c.charCodeAt(0));
const file = (text: string) => new PdfFile(raw(text));
type Objects = Record<number, string>;
/** Objects as a file with a classic table. */
function classic(objects: Objects, trailer = "/Root 1 0 R", head = "%PDF-1.4\n"): string {
  let out = head;
  const at: Record<number, number> = {}, ids = Object.keys(objects).map(Number), size = Math.max(...ids) + 1;
  for (const id of ids) { at[id] = out.length; out += `${id} 0 obj\n${objects[id]}\nendobj\n`; }
  const table = out.length;
  out += `xref\n0 ${size}\n${[...Array(size).keys()].map((id) => (at[id] === undefined ? "0000000000 65535 f \n" : `${String(at[id]).padStart(10, "0")} 00000 n \n`)).join("")}`;
  return `${out}trailer\n<< /Size ${size} ${trailer} >>\nstartxref\n${table}\n%%EOF\n`;
}
/** Objects packed together, with a packed table. The ones in `apart` stand on their own. */
function packed(objects: Objects, apart: readonly number[] = []): string {
  let out = "%PDF-1.5\n";
  const ids = Object.keys(objects).map(Number), box = Math.max(...ids) + 1, rows: number[][] = [[0, 0, 255]];
  for (const id of apart) { rows[id] = [1, out.length, 0]; out += `${id} 0 obj\n${objects[id]}\nendobj\n`; }
  const inside = ids.filter((id) => !apart.includes(id));
  let head = "", body = "";
  for (const [i, id] of inside.entries()) { head += `${id} ${body.length} `; body += `${objects[id]} `; rows[id] = [2, box, i]; }
  const flate = (text: string) => latin(new Uint8Array(deflateSync(Buffer.from(text, "latin1")))), data = flate(head + body);
  rows[box] = [1, out.length, 0];
  out += `${box} 0 obj\n<< /Type /ObjStm /N ${inside.length} /First ${head.length} /Filter /FlateDecode /Length ${data.length} >>\nstream\n${data}\nendstream\nendobj\n`;
  const at = out.length;
  rows[box + 1] = [1, at, 0];
  // Rows kept as the difference to the row above, as most programs do.
  let before = [0, 0, 0, 0, 0], table = "";
  for (let i = 0; i <= box + 1; i++) { const [a = 0, b = 0, c = 0] = rows[i] ?? [], row = [a, b >> 16, (b >> 8) & 255, b & 255, c]; table += String.fromCharCode(2, ...row.map((v, k) => (v - before[k]) & 255)); before = row; }
  const z = flate(table);
  return `${out}${box + 1} 0 obj\n<< /Type /XRef /Size ${box + 2} /W [1 3 1] /Root 1 0 R /Filter /FlateDecode /DecodeParms << /Predictor 12 /Columns 5 >> /Length ${z.length} >>\nstream\n${z}\nendstream\nendobj\nstartxref\n${at}\n%%EOF\n`;
}
const stream = (text: string, more = "") => `<< /Length ${text.length} ${more}>>\nstream\n${text}\nendstream`;
/** Three pages whose text is one, two and three; what they share comes from the list they are in. */
const BOOK: Objects = {
  1: "<< /Type /Catalog /Pages 2 0 R >>",
  2: "<< /Type /Pages /Count 3 /Kids [3 0 R 4 0 R] /MediaBox [0 0 300 400] /Resources << /Font << /F1 9 0 R >> >> >>",
  3: "<< /Type /Page /Parent 2 0 R /Contents 6 0 R >>",
  4: "<< /Type /Pages /Parent 2 0 R /Count 2 /Rotate 90 /Kids [5 0 R 10 0 R] >>",
  5: "<< /Type /Page /Parent 4 0 R /Contents [7 0 R] >>",
  6: stream("BT /F1 20 Tf 40 300 Td (one) Tj ET"), 7: stream("BT /F1 20 Tf 40 300 Td (two) Tj ET"), 8: stream("BT /F1 20 Tf 40 300 Td (three) Tj ET"),
  9: "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  10: "<< /Type /Page /Parent 4 0 R /Contents 8 0 R /Rotate 0 /MediaBox [0 0 200 380] /CropBox [10 10 110 370] >>",
};
const all = (one: PdfFile): Take[] => one.pages.map((_, page) => ({ file: one, page, turn: 0 }));
const made = (takes: readonly Take[], title = "New") => arrange(takes, title).pieces.all();
const said = async (bytes: Uint8Array) => { const doc = await opened(bytes), out: string[] = []; for (let i = 1; i <= doc.numPages; i++) out.push((await (await doc.getPage(i)).getTextContent()).items.map((t) => t.str).join("")); return out; };
const again = (takes: readonly Take[]) => new PdfFile(made(takes));

describe("reading", () => {
  const same = async (text: string) => { const one = file(text); expect(one.pages).toHaveLength(3); expect(await said(made(all(one)))).toEqual(["one", "two", "three"]); return one; };
  it("a classic table, and packed objects with a packed table", async () => { await same(classic(BOOK)); await same(packed(BOOK, [6, 7, 8])); });
  it("a file for old and new readers, whose second table holds what the first one hides", async () => {
    const whole = packed(BOOK, [6, 7, 8]), at = Number(/startxref\n(\d+)/.exec(whole)?.[1]), start = whole.slice(0, whole.indexOf("startxref")), offs = [6, 7, 8].map((id) => start.indexOf(`\n${id} 0 obj`) + 1);
    const table = `xref\n0 1\n0000000000 65535 f \n6 3\n${offs.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size 13 /Root 1 0 R /XRefStm ${at} >>\n`;
    await same(`${start}${table}startxref\n${start.length}\n%%EOF`);
  });
  it("a file that was added to: the newest of each object counts, and one taken away is gone", () => {
    const old = classic(BOOK), at = old.length, prev = Number(/startxref\n(\d+)/.exec(old)?.[1]), body = "5 0 obj\n<< /Type /Page /Parent 4 0 R /Contents 7 0 R /MediaBox [0 0 50 60] >>\nendobj\n";
    const one = file(`${old}${body}xref\n5 1\n${String(at).padStart(10, "0")} 00000 n \n10 1\n0000000000 00001 f \ntrailer\n<< /Size 11 /Root 1 0 R /Prev ${prev} >>\nstartxref\n${at + body.length}\n%%EOF`);
    expect(one.pages).toHaveLength(2);
    expect(one.lost).toBe(1);
    expect(pageShape(one, 1)).toEqual({ w: 60, h: 50, turn: 90 });
  });
  it("a file whose table is wrong, missing, cut off, a loop, or behind something else", async () => {
    const good = classic(BOOK), at = /startxref\n(\d+)/.exec(good)?.[1] ?? "";
    await same(good.replace(`startxref\n${at}`, "startxref\n7"));
    await same(good.slice(0, good.indexOf("xref\n0")));
    await same(good.replace(/00000 n /g, "00000 n ").replace(/^(\d{10}) 00000 n /gm, (_, n: string) => `${String(Number(n) + 13).padStart(10, "0")} 00000 n `));
    await same(good.replace("/Root 1 0 R", `/Root 1 0 R /Prev ${at}`));
    await same(`HTTP/1.1 200 OK\r\n\r\n${good}`);
    await same(packed(BOOK, [6, 7, 8]).replace(/startxref\n\d+/, "startxref\n3"));
  });
  it("lengths that lie, and lengths kept elsewhere", async () => {
    await same(classic({ ...BOOK, 6: BOOK[6].replace(/Length \d+/, "Length 5"), 7: BOOK[7].replace(/Length \d+/, "Length 99999"), 8: BOOK[8].replace(/Length \d+/, "Length 11 0 R"), 11: "36" }));
    await same(classic({ ...BOOK, 6: BOOK[6].replace(/Length \d+/, "Length 6 0 R"), 7: BOOK[7].replace(/Length \d+/, "Length -4") }));
  });
  it("refuses a locked file, no PDF and an empty one, in words", () => {
    expect(() => file(classic({ ...BOOK, 11: "<< /Filter /Standard /V 1 /R 2 >>" }, "/Root 1 0 R /Encrypt 11 0 R"))).toThrow(/locked/);
    for (const [text, kind] of [["", "damaged"], ["hello", "damaged"], ["%PDF-1.4\n1 0 obj\n<< >>\nendobj", "none"]] as const) { try { file(text); expect.unreachable(); } catch (e) { expect(e).toBeInstanceOf(PdfProblem); expect((e as PdfProblem).kind).toBe(kind); } }
  });
  it("is not led round in circles, or into depth or size", () => {
    // A list that holds itself, and one that holds each next one twice.
    expect(file(classic({ ...BOOK, 4: "<< /Type /Pages /Kids [2 0 R 4 0 R 5 0 R] >>" })).pages).toHaveLength(2);
    const twice: Objects = { ...BOOK, 2: "<< /Type /Pages /Kids [20 0 R 20 0 R] >>" };
    for (let i = 20; i < 60; i++) twice[i] = i === 59 ? "<< /Type /Pages /Kids [3 0 R] >>" : `<< /Type /Pages /Kids [${i + 1} 0 R ${i + 1} 0 R] >>`;
    expect(file(classic(twice)).pages).toHaveLength(1);
    expect(() => file(classic({ 1: BOOK[1], 2: `<< /Type /Pages /Kids [${"3 0 R ".repeat(6000)}] >>`, 3: "<< /Type /Page >>" }))).toThrow(/more than 5,000 pages/);
    // Deep brackets: what holds them is lost, not the program.
    expect(made(all(file(classic({ ...BOOK, 9: `<< /Type /Font /X ${"[".repeat(200_000)} >>` })))).length).toBeGreaterThan(100);
    expect(() => inflate(new Uint8Array(deflateSync(Buffer.alloc(5_000_000))), 1_000_000)).toThrow(/unpacks to more/);
    // A pointer to a pointer to itself.
    expect(file(classic({ ...BOOK, 6: "11 0 R", 11: "12 0 R", 12: "11 0 R" })).pages).toHaveLength(3);
  });
  it("values as other programs write them", () => {
    const value = (text: string) => new Parser(raw(text)).value();
    expect([value("-.5"), value("+7"), value("4."), value("--3"), value("12-3"), value("true"), value("nonsense")]).toEqual([-0.5, 7, 4, -3, 12, true, null]);
    expect(nameOf(value("/A#20B#zz"))).toBe("A B#zz");
    expect(words(value("(a\\(b\\)\\101 (c) \\\nd)") as Text)).toBe("a(b)A (c) d");
    expect(words(value("<FEFF00E9 004>") as Text)).toBe("é@");
    const open = value("<< /A [1 2 /B << /C 3 >> /D 4 >> /E 5") as Dict;
    expect(isDict(open)).toBe(true);
    expect([digits(1e-7), digits(-0.00001234), digits(1e21), digits(0.1), digits(Number.NaN)]).toEqual(["0.0000001", "-0.00001234", "1000000000000000000000", "0.1", "0"]);
  });
  it("unpacks what zlib packed, also when the end is cut or padded", () => {
    const text = [...Array(4000).keys()].map((i) => `${i * 7919} obj`).join(" "), z = new Uint8Array(deflateSync(Buffer.from(text)));
    for (const level of [0, 1, 9]) expect(latin(inflate(new Uint8Array(deflateSync(Buffer.from(text), { level })), 1e6))).toBe(text);
    expect(latin(inflate(Uint8Array.from([...z, 10, 10]), 1e6))).toBe(text);
    expect(text.startsWith(latin(inflate(z.subarray(0, z.length / 2), 1e6)))).toBe(true);
  });
});

describe("writing", () => {
  it("takes pages in any order, turned, once or twice, with what they had from their list", async () => {
    const one = file(classic(BOOK)), bytes = made([{ file: one, page: 2, turn: 90 }, { file: one, page: 0, turn: 0 }, { file: one, page: 1, turn: 270 }, { file: one, page: 0, turn: 180 }], "Ordnung \u{1f4c4} é"), doc = await opened(bytes);
    expect(await said(bytes)).toEqual(["three", "one", "two", "one"]);
    const pages = await Promise.all([1, 2, 3, 4].map((n) => doc.getPage(n)));
    expect(pages.map((p) => p.rotate)).toEqual([90, 0, 0, 180]);
    expect(pages.map((p) => p.view)).toEqual([[10, 10, 110, 370], [0, 0, 300, 400], [0, 0, 300, 400], [0, 0, 300, 400]]);
    const text = latin(bytes);
    // The font once, and nothing of the page lists that held them.
    expect(text.match(/\/Helvetica/g)).toHaveLength(1);
    expect(text.match(/\/Type \/Pages/g)).toHaveLength(1);
  });
  it("copies packed bytes as they are, and leaves out what is only about the picture", () => {
    const bytes = "\u0000\u00ff endstrea \r\n%()<<", one = file(classic({ ...BOOK, 3: "<< /Type /Page /Parent 2 0 R /Contents 6 0 R /Resources << /XObject << /JS 11 0 R /AA 11 0 R >> >> >>", 11: stream(bytes, "/Type /XObject /Subtype /Image /Filter /Odd /Metadata 12 0 R /PieceInfo << /Private 12 0 R >> "), 12: stream("camera of Mara") }));
    const text = latin(made(all(one)));
    expect(text).toContain(`stream\n${bytes}\nendstream`);
    expect(text).toContain("/Filter /Odd");
    expect(text).not.toContain("camera of Mara");
    // Names a program gave its pictures are kept, whatever they look like.
    expect(text).toMatch(/\/JS \d+ 0 R\n\/AA \d+ 0 R/);
  });
  it("leaves nothing that acts by itself", async () => {
    const link = (action: string) => `<< /Type /Annot /Subtype /Link /Rect [0 0 9 9] /A ${action} >>`;
    const evil: Objects = { ...BOOK, 1: "<< /Type /Catalog /Pages 2 0 R /OpenAction 11 0 R /AA << /WC 11 0 R >> /Names << /JavaScript << /Names [(a) 11 0 R] >> /EmbeddedFiles << /Names [(s) 12 0 R] >> >> >>",
      3: `<< /Type /Page /Parent 2 0 R /Contents 6 0 R /AA << /O 11 0 R >> /Annots [${link("11 0 R")} ${link("<< /S /Launch /F (calc.exe) >>")} ${link("<< /S /URI /URI (java\\163cript:EVIL) >>")} ${link("<< /S /URI /URI (https://example.com/a) /Next 11 0 R >>")} << /Type /Annot /Subtype /FileAttachment /Rect [0 0 1 1] /FS 12 0 R >> << /Type /Annot /Subtype /Text /Rect [0 0 9 9] /Contents (kept) /AA << /E 11 0 R >> /X 11 0 R /FS 12 0 R >>] >>`,
      11: "<< /Type /Action /S /JavaScript /JS (EVIL) >>", 12: "<< /Type /Filespec /F (secret.txt) /EF << /F 13 0 R >> >>", 13: stream("SECRET", "/Type /EmbeddedFile ") };
    const bytes = made(all(file(classic(evil)))), text = latin(bytes), doc = await opened(bytes);
    for (const word of ["EVIL", "SECRET", "JavaScript", "Launch", "OpenAction", "/AA", "EmbeddedFile", "calc.exe", "/Next"]) expect(text).not.toContain(word);
    expect(await doc.getJSActions()).toBeNull();
    expect((await (await doc.getPage(1)).getAnnotations()).map((a) => a.url ?? a.subtype)).toEqual(["https://example.com/a", "Text"]);
  });
  it("keeps links between kept pages, by page or by name, and drops those to pages that are gone", async () => {
    const link = (to: string) => `<< /Type /Annot /Subtype /Link /Rect [0 0 9 9] ${to} >>`;
    const one = file(classic({ ...BOOK, 1: "<< /Type /Catalog /Pages 2 0 R /Dests << /old [5 0 R /Fit] >> /Names << /Dests << /Kids [11 0 R 11 0 R] >> >> >>", 11: "<< /Limits [(a) (b)] /Names [(a) << /D [10 0 R /XYZ 5 6 0] >> (b) [3 0 R /Fit]] >>",
      3: `<< /Type /Page /Parent 2 0 R /Contents 6 0 R /Annots [${link("/Dest [10 0 R /Fit]")} ${link("/Dest (a)")} ${link("/A << /S /GoTo /D (a) >>")} ${link("/Dest /old")} ${link("/Dest [5 0 R /Fit]")} ${link("/Dest (nowhere)")}] >>` }));
    const doc = await opened(made([{ file: one, page: 2, turn: 0 }, { file: one, page: 0, turn: 0 }])), notes = await (await doc.getPage(2)).getAnnotations();
    expect(notes).toHaveLength(3);
    const first = again([{ file: one, page: 2, turn: 0 }, { file: one, page: 0, turn: 0 }]);
    expect(first.pages).toHaveLength(2);
    expect(notes.map((n) => (n.dest as unknown[]).slice(1))).toEqual([[{ name: "Fit" }], [{ name: "XYZ" }, 5, 6, 0], [{ name: "XYZ" }, 5, 6, 0]]);
    expect(notes.every((n) => (n.dest as { num: number }[])[0].num === first.pages[0].num)).toBe(true);
  });
  it("keeps the contents list for the pages that are kept", async () => {
    const one = file(classic({ ...BOOK, 1: "<< /Type /Catalog /Pages 2 0 R /Outlines 11 0 R >>", 11: "<< /First 12 0 R /Last 14 0 R /Count 2 >>", 12: "<< /Title (Part) /Parent 11 0 R /Next 14 0 R /First 13 0 R /Last 15 0 R /Count -2 /Dest [3 0 R /Fit] >>", 13: "<< /Title (Two) /Parent 12 0 R /Next 15 0 R /Dest [5 0 R /Fit] >>", 14: "<< /Title (Three) /Parent 11 0 R /Next 12 0 R /A << /S /GoTo /D [10 0 R /Fit] >> >>", 15: "<< /Title (Gone) /Dest [3 0 R /Fit] >>" }));
    const list = async (pages: number[]) => (await (await opened(made(pages.map((page) => ({ file: one, page, turn: 0 as const }))))).getOutline())?.map((o) => [o.title, !!o.dest, (o.items as { title: string }[]).map((k) => k.title)]);
    expect(await list([0, 1, 2])).toEqual([["Part", true, ["Two", "Gone"]], ["Three", true, []]]);
    expect(await list([1])).toEqual([["Part", false, ["Two"]]]);
    expect(await list([2])).toEqual([["Three", true, []]]);
    expect(latin(made([{ file: one, page: 1, turn: 0 }]))).not.toContain("UseOutlines");
  });
  it("what was hidden stays hidden", () => {
    const one = file(classic({ ...BOOK, 1: "<< /Type /Catalog /Pages 2 0 R /OCProperties << /OCGs [11 0 R 12 0 R 13 0 R] /D << /OFF [12 0 R 13 0 R] >> >> >>", 3: "<< /Type /Page /Parent 2 0 R /Contents 6 0 R /Resources << /Properties << /M0 11 0 R /M1 12 0 R >> >> >>", 11: "<< /Type /OCG /Name (Plan) >>", 12: "<< /Type /OCG /Name (Prices) >>", 13: "<< /Type /OCG /Name (Unused) >>" }));
    const out = again(all(one)), layers = out.dict(out.root.get("OCProperties")), names = (key: string, from = out.dict(layers?.get("D"))) => (out.array(from?.get(key)) ?? []).map((v) => words(out.get(out.dict(v)?.get("Name")) as Text));
    expect(names("OCGs", layers)).toEqual(["Plan", "Prices"]);
    expect(names("OFF")).toEqual(["Prices"]);
  });
  it("puts pages of several files together, each file's things its own", async () => {
    const a = file(classic(BOOK)), b = file(packed({ ...BOOK, 6: stream("BT /F1 20 Tf 40 300 Td (uno) Tj ET") }, [6, 7, 8]));
    expect(await said(made([{ file: a, page: 0, turn: 0 }, { file: b, page: 0, turn: 0 }, { file: a, page: 1, turn: 0 }]))).toEqual(["one", "uno", "two"]);
    const bytes = made(all(a));
    expect(latin(bytes)).toMatch(/\/Title <FEFF004E00650077>/);
    // Written by us and read by us once more, nothing grows.
    expect(Math.abs(made(all(new PdfFile(bytes))).length - bytes.length)).toBeLessThan(40);
  });
  it("a picture's page goes in like any other", async () => {
    const jpeg = Uint8Array.from([0xff, 0xd8, 0xff, 0xc0, 0, 17, 8, 0x09, 0x23, 0x06, 0x76, 3, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0xff, 0xda, 0, 2, 7, 0xff, 0xd9]), one = new PdfFile(writePdf([{ jpeg, width: 595, height: 842 }], "x"));
    expect(pageShape(one, 0)).toEqual({ w: 595, h: 842, turn: 0 });
    expect((await opened(made([...all(one), ...all(file(classic(BOOK)))]))).numPages).toBe(4);
  });
  it("many small pieces read back as one", () => {
    const pieces = new Pieces();
    for (let i = 0; i < 50; i++) pieces.add(Uint8Array.from({ length: i % 7 }, (_, k) => (i * 7 + k) & 255));
    const whole = pieces.all();
    expect(whole).toHaveLength(pieces.length);
    for (let from = 0; from < whole.length; from += 3) for (const n of [1, 9, 500]) expect(pieces.read(from, from + n)).toEqual(whole.slice(from, from + n));
  });
});

describe("forms", () => {
  const FORM: Objects = { ...BOOK, 1: "<< /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [11 0 R 12 0 R 15 0 R] /DA (/Helv 0 Tf) /DR << /Font << /Helv 9 0 R >> >> /CO [11 0 R] >> >>",
    3: "<< /Type /Page /Parent 2 0 R /Contents 6 0 R /Annots [11 0 R 13 0 R 15 0 R] >>", 5: "<< /Type /Page /Parent 4 0 R /Contents 7 0 R /Annots [14 0 R] >>",
    11: "<< /Type /Annot /Subtype /Widget /FT /Tx /T (name) /V (Mara) /Rect [0 0 90 20] /P 3 0 R /AA << /C << /S /JavaScript /JS (EVIL) >> >> /AP << /N 16 0 R >> >>",
    12: "<< /FT /Btn /Ff 49152 /T (pay) /V /card /Kids [13 0 R 14 0 R] >>", 13: "<< /Type /Annot /Subtype /Widget /Parent 12 0 R /Rect [0 0 9 9] /AS /card /AP << /N << /card 16 0 R >> >> >>", 14: "<< /Type /Annot /Subtype /Widget /Parent 12 0 R /Rect [0 0 9 9] /AS /Off /AP << /N << /cash 16 0 R >> >> >>",
    15: "<< /Type /Annot /Subtype /Widget /FT /Sig /T (sign) /V << /Type /Sig /Contents <00> >> /Rect [0 0 90 20] /AP << /N 16 0 R >> >>", 16: stream("0 0 9 9 re f", "/Type /XObject /Subtype /Form /BBox [0 0 9 9] ") };
  it("stay to be filled in, with only what is on kept pages; a signature is a picture that claims nothing", async () => {
    const one = file(classic(FORM));
    expect(factsOf(one)).toEqual({ signed: true, sums: true, form: true, lost: 0 });
    expect([hasNotes(one, 0), hasNotes(one, 2)]).toEqual([true, false]);
    const both = made([{ file: one, page: 0, turn: 0 }, { file: one, page: 1, turn: 0 }]), fields = await (await opened(both)).getFieldObjects();
    expect(Object.keys(fields ?? {}).sort()).toEqual(["name", "pay"]);
    expect(fields?.name[0].value).toBe("Mara");
    expect(latin(both)).not.toMatch(/EVIL|\/Sig\b/);
    const kinds = (await (await (await opened(both)).getPage(1)).getAnnotations()).map((a) => a.subtype);
    expect(kinds.sort()).toEqual(["Stamp", "Widget", "Widget"]);
    const first = again([{ file: one, page: 0, turn: 0 }]), form = first.dict(first.root.get("AcroForm")), pay = (first.array(form?.get("Fields")) ?? []).map((f) => first.dict(f)).find((f) => f?.has("Kids"));
    expect(first.array(pay?.get("Kids"))).toHaveLength(1);
  });
  it("two of the same form don't fill each other in, and a page that is in twice has its fields once", async () => {
    const a = file(classic(FORM)), b = file(classic({ ...FORM, 11: FORM[11].replace("(Mara)", "(Oskar)") })), take = (one: PdfFile): Take => ({ file: one, page: 0, turn: 0 });
    const fields = await (await opened(made([take(a), take(b)]))).getFieldObjects();
    expect(Object.fromEntries(Object.entries(fields ?? {}).map(([k, v]) => [k, v[0].value]))).toMatchObject({ name: "Mara", "name 2": "Oskar" });
    const twice = made([take(a), take(a)]), doc = await opened(twice);
    expect((await doc.getFieldObjects())?.name).toHaveLength(1);
    expect((await (await doc.getPage(2)).getAnnotations()).map((n) => n.subtype)).toEqual(["Stamp", "Stamp", "Stamp"]);
  });
});

describe("pages on the table", () => {
  const source = (id: string, name: string, pages: number): Source => ({ id, name, path: `Flat/${name}`, pages, hue: 0 });
  const A = source("a", "Lease.pdf", 4), B = source("b", "Pay.pdf", 2), deck: Deck = { pages: [...pagesOf(A, 0), ...pagesOf(B, 4)], out: [] };
  const ids = (d: Deck | Deck["pages"]) => (Array.isArray(d) ? d : d.pages).map((p) => p.id.replace(":", "")).join(" ");
  it("move alone or together, and one step at a time", () => {
    const p = deck.pages;
    expect(ids(moveTo(p, new Set(["a:0"]), "a:0", "a:2"))).toBe("a1 a2 a0 a3 b0 b1");
    expect(ids(moveTo(p, new Set(["b:1"]), "b:1", "a:0"))).toBe("b1 a0 a1 a2 a3 b0");
    expect(ids(moveTo(p, new Set(["a:0", "a:2"]), "a:2", "b:0"))).toBe("a1 a3 b0 a0 a2 b1");
    expect(ids(moveTo(p, new Set(["a:0", "a:2"]), "a:2", "a:0"))).toBe(ids(p));
    expect(ids(step(p, new Set(["a:1"]), 1))).toBe("a0 a2 a1 a3 b0 b1");
    expect(ids(step(p, new Set(["a:0"]), -1))).toBe(ids(p));
    expect(ids(step(p, new Set(["a:0", "a:2"]), 1))).toBe("a1 a0 a2 a3 b0 b1");
    expect(ids(step(p, new Set(["a:1", "a:2"]), 1))).toBe("a0 a3 a1 a2 b0 b1");
    expect(ids(step(p, new Set(p.map((q) => q.id)), 1))).toBe(ids(p));
    expect(between(p, "b:0", "a:2")).toEqual(["a:2", "a:3", "b:0"]);
  });
  it("leave out, keep only, and come back to where they were", () => {
    const less = leaveOut(deck, new Set(["a:1", "a:2"]));
    expect(ids(less)).toBe("a0 a3 b0 b1");
    expect(ids(putBack(less, "a:2"))).toBe("a0 a2 a3 b0 b1");
    expect(ids(putBack({ ...less, pages: [...less.pages].reverse() }, "a:1"))).toBe("b1 b0 a3 a0 a1");
    expect(ids(keepOnly(deck, new Set(["b:1", "a:3"])))).toBe("a3 b1");
    expect(unchanged({ pages: pagesOf(A, 0), out: [] }, [A])).toBe(true);
    expect(unchanged(turn({ pages: pagesOf(A, 0), out: [] }, new Set(["a:1"])), [A])).toBe(false);
  });
  it("have a name that says what is in them", () => {
    const named = (pages: string[], sources: Source[], folder = "Downloads", taken: string[] = []) => newName({ pages: sources.flatMap((s) => pagesOf(s, 0)).filter((p) => pages.includes(p.id) || !pages.length), out: [] }, sources, folder, taken);
    expect(named(["a:3"], [A])).toBe("Lease, page 4");
    expect(named(["a:1", "a:2", "a:3"], [A])).toBe("Lease, pages 2 to 4");
    expect(named(["a:0", "a:3"], [A], "", ["Lease, pages 1 and 4.pdf"])).toBe("Lease, pages 1 and 4 2");
    expect(named([], [A])).toBe("Lease, arranged");
    expect(named([], [A, B], "Home/Flat application")).toBe("Flat application");
    expect(named([], [A, B])).toBe("Lease and 1 more");
    expect(named([], [source("a", "Statement October.pdf", 1), source("b", "Statement November.pdf", 1), source("c", "Statement December.pdf", 1)])).toBe("Statement October to December");
    expect(named([], [source("a", "Thesis part 1.pdf", 1), source("b", "Thesis part 2.pdf", 1)])).toBe("Thesis");
    expect([whichPages([1, 2]), whichPages([1, 3, 7]), whichPages([1, 3, 5, 7, 9])]).toEqual(["pages 1 and 2", "pages 1, 3 and 7", "5 pages"]);
  });
  it("are cut into files", () => {
    const p = deck.pages, none = new Set<string>();
    expect(cutUp(p, "each", none, none)).toHaveLength(6);
    expect(cutUp(p, "marks", new Set(["a:2", "b:0"]), none).map(ids)).toEqual(["a0 a1", "a2 a3", "b0 b1"]);
    expect(cutUp(p, "empty", none, new Set(["a:1", "a:2", "b:1"])).map(ids)).toEqual(["a0", "a3 b0"]);
    expect(partNames(cutUp(p, "marks", new Set(["a:2", "b:1"]), none), p, "Post")).toEqual(["Post, pages 1 and 2.pdf", "Post, pages 3 to 5.pdf", "Post, page 6.pdf"]);
  });
  it("only PDFs and pictures go in, and nothing blocked", () => {
    const item = (name: string, more = {}) => ({ path: name, name, kind: "file", ...more });
    expect([item("a.PDF"), item("b.jpg"), item("c.md"), item("d.pdf", { blocked: true }), item("e.pdf", { kind: "dir" })].map(canGoIn)).toEqual([true, true, false, false, false]);
  });
});

describe("what is offered", () => {
  const source = (id: string, name: string): Source => ({ id, name, path: name, pages: 2, hue: 0 }), look = (print: string, more: Partial<Seen> = {}): Seen => ({ print, empty: false, ...more });
  it("the order the names give, only when they give one", () => {
    const order = (...names: string[]) => byName(names.map((n, i) => source(String(i), `${n}.pdf`)))?.map((s) => s.name.replace(".pdf", ""));
    expect(order("Thesis part 10", "Thesis part 2")).toEqual(["Thesis part 2", "Thesis part 10"]);
    expect(order("Bank 2026-03-01", "Bank 2025-12-01")).toEqual(["Bank 2025-12-01", "Bank 2026-03-01"]);
    expect(order("Statement April", "Statement March")).toEqual(["Statement March", "Statement April"]);
    expect(order("Kontoauszug Januar 2027", "Kontoauszug Dezember 2026")).toEqual(["Kontoauszug Dezember 2026", "Kontoauszug Januar 2027"]);
    expect(order("Statement 2026-02", "Statement 2026-01")).toEqual(["Statement 2026-01", "Statement 2026-02"]);
    for (const names of [["Lease", "Pay"], ["Rent 12", "Lease 4"], ["Statement March", "Statement March copy"], ["Lease March", "Pay"], ["Lease"]]) expect(order(...names)).toBeUndefined();
  });
  it("one at a time, each about its pages, and nothing changes by itself", () => {
    const A = source("a", "Scan part 2.pdf"), B = source("b", "Scan part 1.pdf"), deck: Deck = { pages: [...pagesOf(A, 0), ...pagesOf(B, 2)], out: [] };
    const seen = new Map([["a:0", look("x")], ["a:1", look("w", { empty: true })], ["b:0", look("x")], ["b:1", look("y", { side: 270 })]]);
    const hints = hintsFor(deck, [A, B], seen);
    expect(hints.map((h) => h.words)).toEqual(["By their names, the order is 1 and 2.", "Page 4 lies on its side.", "Page 2 is empty.", "Page 3 is the same as page 1."].map((w) => (w.includes("order") ? expect.stringContaining("the order is") : w)));
    expect(hints[0].apply(deck).pages.map((p) => p.id)).toEqual(["b:0", "b:1", "a:0", "a:1"]);
    expect(hints[1].apply(deck).pages[3].turn).toBe(90);
    expect(hintsFor(hints[1].apply(deck), [A, B], seen).map((h) => h.act)).not.toContain("Turn it");
    expect(hints[2].apply(deck).out.map((p) => p.id)).toEqual(["a:1"]);
    expect(hints[3].apply(deck).out.map((p) => p.id)).toEqual(["b:0"]);
    // Two empty pages are not "the same page twice", and a file of nothing but empty pages is left alone.
    expect(hintsFor({ pages: pagesOf(A, 0), out: [] }, [A], new Map([["a:0", look("w", { empty: true })], ["a:1", look("w", { empty: true })]]))).toEqual([]);
  });
  const paper = (w = 300, h = 420, shade = 255): Raster => ({ rgba: new Uint8ClampedArray(w * h * 4).fill(shade), w, h });
  const dot = (r: Raster, x: number, y: number, size: number, shade = 30) => { for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) r.rgba.fill(shade, ((y + j) * r.w + x + i) * 4, ((y + j) * r.w + x + i) * 4 + 3); return r; };
  it("an empty page is empty paper: white, grey, dusty or with a dark rim", () => {
    expect(isEmpty(paper())).toBe(true);
    const scan = paper(300, 420, 236);
    let seed = 7;
    for (let i = 0; i < scan.rgba.length; i += 4) { seed = (seed * 16807) % 2147483647; const s = 228 + (seed % 14) - Math.floor(i / scan.rgba.length * 20); scan.rgba.fill(s, i, i + 3); }
    expect(isEmpty(scan)).toBe(true);
    expect(isEmpty(dot(dot(scan, 100, 100, 2), 240, 300, 2))).toBe(true);
    for (let y = 0; y < 420; y++) dot(scan, 0, Math.min(415, y), 4, 60);
    expect(isEmpty(scan)).toBe(true);
    // A page number, a thin line, a pale pencil word, a colour, a dark page.
    expect(isEmpty(dot(paper(), 150, 400, 3))).toBe(false);
    expect(isEmpty(dot(scan, 150, 200, 4, 190))).toBe(false);
    const line = paper(); for (let x = 50; x < 200; x++) dot(line, x, 210, 1);
    expect(isEmpty(line)).toBe(false);
    expect(isEmpty(paper(300, 420, 40))).toBe(false);
  });
  it("which way the words run, when enough of them agree", () => {
    const run = (deg: number, str: string) => ({ str, transform: [Math.cos((deg * Math.PI) / 180), Math.sin((deg * Math.PI) / 180), 0, 1, 0, 0] }), long = "What is in the flat, room by room, and in what state";
    expect(sideOf([run(0, long)], 0)).toBe(0);
    expect(sideOf([run(90, long)], 0)).toBe(270);
    expect(sideOf([run(90, long)], 90)).toBe(0);
    expect(sideOf([run(0, long)], 180)).toBe(180);
    expect(sideOf([run(90, "short")], 0)).toBeUndefined();
    expect(sideOf([run(0, long), run(90, long)], 0)).toBeUndefined();
    expect(sideOf([run(45, long)], 0)).toBeUndefined();
  });
  it("the same page is the same to the last dot and word", () => {
    const a = dot(paper(), 50, 50, 5), b = dot(paper(), 50, 50, 5);
    expect(printOf(a, [{ str: "12" }])).toBe(printOf(b, [{ str: "12" }]));
    expect(printOf(a, [{ str: "12" }])).not.toBe(printOf(b, [{ str: "13" }]));
    expect(printOf(a, [])).not.toBe(printOf(dot(b, 200, 300, 1), []));
  });
});
