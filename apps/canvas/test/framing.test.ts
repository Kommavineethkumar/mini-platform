// Putting a frame round shapes and taking it off again (framing.ts): everything stays where it is on the board, the lines
// between the shapes go in and out with them, and what is in front stays in front.
import { describe, expect, it } from "vitest";
import { canFrame, FRAME_ROOM, frameAroundOps, removeUnlockedOps, unframeOps } from "../src/framing";
import { removeOps, transact, type Doc, type DocOp, type Shape, type ShapeId } from "../src/model";
import { Layout } from "../src/spatial";
import { connector, rect } from "./fixtures/boards";

const A = "a:1" as ShapeId, B = "a:2" as ShapeId, C = "a:3" as ShapeId, L = "a:4" as ShapeId, OUT = "a:5" as ShapeId, NEW = "n:1" as ShapeId;
const root = (pos: string) => ({ id: "root" as const, pos });
/** A below C below B, A joined to B by L and to C by OUT. */
const board = (): Doc => new Map<ShapeId, Shape>([
  [A, rect({ parent: root("A"), text: "A" })],
  [C, rect({ parent: root("B"), x: 50, y: 50, text: "C" })],
  [B, rect({ parent: root("C"), x: 200, y: 40, rot: 0.5, text: "B" })],
  [L, connector({ parent: root("D"), from: { shape: A, side: "auto" }, to: { shape: B, side: "auto" } })],
  [OUT, connector({ parent: root("E"), from: { shape: A, side: "auto" }, to: { shape: C, side: "auto" } })],
]);
const applied = (doc: Doc, ops: DocOp[]) => new Layout(transact(doc, ops).doc);
const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("missing"); return v; };
/** Where shapes are on the board, to the nearest unit: positions are written whole. */
const places = (l: Layout, ids: readonly ShapeId[]) => ids.map((id) => { const b = must(l.bounds(id)); return [b.x, b.y, b.w, b.h].map(Math.round); });

describe("a frame round the picked shapes", () => {
  it("holds them where they were, with room on every side, and takes the line between them in", () => {
    const doc = board(), was = new Layout(doc), now = applied(doc, must(frameAroundOps(was, [A, B], NEW)));
    expect(places(now, [A, B, C])).toEqual(places(was, [A, B, C]));
    expect([A, B, L].map((id) => now.doc.get(id)?.parent.id)).toEqual([NEW, NEW, NEW]);
    // The line to C stays out, as C does.
    expect([C, OUT].map((id) => now.doc.get(id)?.parent.id)).toEqual(["root", "root"]);
    const b = must(was.bounds(B)), f = must(now.bounds(NEW));
    expect([f.x, f.y]).toEqual([-FRAME_ROOM, -FRAME_ROOM]);
    expect(f.x + f.w).toBe(Math.ceil(b.x + b.w) + FRAME_ROOM);
  });

  it("goes in at the lowest of them, so what was in front stays in front, and keeps their order", () => {
    const now = applied(board(), must(frameAroundOps(new Layout(board()), [B, A], NEW)));
    expect(now.tree.order).toEqual([NEW, A, B, L, C, OUT]);
  });

  it("goes in the frame they share, turned as it is or not", () => {
    const F = "a:9" as ShapeId;
    const doc: Doc = new Map<ShapeId, Shape>([
      [F, rect({ kind: "frame", x: 300, y: 300, w: 400, h: 400, rot: 0.3 })],
      [A, rect({ parent: { id: F, pos: "A" }, x: 40, y: 40 })],
      [B, rect({ parent: { id: F, pos: "B" }, x: 200, y: 200 })],
    ]);
    const was = new Layout(doc), now = applied(doc, must(frameAroundOps(was, [A, B], NEW)));
    expect(now.doc.get(NEW)?.parent.id).toBe(F);
    const off = places(now, [A, B]).flat().map((v, i) => Math.abs(v - must(places(was, [A, B]).flat()[i])));
    // Whole units inside a turned frame can land a unit off on the board, never more.
    expect(Math.max(...off)).toBeLessThanOrEqual(2);
  });

  it("needs a shape: lines alone get no frame", () => {
    const layout = new Layout(board());
    expect(canFrame(layout, [L])).toBe(false);
    expect(canFrame(layout, [L, A])).toBe(true);
    expect(frameAroundOps(layout, [L], NEW)).toBeNull();
    expect(frameAroundOps(layout, [], NEW)).toBeNull();
  });
});

describe("taking a frame off", () => {
  it("leaves everything where it was, in the frame's place in the order", () => {
    const framed = applied(board(), must(frameAroundOps(new Layout(board()), [A, B], NEW)));
    const { ops, kept } = unframeOps(framed, NEW), now = applied(framed.doc, ops);
    expect(now.doc.has(NEW)).toBe(false);
    expect(kept).toEqual([A, B, L]);
    expect(places(now, [A, B, C])).toEqual(places(framed, [A, B, C]));
    expect(now.tree.order).toEqual([A, B, L, C, OUT]);
    expect([A, B, L].every((id) => now.doc.get(id)?.parent.id === "root")).toBe(true);
  });

  it("moves a loose line's ends with it", () => {
    const doc: Doc = new Map<ShapeId, Shape>([
      [NEW, rect({ kind: "frame", x: 100, y: 50, w: 400, h: 400 })],
      [L, connector({ parent: { id: NEW, pos: "A" }, from: { x: 10, y: 10 }, to: { x: 60, y: 90 } })],
    ]);
    expect(applied(doc, unframeOps(new Layout(doc), NEW).ops).doc.get(L)).toMatchObject({ parent: { id: "root" }, from: { x: 110, y: 60 }, to: { x: 160, y: 140 } });
  });

  it("does nothing to a shape that is no frame", () => {
    expect(unframeOps(new Layout(board()), A)).toEqual({ ops: [], kept: [] });
  });
});

describe("deleting a frame that holds locked shapes", () => {
  const F = "f:1" as ShapeId, G = "f:2" as ShapeId, NEXT = "z:1" as ShapeId;
  const locked = { locked: true };
  const held = (extra: [ShapeId, Shape][] = []): Doc => new Map<ShapeId, Shape>([
    [F, rect({ kind: "frame", parent: root("A"), x: 100, y: 50, w: 600, h: 400, rot: 0.3 })],
    [A, rect({ parent: { id: F, pos: "A" }, x: 10, y: 10, ...locked })],
    [B, rect({ parent: { id: F, pos: "B" }, x: 200, y: 10 })],
    [G, rect({ kind: "frame", parent: { id: F, pos: "C" }, x: 10, y: 200, w: 200, h: 150 })],
    [C, rect({ parent: { id: G, pos: "A" }, x: 20, y: 20, ...locked })],
    [NEXT, rect({ parent: root("B") })],
    ...extra,
  ]);

  it("takes the rest, leaves them where they were in the frame's place, and one undo brings it all back", () => {
    const doc = held(), was = new Layout(doc), { ops, kept } = removeUnlockedOps(was, [F]), after = transact(doc, ops), now = new Layout(after.doc);
    expect(kept).toEqual([A, C]);
    expect(now.tree.order).toEqual([A, C, NEXT]);
    // Places are written whole in a turned frame's space, so to within a unit.
    for (const [i, b] of places(now, kept).entries()) for (const [j, n] of b.entries()) expect(Math.abs(n - (places(was, kept)[i]?.[j] ?? 0))).toBeLessThanOrEqual(1);
    expect(kept.map((id) => (now.doc.get(id) as { locked?: boolean }).locked)).toEqual([true, true]);
    expect(new Map(transact(after.doc, after.inverse).doc)).toEqual(new Map(doc));
  });

  it("leaves a locked frame with all it holds, and a locked line only while both its shapes stay", () => {
    const line = (to: ShapeId) => connector({ parent: { id: F, pos: "D" }, from: { shape: A, side: "auto" }, to: { shape: to, side: "auto" }, ...locked });
    const doc = held([[L, line(C)], [OUT, line(B)]]);
    const { ops, kept } = removeUnlockedOps(new Layout(new Map([...doc, [G, { ...must(doc.get(G)), ...locked }]] as [ShapeId, Shape][])), [F]);
    expect(kept).toEqual([A, G, L]);
    expect(ops.filter((o) => o.op === "delete").map((o) => o.id).sort()).toEqual([B, F, OUT].sort());
  });

  it("is a plain delete with nothing locked inside", () => {
    const l = new Layout(board());
    expect(removeUnlockedOps(l, [A])).toEqual({ ops: removeOps(l.doc, l.tree, [A]), kept: [] });
  });
});
