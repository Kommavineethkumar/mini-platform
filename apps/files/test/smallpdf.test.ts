// Make a PDF smaller (Labs): how large pictures are drawn, what each is, the ways it can be written, the search for a size, and
// the whole file written again. What comes out is opened with pdf.js, a reader that knows nothing of this code.
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import * as pdfjsModule from "../../reader/vendor/pdfjs/pdf.min.mjs";
import type { JobWatch } from "../src/pick/job";
import { latin, Stream, type Pieces, type Ref } from "../src/pdfpages/pdf/objects";
import { PdfFile } from "../src/pdfpages/pdf/open";
import { cutInto } from "../src/smallpdf/cut";
import { fitted, lightest, sizeOf, upTo, worstOf, type Choice } from "../src/smallpdf/fit";
import { pictureOf, rewritten } from "../src/smallpdf/pdf/pictures";
import { tidy } from "../src/smallpdf/pdf/tidy";
import { fromHex, fromLetters, fromRuns, lessRows, plainRows } from "../src/smallpdf/pdf/unpack";
import { walkPages } from "../src/smallpdf/pdf/walk";
import { heavy, notes, smallerName, worthIt, type Plan } from "../src/smallpdf/plan";
import { crunch, type OpenJpeg, type Picture } from "../src/smallpdf/pixels/crunch";
import { writeFax } from "../src/smallpdf/pixels/fax";
import { inFew, packDots } from "../src/smallpdf/pixels/few";
import { writeJpeg } from "../src/smallpdf/pixels/jpeg";
import { greyOf, shrink, shrinker, type Raster } from "../src/smallpdf/pixels/raster";
import { runSmaller, type SaveDisk } from "../src/smallpdf/run";
import { busiest } from "../src/smallpdf/spot";
import { chance, classic, flate, photo, print, raw, scan, stream, type Objects } from "./build-scan";

vi.mock("@mini/sdk", () => ({ mini: { typed: () => ({}) } }));
const { Book } = await import("../src/smallpdf/book");
// Whole pages are drawn dot by dot here.
vi.setConfig({ testTimeout: 40_000 });

interface Dots { data: Uint8Array | Uint8ClampedArray; width: number; height: number; kind: number }
interface PdfJs { getDocument(o: Record<string, unknown>): { promise: Promise<{ numPages: number; getPage(n: number): Promise<{ getOperatorList(): Promise<{ argsArray: unknown[][] }>; objs: { get(id: string, done: (dots: Dots) => void): void }; getTextContent(): Promise<{ items: { str?: string }[] }>; getAnnotations(): Promise<{ subtype?: string; url?: string }[]> }>; getOutline(): Promise<{ title: string }[] | null>; getFieldObjects(): Promise<Record<string, unknown> | null>; getMetadata(): Promise<{ info: Record<string, unknown> }> }> }; GlobalWorkerOptions: { workerSrc: string } }
const pdfjs = pdfjsModule as unknown as PdfJs;
pdfjs.GlobalWorkerOptions.workerSrc = pathToFileURL(resolve(import.meta.dirname, "../../reader/vendor/pdfjs/pdf.worker.min.mjs")).href;
const opened = (bytes: Uint8Array) => pdfjs.getDocument({ data: bytes.slice(), isEvalSupported: false, useSystemFonts: false, verbosity: 0, useWorkerFetch: false, disableFontFace: true, isOffscreenCanvasSupported: false }).promise;

const always = async () => true;
/** One page that draws /P across `w` by `h` points, whatever /P is. */
const onePage = (picture: string, w: number, h: number, more: Objects = {}): Uint8Array => classic({
  1: "<< /Type /Catalog /Pages 2 0 R >>", 2: "<< /Type /Pages /Count 1 /Kids [3 0 R] >>",
  3: "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /XObject << /P 5 0 R >> >> /Contents 4 0 R >>",
  4: stream(`q ${w} 0 0 ${h} 0 0 cm /P Do Q`), 5: picture, ...more,
});
const streamOf = (file: PdfFile, num: number) => { const value = file.object(num); if (!(value instanceof Stream)) throw new Error("no stream"); return value; };
/** The dots another reader finds, three bytes each. */
async function dotsOf(bytes: Uint8Array): Promise<{ w: number; h: number; at: (x: number, y: number) => number[] }> {
  const page = await (await opened(bytes)).getPage(1), { argsArray } = await page.getOperatorList(), id = argsArray.flat().find((arg): arg is string => typeof arg === "string" && /^(g_.*)?img_/.test(arg));
  if (!id) throw new Error("no picture");
  const { data, width: w, height: h, kind } = await new Promise<Dots>((ok) => page.objs.get(id, ok));
  const each = kind === 3 ? 4 : 3, stride = (w + 7) >> 3;
  return { w, h, at: (x, y) => kind === 1 ? Array(3).fill((data[y * stride + (x >> 3)] >> (7 - (x & 7))) & 1 ? 255 : 0) : [...data.slice((y * w + x) * each, (y * w + x) * each + 3)] };
}

const asPicture = ({ data, w, h, parts }: Raster, drawn: { w: number; h: number } | undefined, more: Partial<Picture> = {}): Picture => ({ w, h, packed: { how: "plain", bytes: data, bits: 8, parts }, plain: true, bytes: flate(data).length, ...(drawn ? { drawn } : {}), ...more });
const noJpeg: OpenJpeg = async () => { throw new Error("no JPEG here"); };
const A4 = { w: 595, h: 842 };

describe("pictures made smaller", () => {
  it("averages what falls into each dot, the same in pieces as in one go", () => {
    const wide = { data: Uint8Array.of(0, 100, 200, 40, 80, 120, 10, 20), w: 4, h: 2, parts: 1 as const };
    expect([...shrink(wide, 2, 1).data]).toEqual([Math.round((0 + 100 + 80 + 120) / 4), Math.round((200 + 40 + 10 + 20) / 4)]);
    // Three dots into two: the middle one is shared.
    expect([...shrink({ data: Uint8Array.of(0, 90, 240), w: 3, h: 1, parts: 1 }, 2, 1).data]).toEqual([30, 190]);
    const page = photo(301, 211), whole = shrink(page, 97, 64), into = shrinker(page, 97, 64);
    for (let y = 0; y < 211; y += 50) into.rows(page.data.subarray(y * 301 * 3), Math.min(50, 211 - y), 3);
    expect(into.done().data).toEqual(whole.data);
    expect(shrink(page, 301, 211)).toBe(page);
  });
  it("lets nothing that is hidden bleed into what shows", () => {
    const into = shrinker({ w: 4, h: 1, parts: 3 }, 2, 1);
    into.rows(Uint8Array.of(200, 10, 10, 0, 255, 0, 0, 255, 0, 0, 255, 0), 1, 3, Uint8Array.of(255, 0, 0, 0));
    expect([...into.done().data]).toEqual([200, 10, 10, 200, 10, 10]);
  });
  it("calls grey only what has no colour, however small", () => {
    const page = { data: new Uint8Array(400 * 400 * 3).fill(240), w: 400, h: 400, parts: 3 as const };
    expect(greyOf(page, 5)?.parts).toBe(1);
    for (let i = 0; i < 90; i++) page.data[i * 3] = 60;
    expect(greyOf(page, 5)).toBeUndefined();
  });
});

describe("how they are written", () => {
  it("writes a JPEG another reader opens, in grey and in colour", async () => {
    const page = photo(150, 93);
    for (const [raster, fine, near] of [[page, true, 4], [page, false, 6], [shrink({ data: Uint8Array.from({ length: 150 * 93 }, (_, i) => page.data[i * 3]), w: 150, h: 93, parts: 1 }, 150, 93), false, 4]] as const) {
      const jpeg = writeJpeg(raster, 90, fine), found = await dotsOf(onePage(stream(jpeg, `/Type /XObject /Subtype /Image /Width 150 /Height 93 /BitsPerComponent 8 /ColorSpace /Device${raster.parts === 1 ? "Gray" : "RGB"} /Filter /DCTDecode`), 150, 93));
      let off = 0;
      for (let y = 0; y < 93; y += 3) for (let x = 0; x < 150; x += 3) for (let c = 0; c < 3; c++) off += Math.abs(found.at(x, y)[c] - raster.data[(y * 150 + x) * raster.parts + (raster.parts === 3 ? c : 0)]);
      expect(off / (31 * 50 * 3)).toBeLessThan(near);
      expect([...jpeg.subarray(-2)]).toEqual([0xff, 0xd9]);
    }
    expect(writeJpeg(page, 40).length).toBeLessThan(writeJpeg(page, 80).length * 0.6);
  });
  it("writes a page of two colours as fax machines do, to the last dot", async () => {
    const next = chance(11);
    // Long runs of both, noise, an empty row, a full one, and widths that end inside a byte.
    for (const [w, h] of [[5300, 12], [333, 60], [8, 8], [1, 3]]) {
      const stride = (w + 7) >> 3, bits = new Uint8Array(stride * h), is = (x: number, y: number) => (bits[y * stride + (x >> 3)] >> (7 - (x & 7))) & 1;
      for (let y = 0; y < h; y++) for (let x = 0, on = y % 5 === 2, left = 0; x < w; x++) { if (left-- <= 0) { on = y % 7 === 3 ? false : y % 7 === 4 ? true : !on; left = Math.floor(next() ** 4 * (y % 3 ? 40 : 4000)); } if (on) bits[y * stride + (x >> 3)] |= 128 >> (x & 7); }
      const found = await dotsOf(onePage(stream(writeFax(bits, w, h), `/Type /XObject /Subtype /Image /Width ${w} /Height ${h} /BitsPerComponent 1 /ColorSpace /DeviceGray /Filter /CCITTFaxDecode /DecodeParms << /K -1 /Columns ${w} /Rows ${h} >>`), 100, 100));
      let wrong = 0;
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if ((found.at(x, y)[0] === 0 ? 1 : 0) !== is(x, y)) wrong++;
      expect({ w, h, wrong }).toEqual({ w, h, wrong: 0 });
    }
  });
  it("turns the grain of the paper into one colour and keeps a stamp red and a signature blue", () => {
    const page = print(600, 850, true), few = inFew(page)(16), at = (x: number, y: number) => { const dot = few.dots[y * 600 + x]; return [...few.colours.subarray(dot * 3, dot * 3 + 3)]; };
    const paper = few.dots.reduce((n, dot) => n + (dot ? 0 : 1), 0);
    expect(paper).toBeGreaterThan(600 * 850 * 0.7);
    const [r, g, b] = at(385, 748);
    expect(r).toBeGreaterThan(170); expect(g).toBeLessThan(70); expect(b).toBeLessThan(70);
    const [br, , bb] = at(100, 682);
    expect(bb - br).toBeGreaterThan(90);
  });
  it("packs dots and rows, and takes them apart again", () => {
    expect([...packDots(Uint8Array.of(1, 2, 3, 0, 1), 5, 1, 2)]).toEqual([0b01101100, 0b01000000]);
    const { data } = photo(40, 9), rows = lessRows(data, 120, 3);
    expect(plainRows(rows, { predictor: 15, columns: 40, parts: 3, bits: 8 })).toEqual(data);
    expect([...plainRows(Uint8Array.of(5, 1, 1, 9, 255, 0), { predictor: 2, columns: 3, parts: 1, bits: 8 })]).toEqual([5, 6, 7, 9, 8, 8]);
    expect(latin(fromLetters(raw("<~87cURD]i,\"Ebo80~>").slice(2)))).toBe("Hello World!");
    expect([...fromLetters(raw("z!!~>"))]).toEqual([0, 0, 0, 0, 0]);
    expect([...fromHex(raw("0aFF 7>"))]).toEqual([10, 255, 112]);
    expect([...fromRuns(Uint8Array.of(1, 7, 8, 254, 9, 128, 3))]).toEqual([7, 8, 9, 9, 9]);
  });
});

describe("what a picture is", () => {
  const kindOf = async (raster: Raster, more: Partial<Picture> = {}) => crunch(asPicture(raster, A4, more), noJpeg);
  it("gives a scanned page few colours and many dots, down to ink", async () => {
    const made = await kindOf(print(1200, 1700, true));
    expect(made?.kind).toBe("print");
    expect(made?.colour).toBe(true);
    const rungs = made?.rungs ?? [], keys = rungs.map(({ key }) => key);
    expect(keys.at(-1)).toMatch(/^ink/);
    expect(keys.some((key) => key.startsWith("few"))).toBe(true);
    expect(keys.some((key) => key.startsWith("jpeg"))).toBe(false);
    // Each one is lighter than all that are better.
    for (const [i, rung] of rungs.entries()) { expect(rung.bytes.length).toBe(rung.size); if (i) { expect(rung.size).toBeLessThan(rungs[i - 1].size); expect(rung.loss).toBeGreaterThanOrEqual(rungs[i - 1].loss); } expect(rung.w).toBeLessThanOrEqual(1200); }
  });
  it("gives a photo fewer dots and never few colours", async () => {
    const made = await kindOf(photo(1300, 900));
    expect(made?.kind).toBe("photo");
    expect(made?.rungs.filter(({ loss }) => loss).every(({ key }) => key.startsWith("jpeg"))).toBe(true);
  });
  it("leaves no stripes on a page with a shadow over it", async () => {
    const made = await kindOf(print(1200, 1700, false, 0.35));
    expect(made?.rungs.some(({ key }) => key.startsWith("few"))).toBe(false);
    expect(made?.rungs.at(-1)?.key).toMatch(/^ink/);
  });
  it("does not take a sky over a dark sea for paper in the shade", async () => {
    // Sixteen greys, as an old scanner gives them, with waves that look a little like lines of words.
    const w = 1200, h = 800, sea = new Uint8Array(w * h), next = chance(5);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) sea[y * w + x] = Math.round((y < h / 2 ? 205 - (y / h) * 30 : 78) / 17) * 17;
    for (let i = 0; i < 900; i++) { const at = (h / 2 + Math.floor(next() * (h / 2 - 6))) * w + Math.floor(next() * (w - 40)); for (let r = 0; r < 4; r++) sea.fill(102, at + r * w, at + r * w + 14 + next() * 24); }
    for (let mast = 0; mast < 9; mast++) for (let y = 220; y < 420; y++) sea.fill(17, y * w + 90 + mast * 125, y * w + 94 + mast * 125);
    const made = await crunch(asPicture({ data: sea, w, h, parts: 1 }, { w: 330, h: 220 }), noJpeg);
    expect(made?.rungs.some(({ key }) => key.startsWith("ink"))).toBe(false);
  });
  it("keeps red, green and amber apart however few the colours", async () => {
    // A list on a screen: lots of dark words, and small marks whose colour is what they say.
    const page = print(1200, 1700), marks = [[200, 60, 60], [46, 125, 80], [230, 150, 40]];
    for (let row = 0; row < 30; row++) for (let y = 0; y < 18; y++) for (let x = 0; x < 90; x++) page.data.set(marks[row % 3], ((140 + row * 40 + y) * 1200 + 1090 + x) * 3);
    expect(inFew(page)(4).faded).toBeGreaterThan(0.25);
    const rungs = (await kindOf(page))?.rungs ?? [], few = rungs.filter(({ key }) => key.startsWith("few"));
    expect(rungs.some(({ key }) => key.startsWith("ink"))).toBe(false);
    expect(few.length).toBeGreaterThan(0);
    for (const { write } of few) for (const mark of marks) {
      const palette = Array.from({ length: (write.palette?.length ?? 0) / 3 }, (_, i) => write.palette?.subarray(i * 3, i * 3 + 3) ?? []);
      expect(Math.min(...palette.map((c) => Math.hypot(c[0] - mark[0], c[1] - mark[1], c[2] - mark[2])))).toBeLessThan(45);
    }
  });
  it("never blows a small one up, and changes nothing whose size on the page is not known", async () => {
    const small = await crunch(asPicture(photo(120, 90), A4), noJpeg);
    expect(small?.rungs.every(({ w, h }) => w === 120 && h === 90)).toBe(true);
    const unknown = await crunch(asPicture(photo(400, 300), undefined), noJpeg);
    expect(unknown?.rungs.every(({ loss }) => loss === 0)).toBe(true);
    const fixed = await crunch(asPicture(photo(400, 300), A4, { fixed: true }), noJpeg);
    expect(fixed?.rungs.every(({ write }) => write.asWas)).toBe(true);
  });
  it("makes one again exactly as it was", async () => {
    const picture = asPicture(print(700, 1000, true), A4), made = await crunch(picture, noJpeg);
    for (const rung of made?.rungs ?? []) expect((await crunch(picture, noJpeg, undefined, rung.key))?.rungs.find(({ key }) => key === rung.key)?.bytes).toEqual(rung.bytes);
  });
});

describe("the search for a size", () => {
  const page = (cover = 1, scale = 1): Choice => ({ cover, ways: [[1000, 0], [200, 3], [130, 9], [90, 14], [60, 24], [33, 40]].map(([size, loss]) => ({ size: size * scale, loss })) });
  const book = Array.from({ length: 30 }, () => page());
  it("stays under it and uses what there is", () => {
    for (const room of [29_000, 6000, 4000, 2500, 1500, 990]) {
      const picks = fitted(book, room) ?? [];
      expect(sizeOf(book, picks)).toBeLessThanOrEqual(room);
      // No page could be better in what is left.
      const left = room - sizeOf(book, picks);
      for (const [i, pick] of picks.entries()) if (pick) expect(book[i].ways[pick - 1].size - book[i].ways[pick].size).toBeGreaterThan(left);
    }
  });
  it("says so when it can't be done", () => {
    expect(fitted(book, 989)).toBeUndefined();
    expect(sizeOf(book, lightest(book))).toBe(990);
  });
  it("lets the pages share it, and spoils none for the others", () => {
    const picks = fitted(book, 4500) ?? [];
    expect(Math.max(...picks) - Math.min(...picks)).toBeLessThanOrEqual(1);
  });
  it("takes what costs nothing first", () => {
    const all: Choice[] = [{ cover: 1, ways: [{ size: 900, loss: 0 }, { size: 500, loss: 0 }, { size: 100, loss: 4 }] }];
    expect(fitted(all, 2000)).toEqual([1]);
    expect(upTo(all, 0)).toEqual([1]);
    expect(worstOf(all, [2])).toBe(4);
  });
  it("gives up more of what is small on the page", () => {
    expect(fitted([page(1), page(0.02)], 1200)).toEqual([0, 1]);
  });
  it("cuts a file into parts that each fit", () => {
    const even = cutInto(30, 2, 16, (a, b) => b - a);
    expect(even).toEqual([[0, 15], [15, 30]]);
    // The first pages are the heavy ones.
    const heavyFirst = cutInto(10, 2, 12, (a, b) => { let n = 0; for (let i = a; i < b; i++) n += i < 3 ? 4 : 1; return n; });
    expect(heavyFirst).toEqual([[0, 3], [3, 10]]);
    expect(cutInto(10, 2, 3, (a, b) => b - a)).toBeUndefined();
    expect(cutInto(3, 3, 5, () => 9)).toBeUndefined();
  });
});

describe("how large a picture is drawn", () => {
  const walk = async (contents: string, more: Objects = {}, page = "", kit = "/XObject << /P 5 0 R /F 6 0 R >>") => {
    const file = new PdfFile(classic({ 1: "<< /Type /Catalog /Pages 2 0 R >>", 2: "<< /Type /Pages /Count 1 /Kids [3 0 R] >>", 3: `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Resources << ${kit} >> /Contents 4 0 R ${page} >>`, 4: stream(contents), 5: stream("x", "/Type /XObject /Subtype /Image /Width 1 /Height 1"), ...more }));
    return walkPages(file, always);
  };
  it("follows what is saved, restored and turned", async () => {
    const found = await walk("q 2 0 0 2 0 0 cm q 50 0 0 40 5 5 cm /P Do Q Q q 0 300 -200 0 0 0 cm /P Do Q 10 0 0 10 0 0 cm /P Do"), drawn = found?.pictures.get(5);
    expect([drawn?.w, drawn?.h]).toEqual([300, 200]);
    expect(drawn?.cover).toBeCloseTo((300 * 200) / (600 * 800));
    expect([...(drawn?.pages ?? [])]).toEqual([0]);
  });
  it("goes into drawings inside drawings, tiles and stamps", async () => {
    const form = stream("q 30 0 0 20 0 0 cm /P Do Q", "/Type /XObject /Subtype /Form /BBox [0 0 100 100] /Matrix [3 0 0 3 0 0] /Resources << /XObject << /P 5 0 R >> >>");
    expect((await walk("2 0 0 2 0 0 cm /F Do", { 6: form }))?.pictures.get(5)).toMatchObject({ w: 180, h: 120 });
    const tile = stream("80 0 0 70 0 0 cm /P Do", "/Type /Pattern /PatternType 1 /Matrix [2 0 0 2 0 0] /Resources << /XObject << /P 5 0 R >> >>");
    expect((await walk("0 0 m", { 7: tile }, "", "/Pattern << /T 7 0 R >>"))?.pictures.get(5)).toMatchObject({ w: 160, h: 140 });
    const stamp = { 6: form, 8: "<< /Type /Annot /Subtype /Stamp /Rect [0 0 500 500] /AP << /N 6 0 R >> >>" };
    expect((await walk("", stamp, "/Annots [8 0 R]"))?.pictures.get(5)?.w).toBeGreaterThanOrEqual(30 * 3 * 5);
  });
  it("reads past words, a picture in the page itself, and larger units", async () => {
    const found = await walk("BT (100 0 0 100 0 0 cm /P Do) Tj ET BI /W 2 /H 1 /BPC 8 /CS /G ID \x01Q EI\nq 60 0 0 40 0 0 cm /P Do Q", {}, "/UserUnit 2");
    expect(found?.pictures.get(5)).toMatchObject({ w: 120, h: 80 });
  });
  it("owns up to a page it can't read, and ends on a drawing that draws itself", async () => {
    const odd = await walk("/F Do 9 0 0 9 0 0 cm /P Do", { 6: stream("zz", "/Type /XObject /Subtype /Form /Filter /LZWDecode") });
    expect([...(odd?.unsure ?? [])]).toEqual([0]);
    const loop = stream("1.5 0 0 1.5 0 0 cm /F Do /P Do", "/Type /XObject /Subtype /Form /Resources << /XObject << /P 5 0 R /F 6 0 R >> >>");
    expect((await walk("/F Do", { 6: loop }))?.unsure.size).toBe(1);
  });
});

describe("what a file says of a picture", () => {
  const read = (dict: string, data: string | Uint8Array = "x", more: Objects = {}) => { const file = new PdfFile(onePage(stream(data, `/Type /XObject /Subtype /Image ${dict}`), 100, 100, more)); return pictureOf(file, streamOf(file, 5), A4); };
  it("leaves alone what it can't open with certainty, and says why", () => {
    expect(read("/Width 4 /Height 4 /BitsPerComponent 8 /ColorSpace /DeviceCMYK")).toEqual({ left: "print colours" });
    expect(read("/Width 4 /Height 4 /BitsPerComponent 8 /ColorSpace [/Separation /Gold /DeviceCMYK 9 0 R]")).toEqual({ left: "print colours" });
    expect(read("/Width 4 /Height 4 /Filter /JPXDecode")).toEqual({ left: "already packed" });
    expect(read("/Width 4 /Height 4 /BitsPerComponent 1 /ColorSpace /DeviceGray /Filter [/FlateDecode /JBIG2Decode]")).toEqual({ left: "already packed" });
    expect(read("/Width 4 /Height 4 /BitsPerComponent 8 /ColorSpace [/Lab << /WhitePoint [1 1 1] >>]")).toEqual({ left: "odd" });
    expect(read("/Width 90000 /Height 90000 /BitsPerComponent 8 /ColorSpace /DeviceRGB")).toEqual({ left: "odd" });
    expect(read("/Width 4 /Height 4 /BitsPerComponent 8 /ColorSpace /DeviceRGB /Filter /FlateDecode /DecodeParms << /Predictor 15 /Colors 1 /Columns 4 >>")).toEqual({ left: "odd" });
  });
  it("only packs again what has a colour that is not painted, or was mixed with its edge", () => {
    expect(read("/Width 4 /Height 4 /BitsPerComponent 8 /ColorSpace /DeviceRGB /Mask [0 0 0 0 0 0]")).toMatchObject({ picture: { fixed: true } });
    expect(read("/Width 4 /Height 4 /BitsPerComponent 8 /ColorSpace /DeviceRGB /SMask 6 0 R", "x", { 6: stream("x", "/Subtype /Image /Width 4 /Height 4 /ColorSpace /DeviceGray /BitsPerComponent 8 /Matte [0 0 0]") })).toMatchObject({ picture: { fixed: true } });
    expect(read("/Width 4 /Height 4 /BitsPerComponent 8 /ColorSpace /DeviceGray /Decode [1 0]")).toMatchObject({ picture: { over: true } });
    expect(read("/Width 4 /Height 4 /BitsPerComponent 8 /ColorSpace /DeviceGray /Decode [0.2 0.8]")).toMatchObject({ picture: { fixed: true } });
  });
  it("comes out the same for another reader: turned over, with few colours, with an edge that fades", async () => {
    const page = shrink(print(300, 424, true), 300, 424), over = { ...page, data: page.data.map((v) => 255 - v) }, palette = Uint8Array.from({ length: 768 }, (_, i) => (i % 3 === 1 ? 255 - Math.floor(i / 3) : Math.floor(i / 3)));
    const grey = Uint8Array.from({ length: 300 * 424 }, (_, i) => page.data[i * 3 + 1]);
    const all = [
      { dict: "/ColorSpace /DeviceRGB /Decode [1 0 1 0 1 0]", data: over.data, want: (i: number) => [...page.data.subarray(i * 3, i * 3 + 3)] },
      { dict: `/ColorSpace [/Indexed /DeviceRGB 255 <${Buffer.from(palette).toString("hex")}>]`, data: grey, want: (i: number) => [...palette.subarray(grey[i] * 3, grey[i] * 3 + 3)] },
      { dict: "/ColorSpace /DeviceGray /SMask 6 0 R", data: grey, want: (i: number) => [grey[i], grey[i], grey[i]] },
    ];
    for (const { dict, data, want } of all) {
      const veil = { 6: stream(flate(Uint8Array.from({ length: 300 * 424 }, (_, i) => Math.min(255, (i % 300) * 2))), "/Type /XObject /Subtype /Image /Width 300 /Height 424 /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode") };
      const file = new PdfFile(onePage(stream(flate(data), `/Type /XObject /Subtype /Image /Width 300 /Height 424 /BitsPerComponent 8 /Filter /FlateDecode ${dict}`), 595, 842, veil)), was = streamOf(file, 5), known = pictureOf(file, was, A4);
      if ("left" in known) throw new Error(known.left);
      const made = await crunch(known.picture, noJpeg), rungs = made?.rungs.filter(({ loss }) => loss < 5) ?? [];
      expect(rungs.length).toBeGreaterThan(0);
      for (const rung of rungs) {
        const tidied = await tidy(file, new Uint8Array(1), always), out = tidied === "loose" ? undefined : await tidied?.compose(new Map([[5, rewritten(file, was, rung, known.base)]]), true), found = await dotsOf(out?.all() ?? new Uint8Array());
        let off = 0, n = 0;
        for (let y = 2; y < 424; y += 7) for (let x = dict.includes("SMask") ? 20 : 2; x < 300; x += 7, n++) { const one = found.at(Math.floor((x * found.w) / 300), Math.floor((y * found.h) / 424)); for (const [c, v] of want(y * 300 + x).entries()) off += Math.abs(one[c] - v); }
        expect({ dict: dict.slice(0, 30), key: rung.key, off: off / n / 3 < 9 }).toEqual({ dict: dict.slice(0, 30), key: rung.key, off: true });
      }
    }
  });
});

describe("the whole file written again", () => {
  const RICH: Objects = {
    1: "<< /Type /Catalog /Pages 2 0 R /Outlines 20 0 R /AcroForm << /Fields [15 0 R 16 0 R] /SigFlags 3 /DR << /Font << /H 9 0 R >> >> >> /Lang (en) /PieceInfo << /Tool << /Private 30 0 R >> >> >>",
    2: "<< /Type /Pages /Count 2 /Kids [3 0 R 4 0 R] /MediaBox [0 0 300 400] >>",
    3: "<< /Type /Page /Parent 2 0 R /Contents 6 0 R /Resources << /Font << /F 9 0 R >> /XObject << /P 11 0 R >> >> /Annots [14 0 R 15 0 R 16 0 R] /Thumb 30 0 R >>",
    4: "<< /Type /Page /Parent 2 0 R /Contents 7 0 R /Resources << /Font << /F 10 0 R >> /XObject << /P 12 0 R >> >> >>",
    6: stream("BT /F 20 Tf 10 300 Td (First page) Tj ET ".repeat(6)), 7: stream("BT /F 20 Tf 10 300 Td (Second page) Tj ET"),
    9: "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>", 10: "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    11: stream(photo(20, 20).data, "/Type /XObject /Subtype /Image /Width 20 /Height 20 /BitsPerComponent 8 /ColorSpace /DeviceRGB"), 12: stream(photo(20, 20).data, "/Type /XObject /Subtype /Image /Width 20 /Height 20 /BitsPerComponent 8 /ColorSpace /DeviceRGB"),
    14: "<< /Type /Annot /Subtype /Link /Rect [0 0 50 50] /A << /S /URI /URI (https://example.com/a) >> >>",
    15: "<< /Type /Annot /Subtype /Widget /FT /Tx /T (name) /V (Mara) /Rect [0 60 50 80] /AP << /N 18 0 R >> >>",
    16: "<< /Type /Annot /Subtype /Widget /FT /Sig /T (sign) /V 17 0 R /Rect [0 90 50 99] /AP << /N 19 0 R >> >>",
    17: "<< /Type /Sig /Contents <00FF> /ByteRange [0 1 2 3] >>",
    18: stream("0 0 10 10 re f % the look of a field, long enough to be worth packing. ".repeat(3), "/Type /XObject /Subtype /Form /BBox [0 0 50 20]"), 19: stream("0 0 10 10 re f % the look of a field, long enough to be worth packing. ".repeat(3), "/Type /XObject /Subtype /Form /BBox [0 0 50 20]"),
    20: "<< /Type /Outlines /First 21 0 R /Last 21 0 R /Count 1 >>", 21: "<< /Title (Second) /Parent 20 0 R /Dest [4 0 R /Fit] >>",
    30: stream("PRIVATE".repeat(300)), 31: stream("OLDWORDS".repeat(300)),
  };
  const again = async (objects: Objects, trailer = "/Info << /Title (A lease) >>") => {
    const source = classic(objects, trailer), file = new PdfFile(source), tidied = await tidy(file, source, always);
    if (!tidied || tidied === "loose") throw new Error("stopped");
    return { source, tidied, out: (await tidied.compose(new Map(), false)).all() };
  };
  it("keeps the words, links, bookmarks and fields, and leaves out what nothing uses", async () => {
    const { source, tidied, out } = await again(RICH), book = await opened(out);
    expect(out.length).toBeLessThan(source.length / 2);
    expect(latin(out)).not.toMatch(/PRIVATE|OLDWORDS/);
    expect(tidied.weights.left).toBeGreaterThan(2000);
    expect(book.numPages).toBe(2);
    expect((await (await book.getPage(1)).getTextContent()).items.map((item) => item.str).join("")).toMatch(/First page/);
    expect((await (await book.getPage(1)).getAnnotations()).map((note) => note.subtype).sort()).toEqual(["Link", "Stamp", "Widget"]);
    expect((await (await book.getPage(1)).getAnnotations())[0]?.url).toBe("https://example.com/a");
    expect((await book.getOutline())?.map(({ title }) => title)).toEqual(["Second"]);
    expect(Object.keys(await book.getFieldObjects() ?? {})).toEqual(["name"]);
    expect((await book.getMetadata()).info.Title).toBe("A lease");
  });
  it("keeps the same picture and the same font once, and two looks of fields apart", async () => {
    const { tidied, out } = await again(RICH), file = new PdfFile(out);
    expect(tidied.pictures).toHaveLength(1);
    expect(tidied.pictures[0]?.also).toHaveLength(1);
    const thing = (page: number, kind: string, key: string) => file.dict(file.dict(file.pages[page].dict.get("Resources"))?.get(kind))?.get(key);
    expect((thing(0, "XObject", "P") as Ref).num).toBe((thing(1, "XObject", "P") as Ref).num);
    expect((thing(0, "Font", "F") as Ref).num).toBe((thing(1, "Font", "F") as Ref).num);
    const looks = (file.array(file.pages[0].dict.get("Annots")) ?? []).slice(1).map((note) => (file.dict(file.dict(note)?.get("AP"))?.get("N") as Ref | undefined)?.num);
    expect(new Set(looks).size).toBe(2);
  });
  it("lets a broken signature claim nothing", async () => {
    const { tidied, out } = await again(RICH), file = new PdfFile(out), form = file.dict(file.root.get("AcroForm"));
    expect(tidied.signed).toBe(true);
    expect(form?.has("SigFlags")).toBe(false);
    expect(file.array(form?.get("Fields"))).toHaveLength(1);
    expect(latin(out)).not.toMatch(/ByteRange/);
  });
  it("is no longer an archive's file once a picture looks different, and still is when nothing does", async () => {
    const xmp = `<x:xmpmeta><rdf:Description xmlns:pdfaid="http://www.aiim.org/pdfa/ns/id/" pdfaid:part="1" pdfaid:conformance="B" dc:format="application/pdf"/></x:xmpmeta>`;
    const { tidied, out } = await again({ ...RICH, 1: RICH[1].replace("/Lang", "/Metadata 32 0 R /Lang"), 32: stream(xmp, "/Type /Metadata /Subtype /XML") }, "/ID [<AA> <AA>]");
    expect(tidied.archive).toBe(1);
    // The first kind of archive knows no packed tables.
    expect(latin(out)).toMatch(/^%PDF-1\.4/); expect(latin(out)).toMatch(/\nxref\n/); expect(latin(out)).toContain('pdfaid:part="1"');
    const changed = latin((await tidied.compose(new Map(), true)).all());
    expect(changed).not.toMatch(/pdfaid:(part|conformance)/);
    expect(changed).toContain('dc:format="application/pdf"');
    expect((await opened(raw(changed))).numPages).toBe(2);
  });
  it("writes one that was written so the same again", async () => {
    const { out } = await again(RICH), file = new PdfFile(out), twice = await tidy(file, out, always), last = twice && twice !== "loose" ? (await twice.compose(new Map(), false)).all() : new Uint8Array();
    expect(Math.abs(last.length - out.length)).toBeLessThan(80);
    expect((await opened(last)).numPages).toBe(2);
  });
  it("stops when it is told to", async () => {
    const source = classic(RICH);
    expect(await tidy(new PdfFile(source), source, async () => false)).toBeUndefined();
    expect(await walkPages(new PdfFile(source), async () => false)).toBeUndefined();
  });
  it("never throws anything unexpected at a damaged file", async () => {
    const source = classic(RICH), next = chance(5);
    for (let round = 0; round < 250; round++) {
      const bad = source.slice(0, round % 5 ? source.length : Math.floor(source.length * next()));
      for (let i = 0; i < 1 + round % 9 && bad.length; i++) bad[Math.floor(next() * bad.length)] = Math.floor(next() * 256);
      let pages: number;
      try { pages = new PdfFile(bad).pages.length; } catch { continue; }
      const book = await Book.of("Bad.pdf", bad, () => true), out = await book.look({ way: "same", limit: 0, split: false }, () => true);
      expect(new PdfFile(out.all()).pages.length).toBe(pages);
    }
  });
});

describe("one PDF, all the way", () => {
  const go = () => true;
  it("weighs every wish as the file it becomes, and makes that very file", async () => {
    const book = await Book.of("Papers/Lease.pdf", scan(4), go);
    await book.crunch(go, () => {});
    const plans = { screen: await book.plan({ way: "screen", limit: 0, split: false }), same: await book.plan({ way: "same", limit: 0, split: false }) };
    const least = await book.plan({ way: "form", limit: 5000, split: false });
    if (plans.screen.kind !== "made" || plans.same.kind !== "made" || least.kind !== "made") throw new Error("nothing made");
    expect(plans.same.same).toBe(true); expect(plans.same.worst).toBeUndefined();
    expect(plans.screen.size).toBeLessThan(plans.same.size);
    expect(least.over).toBe(true);
    for (const limit of [Math.ceil(least.size * 1.02), Math.ceil(least.size * 1.8), Math.ceil(plans.screen.size * 1.5)]) {
      const want = { way: "form", limit, split: false } as const, plan = await book.plan(want), [output] = await book.make(want, go, () => {});
      expect(plan.kind === "made" && !plan.over).toBe(true);
      expect(output.pieces.length).toBeLessThanOrEqual(limit);
      expect(plan.kind === "made" && plan.size).toBe(output.pieces.length);
      expect((await opened(output.pieces.all())).numPages).toBe(4);
    }
    expect(least.ink).toEqual([0, 1, 2, 3]);
  });
  it("offers several files where one can't be small enough, and keeps each under the size", async () => {
    const book = await Book.of("Lease.pdf", scan(4), go);
    await book.crunch(go, () => {});
    const least = await book.plan({ way: "form", limit: 5000, split: false });
    if (least.kind !== "made") throw new Error("nothing made");
    const limit = Math.ceil(least.size * 0.62), one = await book.plan({ way: "form", limit, split: false }), want = { way: "form", limit, split: true } as const, plan = await book.plan(want), outputs = await book.make(want, go, () => {});
    expect(one).toMatchObject({ kind: "made", over: true, files: 2 });
    expect(plan).toMatchObject({ kind: "made", parts: true, files: 2 });
    expect(outputs.map(({ pages }) => pages)).toEqual([2, 2]);
    for (const { pieces, pages } of outputs) { expect(pieces.length).toBeLessThanOrEqual(limit); expect((await opened(pieces.all())).numPages).toBe(pages); }
  });
  it("makes nothing where nothing is gained, and asks for no copy of one that fits", async () => {
    const small = await Book.of("Note.pdf", classic({ 1: "<< /Type /Catalog /Pages 2 0 R >>", 2: "<< /Type /Pages /Count 1 /Kids [3 0 R] >>", 3: "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 400] >>" }), go);
    await small.crunch(go, () => {});
    expect(await small.plan({ way: "screen", limit: 0, split: false })).toEqual({ kind: "small", fits: false });
    expect(await small.plan({ way: "form", limit: 1_000_000, split: false })).toEqual({ kind: "small", fits: true });
  });
  it("says in words why a locked one is refused", async () => {
    await expect(Book.of("Slip.pdf", classic({ 1: "<< /Type /Catalog /Pages 2 0 R >>", 2: "<< /Type /Pages /Count 0 /Kids [] >>", 3: "<< /Filter /Standard >>" }, "/Encrypt 3 0 R"), go)).rejects.toThrow(/locked, with a password or against changes\. Save it without the lock/);
  });
});

describe("what is said", () => {
  const weights = { all: 38_000_000, pictures: 0, fonts: 0, whole: 0, tucked: 0, drawing: 0, left: 0, older: false }, MB = 1024 * 1024;
  it("says where the weight is", () => {
    const photos = [{ kind: "photo" as const, pages: [0, 1, 2], bytes: 30 * MB, full: false }, { kind: "print" as const, pages: [5], bytes: 2 * MB, full: false }];
    expect(heavy({ ...weights, all: 38 * MB, pictures: 32 * MB, fonts: 4 * MB, whole: 2 }, photos, 12).map(({ line, more }) => [line, more])).toEqual([
      ["Photos on 4 pages are 32 of the 38 MB", undefined], ["Fonts are 4.0 of the 38 MB", "2 are inside in full. They stay, so the text looks the same everywhere."],
    ]);
    const scans = Array.from({ length: 30 }, (_, i) => ({ kind: "print" as const, pages: [i], bytes: MB, full: true, dots: 300 }));
    expect(heavy({ ...weights, all: 30 * MB, pictures: 30 * MB }, scans, 30)).toEqual([{ icon: "image", line: "30 scanned pages are nearly all of the 30 MB", more: "They have 300 dots to the inch. Print is just as easy to read with 200." }]);
    expect(heavy({ ...weights, all: 10 * MB, left: 3 * MB, older: true }, [], 2)[0]?.line).toBe("An older version is still in the file, 3.0 MB");
    expect(heavy({ ...weights, all: 10 * MB, pictures: 9 * MB }, [{ kind: undefined, pages: [0], bytes: 9 * MB, full: false, left: "print colours" }], 1)[0]?.more).toBe("9.0 MB of it stays as it is, in colours meant for a printer.");
  });
  it("warns of what is lost, and only of that", () => {
    const plan: Plan = { kind: "made", size: 1, ink: [0, 1, 2], same: false, worst: 0 };
    expect(notes({ signed: true, archive: true, plan, pages: 9 })).toEqual(["Pages 1 to 3 become black and white to fit. A stamp or a signature loses its colour.", "It is signed digitally. The copy shows the signature but no longer proves it, so keep the original.", "It is made for an archive (PDF/A). The copy is not."]);
    expect(notes({ signed: false, archive: true, plan: { ...plan, ink: [], same: true }, pages: 9 })).toEqual([]);
    expect(notes({ signed: true, archive: true, plan: { kind: "small", fits: true }, pages: 9 })).toEqual([]);
  });
  it("names the copies", () => {
    expect(smallerName("Papers/Contract.pdf")).toBe("Contract (smaller).pdf");
    expect(smallerName("Scan.PDF", { at: 1, of: 2 })).toBe("Scan (smaller, 1 of 2).pdf");
    expect(worthIt(1_000_000, 980_000)).toBe(false); expect(worthIt(20_000, 12_000)).toBe(false); expect(worthIt(1_000_000, 900_000)).toBe(true);
  });
  it("looks where the smallest print changed", () => {
    const w = 200, h = 960, was = new Uint8ClampedArray(w * h * 4).fill(255), now = was.slice(), dark = (from: Uint8ClampedArray, x: number, y: number, v: number) => from.fill(v, (y * w + x) * 4, (y * w + x) * 4 + 3);
    for (let y = 0; y < 20; y++) for (let x = 0; x < w; x++) { if (x % 4 < 2) { dark(was, x, 100 + y, 0); dark(now, x, 100 + y, 0); } if (x % 8 < 4) { dark(was, x, 700 + y, 0); dark(now, x, 700 + y, 90); } }
    // The first lines are finer, and the same as before.
    expect(busiest(was, now, w, h).y).toBeCloseTo(0.74, 1);
    expect(busiest(was, was, w, h)).toEqual({ x: 0.5, y: 0.5 });
  });
});

describe("the job", () => {
  const pieces = (length: number) => ({ length }) as Pieces, watch = (go = () => true): JobWatch => ({ go, progress: () => {}, moved: () => {}, words: (e) => String((e as Error).message) });
  const disk = (fail?: string) => { const there: string[] = []; const save: SaveDisk["save"] = async (folder, name) => { if (name === fail) throw new Error("The disk is full."); there.push(`${folder}/${name}`); return `${folder}/${name}`; }; return { there, save, drop: async (path: string) => { there.splice(there.indexOf(path), 1); } }; };
  it("saves one beside the original and says what it weighs", async () => {
    const on = disk(), done = await runSmaller([{ path: "Papers/Lease.pdf", size: 9000, make: async () => [{ pieces: pieces(3000), pages: 3 }] }], on, watch(), 0);
    expect(on.there).toEqual(["Papers/Lease (smaller).pdf"]);
    expect(done).toMatchObject({ kind: "copy", total: 1, done: [{ from: "Papers/Lease.pdf", to: "Papers/Lease (smaller).pdf" }], ready: { before: 9000, after: 3000, show: "Papers/Lease (smaller).pdf" } });
  });
  it("leaves no half of a split behind", async () => {
    const on = disk("Lease (smaller, 2 of 2).pdf"), done = await runSmaller([{ path: "P/Lease.pdf", size: 9, make: async () => [{ pieces: pieces(1), pages: 1 }, { pieces: pieces(1), pages: 1 }] }], on, watch(), 5e6);
    expect(on.there).toEqual([]);
    expect(done).toMatchObject({ done: [], failed: [{ path: "P/Lease.pdf", why: "The disk is full." }], said: "No copy was made.", missed: "1 PDF has no smaller copy" });
  });
  it("goes on after one that fails, and stops when told", async () => {
    const good = { size: 9, make: async () => [{ pieces: pieces(4), pages: 1 }] }, bad = { path: "P/b.pdf", size: 9, make: async () => { throw new Error("It changed."); } };
    expect(await runSmaller([{ path: "P/a.pdf", ...good }, bad, { path: "P/c.pdf", ...good }], disk(), watch(), 0)).toMatchObject({ total: 3, done: [{}, {}], failed: [{}], said: expect.stringMatching(/^Made 2 smaller copies beside the originals\./) });
    let left = 1;
    expect(await runSmaller([{ path: "P/a.pdf", ...good, make: async () => { left = 0; return good.make(); } }, { path: "P/c.pdf", ...good }], disk(), watch(() => left > 0), 0)).toMatchObject({ stopped: true, done: [{}] });
  });
});

