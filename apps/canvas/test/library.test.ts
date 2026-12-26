// The library's shapes, icons and stickers (moreShapes.ts, art.ts, library.ts): one outline for drawing, pressing, joining and files.
import { describe, expect, it } from "vitest";
import { artLayers, artName, ICON_WORDS, iconSegs } from "../src/art";
import { sideAnchor } from "../src/connector";
import { exportSvg } from "../src/exportSvg";
import { slideDeck } from "../src/exportSlides";
import { findMatches } from "../src/find";
import { findItems, grouped, LIBRARY, pictureOps } from "../src/library";
import { boardMermaid } from "../src/mermaidBoard";
import { applyOp, buildTree, validShape, type BoxShape, type Doc, type Shape, type ShapeId } from "../src/model";
import { holds, MORE_KINDS, MORE_SHAPES, meets, outlineOf, wordBox } from "../src/moreShapes";
import { reshapable, reshapeOps } from "../src/reshape";
import { onOutline, outlinePoints, segsOf, segsText } from "../src/segs";
import { contains, Layout } from "../src/spatial";
import { shapeHeightFor } from "../src/textFit";
import { stylableBox } from "../src/styling";
import { layWords } from "../src/wordLayout";
import type { Palette } from "../src/render";

const box = (o: Partial<BoxShape>): BoxShape => ({ kind: "star", parent: { id: "root", pos: "V" }, x: 0, y: 0, w: 100, h: 100, rot: 0, fill: "accent", stroke: "accent", ...o });
const pair = { fill: "#eeeeee", stroke: "#999999" };
const palette = { ground: "#fafafa", ink: "#111111", muted: "#777777", accent: "#0000ff", sel: "#ccccff", font: "sans-serif", peers: [], fills: { neutral: pair, accent: pair, ok: { fill: "#00ff0020", stroke: "#00aa00" }, progress: pair, danger: pair, private: pair, none: { fill: "transparent", stroke: "transparent" } } } as Palette;
const text = { width: (w: string, px: number) => w.length * px * 0.5, ascent: 0.8, descent: 0.25 };

describe("paths", () => {
  it("reads what the kit's icons are written with: short numbers, flags run together, and arcs", () => {
    expect(segsText(segsOf("m16 18 6-6-6-6"))).toBe("M16 18L22 12L16 6");
    expect(segsText(segsOf("M2 12h20v3H4z"))).toBe("M2 12L22 12L22 15L4 15Z");
    const half = outlinePoints(segsOf("M0 5a5 5 0 0110 0"));
    expect(half.at(-1)).toEqual({ x: 10, y: 5 });
    expect(Math.min(...half.map((p) => p.y))).toBeCloseTo(0, 1);
    for (const name of Object.keys(ICON_WORDS)) {
      const segs = iconSegs(name) ?? [];
      expect(segs.length, name).toBeGreaterThan(0);
      expect(segs.every((s) => s.slice(1).every((v) => Number.isFinite(v) && (v as number) > -1 && (v as number) < 25)), name).toBe(true);
    }
  });
});

describe("the shapes", () => {
  it("fill their box, hold the middle of their words, and are joined on their edge", () => {
    for (const k of MORE_KINDS) {
      const { w, h } = MORE_SHAPES[k].size, pts = outlinePoints(outlineOf(k, w, h)), words = wordBox(k, { x: 0, y: 0, w, h });
      expect([Math.min(...pts.map((p) => p.x)), Math.max(...pts.map((p) => p.x))].map(Math.round), k).toEqual([0, w]);
      expect(Math.max(...pts.map((p) => p.y)), k).toBeGreaterThan(h * 0.9);
      expect(holds(k, w, h, words.x + words.w / 2, words.y + words.h / 2), k).toBe(true);
      for (const side of ["top", "right", "bottom", "left"] as const) {
        const p = meets(k, w, h, side);
        expect(p, `${k} ${side}`).not.toBeNull();
        expect(p && onOutline(pts, p.x, p.y, 0.6), `${k} ${side}`).toBe(true);
      }
    }
    // A triangle's side is met half way down its slope, where the box's own middle is a quarter of its width outside.
    expect(sideAnchor([1, 0, 0, 1, 10, 0], 100, 100, "left", "triangle").p).toEqual({ x: 35, y: 50 });
    expect(sideAnchor([1, 0, 0, 1, 10, 0], 100, 100, "left").p).toEqual({ x: 10, y: 50 });
  });
  it("are pressed on what is drawn, not on the empty corners of their box", () => {
    const s = box({ kind: "triangle" }), m = [1, 0, 0, 1, 0, 0] as const;
    expect([contains(s, m, 50, 60), contains(s, m, 5, 5), contains(s, m, 95, 5)]).toEqual([true, false, false]);
    expect(contains(box({ kind: "arrowright", w: 200 }), m, 20, 4)).toBe(false);
  });
  it("change into one another and back, words and lines kept, and grow for words that need it", () => {
    const doc: Doc = new Map([["a:1" as ShapeId, box({ kind: "rect", text: "Ship" }) as Shape]]);
    const next = reshapeOps(doc, ["a:1"], "cloud").reduce(applyOp, doc).get("a:1") as BoxShape;
    expect([next.kind, next.text, next.fill, reshapable(next)]).toEqual(["cloud", "Ship", "accent", true]);
    const w = (t: string) => t.length * 8;
    expect(shapeHeightFor("star", "Many words that need a good deal of room", 130, 124, w)).toBeGreaterThan(shapeHeightFor("rect", "Many words that need a good deal of room", 130, 124, w));
  });
});

it("words with a look of their own stand in the same part of a shape as plain ones", () => {
  const part = wordBox("speech", { x: 0, y: 0, w: 200, h: 100 }), m = (t: string) => t.length * 8;
  const low = layWords("speech", "Hi there", 200, 100, { chars: null, place: "bottom", align: "right" }, m, 16), line = low.lines[0];
  expect(low.top + low.step).toBeLessThanOrEqual(part.h);
  expect((line?.x ?? 0) + (line?.w ?? 0)).toBeLessThanOrEqual(200);
  const mid = layWords("triangle", "Hi", 100, 100, { chars: ["b", "b"] }, m, 16), box = wordBox("triangle", { x: 0, y: 0, w: 100, h: 100 });
  expect(mid.top + mid.step / 2).toBeCloseTo(box.y + box.h / 2, 5);
  expect(mid.lines[0]?.segs[0]?.x).toBe(mid.lines[0]?.x);
});

it("a library shape takes the style a rectangle does, on its own outline; an icon and a sticker have none", () => {
  const plain = { parent: { id: "root", pos: "V" }, x: 0, y: 0, w: 100, h: 100, rot: 0, fill: "ok", stroke: "ok" };
  expect(stylableBox({ ...plain, kind: "star" } as never)).toBe(true);
  for (const kind of ["icon", "sticker"]) expect(stylableBox({ ...plain, kind, art: "star" } as never)).toBe(false);
});

describe("pictures", () => {
  const doc: Doc = new Map<ShapeId, Shape>([
    ["a:1", box({ kind: "frame", w: 700, h: 400, fill: "none", stroke: "neutral", text: "Plan" })],
    ["a:2", box({ kind: "star", parent: { id: "a:1", pos: "V" }, x: 20, y: 20, text: "Best" })],
    ["a:3", box({ kind: "sticker", art: "agreed", parent: { id: "a:1", pos: "W" }, x: 200, y: 20, fill: "none", stroke: "none" })],
    ["a:4", box({ kind: "icon", art: "bell", parent: { id: "a:1", pos: "X" }, x: 400, y: 20, fill: "ok", stroke: "none" })],
    ["a:5", { kind: "connector", parent: { id: "a:1", pos: "Y" }, from: { shape: "a:2", side: "right" }, to: { shape: "a:3", side: "left" }, route: "straight", fromHead: "none", toHead: "arrow", stroke: "neutral" }],
  ]);
  it("are drawn the same in a file and on a slide, and one this build does not have leaves nothing", () => {
    const svg = exportSvg(doc, { kind: "board" }, { palette, text, background: true, pad: 16 } as never) ?? "";
    expect(svg).toContain("#34b36a");
    expect(svg).toContain('stroke="#00aa00"');
    expect(svg).toContain(">Best<");
    const items = slideDeck(doc, ["a:1"], "Board", { palette, text })?.slides[0]?.items ?? [];
    expect(items.filter((i) => i.kind === "box" && i.path).map((i) => (i.kind === "box" ? i.name : ""))).toEqual(expect.arrayContaining(["Star", "Agreed", "Bell"]));
    expect(artLayers({ kind: "sticker", art: "nothing", w: 10, h: 10, fill: "none" }, "#000")).toBeNull();
    for (const v of ["nothing", undefined]) expect(validShape("a:9", box({ kind: "sticker", art: v } as Partial<BoxShape>))).toBeNull();
    expect(validShape("a:9", { ...box({ kind: "sticker" }), art: 7 })).not.toBeNull();
  });
  it("are found by name, and go into Mermaid as a box with their name where a line joins them", () => {
    expect(findMatches(new Layout(doc), "agreed").map((m) => m.id)).toEqual(["a:3"]);
    const copy = boardMermaid(doc, buildTree(doc), []).text ?? "";
    expect(copy).toContain('["Best"]:::star');
    expect(copy).toContain('["Agreed"]');
    expect(copy).not.toContain("Bell");
  });
  it("become another picture as one edit: an icon in a colour that shows, a sticker in its own", () => {
    const item = LIBRARY.find((i) => i.key === "icon:flag");
    if (!item) throw new Error("no flag");
    expect(pictureOps(doc, ["a:2", "a:3", "a:4"], item)).toEqual([
      { op: "update", id: "a:3", patch: { kind: "icon", art: "flag", fill: "neutral" } }, { op: "update", id: "a:4", patch: { kind: "icon", art: "flag" } }]);
    expect(artName({ kind: "icon", art: "flag" })).toBe("Flag");
  });
});

describe("the list", () => {
  it("has each thing once, with a name of its own in its tab", () => {
    expect(new Set(LIBRARY.map((i) => i.key)).size).toBe(LIBRARY.length);
    for (const tab of ["shapes", "stickers", "icons"]) { const names = LIBRARY.filter((i) => i.tab === tab).map((i) => i.name); expect(new Set(names).size).toBe(names.length); }
    expect(grouped(LIBRARY).map((g) => g.name)).toEqual(["Basic", "Flow chart", "Arrows", "Talk", "Reactions", "Workshop marks", "Icons"]);
  });
  it("is searched by name first, then by what a thing is for, every word counted", () => {
    expect(findItems("star")[0]?.key).toBe("shape:star");
    expect(findItems("arrow up").map((i) => i.key)).toEqual(["shape:arrowup"]);
    expect(findItems("data").map((i) => i.key)).toEqual(expect.arrayContaining(["shape:cylinder", "shape:parallelogram", "icon:db"]));
    expect(findItems("sticker heart").map((i) => i.key)).toEqual(["sticker:love"]);
    expect(findItems("zzz")).toEqual([]);
  });
});
