// Export: which shapes a picture holds and the part of the board it shows, for each scope (the selection, one frame,
// the whole board); the PNG's size in pixels; the file's name.
import { describe, expect, it } from "vitest";
import { drawnBounds, exportName, exportScene, EXPORT_PAD, pngSize, scopeIds } from "../src/exportScope";
import type { BoxShape, Doc, Shape, ShapeId } from "../src/model";
import { Layout } from "../src/spatial";
import type { TextMeasure } from "../src/textLayout";

const id = (n: number) => `s:${n}` as ShapeId;
const shape = (o: Partial<BoxShape>): BoxShape => ({ kind: "rect", parent: { id: "root", pos: "a" }, x: 0, y: 0, w: 100, h: 50, rot: 0, fill: "neutral", stroke: "neutral", ...o });
/** Every character 0.5 of the font size wide; the baseline 0.8 down a line. */
const text: TextMeasure = { width: (t, px) => t.length * px * 0.5, ascent: 0.8, descent: 0.2 };

/**
 * A board: a rect at the root (1), a frame "Plan" (2) holding an ellipse (3) and a nested frame (4) that holds a text
 * (5), and a rect at the root in front of them all (6).
 */
const board = (): Doc => new Map<ShapeId, Shape>([
  [id(1), shape({ x: 0, y: 0, parent: { id: "root", pos: "a" } })],
  [id(2), shape({ kind: "frame", x: 200, y: 100, w: 400, h: 300, text: "Plan", fill: "none", parent: { id: "root", pos: "b" } })],
  [id(3), shape({ kind: "ellipse", x: 10, y: 20, w: 80, h: 40, parent: { id: id(2), pos: "a" } })],
  [id(4), shape({ kind: "frame", x: 150, y: 50, w: 200, h: 200, fill: "none", parent: { id: id(2), pos: "b" } })],
  [id(5), shape({ kind: "text", x: 5, y: 5, w: 100, h: 60, text: "hello", parent: { id: id(4), pos: "a" } })],
  [id(6), shape({ x: 900, y: 700, parent: { id: "root", pos: "c" } })],
]);

describe("the shapes in scope", () => {
  const doc = board(), tree = new Layout(doc).tree;
  it("the whole board is every shape in paint order", () => {
    expect(scopeIds(doc, tree, { kind: "board" })).toEqual([1, 2, 3, 4, 5, 6].map(id));
  });
  it("a frame is the frame and everything in it, nested frames too", () => {
    expect(scopeIds(doc, tree, { kind: "frame", id: id(2) })).toEqual([2, 3, 4, 5].map(id));
    expect(scopeIds(doc, tree, { kind: "frame", id: id(4) })).toEqual([4, 5].map(id));
  });
  it("a frame that is gone, or a shape that is not a frame, is nothing", () => {
    expect(scopeIds(doc, tree, { kind: "frame", id: id(9) })).toEqual([]);
    expect(scopeIds(doc, tree, { kind: "frame", id: id(1) })).toEqual([]);
  });
  it("a selection is its shapes with what selected frames hold, each once, in paint order whatever order they were picked in", () => {
    expect(scopeIds(doc, tree, { kind: "selection", ids: [id(6), id(5), id(4), id(1), id(9)] })).toEqual([1, 4, 5, 6].map(id));
  });
});

describe("the part of the board a picture shows", () => {
  it("is tight around the shapes with the padding on every side", () => {
    const scene = exportScene(board(), { kind: "selection", ids: [id(1), id(6)] }, text);
    expect(scene?.bounds).toEqual({ x: -EXPORT_PAD, y: -EXPORT_PAD, w: 1000 + 2 * EXPORT_PAD, h: 750 + 2 * EXPORT_PAD });
    expect(exportScene(board(), { kind: "selection", ids: [id(1)] }, text, 0)?.bounds).toEqual({ x: 0, y: 0, w: 100, h: 50 });
  });
  it("a frame's picture holds its name above it", () => {
    // "Plan" at 12px sits 4 above the frame: 16 more at the top.
    expect(exportScene(board(), { kind: "frame", id: id(2) }, text, 0)?.bounds).toEqual({ x: 200, y: 84, w: 400, h: 316 });
  });
  it("grows for a name wider than its frame", () => {
    const doc: Doc = new Map([[id(1), shape({ kind: "frame", w: 20, h: 20, text: "A long name" })]]);
    expect(exportScene(doc, { kind: "board" }, text, 0)?.bounds).toEqual({ x: 0, y: -16, w: 66, h: 36 });
  });
  it("a shape picked out of its frame stays where the frame had put it", () => {
    const scene = exportScene(board(), { kind: "selection", ids: [id(5)] }, text, 0);
    expect(scene?.bounds).toEqual({ x: 355, y: 155, w: 100, h: 60 });
    expect([...(scene?.layout.doc.keys() ?? [])]).toEqual([id(5)]);
  });
  it("a turned shape takes the room its corners reach", () => {
    const doc: Doc = new Map([[id(1), shape({ w: 100, h: 50, rot: Math.PI / 2 })]]);
    expect(exportScene(doc, { kind: "board" }, text, 0)?.bounds).toEqual({ x: 25, y: -25, w: 50, h: 100 });
  });
  it("a shape reaching out of its frame is in the picture whole when more than the frame is exported: frames do not clip", () => {
    const doc: Doc = new Map([...board()].map(([k, s]) => [k, k === id(3) ? { ...s, x: -100 } : s]));
    expect(exportScene(doc, { kind: "selection", ids: [id(2)] }, text, 0)?.bounds.x).toBe(100);
  });
  it("one frame's picture is the frame, its name and the padding: what reaches past is cut at the picture's edge, as presenting cuts at the stage's", () => {
    const doc: Doc = new Map([...board()].map(([k, s]) => [k, k === id(3) ? { ...s, x: -100 } : s]));
    const scene = exportScene(doc, { kind: "frame", id: id(2) }, text, EXPORT_PAD);
    expect(scene?.bounds).toEqual({ x: 200 - EXPORT_PAD, y: 84 - EXPORT_PAD, w: 400 + 2 * EXPORT_PAD, h: 316 + 2 * EXPORT_PAD });
    expect([...(scene?.layout.doc.keys() ?? [])]).toContain(id(3));
  });
  it("a turned frame's picture is its world bounding box with the name", () => {
    const doc: Doc = new Map([[id(1), shape({ kind: "frame", x: 0, y: 0, w: 100, h: 50, rot: Math.PI / 2, fill: "none" })]]);
    const scene = exportScene(doc, { kind: "frame", id: id(1) }, text, 0);
    const whole = exportScene(doc, { kind: "board" }, text, 0);
    expect(scene?.bounds).toEqual(whole?.bounds);
    expect(scene?.bounds.h).toBeGreaterThanOrEqual(100);
  });
  it("the whole board holds every shape", () => {
    expect(exportScene(board(), { kind: "board" }, text, 0)?.bounds).toEqual({ x: 0, y: 0, w: 1000, h: 750 });
  });
  it("keeps the paint order of shapes whose frames are left behind", () => {
    const scene = exportScene(board(), { kind: "selection", ids: [id(6), id(5), id(3), id(1)] }, text);
    expect(scene?.layout.tree.order).toEqual([1, 3, 5, 6].map(id));
  });
  it("is nothing for an empty board, an empty selection or shapes that are gone", () => {
    expect(exportScene(new Map(), { kind: "board" }, text)).toBeNull();
    expect(exportScene(board(), { kind: "selection", ids: [] }, text)).toBeNull();
    expect(exportScene(board(), { kind: "selection", ids: [id(9)] }, text)).toBeNull();
    expect(exportScene(board(), { kind: "frame", id: id(9) }, text)).toBeNull();
  });
  it("keeps a branch folded by a teammate out of an existing selection export", () => {
    const root = id(1), child = id(2), line = id(3), other = id(4);
    const doc: Doc = new Map<ShapeId, Shape>([
      [root, shape({ mind: {} })],
      [child, shape({ mind: {}, x: 300, parent: { id: "root", pos: "b" } })],
      [line, { kind: "connector", parent: { id: "root", pos: "c" },
        from: { shape: root, side: "right" }, to: { shape: child, side: "left" },
        route: "straight", fromHead: "none", toHead: "none", stroke: "neutral" }],
      [other, shape({ x: 0, y: 100, parent: { id: "root", pos: "d" } })],
    ]);
    const selection = { kind: "selection" as const, ids: [child, other] };
    expect(exportScene(doc, selection, text, 0)?.layout.tree.order).toEqual([child, other]);
    const folded = new Map(doc);
    folded.set(root, shape({ mind: { folded: true } }));
    expect(exportScene(folded, selection, text, 0)?.layout.tree.order).toEqual([other]);
    expect(exportScene(folded, { kind: "selection", ids: [child] }, text)).toBeNull();
  });

  it("never changes the document it reads", () => {
    const doc = board(), before = JSON.stringify([...doc]);
    exportScene(doc, { kind: "selection", ids: [id(5), id(3)] }, text);
    exportScene(doc, { kind: "frame", id: id(2) }, text);
    expect(JSON.stringify([...doc])).toBe(before);
  });
  it("a shape's drawn box is its own box unless it is a frame", () => {
    const layout = new Layout(board());
    expect(drawnBounds(layout, id(1), text)).toEqual({ x: 0, y: 0, w: 100, h: 50 });
    expect(drawnBounds(layout, id(9), text)).toBeUndefined();
  });
});

describe("the PNG's size", () => {
  it("is two pixels to the canvas unit", () => {
    expect(pngSize({ w: 300, h: 200 })).toEqual({ w: 600, h: 400, scale: 2 });
  });
  it("is fewer when the board is larger than a canvas can hold", () => {
    const long = pngSize({ w: 20000, h: 100 });
    expect(long.w).toBeLessThanOrEqual(8192);
    expect(long.scale).toBeLessThan(2);
    const big = pngSize({ w: 4000, h: 4000 });
    expect(big.w * big.h).toBeLessThanOrEqual(16_000_000);
    expect(pngSize({ w: 0, h: 0 })).toEqual({ w: 2, h: 2, scale: 2 });
  });
});

describe("the file's name", () => {
  it("says what was exported, in characters every file system takes", () => {
    expect(exportName("board", "png")).toBe("canvas-board.png");
    expect(exportName("Q3 Plan / draft: v2", "svg")).toBe("canvas-q3-plan-draft-v2.svg");
    expect(exportName("../../etc", "svg")).toBe("canvas-etc.svg");
    expect(exportName("計画", "png")).toBe("canvas-計画.png");
    expect(exportName("???", "png")).toBe("canvas-export.png");
  });
});
