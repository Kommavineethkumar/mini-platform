// Resizing a shape that is turned (tools.ts `resizeTurned`, spatial.ts handles): the handles sit on the shape's own
// corners and sides, a drag is read along the shape's own sides, and the opposite side or corner stays where it is on the
// board. The shape is turned about its centre, and so is every frame above it.
import { describe, expect, it } from "vitest";
import type { BoxShape, Connector, Shape, ShapeId } from "../src/model";
import { apply, applyLinear, boxBounds, invert, localMatrix, turnOf, type Mat, type Pt } from "../src/transform";
import { Layout, handleAt, handlePoints, ownBox } from "../src/spatial";
import { HANDLES, WRITE_EVERY_MS, handleCursor, resizeRect, resizeTurned, step, type Ctx, type Handle, type Mode, type Turned } from "../src/tools";

const shape = (o: Partial<BoxShape> = {}): BoxShape => ({ kind: "rect", parent: { id: "root", pos: "V" }, x: 0, y: 0, w: 100, h: 100, rot: 0, fill: "accent", stroke: "accent", ...o });
const id = (s: string) => s as ShapeId;
const board = (shapes: Record<string, Partial<BoxShape>>) => new Layout(new Map<ShapeId, Shape>(Object.entries(shapes).map(([k, s]) => [id(k), shape(s)])));
const need = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("expected a value"); return v; };

const DEG = Math.PI / 180;
/** An offset along a shape's own sides, as the same distance on the board when the shape is turned by `rot`. */
const turn = (rot: number, x: number, y: number): Pt => ({ x: Math.cos(rot) * x - Math.sin(rot) * y, y: Math.sin(rot) * x + Math.cos(rot) * y });
const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);
const matrixOf = (r: Turned): Mat => localMatrix({ ...r, rot: r.rot ?? 0 });
const sameMat = (a: Mat, b: Mat) => a.every((v, i) => Math.abs(v - (b[i] ?? Number.NaN)) < 1e-9);

// The point of a w by h box (its own coordinates) a handle pulls on, and the one it leaves where it is.
const pulled = (hd: Handle, w: number, h: number): Pt => ({ x: hd.includes("e") ? w : hd.includes("w") ? 0 : w / 2, y: hd.includes("s") ? h : hd.includes("n") ? 0 : h / 2 });
const held = (hd: Handle, w: number, h: number): Pt => ({ x: hd.includes("e") ? 0 : hd.includes("w") ? w : w / 2, y: hd.includes("s") ? 0 : hd.includes("n") ? h : h / 2 });

/** The board after `target` is resized by `hd` dragged (dx, dy) on the board, written back as the app does (App.tsx `localRect`: the new box's centre is carried into the parent's space). */
function resized(layout: Layout, target: ShapeId, hd: Handle, dx: number, dy: number): Layout {
  const box = need(layout.turned(target)), s = need(layout.doc.get(target)) as BoxShape;
  const next = resizeTurned(box, box.rot, hd, dx, dy);
  const c = apply(invert(layout.space(layout.tree.parents.get(target) ?? "root")), { x: next.x + next.w / 2, y: next.y + next.h / 2 });
  const doc = new Map(layout.doc);
  doc.set(target, { ...s, x: c.x - next.w / 2, y: c.y - next.h / 2, w: next.w, h: next.h });
  return new Layout(doc);
}
const worldAt = (layout: Layout, target: ShapeId, p: Pt) => apply(need(layout.transform(target)), p);
const sizeOf = (layout: Layout, target: ShapeId) => { const s = need(layout.doc.get(target)) as BoxShape; return { w: s.w, h: s.h }; };

/** A shape of 120 by 80 on its own, turned by `rot`. */
const alone = (rot: number) => board({ "t:1": { x: 200, y: 150, w: 120, h: 80, rot } });
/** The same shape in a frame turned by `frame`, itself turned by `own`. */
const framed = (frame: number, own: number) => board({
  "t:1": { kind: "frame", x: 100, y: 60, w: 500, h: 400, rot: frame },
  "t:2": { parent: { id: id("t:1"), pos: "V" }, x: 150, y: 120, w: 120, h: 80, rot: own },
});

describe("a box turned about its centre", () => {
  it("is where the shape is drawn: the box and the total turn, frames above it counted", () => {
    expect(need(board({ "t:1": { x: 10, y: 20, w: 50, h: 30 } }).turned(id("t:1")))).toEqual({ x: 10, y: 20, w: 50, h: 30, rot: 0 });
    const lone = need(alone(90 * DEG).turned(id("t:1")));
    expect([lone.x, lone.y, lone.w, lone.h].map((v) => Math.round(v * 1e6) / 1e6)).toEqual([200, 150, 120, 80]);
    expect(lone.rot).toBeCloseTo(90 * DEG, 12);
    const inner = need(framed(30 * DEG, 20 * DEG).turned(id("t:2")));
    expect(inner.rot).toBeCloseTo(50 * DEG, 12);
    expect(sameMat(matrixOf(inner), need(framed(30 * DEG, 20 * DEG).transform(id("t:2"))))).toBe(true);
  });

  it("is a frame's offset and nothing else when the frame is not turned", () => {
    const l = framed(0, 0);
    expect(need(l.turned(id("t:2")))).toEqual({ x: 250, y: 180, w: 120, h: 80, rot: 0 });
  });

  it("has no box for a connector", () => {
    const doc = new Map<ShapeId, Shape>([[id("t:1"), shape()], [id("t:2"), shape({ x: 300 })], [id("t:3"), connector("t:1", "t:2")]]);
    expect(new Layout(doc).turned(id("t:3"))).toBeUndefined();
  });

  it("gives the turn of a transform, and none for a move", () => {
    expect(turnOf([1, 0, 0, 1, 40, 50])).toBe(0);
    for (const rot of [30 * DEG, 90 * DEG, Math.PI, -2.1]) expect(turnOf(localMatrix({ x: 5, y: 6, w: 70, h: 20, rot }))).toBeCloseTo(rot, 12);
  });
});

describe("resizing a turned shape by a handle", () => {
  // 90 degrees turns the shape's east side to face down; 30 is no multiple of a quarter turn.
  const TURNS = [90 * DEG, 30 * DEG];
  const OWN = { x: 25, y: -15 }; // along the shape's own sides, whole units

  for (const rot of TURNS) {
    for (const hd of HANDLES) {
      it(`${hd} handle at ${Math.round(rot / DEG)} degrees: the opposite side or corner stays, the handle follows the pointer along its sides`, () => {
        const layout = alone(rot), box = need(layout.turned(id("t:1"))), at = turn(rot, OWN.x, OWN.y);
        const after = resized(layout, id("t:1"), hd, at.x, at.y);
        const w = 120 + (hd.includes("e") ? OWN.x : hd.includes("w") ? -OWN.x : 0), h = 80 + (hd.includes("s") ? OWN.y : hd.includes("n") ? -OWN.y : 0);
        expect(sizeOf(after, id("t:1"))).toEqual({ w, h });
        expect(dist(worldAt(layout, id("t:1"), held(hd, 120, 80)), worldAt(after, id("t:1"), held(hd, w, h)))).toBeLessThan(1e-9);
        // A side handle follows only what is along it: a corner follows the pointer, a side the part of it across the side.
        const along = applyLinear(need(layout.transform(id("t:1"))), { x: hd.includes("e") ? OWN.x : hd.includes("w") ? OWN.x : 0, y: hd.includes("s") ? OWN.y : hd.includes("n") ? OWN.y : 0 });
        const from = worldAt(layout, id("t:1"), pulled(hd, 120, 80)), to = worldAt(after, id("t:1"), pulled(hd, w, h));
        expect(dist(to, { x: from.x + along.x, y: from.y + along.y })).toBeLessThan(1e-9);
        expect(box.rot).toBeCloseTo(rot, 12);
      });
    }
  }

  it("90 degrees: dragging the east handle down widens the shape, to hard numbers", () => {
    // x 100, y 100, 100 by 60, turned a quarter: its west side is the one at the top, centred at (150, 80).
    const layout = board({ "t:1": { x: 100, y: 100, w: 100, h: 60, rot: 90 * DEG } });
    const box = need(layout.turned(id("t:1")));
    const r = resizeTurned(box, box.rot, "e", 0, 20);
    expect([r.x, r.y, r.w, r.h].map((v) => Math.round(v * 1e6) / 1e6)).toEqual([90, 110, 120, 60]);
    // Sideways on the board moves nothing: the east side faces down.
    expect(resizeTurned(box, box.rot, "e", 40, 0)).toMatchObject({ w: 100, h: 60 });
  });

  it("30 degrees: a pointer that is not on the shape's sides still leaves the opposite corner fixed and lands within a unit", () => {
    for (const rot of [30 * DEG, 90 * DEG, Math.PI, -2.1]) {
      for (const hd of HANDLES) {
        const layout = alone(rot), after = resized(layout, id("t:1"), hd, 37, -23);
        const w = sizeOf(after, id("t:1")).w, h = sizeOf(after, id("t:1")).h;
        expect(Number.isInteger(w) && Number.isInteger(h)).toBe(true);
        expect(dist(worldAt(layout, id("t:1"), held(hd, 120, 80)), worldAt(after, id("t:1"), held(hd, w, h)))).toBeLessThan(1e-9);
        if (hd.length === 2) {
          // A corner is where the pointer is, to within the rounding of both sizes.
          const from = worldAt(layout, id("t:1"), pulled(hd, 120, 80));
          expect(dist(worldAt(after, id("t:1"), pulled(hd, w, h)), { x: from.x + 37, y: from.y - 23 })).toBeLessThan(1);
        }
      }
    }
  });

  it("an upright shape is resized exactly as before, fractions and all", () => {
    const r = { x: 10, y: 20, w: 120, h: 50 };
    for (const hd of HANDLES) for (const [dx, dy] of [[7.5, -3.25], [-300.5, 80.25], [0, 0]] as const) {
      expect(resizeTurned(r, 0, hd, dx, dy)).toEqual(resizeRect(r, hd, dx, dy));
    }
    expect(resizeTurned(r, 0, "e", 20, 99)).toEqual({ x: 10, y: 20, w: 140, h: 50 });
    expect(resizeTurned(r, 0, "nw", -5, -5)).toEqual({ x: 5, y: 15, w: 125, h: 55 });
  });
});

describe("resizing a shape turned inside a turned frame", () => {
  const OWN_X = 25, OWN_Y = -15; // along the shape's own sides, whole units
  const CASES: [string, number, number][] = [["a frame at 30 and the shape upright", 30 * DEG, 0], ["a frame at 90 and the shape at 30", 90 * DEG, 30 * DEG], ["a frame at 30 and the shape at 30", 30 * DEG, 30 * DEG], ["a frame at -120 and the shape at 45", -120 * DEG, 45 * DEG]];
  for (const [name, frame, own] of CASES) {
    it(`${name}: side and corner handles hold the opposite one on the board`, () => {
      for (const hd of HANDLES) {
        const layout = framed(frame, own), total = need(layout.turned(id("t:2"))).rot;
        const at = turn(total, OWN_X, OWN_Y), after = resized(layout, id("t:2"), hd, at.x, at.y);
        const w = 120 + (hd.includes("e") ? OWN_X : hd.includes("w") ? -OWN_X : 0), h = 80 + (hd.includes("s") ? OWN_Y : hd.includes("n") ? -OWN_Y : 0);
        expect(sizeOf(after, id("t:2"))).toEqual({ w, h });
        expect(dist(worldAt(layout, id("t:2"), held(hd, 120, 80)), worldAt(after, id("t:2"), held(hd, w, h)))).toBeLessThan(1e-9);
        // The turn is its own: neither the shape's nor the frame's changes.
        const s = need(after.doc.get(id("t:2"))) as BoxShape;
        expect(s.rot).toBe(own);
        expect(need(after.doc.get(id("t:1")))).toEqual(need(layout.doc.get(id("t:1"))));
      }
    });
  }
  it("with a pointer off the shape's sides the opposite corner is fixed too, and the written x, y can be whole numbers to within a unit", () => {
    const layout = framed(30 * DEG, 20 * DEG), s = need(layout.doc.get(id("t:2"))) as BoxShape;
    const after = resized(layout, id("t:2"), "se", 41, 17), a = need(after.doc.get(id("t:2"))) as BoxShape;
    const rounded = new Map(after.doc);
    rounded.set(id("t:2"), { ...a, x: Math.round(a.x), y: Math.round(a.y) });
    const w = a.w, h = a.h;
    expect(dist(worldAt(layout, id("t:2"), held("se", s.w, s.h)), worldAt(new Layout(rounded), id("t:2"), held("se", w, h)))).toBeLessThan(1);
  });
});

describe("the minimum size, and dragging past the opposite side", () => {
  it("never leaves a size under one, whole numbers always, whichever handle goes where", () => {
    let seed = 7;
    const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    for (let i = 0; i < 400; i++) {
      const rot = (rnd() * 2 - 1) * Math.PI, hd = HANDLES[Math.floor(rnd() * 8)] ?? "e", dx = (rnd() * 2 - 1) * 300, dy = (rnd() * 2 - 1) * 300;
      const box: Turned = { x: 40, y: 50, w: 120, h: 80, rot };
      const r = resizeTurned(box, rot, hd, dx, dy);
      expect(Number.isInteger(r.w) && Number.isInteger(r.h) && r.w >= 1 && r.h >= 1).toBe(true);
      // The side the handle does not hold stays on the board: where it lands depends on whether the drag crossed it (the box flipped).
      const ox = Math.cos(rot) * dx + Math.sin(rot) * dy, oy = Math.cos(rot) * dy - Math.sin(rot) * dx;
      const flipX = hd.includes("e") ? 120 + ox < 0 : hd.includes("w") ? ox > 120 : false, flipY = hd.includes("s") ? 80 + oy < 0 : hd.includes("n") ? oy > 80 : false;
      const before = apply(matrixOf(box), held(hd, 120, 80));
      const fixed: Pt = { x: hd.includes("e") ? (flipX ? r.w : 0) : hd.includes("w") ? (flipX ? 0 : r.w) : r.w / 2, y: hd.includes("s") ? (flipY ? r.h : 0) : hd.includes("n") ? (flipY ? 0 : r.h) : r.h / 2 };
      expect(dist(before, apply(matrixOf({ ...r, rot }), fixed))).toBeLessThan(1e-9);
    }
  });

  it("stops at one unit when the handle reaches the opposite side, and does not flip until it crosses", () => {
    const rot = 30 * DEG, box: Turned = { x: 200, y: 150, w: 120, h: 80, rot };
    for (const [own, w] of [[-119.6, 1], [-120, 1], [-118, 2]] as const) {
      const at = turn(rot, own, 0), r = resizeTurned(box, rot, "e", at.x, at.y);
      expect(r.w).toBe(w);
      // Not flipped: the west side is still the box's own west side.
      expect(dist(apply(matrixOf(box), { x: 0, y: 40 }), apply(matrixOf({ ...r, rot: box.rot }), { x: 0, y: 40 }))).toBeLessThan(1e-9);
    }
  });

  it("flips when the handle crosses the opposite side: the held side becomes the far one", () => {
    const rot = 90 * DEG, box: Turned = { x: 200, y: 150, w: 120, h: 80, rot };
    const at = turn(rot, -130, 0), r = resizeTurned(box, rot, "e", at.x, at.y);
    expect(r.w).toBe(10);
    expect(dist(apply(matrixOf(box), { x: 0, y: 40 }), apply(matrixOf({ ...r, rot }), { x: r.w, y: 40 }))).toBeLessThan(1e-9);
  });

  it("flips a corner both ways at once", () => {
    const rot = 30 * DEG, box: Turned = { x: 200, y: 150, w: 120, h: 80, rot };
    const at = turn(rot, -150, -100), r = resizeTurned(box, rot, "se", at.x, at.y);
    expect([r.w, r.h]).toEqual([30, 20]);
    expect(dist(apply(matrixOf(box), { x: 0, y: 0 }), apply(matrixOf({ ...r, rot }), { x: r.w, y: r.h }))).toBeLessThan(1e-9);
  });

  it("flips the same way inside a turned frame", () => {
    const layout = framed(30 * DEG, 20 * DEG), total = need(layout.turned(id("t:2"))).rot, at = turn(total, -150, -100);
    const after = resized(layout, id("t:2"), "se", at.x, at.y), { w, h } = sizeOf(after, id("t:2"));
    expect([w, h]).toEqual([30, 20]);
    expect(dist(worldAt(layout, id("t:2"), { x: 0, y: 0 }), worldAt(after, id("t:2"), { x: w, y: h }))).toBeLessThan(1e-9);
  });
});

describe("the handles of a turned shape", () => {
  const points = (r: BoxShape, m: Mat) => Object.fromEntries(handlePoints(ownBox(r), m).map(([hd, x, y]) => [hd, { x, y }])) as Record<Handle, Pt>;

  it("are the shape's own corners and side midpoints, turned with it (90 degrees, to hard numbers)", () => {
    const layout = board({ "t:1": { x: 100, y: 100, w: 100, h: 60, rot: 90 * DEG } });
    const p = points(need(layout.doc.get(id("t:1"))) as BoxShape, need(layout.transform(id("t:1"))));
    const want: Record<Handle, [number, number]> = { nw: [180, 80], n: [180, 130], ne: [180, 180], e: [150, 180], se: [120, 180], s: [120, 130], sw: [120, 80], w: [150, 80] };
    for (const hd of HANDLES) { expect(p[hd].x).toBeCloseTo(want[hd][0], 9); expect(p[hd].y).toBeCloseTo(want[hd][1], 9); }
  });

  it("are not on the upright box around the shape", () => {
    const layout = alone(30 * DEG), s = need(layout.doc.get(id("t:1"))) as BoxShape, m = need(layout.transform(id("t:1")));
    const b = boxBounds(m, s.w, s.h), corners = [{ x: b.x, y: b.y }, { x: b.x + b.w, y: b.y }, { x: b.x, y: b.y + b.h }, { x: b.x + b.w, y: b.y + b.h }];
    for (const [, x, y] of handlePoints(ownBox(s), m)) for (const c of corners) expect(dist({ x, y }, c)).toBeGreaterThan(5);
    // The shape's own corners are at the right distances from each other.
    const p = points(s, m);
    expect(dist(p.nw, p.se)).toBeCloseTo(Math.hypot(120, 80), 9);
    expect(dist(p.nw, p.ne)).toBeCloseTo(120, 9);
    expect(dist(p.nw, p.sw)).toBeCloseTo(80, 9);
  });

  it("sit on the shape's own corners inside a turned frame, frame and shape both counted", () => {
    const layout = framed(90 * DEG, 30 * DEG), s = need(layout.doc.get(id("t:2"))) as BoxShape, m = need(layout.transform(id("t:2")));
    const p = points(s, m);
    for (const hd of HANDLES) {
      const o = pulled(hd, s.w, s.h), want = apply(m, o);
      expect(dist(p[hd], want)).toBeLessThan(1e-9);
    }
    const turnTo = turnOf(m);
    expect(Math.atan2(p.ne.y - p.nw.y, p.ne.x - p.nw.x)).toBeCloseTo(Math.atan2(Math.sin(turnTo), Math.cos(turnTo)), 9);
  });

  it("are where they were for a shape that is not turned, and follow its frame's offset", () => {
    const s = shape({ x: 10, y: 20, w: 50, h: 30 });
    expect(handlePoints(ownBox(s)).map(([hd, x, y]) => [hd, x, y])).toEqual([["nw", 0, 0], ["n", 25, 0], ["ne", 50, 0], ["e", 50, 15], ["se", 50, 30], ["s", 25, 30], ["sw", 0, 30], ["w", 0, 15]]);
    expect(handlePoints({ x: 10, y: 20, w: 50, h: 30 }).map(([hd, x, y]) => [hd, x, y])).toEqual([["nw", 10, 20], ["n", 35, 20], ["ne", 60, 20], ["e", 60, 35], ["se", 60, 50], ["s", 35, 50], ["sw", 10, 50], ["w", 10, 35]]);
    const moved = handlePoints(ownBox(s), [1, 0, 0, 1, 200, 100]);
    expect(moved[0]).toEqual(["nw", 200, 100]);
    expect(moved[4]).toEqual(["se", 250, 130]);
  });
});

describe("the hit area of a handle", () => {
  const layout = alone(30 * DEG), s = need(layout.doc.get(id("t:1"))) as BoxShape, m = need(layout.transform(id("t:1")));
  const nw = need(handlePoints(ownBox(s), m).find(([hd]) => hd === "nw")), corner: Pt = { x: nw[1], y: nw[2] };
  const near = (o: Pt, slop = 6): Handle | null => { const p = turn(30 * DEG, o.x, o.y); return handleAt(ownBox(s), corner.x + p.x, corner.y + p.y, slop, m); };

  it("is a square on the shape's own corner, turned with the shape", () => {
    expect(near({ x: 0, y: 0 })).toBe("nw");
    for (const [x, y] of [[5.9, 5.9], [-5.9, 5.9], [5.9, -5.9], [-5.9, -5.9]] as const) expect(near({ x, y })).toBe("nw");
    for (const [x, y] of [[6.1, 0], [0, 6.1], [-6.1, 0], [0, -6.1]] as const) expect(near({ x, y })).toBeNull();
  });

  it("is not on the upright box: the corner of the box around the shape is no handle, a square turned the other way is not the hit area", () => {
    const b = boxBounds(m, s.w, s.h);
    expect(handleAt(ownBox(s), b.x, b.y, 6, m)).toBeNull();
    expect(handleAt(ownBox(s), b.x + b.w, b.y + b.h, 6, m)).toBeNull();
    // 5.9 either way along the board's axes is outside the shape's own square at a turn of 30 degrees (it reaches 5.9 * (cos 30 + sin 30) along one side).
    expect(handleAt(ownBox(s), corner.x + 5.9, corner.y + 5.9, 6, m)).toBeNull();
    expect(handleAt(ownBox(s), corner.x + 5.9, corner.y - 5.9, 6, m)).toBeNull();
  });

  it("is 6 screen pixels either way at any zoom: 6 / zoom board units", () => {
    // A big shape, so that no other handle is near.
    const big = shape({ x: 300, y: 200, w: 400, h: 300, rot: 30 * DEG }), bm = localMatrix(big);
    for (const rot of [0, 30 * DEG]) for (const zoom of [0.25, 0.5, 1, 2, 4]) {
      const slop = 6 / zoom, mat = rot ? bm : localMatrix({ ...big, rot: 0 });
      const at = (off: number) => { const p = apply(mat, { x: 400 + off, y: 150 }); return handleAt(ownBox(big), p.x, p.y, slop, mat); };
      expect(at(slop * 0.98)).toBe("e");
      expect(at(-slop * 0.98)).toBe("e");
      expect(at(slop * 1.02)).toBeNull();
      expect(at(-slop * 1.02)).toBeNull();
    }
  });

  it("finds each of the eight handles at its own place, upright or turned, in a turned frame too", () => {
    for (const l of [alone(0), alone(90 * DEG), alone(30 * DEG), framed(30 * DEG, 20 * DEG)]) {
      const target = l.doc.has(id("t:2")) ? id("t:2") : id("t:1"), sh = need(l.doc.get(target)) as BoxShape, mat = need(l.transform(target));
      for (const [hd, x, y] of handlePoints(ownBox(sh), mat)) expect(handleAt(ownBox(sh), x, y, 6, mat)).toBe(hd);
      const c = apply(mat, { x: sh.w / 2, y: sh.h / 2 });
      expect(handleAt(ownBox(sh), c.x, c.y, 6, mat)).toBeNull();
    }
  });
});

describe("the cursor over a handle", () => {
  const EW = "ew-resize", NS = "ns-resize", NWSE = "nwse-resize", NESW = "nesw-resize";
  // In HANDLES order: nw n ne e se s sw w.
  const TABLE: [string, number, string[]][] = [
    ["0", 0, [NWSE, NS, NESW, EW, NWSE, NS, NESW, EW]],
    ["30", 30 * DEG, [NS, NESW, EW, NWSE, NS, NESW, EW, NWSE]],
    ["45", 45 * DEG, [NS, NESW, EW, NWSE, NS, NESW, EW, NWSE]],
    ["90", 90 * DEG, [NESW, EW, NWSE, NS, NESW, EW, NWSE, NS]],
    ["180", Math.PI, [NWSE, NS, NESW, EW, NWSE, NS, NESW, EW]],
    ["-30", -30 * DEG, [EW, NWSE, NS, NESW, EW, NWSE, NS, NESW]],
    ["-90", -90 * DEG, [NESW, EW, NWSE, NS, NESW, EW, NWSE, NS]],
  ];
  for (const [name, rot, want] of TABLE) {
    it(`at ${name} degrees, each handle gets the cursor of the way it pulls`, () => {
      expect(HANDLES.map((hd) => handleCursor(hd, rot))).toEqual(want);
    });
  }

  it("is the upright one with no turn given", () => {
    expect(HANDLES.map((hd) => handleCursor(hd))).toEqual(HANDLES.map((hd) => handleCursor(hd, 0)));
  });

  it("points the way the handle pulls on the board (a square shape, so a corner is exactly a diagonal)", () => {
    const axes = [EW, NWSE, NS, NESW];
    for (const rot of [0, 30 * DEG, 45 * DEG, 90 * DEG, Math.PI, -30 * DEG, 200 * DEG]) {
      const m = localMatrix({ x: 0, y: 0, w: 100, h: 100, rot }), c = apply(m, { x: 50, y: 50 });
      for (const [hd, x, y] of handlePoints({ x: 0, y: 0, w: 100, h: 100 }, m)) {
        const deg = Math.atan2(y - c.y, x - c.x) / DEG;
        expect(handleCursor(hd, rot)).toBe(axes[((Math.round(deg / 45) % 4) + 4) % 4]);
      }
    }
  });

  it("is the same for a handle and the one opposite, which pull along one line", () => {
    const opposite: Record<Handle, Handle> = { nw: "se", n: "s", ne: "sw", e: "w", se: "nw", s: "n", sw: "ne", w: "e" };
    for (const rot of [0, 30 * DEG, 90 * DEG, -2.1]) for (const hd of HANDLES) expect(handleCursor(hd, rot)).toBe(handleCursor(opposite[hd], rot));
  });
});

describe("a resize gesture on a turned shape", () => {
  const ctx = (layout: Layout, now: number): Ctx => ({ tool: "select", selection: [id("t:2")], viewport: { x: 0, y: 0, zoom: 1 }, now, readOnly: false, rectOf: (target) => layout.turned(target), within: () => [] });
  const start = (layout: Layout, hd: Handle): Mode => {
    const p = need(handlePoints(ownBox(need(layout.doc.get(id("t:2"))) as BoxShape), need(layout.transform(id("t:2")))).find(([x]) => x === hd));
    return step({ kind: "idle" }, { type: "down", at: { x: p[1], y: p[2] }, screen: { x: p[1], y: p[2] }, hit: null, handle: hd, shift: false, pan: false }, ctx(layout, 0)).mode;
  };

  it("starts from the box as drawn, with its turn", () => {
    const layout = framed(30 * DEG, 20 * DEG), mode = start(layout, "se"), box = need(layout.turned(id("t:2")));
    expect(mode).toMatchObject({ kind: "resizing", id: "t:2", handle: "se", start: { x: box.x, y: box.y, w: box.w, h: box.h } });
    expect(mode.kind === "resizing" && mode.rot).toBeCloseTo(50 * DEG, 12);
    expect(mode.kind === "resizing" && "rot" in mode.start).toBe(false);
  });

  it("is upright for a shape nothing turns", () => {
    const layout = framed(0, 0), mode = start(layout, "e");
    expect(mode.kind === "resizing" && mode.rot).toBe(0);
  });

  it("writes what `resizeTurned` gives, now and then while it goes and once at the end", () => {
    const layout = framed(30 * DEG, 20 * DEG), mode = start(layout, "se");
    if (mode.kind !== "resizing") throw new Error("not resizing");
    const p = need(handlePoints(ownBox(need(layout.doc.get(id("t:2"))) as BoxShape), need(layout.transform(id("t:2")))).find(([x]) => x === "se"));
    const to = { x: p[1] + 31, y: p[2] - 12 }, want = resizeTurned(mode.start, mode.rot, "se", 31, -12);
    // Within the write interval nothing is sent; the box is only kept.
    const quick = step(mode, { type: "move", at: to, screen: to }, ctx(layout, WRITE_EVERY_MS - 1));
    expect(quick.effects).toEqual([]);
    expect(quick.mode).toMatchObject({ rect: want });
    const slow = step(quick.mode, { type: "move", at: to, screen: to }, ctx(layout, WRITE_EVERY_MS));
    expect(slow.effects).toEqual([{ type: "resize", id: "t:2", rect: want, final: false }]);
    const up = step(slow.mode, { type: "up" }, ctx(layout, WRITE_EVERY_MS + 1));
    expect(up.effects).toEqual([{ type: "resize", id: "t:2", rect: want, final: true }]);
    expect(up.mode).toEqual({ kind: "idle" });
  });

  it("puts the box back when cancelled after a write", () => {
    const layout = framed(30 * DEG, 20 * DEG), mode = start(layout, "e");
    if (mode.kind !== "resizing") throw new Error("not resizing");
    const to = { x: 60, y: 40 };
    const written = step(mode, { type: "move", at: to, screen: to }, ctx(layout, WRITE_EVERY_MS));
    const back = step(written.mode, { type: "cancel" }, ctx(layout, WRITE_EVERY_MS + 1));
    expect(back.effects).toEqual([{ type: "resize", id: "t:2", rect: mode.start, final: true }]);
  });
});

function connector(from: string, to: string): Connector {
  return { kind: "connector", parent: { id: "root", pos: "Z" }, from: { shape: id(from), side: "auto" }, to: { shape: id(to), side: "left" }, route: "straight", fromHead: "none", toHead: "arrow", stroke: "accent" };
}

describe("a shape with a connector on it, resized while turned", () => {
  // The line follows the box as drawn (connector.ts), so it stays on the shape; the connector's record is not touched.
  const onBoundary = (layout: Layout, target: ShapeId, p: Pt) => {
    const s = need(layout.doc.get(target)) as BoxShape, q = apply(invert(need(layout.transform(target))), p);
    const inside = q.x > -1e-6 && q.x < s.w + 1e-6 && q.y > -1e-6 && q.y < s.h + 1e-6;
    const edge = Math.min(Math.abs(q.x), Math.abs(q.x - s.w), Math.abs(q.y), Math.abs(q.y - s.h));
    return inside && edge < 1e-6;
  };
  const docWith = () => new Map<ShapeId, Shape>([
    [id("t:1"), shape({ x: 100, y: 100, w: 120, h: 80, rot: 30 * DEG })],
    [id("t:2"), shape({ x: 500, y: 300, parent: { id: "root", pos: "W" } })],
    [id("t:3"), connector("t:1", "t:2")],
  ]);

  for (const hd of ["e", "se", "nw", "s"] as const) {
    it(`${hd}: both ends still name their shapes and the line still ends on the resized shape`, () => {
      const layout = new Layout(docWith()), before = need(layout.path(id("t:3")));
      expect(onBoundary(layout, id("t:1"), before.from.p)).toBe(true);
      const after = resized(layout, id("t:1"), hd, 33, 21), line = need(after.path(id("t:3")));
      expect(after.doc.get(id("t:3"))).toEqual(connector("t:1", "t:2"));
      expect(onBoundary(after, id("t:1"), line.from.p)).toBe(true);
      expect(dist(line.to.p, before.to.p)).toBeLessThan(1e-9);
      expect(line.points.length).toBeGreaterThanOrEqual(2);
    });
  }
});
