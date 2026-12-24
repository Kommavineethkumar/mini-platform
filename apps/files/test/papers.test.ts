// Photos of papers to a PDF (Labs): where the paper is, laying it flat, the light, the PDF's bytes, the order and the name.
import { describe, expect, it } from "vitest";
import { findPaper, SURE_ENOUGH } from "../src/papers/find";
import { distance, flatSize, inset, isConvex, orderCorners, scaleQuad, throughWarp, trueRatio, turnQuad, warpTo, WHOLE, type Pt, type Quad, type Raster } from "../src/papers/geometry";
import { drawScale, flatPage, flatPageInSteps, readPhoto, shapeOf } from "../src/papers/make";
import { bareJpeg, jpegFacts, pageFor, snapRatio, writePdf } from "../src/papers/pdf";
import { fileNameOf, inOrder, leaveOut, leftWords, likelyPapers, MAX_PDF_BYTES, movePage, nameProblem, pdfName, putIn, shareOf, sharedName, takenWith, type Item, type Page } from "../src/papers/plan";
import { cleanEdges, lightOf, looksPrinted, toneRows } from "../src/papers/tone";

// ---- a made-up photo: a table with grain, sheets with lines of print seen through a real lens, light that falls off ----

const { SQRT2 } = Math;
/** The value, or the test ends here. */
function sure<T>(value: T | null | undefined): T { if (value === null || value === undefined) throw new Error("nothing there"); return value; }
let seed = 1;
const random = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
type Colour = [number, number, number];
interface Sheet { at: Quad; colour?: Colour; ink?: number; ruled?: boolean }
interface Scene { w?: number; h?: number; table?: Colour; grain?: number; sheets?: Sheet[]; light?: (x: number, y: number) => number }

/** Print on a page, in shares of its size: lines of words with gaps, a heading, a band. */
function printAt(u: number, v: number, ruled: boolean): boolean {
  if (ruled && v > 0.3 && v < 0.7 && u > 0.1 && u < 0.9) return Math.abs(((v - 0.3) * 10) % 1) < 0.06 || [0.1, 0.4, 0.7, 0.9].some((x) => Math.abs(u - x) < 0.004);
  if (u < 0.1 || u > 0.88 || v < 0.08 || v > 0.82) return false;
  const line = (v * 34) % 1, word = Math.sin(u * 61 + Math.floor(v * 34) * 7);
  return line < 0.34 && word > -0.55;
}
function photo({ w = 600, h = 800, table = [120, 84, 52], grain = 6, sheets = [], light = () => 1 }: Scene): Raster {
  seed = 7;
  const rgba = new Uint8ClampedArray(w * h * 4);
  const back = sheets.map((s) => ({ ...s, warp: warpTo(s.at) as NonNullable<ReturnType<typeof warpTo>> }));
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let c: Colour = [...table], print = false;
    const wood = Math.sin(x * 0.21 + Math.sin(y * 0.012) * 2) * 5;
    c = [c[0] + wood, c[1] + wood, c[2] + wood];
    for (const sheet of back) {
      const p = unwarp(sheet.warp, x, y);
      if (!p || p.x < 0 || p.y < 0 || p.x > 1 || p.y > 1) continue;
      c = [...(sheet.colour ?? [236, 234, 228])] as Colour;
      print = printAt(p.x, p.y, !!sheet.ruled);
      if (print) { const ink = sheet.ink ?? 45; c = [ink, ink, ink + 4]; }
    }
    const l = light(x / w, y / h), i = (y * w + x) * 4, n = (random() - 0.5) * 2 * grain;
    for (let ch = 0; ch < 3; ch++) rgba[i + ch] = ((c as number[])[ch] ?? 0) * l + n;
    rgba[i + 3] = 255;
  }
  return { rgba, w, h };
}
/** Where on the sheet a point of the photo is. */
function unwarp([a, b, c, d, e, f, g, h]: NonNullable<ReturnType<typeof warpTo>>, x: number, y: number): Pt | null {
  const m = [a - g * x, b - h * x, d - g * y, e - h * y] as const, det = m[0] * m[3] - m[1] * m[2];
  return Math.abs(det) < 1e-12 ? null : { x: ((x - c) * m[3] - (y - f) * m[1]) / det, y: ((y - f) * m[0] - (x - c) * m[2]) / det };
}
/** A sheet `wide` by `tall` on a table, seen by a phone's lens: turned, leaning and away by so much. */
function seen(wide: number, tall: number, { lean = 0.4, roll = 0.1, side = 0, away = 2.2, w = 600, h = 800 } = {}): Quad {
  const f = 0.8 * Math.max(w, h);
  return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([sx = 0, sy = 0]) => {
    let x = (sx * wide) / 2, y = (sy * tall) / 2, z = 0;
    [x, y] = [x * Math.cos(roll) - y * Math.sin(roll), x * Math.sin(roll) + y * Math.cos(roll)];
    [y, z] = [y * Math.cos(lean), -y * Math.sin(lean)];
    [x, z] = [x * Math.cos(side) + z * Math.sin(side), -x * Math.sin(side) + z * Math.cos(side)];
    return { x: w / 2 + (f * x) / (away + z), y: h / 2 + (f * y) / (away + z) };
  }) as unknown as Quad;
}
const worst = (found: Quad | undefined, real: Quad, w = 600, h = 800) => found ? Math.max(...scaleQuad(found, w, h).map((p, i) => distance(p, real[i] as Pt))) : Number.POSITIVE_INFINITY;
const A4 = [1, SQRT2] as const;
const shade = (x: number, y: number) => (1 - 0.3 * y) * (x + y > 1.35 ? 0.62 : x + y > 1.2 ? 1 - ((x + y - 1.2) / 0.15) * 0.38 : 1);

describe("finding the paper", () => {
  const cases: [string, Scene & { real: Quad }][] = [];
  const add = (name: string, real: Quad, scene: Scene = {}, sheet: Partial<Sheet> = {}) => cases.push([name, { ...scene, real, sheets: [{ at: real, ...sheet }] }]);
  add("flat on a table", seen(...A4, { lean: 0, roll: 0 }));
  add("turned and leaning", seen(...A4, { lean: 0.6, roll: 0.22, side: 0.15 }));
  add("in the photographer's shadow", seen(...A4), { light: shade });
  add("white on a pale desk", seen(...A4), { table: [214, 211, 204] });
  add("a dim room, much grain", seen(...A4), { light: () => 0.3, grain: 9 });
  add("lying down", seen(SQRT2, 1, { roll: 0.08, away: 2.6 }));
  add("a till receipt", seen(0.42, 1.3, { roll: -0.12 }));
  add("a ruled form", seen(...A4, { roll: -0.05 }), {}, { ruled: true });
  it.each(cases)("%s", (_, scene) => {
    const found = findPaper(photo(scene));
    expect(found?.sure).toBeGreaterThan(SURE_ENOUGH);
    expect(worst(found?.quad, scene.real)).toBeLessThan(4);
  });
  it("two papers: one of them whole, never the space round both", () => {
    const left = seen(1, SQRT2, { roll: 0.03, away: 3.3 }).map((p) => ({ x: p.x - 110, y: p.y })) as unknown as Quad, right = seen(0.6, 1, { roll: -0.06, away: 3.3 }).map((p) => ({ x: p.x + 180, y: p.y + 20 })) as unknown as Quad;
    const found = findPaper(photo({ sheets: [{ at: left }, { at: right }] }));
    expect(Math.min(worst(found?.quad, left), worst(found?.quad, right))).toBeLessThan(4);
  });
  it("a sheet that goes out of view keeps the photo's own edge as its side", () => {
    const real: Quad = [{ x: -60, y: 90 }, { x: 480, y: 70 }, { x: 510, y: 860 }, { x: -90, y: 870 }], found = findPaper(photo({ sheets: [{ at: real }] }));
    const [tl, tr, br, bl] = scaleQuad(found?.quad ?? WHOLE, 600, 800);
    expect(Math.max(tl.x, bl.x)).toBeLessThan(5);
    expect(Math.min(br.y, bl.y)).toBeGreaterThan(794);
    expect(distance(tr, real[1])).toBeLessThan(5);
  });
  it("cuts nothing where there is no paper", () => {
    expect(readPhoto(photo({}))).toEqual({ paper: false });
    // Hills under a sky: strong lines, no sheet.
    const hills = photo({ table: [90, 140, 200], grain: 4 });
    for (let y = 430; y < 800; y++) for (let x = 0; x < 600; x++) if (y > 430 + 60 * Math.sin(x / 90)) { const i = (y * 600 + x) * 4; hills.rgba[i] = 52; hills.rgba[i + 1] = 92; hills.rgba[i + 2] = 48; }
    expect(readPhoto(hills)).toEqual({ paper: false });
    expect(readPhoto({ rgba: new Uint8ClampedArray(600 * 800 * 4).fill(255), w: 600, h: 800 })).toEqual({ paper: false });
  });
  it("a paper that fills the photo has no edges to find, and is still one to clean", () => {
    const fills: Quad = [{ x: -40, y: -40 }, { x: 650, y: -30 }, { x: 640, y: 850 }, { x: -50, y: 840 }], read = readPhoto(photo({ sheets: [{ at: fills }], light: shade }));
    expect(read).toEqual({ paper: true });
  });
  it("never throws on a tiny or an empty picture", () => {
    for (const [w, h] of [[1, 1], [3, 200], [41, 41]] as const) expect(findPaper({ rgba: new Uint8ClampedArray(w * h * 4), w, h })).toBeUndefined();
  });
});

describe("laying it flat", () => {
  const q = seen(...A4, { lean: 0.7, roll: 0.2, side: 0.2 });
  it("puts the corners on the corners, and the inside inside", () => {
    const warp = sure(warpTo(q));
    for (const [i, [x, y]] of ([[0, 0], [1, 0], [1, 1], [0, 1]] as const).entries()) expect(distance(throughWarp(warp, x, y), q[i] as Pt)).toBeLessThan(1e-6);
    expect(isConvex(inset(q, 0.01))).toBe(true);
    expect(distance(inset(q, 0.01)[0], q[0])).toBeGreaterThan(1);
  });
  it("refuses corners that make no page", () => {
    const crossed: Quad = [{ x: 0, y: 0 }, { x: 10, y: 10 }, { x: 10, y: 0 }, { x: 0, y: 10 }], folded: Quad = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 2, y: 2 }, { x: 0, y: 10 }];
    expect([isConvex(crossed), isConvex(folded), isConvex(q)]).toEqual([false, false, true]);
    expect(warpTo([{ x: 5, y: 5 }, { x: 5, y: 5 }, { x: 5, y: 5 }, { x: 5, y: 5 }])).toBeNull();
  });
  it("knows the paper's own shape, however much it leans", () => {
    for (const lean of [0, 0.3, 0.6, 0.9]) for (const side of [0, 0.25]) {
      const at = seen(...A4, { lean, side, roll: 0.15, away: 2.6 }), ratio = trueRatio(at, 600, 800);
      expect(Math.abs(ratio * SQRT2 - 1)).toBeLessThan(0.05);
      expect(snapRatio(ratio)).toBeCloseTo(595.28 / 841.89, 4);
    }
    expect(trueRatio(scaleQuad(WHOLE, 800, 600), 800, 600)).toBeCloseTo(4 / 3, 5);
  });
  it("orders corners given in any order", () => { expect(orderCorners([q[2], q[0], q[3], q[1]] as Pt[])).toEqual(q); });
  it("a page is as sharp as the photo and never larger than it may be", () => {
    const size = flatSize(scaleQuad(WHOLE, 6000, 8000), 0.75);
    expect(size.w * size.h).toBeLessThanOrEqual(1654 * 2339 * 1.001);
    expect(size.w / size.h).toBeCloseTo(0.75, 2);
    expect(flatSize(scaleQuad(WHOLE, 300, 400), 0.75)).toEqual({ w: 300, h: 400 });
    expect(drawScale(6000, 8000, { quad: WHOLE, turn: 0, look: "clean" })).toBeLessThan(0.4);
  });
  it("turning to the right brings the left side to the top", () => {
    const page: Raster = { rgba: new Uint8ClampedArray(40 * 60 * 4).fill(255), w: 40, h: 60 };
    for (let y = 0; y < 60; y++) for (let x = 0; x < 8; x++) page.rgba[(y * 40 + x) * 4] = 0;
    const turnedPage = sure(flatPage(page, WHOLE, { turn: 90, look: "photo" }, 1e6));
    expect([turnedPage.w, turnedPage.h]).toEqual([60, 40]);
    expect(turnedPage.rgba[(2 * 60 + 30) * 4]).toBe(0);
    expect(turnedPage.rgba[(37 * 60 + 30) * 4]).toBe(255);
    expect(turnQuad(turnQuad(q, 180), 180)).toEqual(q);
  });
  it("a whole photo keeps its shape, though 4 by 3 is close to Letter", () => {
    const { w, h } = shapeOf(3000, 4000, WHOLE, 0);
    expect(w / h).toBeCloseTo(0.75, 3);
    expect(pageFor(w, h, "auto").width / pageFor(w, h, "auto").height).toBeCloseTo(w / h, 4);
  });
  it("in steps it gives the same page, and stops when told", async () => {
    const small = photo({ sheets: [{ at: q }], light: shade }), setup = { quad: scaleQuad(q, 1 / 600, 1 / 800), turn: 0, look: "clean" } as const;
    const once = flatPage(small, setup.quad, setup, 1654 * 2339), steps = await flatPageInSteps(small, setup, async () => {});
    expect(steps && Buffer.from(steps.rgba).equals(Buffer.from(sure(once).rgba))).toBe(true);
    let rests = 0;
    await expect(flatPageInSteps(small, setup, async () => { if (++rests > 1) throw new Error("stop"); })).rejects.toThrow("stop");
  });
});

describe("the light", () => {
  const page = (light: Scene["light"], extra?: (r: Raster) => void) => { const r = photo({ w: 420, h: 594, sheets: [{ at: scaleQuad(WHOLE, 420, 594).map((p) => ({ x: p.x * 1.02 - 4, y: p.y * 1.02 - 5 })) as unknown as Quad }], ...(light ? { light } : {}) }); extra?.(r); return r; };
  const mean = (r: Raster, x0: number, y0: number, x1: number, y1: number, ch = 0) => { let sum = 0, n = 0; for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { sum += r.rgba[(y * r.w + x) * 4 + ch] ?? 0; n++; } return sum / n; };
  it("makes bare paper white under a shadow, up to the very corner, and keeps the print dark", () => {
    const r = page(shade), was = mean(r, 380, 550, 420, 594);
    toneRows(r, lightOf(r), "clean", 0, r.h);
    expect(was).toBeLessThan(110);
    expect(mean(r, 380, 550, 420, 594)).toBeGreaterThan(246);
    expect(mean(r, 2, 2, 38, 38)).toBeGreaterThan(246);
    const darkest = Math.min(...Array.from({ length: 40 * 200 }, (_, i) => r.rgba[((200 + Math.floor(i / 200)) * r.w + 60 + (i % 200)) * 4] ?? 255));
    expect(darkest).toBeLessThan(40);
  });
  it("a printed band is print and stays dark; a stamp keeps its colour in Colour and is grey in Clean", () => {
    const band = (r: Raster) => { for (let y = 300; y < 340; y++) for (let x = 40; x < 380; x++) { const i = (y * r.w + x) * 4; r.rgba[i] = 30; r.rgba[i + 1] = 60; r.rgba[i + 2] = 58; } for (let y = 520; y < 560; y++) for (let x = 60; x < 100; x++) { const i = (y * r.w + x) * 4; r.rgba[i] = 190; r.rgba[i + 1] = 40; r.rgba[i + 2] = 50; } };
    const clean = page(undefined, band), colour = page(undefined, band);
    toneRows(clean, lightOf(clean), "clean", 0, clean.h); toneRows(colour, lightOf(colour), "colour", 0, colour.h);
    expect(mean(clean, 60, 310, 360, 330)).toBeLessThan(40);
    expect(mean(colour, 65, 525, 95, 555) - mean(colour, 65, 525, 95, 555, 1)).toBeGreaterThan(90);
    expect(mean(clean, 65, 525, 95, 555)).toBeCloseTo(mean(clean, 65, 525, 95, 555, 1), 5);
    // White has no tint left.
    expect(Math.abs(mean(colour, 2, 2, 38, 38) - mean(colour, 2, 2, 38, 38, 2))).toBeLessThan(3);
  });
  it("Photo leaves every pixel alone", () => { const r = page(shade), was = r.rgba.slice(); toneRows(r, lightOf(r), "photo", 0, r.h); expect(Buffer.from(r.rgba).equals(Buffer.from(was))).toBe(true); });
  it("a sliver of table at the edge goes, a band printed to the edge stays", () => {
    const r: Raster = { rgba: new Uint8ClampedArray(400 * 500 * 4).fill(255), w: 400, h: 500 }, ink = (x0: number, x1: number, y0: number, y1: number) => { for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) r.rgba.fill(20, (y * 400 + x) * 4, (y * 400 + x) * 4 + 3); };
    ink(0, 3, 100, 300); ink(0, 400, 0, 60);
    cleanEdges(r);
    expect(r.rgba[(200 * 400 + 1) * 4]).toBe(255);
    expect([r.rgba[(1 * 400 + 200) * 4], r.rgba[(30 * 400 + 200) * 4]]).toEqual([20, 20]);
  });
  it("knows print from a picture", () => {
    expect(looksPrinted(page(shade))).toBe(true);
    expect(looksPrinted(photo({ grain: 5 }))).toBe(false);
  });
});

/** The head of a JPEG of this size, with a place and a camera in it, and a picture of `n` bytes. */
function jpeg(w: number, h: number, n = 40, parts = 3): Uint8Array {
  const text = (s: string) => [...s].map((c) => c.charCodeAt(0)), part = (mark: number, body: number[]) => [0xff, mark, (body.length + 2) >> 8, (body.length + 2) & 255, ...body];
  return Uint8Array.from([0xff, 0xd8, ...part(0xe0, text("JFIF\0")), ...part(0xe1, text("Exif\0\0GPS 50.15 -5.07 Pixel 9")), ...part(0xfe, text("a remark")),
    ...part(0xc0, [8, h >> 8, h & 255, w >> 8, w & 255, parts, ...Array(parts * 3).fill(1)]), ...part(0xda, [1, 1, 0, 0, 63, 0]), ...Array(n).fill(0x5a), 0xff, 0xd9]);
}
/** Every object of a PDF, found through its own table. */
function readPdf(bytes: Uint8Array) {
  const text = Buffer.from(bytes).toString("latin1"), table = Number(/startxref\n(\d+)\n%%EOF\n$/.exec(text)?.[1]);
  expect(text.slice(table, table + 5)).toBe("xref\n");
  const count = Number(/^xref\n0 (\d+)\n/.exec(text.slice(table))?.[1]), rows = text.slice(table).split("\n").slice(2, 2 + count);
  expect(rows.every((row) => row.length === 19)).toBe(true); // and the line's end: 20 bytes each
  const objects = rows.slice(1).map((row, i) => {
    const at = Number(row.slice(0, 10)), end = text.indexOf("\nendobj\n", at);
    expect(text.slice(at, at + `${i + 1} 0 obj\n`.length)).toBe(`${i + 1} 0 obj\n`);
    return text.slice(at + `${i + 1} 0 obj\n`.length, end);
  });
  return { text, objects, trailer: /trailer\n(.*)\nstartxref/s.exec(text)?.[1] ?? "" };
}

describe("the PDF", () => {
  it("has a page for each picture, every offset right, and the title in any script", () => {
    const pages = [{ jpeg: bareJpeg(jpeg(1654, 2339)), ...pageFor(1654, 2339, "auto") }, { jpeg: bareJpeg(jpeg(700, 2100, 90, 1)), ...pageFor(700, 2100, "auto") }];
    const { text, objects, trailer } = readPdf(writePdf(pages, "Contrat été (копия)"));
    expect(text.startsWith("%PDF-1.4\n")).toBe(true);
    expect(trailer).toBe("<< /Size 10 /Root 1 0 R /Info 3 0 R >>");
    expect(objects[1]).toBe("<< /Type /Pages /Count 2 /Kids [4 0 R 7 0 R] >>");
    expect(objects[3]).toContain("/MediaBox [0 0 595.28 841.89]");
    const hex = /\/Title <FEFF([0-9A-F]+)>/.exec(objects[2] ?? "")?.[1] ?? "";
    expect(String.fromCharCode(...(hex.match(/.{4}/g) ?? []).map((four) => Number.parseInt(four, 16)))).toBe("Contrat été (копия)");
    for (const [i, gray] of [[5, false], [8, true]] as const) {
      const [head = "", body = ""] = (objects[i] ?? "").split("\nstream\n"), long = Number(/\/Length (\d+)/.exec(head)?.[1]);
      expect(head).toContain(gray ? "/DeviceGray" : "/DeviceRGB");
      expect(body.slice(long)).toBe("\nendstream");
      expect(body.startsWith("\xff\xd8")).toBe(true);
    }
  });
  it("carries nothing about where or with what the photo was taken", () => {
    const bare = bareJpeg(jpeg(800, 600)), { text } = readPdf(writePdf([{ jpeg: bare, ...pageFor(800, 600, "a4") }], "Lease"));
    for (const word of ["Exif", "GPS", "Pixel", "remark", "CreationDate"]) expect(text).not.toContain(word);
    expect(jpegFacts(bare)).toEqual({ w: 800, h: 600, parts: 3 });
    expect(text).toContain("JFIF");
  });
  it("sizes: the paper's own, a receipt long and narrow, and one paper for all with the picture in the middle", () => {
    expect(pageFor(1700, 2200, "auto")).toEqual({ width: 612, height: 792 });
    expect(pageFor(2339, 1654, "auto")).toEqual({ width: 841.89, height: 595.28 });
    const receipt = pageFor(500, 1500, "auto");
    expect(receipt.height).toBeCloseTo(841.89, 2);
    expect(receipt.width / receipt.height).toBeCloseTo(1 / 3, 5);
    const { width, height, box } = pageFor(500, 1500, "letter"), on = sure(box);
    expect([width, height]).toEqual([612, 792]);
    expect(on.x).toBeCloseTo((612 - on.w) / 2, 5);
    expect(on.h).toBeCloseTo(792, 5);
  });
  it("refuses what is no JPEG, or no page at all", () => {
    expect(() => writePdf([], "x")).toThrow();
    expect(() => writePdf([{ jpeg: Uint8Array.of(1, 2, 3), width: 10, height: 10 }], "x")).toThrow();
    expect(jpegFacts(Uint8Array.of(0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0))).toBeNull();
  });
  it("shares the room out, so forty heavy pages still fit", () => {
    let used = 0;
    for (let left = 40; left > 0; left--) used += shareOf(used, left);
    expect(used).toBeLessThan(MAX_PDF_BYTES - 1024);
    expect(shareOf(0, 40)).toBeLessThan(shareOf(20_000, 39));
  });
});

const item = (path: string, more: Partial<Item> = {}): Item => ({ path, name: path.slice(path.lastIndexOf("/") + 1), kind: "file", size: 1000, mtime: 0, ...more });
const page = (path: string): Page => ({ path, name: path, size: 1, state: "ready", setup: { quad: WHOLE, turn: 0, look: "clean" } });

describe("which photos, and in what order", () => {
  it("counts as a person does", () => { expect(inOrder(["IMG_10.jpg", "IMG_9.jpg", "img_1.jpg"].map((p) => item(p))).map((i) => i.name)).toEqual(["img_1.jpg", "IMG_9.jpg", "IMG_10.jpg"]); });
  it("offers a folder's photos only where they may be of papers", () => {
    const names = (items: Item[]) => likelyPapers(items).map((i) => i.name);
    expect(names([item("Notes.md"), item("logo.png"), item("chart.png")])).toEqual([]);
    expect(names([item("lease_page_2.jpg"), item("lease_page_1.jpg"), item("cat.jpg")])).toEqual(["lease_page_1.jpg", "lease_page_2.jpg"]);
    expect(names([item("Receipts/cafe.jpg"), item("Receipts/list.txt")])).toEqual(["cafe.jpg"]);
    expect(names([item("IMG_2041.jpg"), item("PXL_20261222_101112.jpg"), item("icon.png")])).toHaveLength(2);
    // A holiday: too many to guess at.
    expect(names(Array.from({ length: 60 }, (_, i) => item(`IMG_${1000 + i}.jpg`)))).toEqual([]);
    expect(names([item("scan 1.jpg", { hidden: true }), item("scan 2.jpg", { blocked: true }), item(".ssh/scan 3.jpg")])).toEqual([]);
  });
  it("one photo brings the ones taken with it along, to choose from", () => {
    const all = [item("IMG_2041.jpg", { mtime: 1e9 }), item("IMG_2042.jpg"), item("IMG_2043.jpg"), item("IMG_2900.jpg"), item("beach.jpg", { mtime: 1e9 + 60_000 }), item("plan.pdf", { mtime: 1e9 })];
    expect(takenWith(sure(all[0]), all).map((i) => i.name)).toEqual(["beach.jpg", "IMG_2042.jpg", "IMG_2043.jpg"]);
  });
  it("moves, leaves out and puts back where it was", () => {
    const pages = ["1", "2", "3"].map(page), pack = { pages, out: [] };
    expect(movePage(pages, 0, 2).map((p) => p.path)).toEqual(["2", "3", "1"]);
    expect(movePage(pages, 0, 3)).toEqual(pages);
    const without = leaveOut(pack, "2");
    expect(putIn(without, "2").pages.map((p) => p.path)).toEqual(["1", "2", "3"]);
    // In an order the person made, it goes last.
    expect(putIn({ ...without, pages: movePage(without.pages, 0, 1) }, "2").pages.map((p) => p.path)).toEqual(["3", "1", "2"]);
  });
  it("says what cannot go in", () => {
    expect(leftWords([item("a.jpg")])).toBeNull();
    expect(leftWords([item("a.jpg"), item("Lease.pdf")])).toBe("Lease.pdf is not in it. Only photos can go in here; pages of a PDF can't be added.");
    expect(leftWords([item("a.txt"), item("b.txt")])).toBe("2 other items are not in it. Only photos can go in here.");
  });
});

describe("the name", () => {
  const day = { y: 2026, m: 12, d: 19 };
  it("is what the photos share, when somebody wrote it", () => {
    expect(sharedName(["lease page 1.jpg", "lease page 2.jpg"])).toBe("lease");
    expect(sharedName(["Boiler guarantee.jpg"])).toBe("Boiler guarantee");
    expect(sharedName(["contract-01.jpg", "contract-02.jpg"])).toBe("contract");
    expect(sharedName(["contact.jpg", "contract.jpg"])).toBe("");
    expect(sharedName(["IMG_2041.jpg", "IMG_2042.jpg"])).toBe("");
    expect(pdfName(["lease page 1.jpg", "lease page 2.jpg"], "", ["lease.pdf"])).toBe("lease 2");
  });
  it("else the folder's, with the day, written as the folder writes its names", () => {
    expect(pdfName(["IMG_1.jpg"], "14 Harbour Row", [])).toBe("14 Harbour Row");
    expect(pdfName(["IMG_1.jpg"], "Receipts", ["2026-11-02 cafe.pdf", "2026-11-09 hotel.pdf", "2026-11-20 taxi.pdf"], day)).toBe("2026-12-19 receipts");
    expect(pdfName(["IMG_1.jpg"], "Downloads", [], day)).toBe("2026-12-19 Scanned pages");
    expect(pdfName(["IMG_1.jpg"], "", [])).toBe("Scanned pages");
  });
  it("is checked before anything is made", () => {
    expect(nameProblem("Lease")).toBeUndefined();
    expect(nameProblem("Lease.pdf")).toBeUndefined();
    for (const bad of ["", "  ", ".pdf", ".lease", "a/b", "a:b", ".env"]) expect(nameProblem(bad), bad).toBeTruthy();
    expect([fileNameOf("Lease "), fileNameOf("Lease.PDF")]).toEqual(["Lease.pdf", "Lease.pdf"]);
  });
});
