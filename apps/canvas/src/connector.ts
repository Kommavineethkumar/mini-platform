// Where a connector runs. Nothing here is stored: a connector names the shapes it joins, and its ends, its route and its
// bounds are worked out from their boxes as drawn, in canvas coordinates. So a moved, resized or turned shape carries
// its connectors with no write, and a connector whose shape is gone (deleted by a teammate, or not here yet) resolves
// to nothing: it is not drawn and cannot be hit, and comes back when the shape does.
import { codeWay, viaOf } from "./codemap/way";
import type { Label } from "@mini/boardkit";
import { curveBetween, curvePoints, type Curve } from "./curve";
import { linePx, routeOf } from "./drawStyle";
import { markSize } from "./marks";
import {
  SIDES, attached, isBox, isPlaceholderBox, type BoxShape, type Connector, type Doc, type End, type ParentId, type Rect, type Route, type ShapeId, type Side, type Tree,
} from "./model";
import { meets } from "./moreShapes";
import { LINE, textPx } from "./textLayout";
import { IDENTITY, apply, applyLinear, invert, type Mat, type Pt } from "./transform";

/** A resolved end: the canvas point, the side it leaves by (null for a free point) and that side's outward direction along an axis. */
export interface Anchor { p: Pt; side: Side | null; dir: Pt | null }
export interface ConnectorPath {
  /** The line's corners in canvas coordinates, from the `from` end to the `to` end. */
  points: Pt[];
  from: Anchor; to: Anchor;
  /** Where the label sits: halfway along the line, or where it was put (`labelAt`). */
  mid: Pt;
  /** The box around the line, with room for arrowheads and the label. */
  bounds: Rect;
  /** On a curved line: the curve itself, which `points` follow closely. */
  curve?: Curve;
  /** On a cable between two cards (cards.ts): the same line as an SVG path, with its round corners. */
  d?: string;
  /** The few words on such a cable, where they hide nothing. */
  label?: Label;
}
/** A box shape as drawn: what an attached end needs to know about its shape. */
export type BoxAt = (id: ShapeId) => { shape: BoxShape; m: Mat } | undefined;

/** How far a line runs straight out of a side before it may turn. */
export const STUB = 16;
export const ARROW = 10;
const UNIT: Record<Side, Pt> = { top: { x: 0, y: -1 }, right: { x: 1, y: 0 }, bottom: { x: 0, y: 1 }, left: { x: -1, y: 0 } };
const AT: Record<Side, Pt> = { top: { x: 0.5, y: 0 }, right: { x: 1, y: 0.5 }, bottom: { x: 0.5, y: 1 }, left: { x: 0, y: 0.5 } };
export const OPPOSITE: Record<Side, Side> = { top: "bottom", right: "left", bottom: "top", left: "right" };

/** The nearest axis direction: routes are drawn along the canvas axes even when the shape is turned. */
function axis(v: Pt): Pt {
  return Math.abs(v.x) >= Math.abs(v.y) ? { x: v.x < 0 ? -1 : 1, y: 0 } : { x: 0, y: v.y < 0 ? -1 : 1 };
}

/** The middle of one side of a `w` by `h` box drawn with `m`. */
export function sideAnchor(m: Mat, w: number, h: number, side: Side, kind = "rect"): Anchor {
  // On the outline itself, for a shape whose sides do not reach the edge of its box (moreShapes.ts).
  const on = meets(kind, w, h, side);
  return { p: apply(m, on ?? { x: AT[side].x * w, y: AT[side].y * h }), side, dir: axis(applyLinear(m, UNIT[side])) };
}

const dist2 = (a: Pt, b: Pt) => (a.x - b.x) ** 2 + (a.y - b.y) ** 2;

function candidates(e: End, boxAt: BoxAt, space: Mat): Anchor[] | null {
  if (!attached(e)) return [{ p: apply(space, e), side: null, dir: null }];
  const b = boxAt(e.shape);
  if (!b) return null;
  return (e.side === "auto" ? SIDES : [e.side]).map((s) => sideAnchor(b.m, b.shape.w, b.shape.h, s, b.shape.kind));
}

/**
 * Both ends as canvas points, or null when an attached shape is missing. An `auto` end takes the side that makes the
 * two ends nearest each other; with both `auto`, the nearest pair of sides (ties go to the first in top, right, bottom,
 * left order, so every device picks the same one).
 */
export function resolveEnds(c: Connector, boxAt: BoxAt, space: Mat = IDENTITY): { from: Anchor; to: Anchor } | null {
  const a = candidates(c.from, boxAt, space), b = candidates(c.to, boxAt, space);
  if (!a || !b) return null;
  let best: { from: Anchor; to: Anchor } | null = null, d = Infinity;
  for (const from of a) for (const to of b) { const q = dist2(from.p, to.p); if (q < d) { d = q; best = { from, to }; } }
  return best;
}

const near = (a: number, b: number) => Math.abs(a - b) < 1e-6;
const same = (a: Pt, b: Pt) => near(a.x, b.x) && near(a.y, b.y);

/** Drop repeated points and the middle one of three in a row on one line. */
function tidy(points: Pt[]): Pt[] {
  const out: Pt[] = [];
  for (const p of points) {
    const a = out[out.length - 2], b = out[out.length - 1];
    if (b && same(b, p)) continue;
    if (a && b && ((near(a.x, b.x) && near(b.x, p.x)) || (near(a.y, b.y) && near(b.y, p.y)))) out.pop();
    out.push(p);
  }
  return out;
}

/**
 * An orthogonal route between two ends. Each attached end leaves straight out of its side; a free end takes whichever
 * direction makes the fewest turns. When the ends face each other the line turns once or twice between them; when they
 * do not, it first steps `STUB` out of each side and goes round.
 */
export function elbow(from: Anchor, to: Anchor): Pt[] {
  const a = from.p, b = to.p;
  // A free end: arrive across the other end's direction (one turn), or head on when they are in line.
  const free = (d: Pt, self: Pt, other: Pt): Pt => {
    if (d.x) return near(self.y, other.y) ? { x: -d.x, y: 0 } : { x: 0, y: other.y < self.y ? -1 : 1 };
    return near(self.x, other.x) ? { x: 0, y: -d.y } : { x: other.x < self.x ? -1 : 1, y: 0 };
  };
  // Two free ends: straight along whichever axis they are further apart on.
  const d1: Pt = from.dir ?? (to.dir ? free(to.dir, a, b) : axis({ x: b.x - a.x, y: b.y - a.y }));
  const e: Pt = to.dir ?? (from.dir ? free(from.dir, b, a) : { x: -d1.x, y: -d1.y });
  const s1 = from.dir ? { x: a.x + d1.x * STUB, y: a.y + d1.y * STUB } : a;
  const s2 = to.dir ? { x: b.x + e.x * STUB, y: b.y + e.y * STUB } : b;
  /** Whether going out of `p` along `d` heads towards `q`. */
  const ahead = (p: Pt, d: Pt, q: Pt) => (q.x - p.x) * d.x + (q.y - p.y) * d.y > 0;
  let mid: Pt[];
  if (!!d1.x === !!e.x) {
    // Sides that face each other within a unit of level: one straight line, not two with a kink of a pixel between them.
    if (d1.x === -e.x && d1.y === -e.y && ahead(a, d1, b) && Math.abs(d1.x ? b.y - a.y : b.x - a.x) <= 1) return tidy([a, d1.x ? { x: b.x, y: a.y } : { x: a.x, y: b.y }]);
    // Both along one axis. Written for horizontal ends; vertical ones are the same with x and y swapped.
    const flip = (p: Pt): Pt => (d1.x ? p : { x: p.y, y: p.x });
    const A = flip(a), B = flip(b), S1 = flip(s1), S2 = flip(s2), D1 = flip(d1).x, D2 = flip(e).x;
    let run: Pt[];
    if (D1 !== D2 && (S2.x - S1.x) * D1 >= 0) {
      const mx = (S1.x + S2.x) / 2;
      run = [{ x: mx, y: A.y }, { x: mx, y: B.y }];
    } else if (D1 === D2) {
      const mx = D1 > 0 ? Math.max(S1.x, S2.x) : Math.min(S1.x, S2.x);
      run = [{ x: mx, y: A.y }, { x: mx, y: B.y }];
    } else {
      const my = (A.y + B.y) / 2;
      run = [S1, { x: S1.x, y: my }, { x: S2.x, y: my }, S2];
    }
    mid = run.map(flip);
  } else if (ahead(a, d1, b) && ahead(b, e, a)) {
    mid = [d1.x ? { x: b.x, y: a.y } : { x: a.x, y: b.y }];
  } else {
    mid = [s1, d1.x ? { x: s1.x, y: s2.y } : { x: s2.x, y: s1.y }, s2];
  }
  return tidy([a, ...mid, b]);
}

export const routeBetween = (from: Anchor, to: Anchor, route: Route): Pt[] => (route === "straight" ? tidy([from.p, to.p]) : elbow(from, to));

/** A line's points as its segments, in order. */
const segments = (points: Pt[]): [Pt, Pt][] => points.slice(1).flatMap((q, i) => { const p = points[i]; return p ? [[p, q] as [Pt, Pt]] : []; });

/** The point `t` of the way along a line, by length: halfway when it is not said. */
export function pointAlong(points: Pt[], t = 0.5): Pt {
  const segs = segments(points).map(([p, q]) => ({ p, q, l: Math.hypot(q.x - p.x, q.y - p.y) }));
  let left = segs.reduce((n, s) => n + s.l, 0) * t;
  for (const { p, q, l } of segs) {
    if (left <= l && l > 0) return { x: p.x + ((q.x - p.x) * left) / l, y: p.y + ((q.y - p.y) * left) / l };
    left -= l;
  }
  return points[t > 0.5 ? points.length - 1 : 0] ?? { x: 0, y: 0 };
}

/** A label put this near the middle of its line, in canvas units, goes to the middle, and none comes nearer an end. */
export const LABEL_MIDDLE = 14, LABEL_END = 24;

/** Where a label put at canvas point `p` stands on its line (`Connector.labelAt`); undefined for the middle, which is not stored. */
export function labelSpot(points: Pt[], p: Pt): number | undefined {
  const segs = segments(points).map(([a, b]) => ({ a, b, l: Math.hypot(b.x - a.x, b.y - a.y) })), whole = segs.reduce((n, s) => n + s.l, 0);
  let gone = 0, best = Infinity, at = whole / 2;
  for (const { a, b, l } of segs) {
    const k = l ? Math.max(0, Math.min(1, ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / (l * l))) : 0;
    const off = Math.hypot(p.x - a.x - (b.x - a.x) * k, p.y - a.y - (b.y - a.y) * k);
    if (off < best) { best = off; at = gone + k * l; }
    gone += l;
  }
  if (whole <= 2 * LABEL_END || Math.abs(at - whole / 2) <= LABEL_MIDDLE) return undefined;
  return Math.round((Math.min(whole - LABEL_END, Math.max(LABEL_END, at)) / whole) * 1000) / 1000;
}

/**
 * Where a label at `t` stands after an arrow key moved it by `d`: that far along its line, the way the arrow points there, or
 * on a stretch that runs across the arrow, the way it points from one end of the line to the other. It keeps clear of the ends,
 * and the middle itself is undefined, as `labelSpot` has it. Null when the arrow has nowhere to take it.
 */
export function labelNudged(points: Pt[], t: number | undefined, d: Pt): number | undefined | null {
  const segs = segments(points).map(([a, b]) => ({ a, b, l: Math.hypot(b.x - a.x, b.y - a.y) })), whole = segs.reduce((n, s) => n + s.l, 0), first = points[0], last = points[points.length - 1];
  if (whole <= 2 * LABEL_END || !first || !last) return null;
  const was = whole * (t ?? 0.5);
  let gone = 0, seg = segs[segs.length - 1];
  for (const s of segs) { if (was <= gone + s.l) { seg = s; break; } gone += s.l; }
  const by = seg?.l ? (d.x * (seg.b.x - seg.a.x) + d.y * (seg.b.y - seg.a.y)) / seg.l : 0;
  const way = Math.sign(Math.round(by * 1000)) || Math.sign(d.x * (last.x - first.x) + d.y * (last.y - first.y));
  const step = Math.hypot(d.x, d.y), at = Math.min(whole - LABEL_END, Math.max(LABEL_END, was + way * step));
  if (!way || Math.abs(at - was) < 0.01) return null;
  return Math.abs(at - whole / 2) < step / 2 ? undefined : Math.round((at / whole) * 1e5) / 1e5;
}

/** The label an arrow key moves: that of a line held at both ends, which the arrows could not move anyway, and not of a cable, which places its own. */
export const nudgesLabel = (c: Connector): boolean => !!c.text?.trim() && attached(c.from) && attached(c.to) && c.cable === undefined;

let aimed: { id: ShapeId; at: number } | null = null;
/** The label about to be typed on line `id` goes there (`labelSpot`), until its typing ends. */
export const aimLabel = (id: ShapeId, at: number | undefined): void => { aimed = at === undefined ? null : { id, at }; };
export const labelAim = (id: ShapeId): number | undefined => (aimed?.id === id ? aimed.at : undefined);

/** How far a point is from a line of segments. */
export function distanceTo(points: Pt[], p: Pt): number {
  const only = points[0];
  if (only && points.length === 1) return Math.hypot(p.x - only.x, p.y - only.y);
  let best = Infinity;
  for (const [a, b] of segments(points)) {
    const vx = b.x - a.x, vy = b.y - a.y, len = vx * vx + vy * vy;
    const t = len ? Math.max(0, Math.min(1, ((p.x - a.x) * vx + (p.y - a.y) * vy) / len)) : 0;
    best = Math.min(best, Math.hypot(p.x - (a.x + vx * t), p.y - (a.y + vy * t)));
  }
  return best;
}

/** A connector's line, or null when it cannot be drawn: an end's shape is missing, is itself a connector, or both ends meet in one point. */
export function connectorPath(c: Connector, boxAt: BoxAt, space: Mat = IDENTITY): ConnectorPath | null {
  const ends = resolveEnds(c, boxAt, space);
  if (!ends) return null;
  const via = viaOf(c.via), way = via && ends.from.side && codeWay(ends.from.p, ends.to.p, ends.from.side !== "top", via, space);
  const curve = !way && routeOf(c) === "curve" ? curveBetween(ends.from, ends.to) : undefined;
  const points = way || (curve ? curvePoints(curve) : routeBetween(ends.from, ends.to, c.route));
  if (points.length < 2 || points.some((p) => !Number.isFinite(p.x) || !Number.isFinite(p.y))) return null;
  const xs = points.map((p) => p.x), ys = points.map((p) => p.y), x0 = Math.min(...xs), y0 = Math.min(...ys);
  // Index the full label. Its visible tail can be on screen even when every segment of the connector is offscreen.
  const mid = pointAlong(points, c.labelAt), px = textPx(c), label = c.text ? c.text.length * (px / 2) : 0, pad = markSize(linePx(c)), tall = c.text ? (px * LINE) / 2 : 0;
  const lx0 = Math.min(x0, mid.x - label), lx1 = Math.max(Math.max(...xs), mid.x + label);
  const top = Math.min(y0 - pad, mid.y - tall), bottom = Math.max(Math.max(...ys) + pad, mid.y + tall);
  return { points, ...ends, ...(curve ? { curve } : {}), mid, bounds: { x: lx0 - pad, y: top, w: lx1 - lx0 + pad * 2, h: bottom - top } };
}

const beside = new WeakMap<ConnectorPath, ConnectorPath>();

/**
 * `line` run `by` to the side of itself, each end moved along the edge it sits on, so it stands next to a line that runs the
 * same way back. Its words stand on the far side of it, or they would cover that line. Lines that go round, or are held at a
 * point, are left as they are.
 */
export function besidePath(line: ConnectorPath, c: Connector, by: number): ConnectorPath {
  const had = beside.get(line);
  if (had) return had;
  const { from, to } = line, a = from.dir, b = to.dir;
  if (!a || !b || line.d !== undefined) return line;
  const f: Anchor = { ...from, p: { x: from.p.x - a.y * by, y: from.p.y + a.x * by } }, t: Anchor = { ...to, p: { x: to.p.x + b.y * by, y: to.p.y - b.x * by } };
  const curve = line.curve ? curveBetween(f, t) : undefined, points = curve ? curvePoints(curve) : routeBetween(f, t, c.route);
  const on = pointAlong(points, c.labelAt), px = textPx(c), half = c.text ? { x: Math.abs(a.y) * (c.text.length * px * 0.27 + 4), y: Math.abs(a.x) * px * LINE * 0.6 } : { x: 0, y: 0 };
  const out: ConnectorPath = { ...line, from: f, to: t, points, ...(curve ? { curve } : {}), mid: { x: on.x - Math.sign(a.y) * half.x, y: on.y + Math.sign(a.x) * half.y } };
  beside.set(line, out);
  return out;
}

/**
 * `boxAt` for a doc whose transforms are known (a `World`): connectors and missing shapes are not boxes. An element of a
 * kind this build does not know is one when it has a usable box, so a line drawn to it by a newer build still lands on it.
 */
export const boxesOf = (doc: Doc, transform: (id: ShapeId) => Mat | undefined): BoxAt => (id) => {
  const shape = doc.get(id), m = transform(id);
  if (!m) return undefined;
  if (isBox(shape)) return { shape, m };
  // Only x, y, w, h and rot are read off a `BoxAt` shape, and `isPlaceholderBox` has vouched for those.
  return isPlaceholderBox(shape) ? { shape: shape as unknown as BoxShape, m } : undefined;
};

/** Whether both ends of a connector have a box to sit on: a box shape or a placeholder (a free end always does). */
export function resolves(doc: Doc, c: Connector): boolean {
  const sits = (id: ShapeId): boolean => { const s = doc.get(id); return isBox(s) || isPlaceholderBox(s); };
  return [c.from, c.to].every((e) => !attached(e) || sits(e.shape));
}

/**
 * Where a new connector between these ends belongs: inside the frame that holds both attached shapes, else on the
 * root. A free end goes wherever the attached one is.
 */
export function homeOf(tree: Tree, ends: readonly End[]): ParentId {
  const parents = ends.filter(attached).map((e) => tree.parents.get(e.shape) ?? "root");
  const first = parents[0];
  return first !== undefined && parents.every((p) => p === first) ? first : "root";
}

/** An end at a canvas point, written in the space of the connector's parent, rounded like every write. */
export function freeEnd(space: Mat, p: Pt): End {
  const q = apply(invert(space), p);
  return { x: Math.round(q.x), y: Math.round(q.y) };
}
