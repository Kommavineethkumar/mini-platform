// Cut out a figure (Labs: `labsCutOut`): the arithmetic of the cut line, where the figures of a page are, and what is drawn.
import { afterEach, describe, expect, it, vi } from "vitest";
import { between, drawn, HEAVIEST, lighter, LONGEST, meant, middle, moved, plan, pulled, shared, undrawn, type Box } from "../src/cutout/box";
import { guessFigures, inkBox, settle, type Figure, type Ink } from "../src/cutout/figures";
import { cutPicture } from "../src/cutout/picture";
import type { Piece } from "../src/labs/tables";
import type { PdfDocument } from "../src/pdf";
import { RenderQueue } from "../src/view/renderQueue";
import { openBytes } from "./pdf-node";
import { synthPdf } from "./synth-pdf";

const near = (a: Box, b: Box, digits = 6) => { for (const k of ["x", "y", "w", "h"] as const) expect(a[k], k).toBeCloseTo(b[k], digits); };
const BOX: Box = { x: 0.1, y: 0.2, w: 0.3, h: 0.1 };

describe("a box on the page", () => {
  it("comes back from every turn as it went, and stands where the turned page has it", () => {
    for (const turn of [0, 90, 180, 270, -90, 450]) near(undrawn(drawn(BOX, turn), turn), BOX);
    // A quarter turn to the right: the page's left edge is on top, and its bottom on the left.
    near(drawn(BOX, 90), { x: 0.7, y: 0.1, w: 0.1, h: 0.3 });
    near(drawn(BOX, 180), { x: 0.6, y: 0.7, w: 0.3, h: 0.1 });
    near(drawn(BOX, 270), { x: 0.2, y: 0.6, w: 0.1, h: 0.3 });
  });
  it("is drawn from either corner, and never leaves the page", () => {
    near(between({ x: 0.5, y: 0.6 }, { x: 0.2, y: 0.1 }), { x: 0.2, y: 0.1, w: 0.3, h: 0.5 });
    near(between({ x: 0.5, y: 0.5 }, { x: 1.4, y: -0.3 }), { x: 0.5, y: 0, w: 0.5, h: 0.5 });
    expect(meant({ x: 0, y: 0, w: 0.01, h: 0.5 }, { w: 600, h: 800 })).toBe(false);
    expect(meant({ x: 0, y: 0, w: 0.02, h: 0.02 }, { w: 600, h: 800 })).toBe(true);
  });
  it("moves whole and stops at the edge", () => {
    near(moved(BOX, 0.1, 0.1), { ...BOX, x: 0.2, y: 0.3 });
    near(moved(BOX, 5, -5), { ...BOX, x: 0.7, y: 0 });
  });
  it("is pulled by an edge or a corner, with the other side held and room left between", () => {
    const least = { w: 0.02, h: 0.02 };
    near(pulled(BOX, { x: 1, y: 1 }, 0.1, 0.1, least), { x: 0.1, y: 0.2, w: 0.4, h: 0.2 });
    near(pulled(BOX, { x: -1, y: -1 }, 0.1, 0.05, least), { x: 0.2, y: 0.25, w: 0.2, h: 0.05 });
    near(pulled(BOX, { x: 0, y: 1 }, 0.5, 0.1, least), { ...BOX, h: 0.2 });
    near(pulled(BOX, { x: -1, y: 0 }, 9, 0, least), { x: 0.38, y: 0.2, w: 0.02, h: 0.1 });
    near(pulled(BOX, { x: 1, y: 0 }, -9, 0, least), { ...BOX, w: 0.02 });
    near(pulled(BOX, { x: 1, y: 1 }, 9, 9, least), { x: 0.1, y: 0.2, w: 0.9, h: 0.8 });
    near(pulled(BOX, { x: -1, y: -1 }, -9, -9, least), { x: 0, y: 0, w: 0.4, h: 0.3 });
  });
  it("is placed in the middle of what shows, and says how much of it another covers", () => {
    near(middle({ x: 0, y: 0.5, w: 1, h: 0.4 }), { x: 0.2, y: 0.6, w: 0.6, h: 0.2 });
    expect(shared(BOX, BOX)).toBeCloseTo(1);
    expect(shared(BOX, { x: 0.25, y: 0.2, w: 0.3, h: 0.1 })).toBeCloseTo(0.5);
    expect(shared(BOX, { x: 0.8, y: 0.8, w: 0.1, h: 0.1 })).toBe(0);
  });
});

describe("the size of a picture", () => {
  it("is three times the page's own, with the page moved so that the box starts at the corner", () => {
    expect(plan({ x: 0.5, y: 0.25, w: 0.25, h: 0.1 }, { w: 600, h: 800 })).toEqual({ scale: 3, w: 450, h: 240, dx: -900, dy: -600 });
  });
  it("is held to the longest side", () => {
    const p = plan({ x: 0, y: 0, w: 1, h: 1 }, { w: 1000, h: 4000 });
    expect(Math.max(p.w, p.h)).toBe(LONGEST);
    expect(p.w).toBe(600);
  });
  it("is made smaller until it is light enough, and never so small that it says nothing", () => {
    expect(lighter(3, HEAVIEST)).toBeNull();
    const next = lighter(3, HEAVIEST * 4) as number;
    expect(next).toBeGreaterThan(1.2);
    expect(next).toBeLessThan(1.5);
    expect(lighter(3, HEAVIEST * 1.01)).toBeLessThan(2.9);
    expect(lighter(1, HEAVIEST * 1000)).toBe(0.75);
    expect(lighter(0.75, HEAVIEST * 1000)).toBeNull();
  });
});

// ---------------------------------------------------------------- figures

const PAGE = { w: 600, h: 800 };
const at = (text: string, x0: number, y: number, x1: number, h = 10): Piece => ({ text, x0, x1, y, h });
const WORDS = "of the people we asked said that they would rather walk";
/** A paragraph of full lines and a last short one. */
const para = (y: number, lines = 4, x0 = 60, x1 = 540): Piece[] => Array.from({ length: lines }, (_, i) => (i === lines - 1 && lines > 1 ? at("and so they did.", x0, y + i * 13, x0 + 80) : at(WORDS, x0, y + i * 13, x1)));
/** Ink that fills one part of the page, given in points. */
const inkIn = (...parts: [number, number, number, number][]): Ink => (b) => {
  const hit = parts.map(([x0, y0, x1, y1]) => ({ x0: Math.max(x0 / PAGE.w, b.x), y0: Math.max(y0 / PAGE.h, b.y), x1: Math.min(x1 / PAGE.w, b.x + b.w), y1: Math.min(y1 / PAGE.h, b.y + b.h) })).filter((p) => p.x1 > p.x0 && p.y1 > p.y0);
  if (!hit.length) return null;
  const x = Math.min(...hit.map((p) => p.x0)), y = Math.min(...hit.map((p) => p.y0));
  return { x, y, w: Math.max(...hit.map((p) => p.x1)) - x, h: Math.max(...hit.map((p) => p.y1)) - y };
};
const cannotTell: Ink = () => undefined;
const find = (pieces: Piece[], ink: Ink = cannotTell, tables: { box: Box }[] = []) => settle(guessFigures(pieces, PAGE, tables), 1, PAGE, ink);
const pts = (f: Figure | undefined) => f && [f.box.x * PAGE.w, f.box.y * PAGE.h, (f.box.x + f.box.w) * PAGE.w, (f.box.y + f.box.h) * PAGE.h].map(Math.round);

describe("the figures of a page", () => {
  it("finds the one over its caption, drawn in to its ink, with the whole caption", () => {
    const found = find([...para(80), at("Figure 3: How far people walk to work, by age", 60, 420, 540), at("and by town.", 60, 433, 120), ...para(480)], inkIn([150, 150, 450, 390]));
    expect(found.map((f) => f.caption)).toEqual(["Figure 3: How far people walk to work, by age and by town."]);
    expect(pts(found[0])).toEqual([145, 145, 455, 395]);
  });
  it("takes the space as it is where the page's picture cannot be looked at", () => {
    const [f] = find([...para(80), at("Fig. 3. How far people walk", 200, 420, 400), ...para(480)]);
    const [x0, y0, x1, y1] = pts(f) as number[];
    expect(x0).toBeLessThan(60); expect(x1).toBeGreaterThan(540);
    expect(y0).toBeGreaterThan(119); expect(y0).toBeLessThan(130); expect(y1).toBe(410);
  });
  it("looks under a table's caption, stops at the text after it, and leaves a heading out", () => {
    const cells = [180, 200, 220].flatMap((y) => [at("North", 60, y, 100), at("12", 300, y, 312), at("40", 500, y, 512)]);
    const [f] = find([...para(80), at("Table 2 Walks by town", 60, 165, 200), ...cells, { ...at("4.2 What we found", 60, 260, 170), bold: true }, ...para(290)]);
    const [, y0, , y1] = pts(f) as number[];
    expect(f?.caption).toBe("Table 2 Walks by town");
    expect(y0).toBe(168); expect(y1).toBe(250);
  });
  it("looks on the other side when the usual one is blank", () => {
    const [f] = find([...para(80), at("Table 1. Costs", 60, 420, 150), ...para(480)], inkIn([60, 150, 540, 390]));
    expect(pts(f)).toEqual([55, 145, 545, 395]);
  });
  it("lets the table tool say how far a table of sentences goes", () => {
    const rows = [200, 213, 240, 253].map((y) => at(WORDS, 60, y, 540));
    const [f] = find([at("Table 4: Answers in full", 60, 180, 200), ...rows], cannotTell, [{ box: { x: 0.1, y: 190 / 800, w: 0.8, h: 70 / 800 } }]);
    expect(pts(f)).toEqual([56, 186, 544, 264]);
  });
  it("keeps to its own column", () => {
    const right = Array.from({ length: 11 }, (_, i) => i).flatMap((i) => para(80 + i * 60, 4, 320, 540)), left = [...para(80, 4, 60, 280), at("Figure 1. A short one", 60, 330, 200), ...para(370, 3, 60, 280)];
    const [f, ...more] = find([at("A long title that runs over both of the columns", 60, 60, 540, 16), ...left, ...right], inkIn([70, 150, 270, 300], [330, 0, 540, 800]));
    expect(more).toEqual([]);
    expect(pts(f)).toEqual([65, 145, 275, 305]);
  });
  it("gives two that stand side by side each its own half, in the order they are read", () => {
    const found = find([...para(80), at("Figure 1. The first", 100, 400, 220), at("Figure 2. The second", 380, 400, 500), ...para(440)], inkIn([80, 150, 260, 380], [340, 160, 520, 380]));
    expect(found.map((f) => [f.id, f.caption, pts(f)])).toEqual([["1:1", "Figure 1. The first", [75, 145, 265, 385]], ["1:2", "Figure 2. The second", [335, 155, 525, 385]]]);
  });
  it("offers a drawing with no caption only when there is ink in it, and never a space with words", () => {
    const text = [...para(80), ...para(480)];
    expect(find(text)).toEqual([]);
    expect(find(text, () => null)).toEqual([]);
    expect(find(text, inkIn([150, 200, 450, 400])).map((f) => [f.caption, pts(f)])).toEqual([["", [145, 195, 455, 405]]]);
    expect(find(text, inkIn([60, 300, 540, 301]))).toEqual([]); // a line across the page
    const list = Array.from({ length: 16 }, (_, i) => at("One short thing", 80, 150 + i * 20, 170));
    expect(find([...text, ...list], inkIn([80, 140, 170, 460]))).toEqual([]);
  });
  it("is not taken in by a sentence, a list of figures, or a page without words", () => {
    expect(find([at("Figure 3 shows that people walk less when it rains", 60, 420, 540), ...para(480)], inkIn([60, 100, 540, 390])).filter((f) => f.caption)).toEqual([]);
    expect(find([at("of the people we asked would rather walk, as is seen in", 60, 407, 540), at("Figure 3. The others said that they would rather not go", 60, 420, 540)], inkIn([60, 100, 540, 390])).filter((f) => f.caption)).toEqual([]);
    expect(find([100, 150, 200].map((y, i) => at(`Figure ${i + 1} A name 1${i}`, 60, y, 300)), () => BOX)).toEqual([]);
    for (const text of ["Tables", "Table of contents", "Map a route", "Tab Key"]) expect(find([...para(80), at(text, 60, 420, 120), ...para(480)], () => null), text).toEqual([]);
    for (const text of ["Fig.3", "Table S1: More", "TABLE IV", "Exhibit B", "Abbildung 2: Wege"]) expect(find([...para(80), at(text, 60, 420, 120), ...para(480)]).map((f) => f.caption), text).toEqual([text]);
    expect(find([], () => BOX)).toEqual([]);
    expect(guessFigures(Array.from({ length: 6000 }, (_, i) => at("x", (i % 60) * 10, i, (i % 60) * 10 + 2)), PAGE)).toEqual([]);
  });
  it("sees ink against the paper's own colour", () => {
    const px = (w: number, h: number, on: (x: number, y: number) => boolean, paper = 250) => Uint8ClampedArray.from(Array.from({ length: w * h }, (_, i) => (on(i % w, Math.floor(i / w)) ? [20, 20, 20, 255] : [paper, paper, paper, 255])).flat());
    expect(inkBox(px(10, 10, (x, y) => x >= 2 && x < 5 && y === 7), 10, 10, [250, 250, 250])).toEqual({ x: 0.2, y: 0.7, w: 0.3, h: 0.1 });
    expect(inkBox(px(10, 10, () => false), 10, 10, [250, 250, 250])).toBeNull();
  });
});

// ---------------------------------------------------------------- the picture

interface Drew { w: number; h: number; scale: number; rotation: number; transform?: number[] }
/** A canvas that keeps what it was asked for; `weigh` says how heavy each picture is. */
function standIn(weigh: (w: number, h: number) => number) {
  const drew: Drew[] = [];
  vi.stubGlobal("document", { createElement: () => {
    const c = { width: 0, height: 0, getContext: () => ({ canvas: c }), toBlob: (cb: (b: Blob) => void) => cb(new Blob([new Uint8Array(weigh(c.width, c.height))], { type: "image/png" })) };
    return c;
  } });
  const watch = (doc: PdfDocument): PdfDocument => ({ ...doc, getPage: async (n: number) => {
    const page = await doc.getPage(n);
    return { ...page, rotate: page.rotate, getViewport: (o: { scale: number; rotation?: number }) => page.getViewport(o),
      render: ({ canvasContext, viewport, transform }: { canvasContext: { canvas: { width: number; height: number } }; viewport: { scale: number; rotation: number }; transform?: number[] }) => {
        drew.push({ w: canvasContext.canvas.width, h: canvasContext.canvas.height, scale: viewport.scale, rotation: viewport.rotation, transform });
        return { promise: Promise.resolve(), cancel: () => {} };
      } };
  } }) as unknown as PdfDocument;
  return { drew, watch };
}
describe("the cut", () => {
  afterEach(() => { vi.unstubAllGlobals(); });
  const go = new AbortController().signal;

  it("draws the same part of the page whatever way the page and the person have it turned", async () => {
    for (const [own, turned] of [[0, 0], [90, 0], [0, 90], [90, 180], [270, 270]] as const) {
      const { drew, watch } = standIn(() => 100);
      const doc = await openBytes(synthPdf([{ lines: ["A"], size: [600, 800], rotate: own }]));
      const page = await doc.getPage(1), upright = page.getViewport({ scale: 1 });
      const pic = await cutPicture(new RenderQueue(), watch(doc), 1, BOX, turned, go);
      const d = drew[0] as Drew, vp = page.getViewport({ scale: d.scale, rotation: (own + turned) % 360 });
      expect([d.scale, d.rotation], `${own} ${turned}`).toEqual([3, (own + turned) % 360]);
      // The box's middle, as a point of the PDF itself, lands in the middle of the picture.
      const mid = { x: (BOX.x + BOX.w / 2) * upright.width, y: (BOX.y + BOX.h / 2) * upright.height };
      const [x, y] = (upright as unknown as { convertToPdfPoint(x: number, y: number): [number, number] }).convertToPdfPoint(mid.x, mid.y), [a, b] = vp.convertToViewportRectangle([x, y, x, y]);
      expect(a + (d.transform?.[4] ?? 0)).toBeCloseTo(d.w / 2, 0);
      expect(b + (d.transform?.[5] ?? 0)).toBeCloseTo(d.h / 2, 0);
      const size = [Math.round(BOX.w * upright.width * 3), Math.round(BOX.h * upright.height * 3)];
      expect([d.w, d.h]).toEqual(turned % 180 ? size.reverse() : size);
      expect([pic.w, pic.h, pic.bytes.length]).toEqual([d.w, d.h, 100]);
      vi.unstubAllGlobals();
      await doc.destroy();
    }
  });
  it("is drawn again smaller when it is too heavy, and waits its turn behind a page", async () => {
    const { drew, watch } = standIn((w, h) => w * h * 4), queue = new RenderQueue(1), order: string[] = [];
    const doc = await openBytes(synthPdf([{ lines: ["A"], size: [600, 800] }]));
    queue.request({ key: "page:1", priority: 0, run: async () => { order.push(`page, cuts drawn: ${drew.length}`); } });
    const pic = await cutPicture(queue, watch(doc), 1, { x: 0, y: 0, w: 1, h: 1 }, 0, go);
    expect(order).toEqual(["page, cuts drawn: 0"]);
    expect(drew.length).toBeGreaterThan(1);
    expect(Math.max(drew[0]?.w ?? 0, drew[0]?.h ?? 0)).toBe(LONGEST);
    expect(pic.bytes.length).toBeLessThanOrEqual(HEAVIEST);
    await doc.destroy();
  });
  it("stops when it is told to, and says so when the page cannot be drawn", async () => {
    const { watch } = standIn(() => 100), doc = await openBytes(synthPdf([{ lines: ["A"] }])), stop = new AbortController(), queue = new RenderQueue();
    const cut = cutPicture(queue, watch(doc), 1, BOX, 0, stop.signal);
    stop.abort();
    await expect(cut).rejects.toMatchObject({ name: "AbortError" });
    await expect(cutPicture(queue, watch(doc), 1, BOX, 0, stop.signal)).rejects.toMatchObject({ name: "AbortError" });
    await expect(cutPicture(queue, watch(doc), 9, BOX, 0, go)).rejects.toBeTruthy();
    await queue.idle();
    await doc.destroy();
  });
});
