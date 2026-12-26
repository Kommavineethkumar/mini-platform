// The shapes of the library beyond the toolbar's own: a triangle, a star, a block arrow, a speech bubble and so on. Each has one
// outline here, in its own box, and everything follows it: how the board, an SVG file and a slide draw it, where a press hits it,
// where a line meets it, and the part of it that holds its words.
//
// ADDING ONE: an entry in `MORE_SHAPES`. Its name, colours and size come from there too (kinds.ts reads them).
import type { Fill } from "./model";
import { onOutline, outlinePoints, type Seg } from "./segs";
import type { Pt } from "./transform";

export type ShapeGroup = "Basic" | "Flow chart" | "Arrows" | "Talk";
interface MoreShape {
  name: string;
  group: ShapeGroup;
  colour: Fill;
  size: { w: number; h: number };
  /** The outline in a box `w` by `h` with its corner at 0, 0. */
  outline(w: number, h: number): Seg[];
  /** Lines drawn inside it, over the fill, when it has an outline. */
  inner?(w: number, h: number): Seg[];
  /** The part that holds its words, as shares of the box: left, top, width, height. Absent: all of it. */
  words?: readonly [number, number, number, number];
  /** Other words a search finds it by. */
  find: string;
}

const poly = (...p: readonly (readonly [number, number])[]): Seg[] => [...p.map(([x, y], i): Seg => [i ? "L" : "M", x, y]), ["Z"]];
/** Corners at even steps round the middle, the first straight up, stretched to fill the box. */
function corners(w: number, h: number, n: number, dip = 1, turn = -Math.PI / 2): Seg[] {
  const all = Array.from({ length: dip < 1 ? n * 2 : n }, (_, i): [number, number] => { const a = turn + (i * Math.PI * 2) / (dip < 1 ? n * 2 : n), r = dip < 1 && i % 2 ? dip : 1; return [Math.cos(a) * r, Math.sin(a) * r]; });
  const xs = all.map((p) => p[0]), ys = all.map((p) => p[1]), x0 = Math.min(...xs), y0 = Math.min(...ys), kx = w / (Math.max(...xs) - x0), ky = h / (Math.max(...ys) - y0);
  return poly(...all.map(([x, y]): [number, number] => [(x - x0) * kx, (y - y0) * ky]));
}
/** How long a block arrow's head is: as long as half its height, and never over half its length. */
const headOf = (along: number, across: number) => Math.min(along * 0.5, across * 0.5);
const lean = (w: number, h: number) => Math.min(w * 0.3, h * 0.45);

export const MORE_SHAPES = {
  triangle: { name: "Triangle", group: "Basic", colour: "progress", size: { w: 120, h: 104 }, outline: (w, h) => poly([w / 2, 0], [w, h], [0, h]), words: [0.22, 0.44, 0.56, 0.52], find: "delta warning up" },
  righttriangle: { name: "Right triangle", group: "Basic", colour: "progress", size: { w: 110, h: 110 }, outline: (w, h) => poly([0, 0], [w, h], [0, h]), words: [0.04, 0.5, 0.56, 0.46], find: "corner slope" },
  pentagon: { name: "Pentagon", group: "Basic", colour: "private", size: { w: 120, h: 114 }, outline: (w, h) => corners(w, h, 5), words: [0.12, 0.26, 0.76, 0.6], find: "five" },
  octagon: { name: "Octagon", group: "Basic", colour: "danger", size: { w: 110, h: 110 }, outline: (w, h) => corners(w, h, 8, 1, -Math.PI / 8), words: [0.08, 0.14, 0.84, 0.72], find: "stop eight" },
  star: { name: "Star", group: "Basic", colour: "progress", size: { w: 130, h: 124 }, outline: (w, h) => corners(w, h, 5, 0.46), words: [0.24, 0.36, 0.52, 0.36], find: "favourite rating" },
  heart: {
    name: "Heart", group: "Basic", colour: "danger", size: { w: 120, h: 108 },
    outline: (w, h) => [["M", w / 2, h], ["C", w * 0.34, h * 0.84, 0, h * 0.6, 0, h * 0.3], ["C", 0, h * 0.1, w * 0.13, 0, w * 0.27, 0], ["C", w * 0.38, 0, w * 0.46, h * 0.06, w / 2, h * 0.17], ["C", w * 0.54, h * 0.06, w * 0.62, 0, w * 0.73, 0], ["C", w * 0.87, 0, w, h * 0.1, w, h * 0.3], ["C", w, h * 0.6, w * 0.66, h * 0.84, w / 2, h], ["Z"]],
    words: [0.12, 0.18, 0.76, 0.46], find: "love like",
  },
  cross: { name: "Plus sign", group: "Basic", colour: "ok", size: { w: 110, h: 110 }, outline: (w, h) => { const a = w * 0.32, b = h * 0.32; return poly([a, 0], [w - a, 0], [w - a, b], [w, b], [w, h - b], [w - a, h - b], [w - a, h], [a, h], [a, h - b], [0, h - b], [0, b], [a, b]); }, words: [0.02, 0.32, 0.96, 0.36], find: "add cross health medical" },

  parallelogram: { name: "Parallelogram", group: "Flow chart", colour: "accent", size: { w: 150, h: 80 }, outline: (w, h) => { const s = lean(w, h); return poly([s, 0], [w, 0], [w - s, h], [0, h]); }, words: [0.14, 0, 0.72, 1], find: "data input output slanted" },
  trapezoid: { name: "Trapezoid", group: "Flow chart", colour: "accent", size: { w: 150, h: 80 }, outline: (w, h) => { const s = lean(w, h); return poly([s, 0], [w - s, 0], [w, h], [0, h]); }, words: [0.14, 0, 0.72, 1], find: "manual operation" },
  document: { name: "Document", group: "Flow chart", colour: "neutral", size: { w: 130, h: 96 }, outline: (w, h) => { const b = h * 0.1; return [["M", 0, 0], ["L", w, 0], ["L", w, h - b], ["C", w * 0.8, h - b * 3.2, w * 0.62, h - b * 2.2, w / 2, h - b], ["C", w * 0.36, h + b * 0.35, w * 0.18, h + b * 0.3, 0, h - b], ["Z"]]; }, words: [0, 0, 1, 0.86], find: "page file paper report" },
  subprocess: { name: "Sub-process", group: "Flow chart", colour: "accent", size: { w: 150, h: 80 }, outline: (w, h) => poly([0, 0], [w, 0], [w, h], [0, h]), inner: (w, h) => { const i = Math.min(12, w * 0.12); return [["M", i, 0], ["L", i, h], ["M", w - i, 0], ["L", w - i, h]]; }, words: [0.08, 0, 0.84, 1], find: "subroutine predefined process function" },
  delay: { name: "Delay", group: "Flow chart", colour: "neutral", size: { w: 130, h: 80 }, outline: (w, h) => { const r = Math.min(h / 2, w / 2), k = 0.5522847498; return [["M", 0, 0], ["L", w - r, 0], ["C", w - r + r * k, 0, w, h / 2 - (h / 2) * k, w, h / 2], ["C", w, h / 2 + (h / 2) * k, w - r + r * k, h, w - r, h], ["L", 0, h], ["Z"]]; }, words: [0, 0, 0.9, 1], find: "wait half round" },
  chevron: { name: "Step", group: "Flow chart", colour: "accent", size: { w: 150, h: 76 }, outline: (w, h) => { const s = Math.min(w * 0.25, h * 0.4); return poly([0, 0], [w - s, 0], [w, h / 2], [w - s, h], [0, h], [s, h / 2]); }, words: [0.18, 0, 0.64, 1], find: "chevron process stage phase" },

  arrowright: { name: "Arrow right", group: "Arrows", colour: "accent", size: { w: 150, h: 90 }, outline: (w, h) => { const s = headOf(w, h), a = h * 0.24; return poly([0, a], [w - s, a], [w - s, 0], [w, h / 2], [w - s, h], [w - s, h - a], [0, h - a]); }, words: [0, 0.24, 0.84, 0.52], find: "block next forward" },
  arrowleft: { name: "Arrow left", group: "Arrows", colour: "accent", size: { w: 150, h: 90 }, outline: (w, h) => { const s = headOf(w, h), a = h * 0.24; return poly([0, h / 2], [s, 0], [s, a], [w, a], [w, h - a], [s, h - a], [s, h]); }, words: [0.16, 0.24, 0.84, 0.52], find: "block back previous" },
  arrowup: { name: "Arrow up", group: "Arrows", colour: "ok", size: { w: 110, h: 140 }, outline: (w, h) => { const s = headOf(h, w), a = w * 0.2; return poly([w / 2, 0], [w, s], [w - a, s], [w - a, h], [a, h], [a, s], [0, s]); }, words: [0.2, 0.34, 0.6, 0.64], find: "block grow increase" },
  arrowdown: { name: "Arrow down", group: "Arrows", colour: "danger", size: { w: 110, h: 140 }, outline: (w, h) => { const s = headOf(h, w), a = w * 0.2; return poly([a, 0], [w - a, 0], [w - a, h - s], [w, h - s], [w / 2, h], [0, h - s], [a, h - s]); }, words: [0.2, 0.02, 0.6, 0.64], find: "block fall decrease" },
  arrowboth: { name: "Two-way arrow", group: "Arrows", colour: "accent", size: { w: 170, h: 90 }, outline: (w, h) => { const s = Math.min(w * 0.3, h * 0.5), a = h * 0.24; return poly([0, h / 2], [s, 0], [s, a], [w - s, a], [w - s, 0], [w, h / 2], [w - s, h], [w - s, h - a], [s, h - a], [s, h]); }, words: [0.14, 0.24, 0.72, 0.52], find: "block both exchange swap" },

  speech: {
    name: "Speech bubble", group: "Talk", colour: "neutral", size: { w: 160, h: 110 },
    outline: (w, h) => {
      const b = h * 0.8, r = Math.min(16, w / 4, b / 4), k = r * 0.4477152502, x = Math.max(r, w * 0.18), t = Math.min(w * 0.16, w - r - x);
      return [["M", r, 0], ["L", w - r, 0], ["C", w - k, 0, w, k, w, r], ["L", w, b - r], ["C", w, b - k, w - k, b, w - r, b], ["L", x + t, b], ["L", x, h], ["L", x, b], ["L", r, b], ["C", k, b, 0, b - k, 0, b - r], ["L", 0, r], ["C", 0, k, k, 0, r, 0], ["Z"]];
    },
    words: [0, 0, 1, 0.8], find: "callout say quote comment talk",
  },
  cloud: {
    name: "Cloud", group: "Talk", colour: "progress", size: { w: 160, h: 104 },
    outline: (w, h) => [
      ["M", w * 0.24, h], ["C", w * 0.1, h, 0, h * 0.86, 0, h * 0.68], ["C", 0, h * 0.51, w * 0.09, h * 0.39, w * 0.2, h * 0.36], ["C", w * 0.22, h * 0.15, w * 0.35, 0, w * 0.5, 0],
      ["C", w * 0.62, 0, w * 0.72, h * 0.09, w * 0.77, h * 0.24], ["C", w * 0.9, h * 0.25, w, h * 0.42, w, h * 0.62], ["C", w, h * 0.84, w * 0.89, h, w * 0.76, h], ["Z"],
    ],
    words: [0.1, 0.3, 0.8, 0.62], find: "idea internet network weather",
  },
} satisfies Record<string, MoreShape>;

export type MoreKind = keyof typeof MORE_SHAPES;
export const MORE_KINDS = Object.keys(MORE_SHAPES) as readonly MoreKind[];
export const isMoreKind = (kind: string): kind is MoreKind => Object.hasOwn(MORE_SHAPES, kind);
const ofKind = (kind: MoreKind): MoreShape => MORE_SHAPES[kind];

const FULL = [0, 0, 1, 1] as const;
/** The part of a shape's box that holds its words, as shares of it; all of it for a kind that is not here. */
export const wordShare = (kind: string): readonly [number, number, number, number] => (isMoreKind(kind) ? ofKind(kind).words ?? FULL : FULL);
/** The same in the shape's own units, from the corner of `box`. */
export function wordBox(kind: string, box: { x: number; y: number; w: number; h: number }): { x: number; y: number; w: number; h: number } {
  if (!isMoreKind(kind)) return box;
  const [x, y, w, h] = wordShare(kind);
  return { x: box.x + x * box.w, y: box.y + y * box.h, w: w * box.w, h: h * box.h };
}

const drawn = new Map<string, { segs: Seg[]; inner: Seg[]; pts: Pt[] }>();
function at(kind: MoreKind, w: number, h: number) {
  const key = `${kind}|${w}|${h}`, had = drawn.get(key);
  if (had) return had;
  const s = ofKind(kind), segs = s.outline(w, h), made = { segs, inner: s.inner?.(w, h) ?? [], pts: outlinePoints(segs) };
  if (drawn.size > 600) drawn.clear();
  drawn.set(key, made);
  return made;
}
export const outlineOf = (kind: MoreKind, w: number, h: number): readonly Seg[] => at(kind, w, h).segs;
export const innerOf = (kind: MoreKind, w: number, h: number): readonly Seg[] => at(kind, w, h).inner;
/** Whether a point of the shape's own box is on it. */
export const holds = (kind: MoreKind, w: number, h: number, x: number, y: number, slop = 0): boolean => onOutline(at(kind, w, h).pts, x, y, slop);

/**
 * Where a line meets the shape on one side: from the middle of that side of its box straight in, the first point of the outline.
 * Null for a kind whose outline reaches the middle of every side.
 */
export function meets(kind: string, w: number, h: number, side: "top" | "right" | "bottom" | "left"): Pt | null {
  if (!isMoreKind(kind) || !(w > 0) || !(h > 0)) return null;
  const pts = at(kind, w, h).pts, across = side === "top" || side === "bottom", line = across ? w / 2 : h / 2;
  let best = side === "bottom" || side === "right" ? -Infinity : Infinity;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const p = pts[i] as Pt, q = pts[j] as Pt, a = across ? p.x : p.y, b = across ? q.x : q.y, c = across ? p.y : p.x, d = across ? q.y : q.x;
    if (Math.min(a, b) > line + 1e-6 || Math.max(a, b) < line - 1e-6) continue;
    for (const v of Math.abs(a - b) < 1e-6 ? [c, d] : [c + ((line - a) / (b - a)) * (d - c)]) best = side === "bottom" || side === "right" ? Math.max(best, v) : Math.min(best, v);
  }
  return Number.isFinite(best) ? (across ? { x: line, y: best } : { x: best, y: line }) : null;
}

