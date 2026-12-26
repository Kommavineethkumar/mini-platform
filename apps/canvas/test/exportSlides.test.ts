// The board's frames as slides (exportSlides.ts): which frames, where their shapes land, and what is left out. Every
// number is worked out from the boxes in the comment above it; what the file holds is `@mini/deck`'s own test.
import { describe, expect, it } from "vitest";
import type { Deck, Item } from "@mini/deck";
import { slideDeck, SLIDE_SHAPES } from "../src/exportSlides";
import { slidesIn } from "../src/slides";
import { exportName } from "../src/exportScope";
import { BOX_KINDS, buildTree, type BoxShape, type Connector, type Doc, type Shape, type ShapeId } from "../src/model";
import type { Palette } from "../src/render";
import type { TextMeasure } from "../src/textLayout";

const id = (n: number) => `s:${n}` as ShapeId;
const shape = (o: Partial<BoxShape>): BoxShape => ({ kind: "rect", parent: { id: "root", pos: "a" }, x: 0, y: 0, w: 100, h: 50, rot: 0, fill: "neutral", stroke: "neutral", ...o });
const frame = (pos: string, o: Partial<BoxShape> = {}): BoxShape => shape({ kind: "frame", w: 480, h: 270, fill: "none", parent: { id: "root", pos }, ...o });
const text: TextMeasure = { width: (t, px) => t.length * px * 0.5, ascent: 0.8, descent: 0.25 };
const pair = { fill: "#eeeeee", stroke: "#999999" };
const palette: Palette = {
  ground: "#fafafa", ink: "#111111", muted: "#777777", accent: "#0000ff", sel: "#ccccff", font: "sans-serif", peers: [],
  fills: { neutral: pair, accent: { fill: "#0000ff80", stroke: "#0000ff" }, ok: pair, progress: pair, danger: pair, private: pair, none: { fill: "transparent", stroke: "transparent" } },
};
const deck = (doc: Doc, ids: ShapeId[]): Deck => { const d = slideDeck(doc, ids, "Board", { palette, text }); if (!d) throw new Error("no deck"); return d; };
const boxes = (items: Item[] = []) => items.filter((i) => i.kind === "box");
const docOf = (entries: [ShapeId, Shape][]): Doc => new Map(entries);

/** "Two" sits before "One" in the layers and "Skipped" is passed over; a rect lies loose on the board. */
const board = () => docOf([
  [id(1), frame("b", { text: "One", x: 1000, y: 500 })],
  [id(2), frame("a", { text: "Two" })],
  [id(3), frame("c", { text: "Skipped", skip: true })],
  [id(4), shape({ parent: { id: "root", pos: "d" }, text: "loose" })],
]);

describe("which frames become slides", () => {
  const doc = board(), tree = buildTree(doc);
  it("is the deck as it presents, for the whole board", () => expect(slidesIn(doc, tree, { kind: "board" })).toEqual([id(2), id(1)]));
  it("is the frames picked, skipped or not, for a selection", () => expect(slidesIn(doc, tree, { kind: "selection", ids: [id(4), id(3), id(2)] })).toEqual([id(2), id(3)]));
  it("is the one frame, and none when the shape is no frame", () => {
    expect(slidesIn(doc, tree, { kind: "frame", id: id(3) })).toEqual([id(3)]);
    expect(slidesIn(doc, tree, { kind: "frame", id: id(4) })).toEqual([]);
  });
  it("has no deck without a frame", () => expect(slideDeck(doc, [id(4), id(9)], "x", { palette, text })).toBeNull());
  it("is saved with PowerPoint's ending", () => expect(exportName("board", "pptx")).toBe("canvas-board.pptx"));
});

describe("what is on a slide", () => {
  // The frame is 480 by 270, half a 960 by 540 slide: everything doubles. The rect is 48,30 in the frame.
  it("puts each shape where it is in its frame, at the slide's size, in the board's colours", () => {
    const doc = docOf([[id(1), frame("a", { text: "Plan", x: 1000, y: 500, notes: "Say hello" })], [id(2), shape({ parent: { id: id(1), pos: "a" }, x: 48, y: 30, text: "Hi", fill: "accent" })]]);
    const d = deck(doc, [id(1)]), [s] = d.slides;
    expect(d.size).toEqual({ w: 960, h: 540 });
    expect(s).toMatchObject({ title: "Plan", background: "#fafafa", notes: "Say hello" });
    expect(s?.items).toHaveLength(1);
    expect(s?.items[0]).toMatchObject({ kind: "box", shape: "rect", x: 96, y: 60, w: 200, h: 100, turn: 0, fill: "#0000ff80", line: "#999999", text: { paragraphs: "Hi", size: 32, align: "center", anchor: "middle" } });
  });

  it("stands a turned frame upright and keeps a turned shape turned", () => {
    const doc = docOf([[id(1), frame("a", { rot: Math.PI / 2 })], [id(2), shape({ parent: { id: id(1), pos: "a" }, x: 48, y: 30 })], [id(3), shape({ parent: { id: id(1), pos: "b" }, x: 48, y: 30, rot: Math.PI / 4 })]]);
    const [straight, turned] = boxes(deck(doc, [id(1)]).slides[0]?.items);
    expect(straight?.x).toBeCloseTo(96);
    expect(straight?.y).toBeCloseTo(60);
    expect(straight?.turn).toBeCloseTo(0);
    expect(turned?.turn).toBeCloseTo(45);
  });

  it("keeps the frames' own shape when they share it, and puts frames of other shapes whole on a wide slide", () => {
    const square = docOf([[id(1), frame("a", { w: 200, h: 200 })], [id(2), frame("b", { w: 400, h: 400 })]]);
    expect(deck(square, [id(1), id(2)]).size).toEqual({ w: 960, h: 960 });
    const mixed = docOf([[id(1), frame("a")], [id(2), frame("b", { w: 270, h: 270 })], [id(3), shape({ parent: { id: id(2), pos: "a" } })]]);
    const d = deck(mixed, [id(1), id(2)]);
    expect(d.size).toEqual({ w: 960, h: 540 });
    // 270 square doubles to 540, so 210 is left at each side.
    expect(boxes(d.slides[1]?.items)[0]).toMatchObject({ x: 210, y: 0, w: 200, h: 100 });
  });

  it("draws an arrow between its shapes, with its words over the line", () => {
    const line: Connector = { kind: "connector", parent: { id: id(1), pos: "c" }, from: { shape: id(2), side: "auto" }, to: { shape: id(3), side: "auto" }, stroke: "neutral", fromHead: "none", toHead: "arrow", route: "straight", text: "then" };
    const doc = docOf([[id(1), frame("a")], [id(2), shape({ parent: { id: id(1), pos: "a" }, x: 10, y: 100 })], [id(3), shape({ parent: { id: id(1), pos: "b" }, x: 300, y: 100 })], [id(4), line]]);
    const items = deck(doc, [id(1)]).slides[0]?.items ?? [], arrow = items.find((i) => i.kind === "line");
    expect(arrow).toMatchObject({ color: "#999999", start: false, end: true, dashed: false });
    expect(arrow?.kind === "line" && arrow.points.at(-1)?.x).toBeCloseTo(600, -1);
    expect(items.at(-1)).toMatchObject({ kind: "box", fill: "#fafafa", text: { paragraphs: "then" } });
  });

  it("leaves out what the frame hides, and what is not in it", () => {
    const doc = docOf([[id(1), frame("a", { clip: true })], [id(2), shape({ parent: { id: id(1), pos: "a" }, x: 5000 })], [id(3), shape({ text: "loose" })]]);
    expect(deck(doc, [id(1)]).slides[0]?.items).toEqual([]);
  });

  it("names a frame inside the frame above it", () => {
    const doc = docOf([[id(1), frame("a")], [id(2), frame("a", { parent: { id: id(1), pos: "a" }, x: 40, y: 60, w: 100, h: 80, text: "Inner" })]]);
    const [, label] = boxes(deck(doc, [id(1)]).slides[0]?.items);
    expect(label).toMatchObject({ x: 80, w: 200, text: { paragraphs: "Inner", color: "#777777" } });
    expect((label?.y ?? 0) + (label?.h ?? 0)).toBeLessThanOrEqual(120);
  });

  it("knows every kind of box a board can hold", () => expect(Object.keys(SLIDE_SHAPES).sort()).toEqual([...BOX_KINDS].sort()));
});
