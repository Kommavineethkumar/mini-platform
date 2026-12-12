// Clipping on a board: the frames above each shape and the part of it that shows (Layout.clipOf, visible), and what
// picks, marquees, drops and snaps leave alone because of it (hitTest, boxAtPoint, within, frameAt, collectTargets).
// Boards are small and every expected box is worked out from the numbers written in the comment above it.
import { describe, expect, it } from "vitest";
import { clipOps } from "../src/clip";
import { frameAt, transact, type BoxShape, type Connector, type Doc, type Rect, type Shape, type ShapeId } from "../src/model";
import { beginMove, collectTargets } from "../src/snap";
import { Layout, boxAtPoint, hitTest, within } from "../src/spatial";
import { draw } from "../src/render";
import { FIXED_PALETTE, recorder, sceneOf } from "./fixtures/boards";

const id = (n: number) => `a:${n}` as ShapeId;
const rect = (o: Partial<BoxShape> = {}): BoxShape => ({ kind: "rect", parent: { id: "root", pos: "a" }, x: 0, y: 0, w: 100, h: 100, rot: 0, fill: "accent", stroke: "accent", ...o });
/** A frame that clips unless told not to. */
const clipper = (o: Partial<BoxShape> = {}): BoxShape => rect({ kind: "frame", fill: "none", stroke: "neutral", clip: true, ...o });
const wire = (from: ShapeId, to: ShapeId, pos = "z"): Connector => ({ kind: "connector", parent: { id: "root", pos }, from: { shape: from, side: "auto" }, to: { shape: to, side: "auto" }, route: "straight", fromHead: "none", toHead: "none", stroke: "neutral" });
const under = (parent: ShapeId, pos: string, o: Partial<BoxShape> = {}): Partial<BoxShape> => ({ parent: { id: parent, pos }, ...o });
const docOf = (entries: [ShapeId, Shape][]): Doc => new Map(entries);
const near = (got: Rect | undefined, want: Rect) => {
  expect(got).toBeDefined();
  for (const k of ["x", "y", "w", "h"] as const) expect(got?.[k]).toBeCloseTo(want[k], 6);
};
const QUARTER = Math.PI / 2;

describe("the frames above a shape, and what shows of it", () => {
  // A (0..300) holds B (canvas 50..250), which holds C (canvas 100..200), which holds a rect that starts 30 up and left
  // of C: canvas 70..170. B also holds a rect on its right edge, canvas x 230..330, y 50..100.
  const A = id(1), B = id(2), C = id(3), LEAF = id(4), FAR = id(5), EDGE = id(6);
  const nest = (): Doc => docOf([
    [A, clipper({ w: 300, h: 300 })],
    [B, clipper(under(A, "a", { x: 50, y: 50, w: 200, h: 200 }))],
    [C, clipper(under(B, "a", { x: 50, y: 50, w: 100, h: 100 }))],
    [LEAF, rect(under(C, "a", { x: -30, y: -30 }))],
    [FAR, rect(under(C, "b", { x: 200, y: 200, w: 10, h: 10 }))], // canvas 300..310: outside C, B and A
    [EDGE, rect(under(B, "b", { x: 180, y: 0, w: 100, h: 50 }))],
  ]);

  it("lists the clipping frames above a shape outermost first, one for each level it is nested", () => {
    const l = new Layout(nest());
    expect(l.clipOf(A)).toHaveLength(0);
    expect(l.clipOf(B)).toHaveLength(1);
    expect(l.clipOf(C)).toHaveLength(2);
    expect(l.clipOf(LEAF)).toHaveLength(3);
    expect(l.clipOf(LEAF).map((c) => c.w)).toEqual([300, 200, 100]);
    // The list a frame passes down is built once: the boxes are the same objects at every level.
    expect(l.clipOf(LEAF)[0]).toBe(l.clipOf(B)[0]);
    expect(l.clipOf(LEAF)[1]).toBe(l.clipOf(C)[1]);
    expect(l.clipOf(EDGE)[1]).toBe(l.clipOf(C)[1]);
  });

  it("cuts a shape to every frame above it, at depth two and three", () => {
    const l = new Layout(nest());
    near(l.visible(LEAF), { x: 100, y: 100, w: 70, h: 70 }); // canvas 70..170 cut to C's 100..200
    near(l.visible(EDGE), { x: 230, y: 50, w: 20, h: 50 }); // 230..330 cut to B's right edge 250
    near(l.visible(C), { x: 100, y: 100, w: 100, h: 100 });
    near(l.visible(A), { x: 0, y: 0, w: 300, h: 300 });
    expect(l.visible(FAR)).toBeUndefined();
  });

  it("a frame that does not clip between two that do adds nothing to the list, but is cut by the one above", () => {
    // A is 0..400. N does not clip: canvas 100..500. B clips, canvas 150..350. L is canvas 300..400. X is canvas 450..500 x 100..150.
    const [a, n, b, leaf, out] = [id(1), id(2), id(3), id(4), id(5)];
    const l = new Layout(docOf([
      [a, clipper({ w: 400, h: 400 })],
      [n, rect(under(a, "a", { kind: "frame", fill: "none", x: 100, y: 100, w: 400, h: 400 }))],
      [b, clipper(under(n, "a", { x: 50, y: 50, w: 200, h: 200 }))],
      [leaf, rect(under(b, "a", { x: 150, y: 150 }))],
      [out, rect(under(n, "b", { x: 350, y: 0, w: 50, h: 50 }))],
    ]));
    expect(l.clipOf(n)).toHaveLength(1);
    expect(l.clipOf(b)).toHaveLength(1);
    expect(l.clipOf(leaf)).toHaveLength(2);
    expect(l.clipOf(leaf)[0]).toBe(l.clipOf(n)[0]);
    near(l.visible(n), { x: 100, y: 100, w: 300, h: 300 }); // 100..500 cut to A's 400
    near(l.visible(leaf), { x: 300, y: 300, w: 50, h: 50 }); // 300..400 cut to B's 350
    expect(l.visible(out)).toBeUndefined(); // it is N's child and N does not clip, but A does and ends at 400
  });

  it("a frame without `clip` (absent, or false) clips nothing", () => {
    for (const clip of [undefined, false]) {
      const l = new Layout(docOf([[A, clipper({ clip, w: 100, h: 100 })], [B, rect(under(A, "a", { x: 80, y: 80 }))]]));
      expect(l.clipOf(B)).toHaveLength(0);
      near(l.visible(B), { x: 80, y: 80, w: 100, h: 100 });
    }
  });

  it("a `clip` on a shape that is not a frame clips nothing", () => {
    const l = new Layout(docOf([[A, rect({ clip: true, w: 100, h: 100 })], [B, rect(under(A, "a", { x: 80, y: 80 }))]]));
    expect(l.clipOf(B)).toHaveLength(0);
  });

  it("a shape turned inside a frame turned a quarter is cut where the turned frame ends", () => {
    // F is 200 by 100 about (100, 50) turned 90°, so it covers x 50..150, y -50..150; a point at offset (dx, dy) from
    // its centre lands at (100 - dy, 50 + dx). K1 fills local x 150..250 (offsets dx 50..150), cut to 200: canvas y 100..150, x 50..150.
    // K2 is 100 by 20 at local (150, 40) turned 90° about (200, 50): local x 190..210, y 0..100; 190..200 shows: canvas y 140..150.
    const [f, k1, k2] = [id(1), id(2), id(3)];
    const l = new Layout(docOf([
      [f, clipper({ w: 200, h: 100, rot: QUARTER })],
      [k1, rect(under(f, "a", { x: 150, y: 0 }))],
      [k2, rect(under(f, "b", { x: 150, y: 40, w: 100, h: 20, rot: QUARTER }))],
    ]));
    near(l.visible(k1), { x: 50, y: 100, w: 100, h: 50 });
    near(l.visible(k2), { x: 50, y: 140, w: 100, h: 10 });
    expect(hitTest(l, 100, 145)).toBe(k2); // the part of K2 that shows, over K1 under it
    expect(hitTest(l, 100, 125)).toBe(k1);
    expect(hitTest(l, 100, 155)).toBeNull(); // K2 would reach here (canvas y 140..160), F stops at 150
    expect(hitTest(l, 160, 125)).toBeNull(); // right of F's box
  });

  it("a shape that only touches the edge of its frame still shows, as a line", () => {
    const l = new Layout(docOf([[A, clipper({ w: 200, h: 200 })], [B, rect(under(A, "a", { x: 200, y: 50, w: 50, h: 50 }))]]));
    near(l.visible(B), { x: 200, y: 50, w: 0, h: 50 });
    expect(hitTest(l, 200, 75)).toBe(B);
  });
});

describe("picking and marquees", () => {
  // Z (root, bottom): canvas 220..280 x 60..120. A clips 0..200 and holds P (canvas x 150..250, y 50..150, so 150..200
  // shows) and Q (canvas 300..350, outside).
  const Z = id(4), A = id(1), P = id(2), Q = id(3);
  const board = (clip = true): Doc => docOf([
    [Z, rect({ x: 220, y: 60, w: 60, h: 60, parent: { id: "root", pos: "a" } })],
    [A, clipper({ clip, w: 200, h: 200, parent: { id: "root", pos: "b" } })],
    [P, rect(under(A, "a", { x: 150, y: 50 }))],
    [Q, rect(under(A, "b", { x: 300, y: 300, w: 50, h: 50 }))],
  ]);

  it("draws a teammate's selection only around the portion of their shape that still shows", () => {
    const layout = new Layout(board());
    const { g, calls } = recorder();
    draw(g, sceneOf(layout, { peers: [{ name: "Teammate", hue: 1, selection: [Q, P] }] }),
      { x: 0, y: 0, zoom: 1 }, { w: 800, h: 600, dpr: 1 }, FIXED_PALETTE);

    expect(calls.filter(call => call.op === "strokeRect").map(call => call.args)).toEqual([[146, 46, 58, 108]]);
    expect(calls.filter(call => call.op === "fillText" && call.args[0] === "Teammate").map(call => call.args[1]))
      .toEqual([151]);
  });

  it("hitTest picks the part that shows, and falls through to what is behind a hidden part", () => {
    const l = new Layout(board());
    expect(hitTest(l, 180, 100)).toBe(P);
    expect(hitTest(l, 230, 100)).toBe(Z); // P's box is here but A hides it; Z is behind
    expect(hitTest(l, 210, 100)).toBeNull(); // P hidden, nothing behind
    expect(hitTest(l, 320, 320)).toBeNull(); // Q is hidden altogether
    expect(hitTest(l, 100, 20)).toBe(A); // inside A, not over P
    expect(hitTest(l, 230, 100, 4)).toBe(Z); // a slop of 4 does not bring the hidden part back
  });

  it("boxAtPoint (where a connector can end) skips what is hidden, and frames, as before", () => {
    const l = new Layout(board());
    expect(boxAtPoint(l, 180, 100)).toBe(P);
    expect(boxAtPoint(l, 230, 100)).toBe(Z);
    expect(boxAtPoint(l, 210, 100)).toBeNull();
    expect(boxAtPoint(l, 320, 320)).toBeNull();
    expect(boxAtPoint(l, 100, 20)).toBeNull(); // only the frame is here
    expect(boxAtPoint(l, 180, 100, P)).toBeNull();
  });

  it("a marquee takes a shape when what shows of it is inside, and never a shape hidden altogether", () => {
    const l = new Layout(board());
    // P's visible box is x 150..200, y 50..150; the marquee 140..210 x 40..160 holds that but not P's own box (to 250).
    expect(within(l, { x: 140, y: 40, w: 70, h: 120 })).toEqual([P]);
    // Q's own box 300..350 is inside this one, but Q shows nothing.
    expect(within(l, { x: 290, y: 290, w: 100, h: 100 })).toEqual([]);
    expect(within(l, { x: -10, y: -10, w: 500, h: 500 }).sort()).toEqual([A, P, Z].sort());
    // A marquee over only the hidden half of P takes nothing.
    expect(within(l, { x: 205, y: 40, w: 60, h: 120 })).toEqual([]);
  });

  it("without clipping every one of them is as it was", () => {
    const l = new Layout(board(false));
    expect(hitTest(l, 230, 100)).toBe(P);
    expect(hitTest(l, 320, 320)).toBe(Q);
    expect(boxAtPoint(l, 210, 100)).toBe(P);
    expect(within(l, { x: 290, y: 290, w: 100, h: 100 })).toEqual([Q]);
  });

  it("inside a frame inside a frame, a point is hidden by whichever box it is outside of", () => {
    // B is canvas 50..150 inside A (0..300); a rect in B reaches canvas 100..200. At x = 120 it is in B; at 170 it is in A only.
    const [a, b, r] = [id(1), id(2), id(3)];
    const l = new Layout(docOf([[a, clipper({ w: 300, h: 300 })], [b, clipper(under(a, "a", { x: 50, y: 50 }))], [r, rect(under(b, "a", { x: 50, y: 0 }))]]));
    expect(hitTest(l, 120, 80)).toBe(r);
    expect(hitTest(l, 170, 80)).toBe(a); // r is cut by B here; A's own ground is what is under the point
    expect(boxAtPoint(l, 170, 80)).toBeNull();
  });
});

describe("connectors", () => {
  // A clips 0..200. S1 is canvas 20..60 x 80..120 in A. The line runs along y = 100 from S1's right edge (60) to the left edge of the other end.
  const A = id(1), S1 = id(2), S2 = id(3), K = id(4);

  it("a connector with both ends in a frame is cut to it: hit inside the frame, not outside", () => {
    // S2 is canvas 300..340, outside A and hidden. The line to it runs 60..300 at y = 100.
    const l = new Layout(docOf([
      [A, clipper({ w: 200, h: 200 })],
      [S1, rect(under(A, "a", { x: 20, y: 80, w: 40, h: 40 }))],
      [S2, rect(under(A, "b", { x: 300, y: 80, w: 40, h: 40 }))],
      [K, wire(S1, S2)],
    ]));
    expect(l.clipOf(K)).toHaveLength(1);
    expect(l.clipOf(K)[0]).toBe(l.clipOf(S1)[0]);
    expect(hitTest(l, 150, 100)).toBe(K);
    expect(hitTest(l, 250, 100)).toBeNull();
  });

  it("a connector with one end outside the frame is not cut", () => {
    const l = new Layout(docOf([
      [S2, rect({ x: 300, y: 80, w: 40, h: 40, parent: { id: "root", pos: "a" } })],
      [A, clipper({ w: 200, h: 200, parent: { id: "root", pos: "b" } })],
      [S1, rect(under(A, "a", { x: 20, y: 80, w: 40, h: 40 }))],
      [K, wire(S1, S2)],
    ]));
    expect(l.clipOf(K)).toHaveLength(0);
    expect(hitTest(l, 150, 100)).toBe(K);
    expect(hitTest(l, 250, 100)).toBe(K);
  });

  it("two ends in different clipping frames share none, and in nested ones share the outer", () => {
    const [a2, s3, b, s4, s5] = [id(5), id(6), id(7), id(8), id(9)];
    const l = new Layout(docOf([
      [A, clipper({ w: 200, h: 200 })],
      [a2, clipper({ x: 400, w: 200, h: 200, parent: { id: "root", pos: "b" } })],
      [S1, rect(under(A, "a", { x: 20, y: 80, w: 40, h: 40 }))],
      [s3, rect(under(a2, "a", { x: 20, y: 80, w: 40, h: 40 }))],
      [b, clipper(under(A, "b", { x: 100, y: 0, w: 100, h: 200 }))],
      [s4, rect(under(b, "a", { x: 10, y: 80, w: 40, h: 40 }))],
      [s5, rect(under(A, "c", { x: 20, y: 150, w: 20, h: 20 }))],
      [K, wire(S1, s3)],
      [id(10), wire(S1, s4, "zz")],
      [id(11), wire(s4, s5, "zzz")],
    ]));
    expect(l.clipOf(K)).toHaveLength(0); // [A] and [A2]
    expect(l.clipOf(id(10))).toEqual(l.clipOf(S1)); // [A] and [A, B] share [A]
    expect(l.clipOf(id(10))).toHaveLength(1);
    expect(l.clipOf(id(11))).toHaveLength(1); // [A, B] and [A]
  });
});

describe("a board that changes", () => {
  const A = id(1), P = id(2), Q = id(3), Z = id(4);
  const board = (): Doc => docOf([
    [Z, rect({ x: 220, y: 60, w: 60, h: 60 })],
    [A, clipper({ w: 200, h: 200, parent: { id: "root", pos: "b" } })],
    [P, rect(under(A, "a", { x: 150, y: 50 }))],
    [Q, rect(under(A, "b", { x: 300, y: 300, w: 50, h: 50 }))],
  ]);
  const off = (d: Doc) => transact(d, clipOps(d, [A], false)).doc;
  const on = (d: Doc) => transact(d, clipOps(d, [A], true)).doc;

  it("turning clipping off shows everything again at once, and on hides it again: no list or box is left from before", () => {
    const hidden = board(), shown = off(hidden);
    const l = new Layout(hidden);
    // Ask first so that every cache is filled, then change.
    near(l.visible(P), { x: 150, y: 50, w: 50, h: 100 });
    expect(l.visible(Q)).toBeUndefined();
    expect(hitTest(l, 230, 100)).toBe(Z);
    l.update(shown);
    expect(l.clipOf(P)).toHaveLength(0);
    near(l.visible(P), { x: 150, y: 50, w: 100, h: 100 });
    near(l.visible(Q), { x: 300, y: 300, w: 50, h: 50 });
    expect(hitTest(l, 230, 100)).toBe(P);
    expect(hitTest(l, 320, 320)).toBe(Q);
    expect(within(l, { x: 290, y: 290, w: 100, h: 100 })).toEqual([Q]);
    l.update(on(shown));
    expect(l.clipOf(P)).toHaveLength(1);
    expect(l.visible(Q)).toBeUndefined();
    near(l.visible(P), { x: 150, y: 50, w: 50, h: 100 });
    expect(hitTest(l, 230, 100)).toBe(Z);
    expect(within(l, { x: 290, y: 290, w: 100, h: 100 })).toEqual([]);
  });

  it("an updated board answers as one built new", () => {
    const l = new Layout(board());
    l.update(off(board()));
    const fresh = new Layout(off(board()));
    for (const s of [P, Q, A]) {
      expect(l.visible(s)).toEqual(fresh.visible(s));
      expect(l.clipOf(s).length).toBe(fresh.clipOf(s).length);
    }
  });

  it("moving or resizing the frame moves or grows what shows of what it holds", () => {
    const l = new Layout(board());
    near(l.visible(P), { x: 150, y: 50, w: 50, h: 100 });
    const a = board().get(A) as BoxShape;
    // A at x = 100 covers 100..300; P is canvas 250..350, so 250..300 shows.
    l.update(new Map(board()).set(A, { ...a, x: 100 }));
    near(l.visible(P), { x: 250, y: 50, w: 50, h: 100 });
    expect(hitTest(l, 280, 100)).toBe(P);
    expect(hitTest(l, 320, 100)).toBeNull();
    // A 260 wide covers 0..260 and P (150..250) shows whole.
    l.update(new Map(board()).set(A, { ...a, w: 260 }));
    near(l.visible(P), { x: 150, y: 50, w: 100, h: 100 });
  });

  it("turning off a clipping frame inside another leaves the outer one cutting", () => {
    // B (canvas 50..250) in A (0..300) holds E, canvas 230..330: with both clipping 230..250 shows; with B off, 230..300.
    const [a, b, e] = [id(1), id(2), id(3)];
    const both = docOf([[a, clipper({ w: 300, h: 300 })], [b, clipper(under(a, "a", { x: 50, y: 50, w: 200, h: 200 }))], [e, rect(under(b, "a", { x: 180, y: 0, w: 100, h: 50 }))]]);
    const l = new Layout(both);
    near(l.visible(e), { x: 230, y: 50, w: 20, h: 50 });
    l.update(transact(both, clipOps(both, [b], false)).doc);
    expect(l.clipOf(e)).toHaveLength(1);
    near(l.visible(e), { x: 230, y: 50, w: 70, h: 50 });
  });
});

describe("dragging", () => {
  // A clips 0..200 and holds S1 (canvas 20..70) and S2 (100..150), both y 20..70; K joins them.
  const A = id(1), S1 = id(2), S2 = id(3), K = id(4);
  const board = (): Doc => docOf([
    [A, clipper({ w: 200, h: 200 })],
    [S1, rect(under(A, "a", { x: 20, y: 20, w: 50, h: 50 }))],
    [S2, rect(under(A, "b", { x: 100, y: 20, w: 50, h: 50 }))],
    [K, wire(S1, S2)],
  ]);

  it("a shape in hand is drawn whole, its unmoved sibling keeps its frame, and the line to it is not cut", () => {
    const l = new Layout(board());
    const s1 = board().get(S1) as BoxShape;
    const p = l.preview(new Map([[S1, { ...s1, x: 300 }]]));
    expect(p.get(S1)?.clips).toHaveLength(0);
    expect(p.has(S2)).toBe(false); // not changed, so drawn where the doc has it...
    expect(l.clipOf(S2)).toHaveLength(1); // ...inside A
    expect(l.clipOf(K)).toHaveLength(1);
    expect(p.get(K)?.clips).toHaveLength(0); // one end is in a hand
  });

  it("a clipping frame in hand clips what it holds by the box where it is now", () => {
    const l = new Layout(board());
    const a = board().get(A) as BoxShape;
    const p = l.preview(new Map([[A, { ...a, x: 50 }]]));
    expect(p.get(A)?.clips).toHaveLength(0);
    for (const s of [S1, S2]) {
      expect(p.get(s)?.clips).toHaveLength(1);
      expect(p.get(s)?.clips[0]?.m[4]).toBe(50); // the box has moved to x = 50
      expect(p.get(s)?.clips[0]).not.toBe(l.clipOf(s)[0]);
    }
    expect(p.get(S1)?.clips[0]).toBe(p.get(S2)?.clips[0]);
    // The line between the two is cut by that same moved box.
    expect(p.get(K)?.clips).toHaveLength(1);
    expect(p.get(K)?.clips[0]).toBe(p.get(S1)?.clips[0]);
  });

  it("a shape with no frame above it has none in the preview", () => {
    const l = new Layout(docOf([[id(1), rect()]]));
    expect(l.preview(new Map([[id(1), rect({ x: 40 })]])).get(id(1))?.clips).toHaveLength(0);
  });
});

describe("dropping into a frame", () => {
  // A clips 0..200 and holds G, canvas 150..250 x 50..150. G is a frame that does not clip.
  const A = id(1), G = id(2);
  const board = (clip = true): Doc => docOf([[A, clipper({ clip, w: 200, h: 200 })], [G, rect(under(A, "a", { kind: "frame", fill: "none", x: 150, y: 50 }))]]);

  it("the topmost frame is the one a point can see, and nothing is dropped into a part A hides", () => {
    const l = new Layout(board());
    expect(frameAt(l, { x: 180, y: 100 })).toBe(G);
    expect(frameAt(l, { x: 230, y: 100 })).toBe("root"); // inside G's box, past A's edge
    expect(frameAt(l, { x: 100, y: 100 })).toBe(A);
  });

  it("with the frame's clipping off the whole of G takes a drop", () => {
    expect(frameAt(new Layout(board(false)), { x: 230, y: 100 })).toBe(G);
  });

  it("the frame being moved is skipped, whatever clips", () => {
    expect(frameAt(new Layout(board()), { x: 180, y: 100 }, new Set([G]))).toBe(A);
  });
});

describe("snapping", () => {
  // F clips 0..200 and holds M (the shape moving), H (canvas 300..340 x 300..340, hidden) and P (canvas x 180..240, y 50..90, 180..200 shows).
  const F = id(1), M = id(2), H = id(3), P = id(4);
  const board = (clip = true): Doc => docOf([
    [F, clipper({ clip, w: 200, h: 200 })],
    [M, rect(under(F, "a", { x: 10, y: 10, w: 20, h: 20 }))],
    [H, rect(under(F, "b", { x: 300, y: 300, w: 40, h: 40 }))],
    [P, rect(under(F, "c", { x: 180, y: 50, w: 60, h: 40 }))],
  ]);
  const at = (lines: readonly { at: number }[]) => lines.map((l) => l.at);

  it("a shape hidden altogether offers no line; a partly visible one does", () => {
    const t = collectTargets(new Layout(board()), F, new Set([M]));
    // The frame offers its edges and middle (0, 100, 200), P its edges and middle (180, 210, 240; 50, 70, 90). H would add 300, 320, 340.
    expect(at(t.xs)).toEqual([0, 100, 180, 200, 210, 240]);
    expect(at(t.ys)).toEqual([0, 50, 70, 90, 100, 200]);
  });

  it("with clipping off the hidden shape offers its lines as it did", () => {
    const t = collectTargets(new Layout(board(false)), F, new Set([M]));
    expect(at(t.xs)).toEqual([0, 100, 180, 200, 210, 240, 300, 320, 340]);
  });

  it("a move that spans two frames takes the same view of what is hidden", () => {
    // F2 clips 400..600 and holds M2 (moving, with M), HIDDEN2 (canvas 800..840, hidden) and P2 (canvas x 580..640, 580..600 shows).
    const [f2, m2, h2, p2] = [id(5), id(6), id(7), id(8)];
    const d = new Map(board());
    d.set(f2, clipper({ x: 400, w: 200, h: 200, parent: { id: "root", pos: "b" } }));
    d.set(m2, rect(under(f2, "a", { x: 10, y: 10, w: 20, h: 20 })));
    d.set(h2, rect(under(f2, "b", { x: 400, y: 300, w: 40, h: 40 })));
    d.set(p2, rect(under(f2, "c", { x: 180, y: 50, w: 60, h: 40 })));
    const move = beginMove(new Layout(d), [M, m2]);
    const xs = at(move?.xs ?? []);
    expect(xs).toEqual(expect.arrayContaining([180, 210, 240, 580, 610, 640]));
    for (const hidden of [300, 320, 340, 800, 820, 840]) expect(xs).not.toContain(hidden);
  });
});
