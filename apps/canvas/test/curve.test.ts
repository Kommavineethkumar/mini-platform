// The curved route: it leaves each side straight out, its points follow the curve, and everything that works along a line (a press,
// the label, the bounds, the marks at its ends, both exports) works on it as on any other.
import { describe, expect, it } from "vitest";
import { connectorPath, labelNudged, labelSpot, pointAlong, sideAnchor, type Anchor } from "../src/connector";
import { curveAt, curveBetween, curveBetweenMarks, curvePart, curvePoints, type Curve } from "../src/curve";
import { MARKS } from "../src/drawStyle";
import { markInset, markParts, markSize } from "../src/marks";
import type { BoxShape, Connector, Doc, Shape, ShapeId } from "../src/model";
import { hitTest, Layout } from "../src/spatial";
import { localMatrix } from "../src/transform";

const id = (n: number) => `a:${n}` as ShapeId;
const box = (o: Partial<BoxShape> = {}): BoxShape => ({ kind: "rect", parent: { id: "root", pos: "V" }, x: 0, y: 0, w: 100, h: 60, rot: 0, fill: "accent", stroke: "accent", ...o });
const line = (o: Partial<Connector> = {}): Connector => ({ kind: "connector", parent: { id: "root", pos: "k" }, from: { shape: id(1), side: "right" }, to: { shape: id(2), side: "left" }, route: "elbow", curve: true, fromHead: "none", toHead: "arrow", stroke: "accent", ...o });
const side = (b: BoxShape, s: "left" | "right" | "top" | "bottom") => sideAnchor(localMatrix(b), b.w, b.h, s);
const free = (x: number, y: number): Anchor => ({ p: { x, y }, side: null, dir: null });
const need = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("missing"); return v; };
const slope = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.atan2(b.y - a.y, b.x - a.x);

describe("a curve between two ends", () => {
  it("leaves each side straight out, also when the other shape is behind it", () => {
    for (const b of [box({ x: 400, y: 200 }), box({ x: -400, y: 90 }), box({ x: 130, y: 0 })]) {
      const c = curveBetween(side(box(), "right"), side(b, "left"));
      expect(c[1].y).toBe(c[0].y);
      expect(c[1].x).toBeGreaterThan(c[0].x);
      expect(c[2].y).toBe(c[3].y);
      expect(c[2].x).toBeLessThan(c[3].x);
    }
  });
  it("is a straight line between two sides that face each other level", () => {
    for (const p of curvePoints(curveBetween(side(box(), "right"), side(box({ x: 300 }), "left")))) expect(p.y).toBeCloseTo(30);
  });
  it("comes to a free end in one bend, and is finite between two free ends, one place included", () => {
    const c = curveBetween(side(box(), "right"), free(300, 300));
    expect(c[2].x).toBeGreaterThan(c[1].x);
    for (const [a, b] of [[free(0, 0), free(90, 40)], [free(0, 0), free(0, 50)]] as const) for (const p of curvePoints(curveBetween(a, b))) expect(Number.isFinite(p.x + p.y)).toBe(true);
    expect(curvePoints(curveBetween(free(5, 5), free(5, 5)))).toHaveLength(1);
  });
  it("is cut into parts that lie on it, and stops short of its marks by their length", () => {
    const c: Curve = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 0, y: 100 }, { x: 100, y: 100 }], part = curvePart(c, 0.25, 0.75);
    expect(part[0].x).toBeCloseTo(curveAt(c, 0.25).x); expect(part[3].y).toBeCloseTo(curveAt(c, 0.75).y);
    expect(curveAt(part, 0.5).x).toBeCloseTo(curveAt(c, 0.5).x);
    const cut = curveBetweenMarks(c, 10, 7);
    expect(Math.hypot(cut[0].x, cut[0].y)).toBeCloseTo(10, 0);
    expect(Math.hypot(100 - cut[3].x, 100 - cut[3].y)).toBeCloseTo(7, 0);
    expect(curveBetweenMarks(c, 0, 0)).toBe(c);
  });
});

describe("a curved connector on the board", () => {
  const doc: Doc = new Map<ShapeId, Shape>([[id(1), box()], [id(2), box({ x: 400, y: 300 })], [id(3), line({ text: "then", labelAt: 0.25 })]]);
  const layout = new Layout(doc), path = need(layout.path(id(3)));

  it("is hit on the curve and not where the elbow would run", () => {
    const on = pointAlong(path.points, 0.3);
    expect(hitTest(layout, on.x, on.y)).toBe(id(3));
    expect(hitTest(layout, 250, 60)).toBeNull();
  });
  it("is hit across the whole of a very wide line", () => {
    const wide = new Layout(new Map(doc).set(id(3), line({ line: "thick", weight: "heavy", route: "straight" })));
    const p = need(wide.path(id(3))), mid = p.mid, a = slope(need(p.points[0]), need(p.points.at(-1)));
    expect(hitTest(wide, mid.x - Math.sin(a) * 4.4, mid.y + Math.cos(a) * 4.4)).toBe(id(3));
  });
  it("carries its label along the curve, by a drag and by the arrow keys", () => {
    expect(path.mid).toEqual(pointAlong(path.points, 0.25));
    expect(labelSpot(path.points, pointAlong(path.points, 0.8))).toBeCloseTo(0.8, 2);
    expect(need(labelNudged(path.points, 0.25, { x: 10, y: 0 }))).toBeGreaterThan(0.25);
  });
  it("has bounds that hold all of it and its marks", () => {
    for (const p of path.points) { expect(p.x).toBeGreaterThanOrEqual(path.bounds.x); expect(p.y).toBeLessThanOrEqual(path.bounds.y + path.bounds.h); }
  });
  it("follows its shape as it moves, and keeps its curve", () => {
    const moved = new Layout(doc);
    moved.update(new Map(doc).set(id(2), box({ x: 600, y: 10 })));
    expect(need(need(moved.path(id(3))).curve)[3]).toEqual({ x: 600, y: 40 });
  });
  it("is an elbow for a build that reads only the route, and gives way to a straight route", () => {
    const boxAt = layout.boxAt;
    expect(need(connectorPath(line({ route: "straight" }), boxAt)).points).toHaveLength(2);
    expect(need(connectorPath(line({ route: "straight" }), boxAt)).curve).toBeUndefined();
  });
});

describe("the marks at a line's ends", () => {
  const pts = [{ x: 0, y: 0 }, { x: 50, y: 0 }];
  it("stand at the very end, never past it, whichever end it is", () => {
    for (const mark of MARKS) for (const end of ["from", "to"] as const) {
      const parts = markParts(pts, end, mark, 10), xs = parts.flatMap((p) => ("r" in p ? [p.at.x - p.r, p.at.x + p.r] : p.points.map((q) => q.x)));
      expect(xs.length, mark).toBeGreaterThan(0);
      if (end === "to") expect(Math.max(...xs), mark).toBeLessThanOrEqual(50.001); else expect(Math.min(...xs), mark).toBeGreaterThanOrEqual(-0.001);
    }
    expect(markParts(pts, "to", "none", 10)).toEqual([]);
  });
  it("grow with a wide line, and the line stops where a hollow one begins", () => {
    expect([1, 1.5, 3, 5].map(markSize)).toEqual([10, 10, 10, 20]);
    expect(markInset("hollow", 10)).toBe(10);
    expect(markInset("bar", 10)).toBe(0);
  });
});
