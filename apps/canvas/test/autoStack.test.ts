import { describe, expect, it } from "vitest";
import {
  arrange, guessStack, looseOps, makeStack, nearestPlace, settleStacks, stackDrop, stackNow, stackOf, stackOps, stackPreview, stepInStack, type Stack,
} from "../src/autoStack";
import { DEFAULT_FILL } from "../src/kinds";
import { applyOp, buildTree, moveOps, transact, type BoxShape, type Doc, type DocOp, type Shape, type ShapeId } from "../src/model";
import { Layout } from "../src/spatial";

const id = (n: number) => `t:${n}` as ShapeId;
const box = (parent: ShapeId | "root", pos: string, x: number, y: number, w = 100, h = 60, more: Partial<BoxShape> = {}): Shape =>
  ({ kind: "rect", parent: { id: parent, pos }, x, y, w, h, rot: 0, ...DEFAULT_FILL.rect, ...more }) as Shape;
const row: Stack = { v: 1, dir: "row", gap: 10, pad: 20, align: "start" };
/** A stack t:1 with three items t:2 to t:4, laid out. */
const stacked = (stack: Stack = row, sizes: [number, number][] = [[100, 60], [40, 30], [80, 60]]): Doc => {
  const doc = new Map<ShapeId, Shape>([[id(1), box("root", "V", 500, 300, 10, 10, { kind: "frame", stack })]]);
  sizes.forEach(([w, h], n) => { doc.set(id(n + 2), box(id(1), "ABCDEFGH"[n] as string, 0, 0, w, h)); });
  return settle(doc, [{ op: "update", id: id(1), patch: { text: "Row" } as Partial<Shape> }]);
};
const settle = (doc: Doc, ops: DocOp[]): Doc => transact(doc, settleStacks(doc, ops).ops).doc;
const at = (doc: Doc, n: number) => { const s = doc.get(id(n)) as BoxShape; return [s.x, s.y]; };
const size = (doc: Doc, n: number) => { const s = doc.get(id(n)) as BoxShape; return [s.w, s.h]; };
const drop = (doc: Doc, ids: ShapeId[], dx: number, dy: number): Doc => { const l = new Layout(doc); return settle(doc, stackDrop(l, ids, moveOps(l, ids, dx, dy, true), dx, dy).ops); };
const order = (doc: Doc, n = 1) => stackNow(doc, buildTree(doc), id(n))?.items;

describe("arranging", () => {
  it("puts a row, a column and a grid at their spacing and hugs them", () => {
    const items = [{ w: 100, h: 60 }, { w: 40, h: 30 }, { w: 80, h: 60 }];
    expect(arrange({ ...row, align: "center" }, items, 0)).toMatchObject({ at: [{ x: 20, y: 20 }, { x: 130, y: 35 }, { x: 180, y: 20 }], w: 280, h: 100 });
    expect(arrange({ ...row, dir: "column", align: "end" }, items, 0)).toMatchObject({ at: [{ x: 20, y: 20 }, { x: 80, y: 90 }, { x: 40, y: 130 }], w: 140, h: 210 });
    expect(arrange({ ...row, dir: "grid", cols: 2 }, items, 0)).toMatchObject({ at: [{ x: 20, y: 20 }, { x: 130, y: 20 }, { x: 20, y: 90 }], w: 190, h: 170 });
  });
  it("wraps a row at the frame's width, and never narrower than one item", () => {
    const items = [{ w: 100, h: 60 }, { w: 40, h: 30 }, { w: 80, h: 60 }];
    expect(arrange({ ...row, wrap: true }, items, 200)).toMatchObject({ line: [0, 0, 1], w: 200, h: 170 });
    expect(arrange({ ...row, wrap: true }, items, 50)).toMatchObject({ line: [0, 1, 2], w: 140 });
  });
  it("reads a stack leniently, and only on a frame that is not a timeline", () => {
    const frame = (stack: unknown, more = {}) => box("root", "V", 0, 0, 10, 10, { kind: "frame", stack, ...more });
    expect(stackOf(frame({ dir: "row", gap: -4, pad: "x" }))).toEqual({ v: 1, dir: "row", gap: 0, pad: 24, align: "start" });
    expect(stackOf(frame({ dir: "spiral" }))).toBeUndefined();
    expect(stackOf(frame(row, { timeline: {} }))).toBeUndefined();
    // A copy of a part has its places from the original.
    expect(stackOf(frame(row, { piece: { of: id(8), b: {} } }))).toBeUndefined();
    expect(stackOf(box("root", "V", 0, 0, 10, 10, { stack: row }))).toBeUndefined();
  });
});

describe("settling", () => {
  it("makes room as an item grows, closes up as one goes, and is one undo", () => {
    const doc = stacked();
    expect([at(doc, 2), at(doc, 3), at(doc, 4), size(doc, 1)]).toEqual([[20, 20], [130, 20], [180, 20], [280, 100]]);
    const { ops } = settleStacks(doc, [{ op: "update", id: id(3), patch: { w: 90, h: 100 } as Partial<Shape> }]), t = transact(doc, ops);
    expect([at(t.doc, 4), size(t.doc, 1)]).toEqual([[230, 20], [330, 140]]);
    expect(new Map(transact(t.doc, t.inverse).doc)).toEqual(new Map(doc));
    const gone = settle(doc, [{ op: "delete", id: id(2) }]);
    expect([at(gone, 3), at(gone, 4), size(gone, 1)]).toEqual([[20, 20], [70, 20], [170, 100]]);
  });
  it("leaves boards without stacks, and an empty stack's size, alone", () => {
    const plain = new Map([[id(9), box("root", "V", 0, 0)]]), ops: DocOp[] = [{ op: "update", id: id(9), patch: { x: 5 } as Partial<Shape> }];
    expect(settleStacks(plain, ops).ops).toBe(ops);
    const one = stacked(row, [[100, 60]]), empty = settle(one, [{ op: "delete", id: id(2) }]);
    expect(size(empty, 1)).toEqual(size(one, 1));
  });
  it("carries a change out through the stacks round it", () => {
    let doc: Doc = stacked();
    doc = applyOp(doc, { op: "create", id: id(20), shape: box("root", "W", 0, 0, 10, 10, { kind: "frame", stack: { ...row, dir: "column" } }) });
    doc = applyOp(doc, { op: "create", id: id(21), shape: box(id(20), "Z", 0, 0) });
    doc = settle(doc, [{ op: "update", id: id(1), patch: { parent: { id: id(20), pos: "B" } } as Partial<Shape> }]);
    expect([at(doc, 1), at(doc, 21), size(doc, 20)]).toEqual([[20, 20], [20, 130], [320, 210]]);
    doc = settle(doc, [{ op: "update", id: id(2), patch: { h: 100 } as Partial<Shape> }]);
    expect([size(doc, 1), at(doc, 21), size(doc, 20)]).toEqual([[280, 140], [20, 170], [320, 250]]);
  });
  it("wraps a row pulled narrower, and gives a grid the columns that fit", () => {
    const doc = settle(stacked(), [{ op: "update", id: id(1), patch: { w: 200, h: 90 } as Partial<Shape> }]);
    expect([stackOf(doc.get(id(1)))?.wrap, size(doc, 1), at(doc, 4)]).toEqual([true, [200, 170], [20, 90]]);
    const grid = settle(stacked({ ...row, dir: "grid", cols: 3 }), [{ op: "update", id: id(1), patch: { w: 250 } as Partial<Shape> }]);
    expect(stackOf(grid.get(id(1)))?.cols).toBe(2);
    // A column has no other width than what it holds: pulled by its left side it stays where it was.
    const col = stacked({ ...row, dir: "column" });
    expect(settleStacks(col, [{ op: "update", id: id(1), patch: { x: 400, w: 240 } as Partial<Shape> }]).ops).toEqual([]);
  });
});

describe("dropping", () => {
  it("takes the nearest place, and changes nothing when let go in its own", () => {
    const doc = stacked();
    expect(order(drop(doc, [id(2)], 200, 0))).toEqual([id(3), id(4), id(2)]);
    expect(order(drop(doc, [id(4)], -190, 5))).toEqual([id(4), id(2), id(3)]);
    const l = new Layout(doc);
    expect(settleStacks(doc, stackDrop(l, [id(3)], moveOps(l, [id(3)], 6, 4, true), 6, 4).ops).ops).toEqual([]);
    expect(nearestPlace(row, [{ w: 100, h: 60 }], [{ w: 40, h: 30 }], 0, { x: 0, y: 0 })).toBe(0);
  });
  it("lets something from the board in and an item out, and the stack follows", () => {
    let doc: Doc = applyOp(stacked(), { op: "create", id: id(9), shape: box("root", "W", 0, 0, 50, 50) });
    doc = drop(doc, [id(9)], 500 + 125 - 25, 300 + 50 - 25);
    expect([order(doc), size(doc, 1)]).toEqual([[id(2), id(9), id(3), id(4)], [340, 100]]);
    doc = drop(doc, [id(9)], 0, 600);
    expect([order(doc), size(doc, 1), doc.get(id(9))?.parent.id]).toEqual([[id(2), id(3), id(4)], [280, 100], "root"]);
  });
  it("previews what letting go would leave, with the place that waits", () => {
    const p = stackPreview(new Layout(stacked()), [id(2)], 200, 0);
    expect(p?.slots).toEqual([{ into: id(1), box: { x: 160, y: 20, w: 100, h: 60, rot: 0 } }]);
    expect((p?.changes.get(id(3)) as BoxShape | undefined)?.x).toBe(20);
    expect(p?.changes.has(id(2))).toBe(false);
  });
  it("sorts out two items that took the same place at once", () => {
    const doc = new Map(stacked());
    doc.set(id(3), { ...(doc.get(id(3)) as Shape), parent: { id: id(1), pos: "A" } });
    const next = drop(doc, [id(4)], -50, 0);
    expect(order(next)?.indexOf(id(4))).toBeLessThan(2);
    expect(new Set(order(next)?.map((x) => next.get(x)?.parent.pos)).size).toBe(3);
  });
});

describe("making and taking apart", () => {
  const loose = (places: [number, number][]) => new Map<ShapeId, Shape>(places.map(([x, y], n) => [id(n + 1), box("root", "VUTSRQ"[n] as string, x, y)]));
  it("goes by how the shapes stand: their way, their order and their spacing", () => {
    const l = new Layout(loose([[260, 4], [0, 0], [130, 2]])), made = makeStack(l, [id(1), id(2), id(3)], id(50));
    expect(made?.stack).toMatchObject({ dir: "row", gap: 30 });
    const doc = settle(l.doc, made?.ops ?? []);
    expect(order(doc, 50)).toEqual([id(2), id(3), id(1)]);
    expect(at(doc, 1)).toEqual([284, 24]);
    const boxes = [[0, 0], [130, 0], [0, 90], [130, 90]].map(([x, y], n) => ({ id: id(n), b: { x: x as number, y: y as number, w: 100, h: 60 } }));
    expect(guessStack(boxes)).toMatchObject({ dir: "grid", cols: 2, gap: 30 });
    expect(guessStack(boxes.filter((_, n) => n % 2 === 0))).toMatchObject({ dir: "column", gap: 30 });
  });
  it("turns back into loose items where they stand", () => {
    const doc = stacked(), l = new Layout(doc), { ops, kept } = looseOps(l, id(1)), next = settle(doc, ops);
    expect(kept).toEqual([id(2), id(3), id(4)]);
    expect([at(next, 2), at(next, 4), next.has(id(1))]).toEqual([[520, 320], [680, 320], false]);
  });
  it("changes what a stack keeps, once for each", () => {
    const doc = stacked(), tree = buildTree(doc), ops = stackOps(doc, tree, [id(1)], { dir: "grid" });
    expect(stackOf(settle(doc, ops).get(id(1)))).toMatchObject({ dir: "grid", cols: 2 });
    expect(stackOps(doc, tree, [id(1)], { gap: 10 })).toEqual([]);
  });
  it("steps an item along with the arrow keys", () => {
    const l = new Layout(stacked()), step = stepInStack(l, [id(2)], 1, 0);
    expect([step?.place, step?.of, order(settle(l.doc, step?.ops ?? []))]).toEqual([2, 3, [id(3), id(2), id(4)]]);
    expect(stepInStack(l, [id(2)], -1, 0)?.ops).toEqual([]);
    expect(stepInStack(l, [id(1)], 1, 0)).toBeNull();
  });
});
