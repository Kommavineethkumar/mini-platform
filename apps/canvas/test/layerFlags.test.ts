// Locking and hiding (layerFlags.ts): what a press, a box round shapes, Select all, the exports and the slides leave out.
import { describe, expect, it } from "vitest";
import { exportScene } from "../src/exportScope";
import { deletedText } from "../src/deleteNotice";
import { flagOps, freeOf, stayedWords, flagWords, offBoard, selectable, unlocked } from "../src/layerFlags";
import { applyOp, buildTree, validShape, type Doc, type Shape, type ShapeId } from "../src/model";
import { slideOrder } from "../src/slides";
import { beginMove } from "../src/snap";
import { Layout, hitTest, within } from "../src/spatial";
import { FIXED_MEASURE, connector, rect } from "./fixtures/boards";

const A = "a:1" as ShapeId, B = "b:1" as ShapeId, F = "f:1" as ShapeId, N = "n:1" as ShapeId, L = "l:1" as ShapeId;
const base = (over: Partial<Record<ShapeId, Partial<Shape>>> = {}) => {
  const all: [ShapeId, Shape][] = [
    [A, rect()], [B, rect({ x: 200, parent: { id: "root", pos: "W" } })],
    [F, { ...rect({ x: 400, w: 200, h: 200, parent: { id: "root", pos: "X" } }), kind: "frame" } as Shape], [N, rect({ x: 20, y: 20, parent: { id: F, pos: "V" } })],
    [L, connector({ parent: { id: "root", pos: "Y" }, from: { shape: B, side: "auto" }, to: { shape: N, side: "auto" } })],
  ];
  const l = new Layout();
  l.update(new Map(all.map(([id, s]) => [id, { ...s, ...over[id] } as Shape])) as Doc);
  return l;
};
const all = { x: -50, y: -50, w: 900, h: 500 };

describe("locked", () => {
  it("a press goes through it to what is behind, and a box round it leaves it out; a line can still be joined to it", () => {
    const l = base({ [A]: { locked: true } as Partial<Shape> });
    expect(hitTest(l, 50, 50, 0, true)).toBeNull();
    expect(hitTest(l, 50, 50)).toBe(A);
    expect(within(l, all).sort()).toEqual([B, F, L, N].sort());
    expect(selectable(l)).not.toContain(A);
    expect(l.hidden.size).toBe(0);
  });

  it("what a locked frame holds is free, and a copy of a locked shape is not locked", () => {
    const l = base({ [F]: { locked: true } as Partial<Shape> });
    expect(hitTest(l, 440, 40, 0, true)).toBe(N);
    expect(hitTest(l, 590, 190, 0, true)).toBeNull();
    expect(unlocked({ ...rect(), locked: true })).toEqual(rect());
  });
});

describe("hidden", () => {
  it("takes what a frame holds with it, and the lines joined to any of that", () => {
    const l = base({ [F]: { hidden: true } as Partial<Shape> });
    expect([...offBoard(l.doc, buildTree(l.doc))].sort()).toEqual([F, L, N].sort());
    expect(l.seen(all).sort()).toEqual([A, B].sort());
    expect(within(l, all).sort()).toEqual([A, B].sort());
    expect(selectable(l)).toEqual([A, B]);
    expect(l.visible(N)).toBeUndefined();
    expect(slideOrder(l.doc, l.tree)).toEqual([]);
  });

  it("is in no picture and gives nothing to line up with", () => {
    const l = base({ [B]: { hidden: true } as Partial<Shape> }), pic = exportScene(l.doc, { kind: "board" }, FIXED_MEASURE);
    expect(pic?.layout.doc.has(B)).toBe(false);
    expect(beginMove(l, [A])?.xs.some((x) => x.at === 200)).toBe(false);
    expect(beginMove(base(), [A])?.xs.some((x) => x.at === 200)).toBe(true);
  });

  it("comes back with the board that brings it back", () => {
    const l = base({ [B]: { hidden: true } as Partial<Shape> });
    expect(l.off.size).toBe(2);
    l.update(flagOps(l.doc, [B], "hidden", false).reduce(applyOp, l.doc));
    expect(l.off.size).toBe(0);
    expect(l.doc.get(B)).not.toHaveProperty("hidden");
  });
});

it("only what changes is written, on a line as on a box, and any build takes it", () => {
  const l = base({ [A]: { locked: true } as Partial<Shape> }), ops = flagOps(l.doc, [A, L], "locked", true);
  expect(ops).toEqual([{ op: "update", id: L, patch: { locked: true } }]);
  const doc = ops.reduce(applyOp, l.doc);
  for (const id of [A, L]) expect(validShape(id, doc.get(id))).toBeNull();
  expect(flagWords(["Plan"], "hidden", true)).toBe("Plan hidden: not drawn or exported. Show it again in Layers.");
  expect(flagWords(["a", "b"], "locked", false)).toBe("2 shapes unlocked.");
});

it("a key acts on the shapes that are free, and counts the locked ones it leaves", () => {
  const l = base({ [A]: { locked: true } as Partial<Shape>, [N]: { locked: true } as Partial<Shape> });
  expect(freeOf(l, [A, B])).toEqual({ free: [B], stay: [A] });
  // What is in a frame goes with the frame, locked or not.
  expect(freeOf(l, [F, N])).toEqual({ free: [F], stay: [] });
  expect(stayedWords(2)).toBe("2 locked shapes stayed.");
  expect(stayedWords(1, true)).toBe("1 locked shape stayed. Unlock it in Layers first.");
  expect(deletedText(3, 2)).toBe("Deleted 3 shapes. 2 locked shapes stayed.");
});
