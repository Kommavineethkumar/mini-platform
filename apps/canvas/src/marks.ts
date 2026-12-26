// What stands at the ends of a line: an arrow, an open arrow, a triangle, a dot, a diamond, a bar or a cross. Each is worked out
// once, as a few strokes and outlines on the board, and the canvas and the SVG export draw the same parts. Pure.
import type { EndMark } from "./drawStyle";
import type { Pt } from "./transform";

/** An arrow is this long on a line up to a thick one; on a wider line it grows with it, so it never drowns in the line. */
export const MARK = 10;
export const markSize = (width: number): number => MARK + Math.max(0, width - 3) * 5;

/** One part of a mark: a ring of points or a dot, filled in the line's colour, filled with the ground, or only stroked. */
export type MarkPart = ({ points: Pt[]; closed: boolean } | { at: Pt; r: number }) & { paint: "fill" | "ground" | "stroke" };

/** How much of the line's end the mark takes the place of, so that the line never blunts a point or shows through a hollow one. */
export function markInset(mark: EndMark, size: number): number {
  switch (mark) {
    case "arrow": return size * 0.7;
    case "hollow": return size;
    case "dot": return size * 0.4;
    case "diamond": return size * 0.6;
    default: return 0;
  }
}

/** The parts of the mark at one end of the line through `points`; none for a line with no length there. */
export function markParts(points: readonly Pt[], end: "from" | "to", mark: EndMark, size: number): MarkPart[] {
  const tip = end === "to" ? points[points.length - 1] : points[0], prev = end === "to" ? points[points.length - 2] : points[1];
  if (mark === "none" || !tip || !prev) return [];
  const len = Math.hypot(tip.x - prev.x, tip.y - prev.y);
  if (!len) return [];
  const ux = (tip.x - prev.x) / len, uy = (tip.y - prev.y) / len;
  /** `back` from the tip along the line, and `side` across it. */
  const at = (back: number, side: number): Pt => ({ x: tip.x - ux * back * size - uy * side * size, y: tip.y - uy * back * size + ux * side * size });
  switch (mark) {
    case "arrow": return [{ points: [tip, at(1, 0.45), at(1, -0.45)], closed: true, paint: "fill" }];
    case "open": return [{ points: [at(0.9, 0.5), tip, at(0.9, -0.5)], closed: false, paint: "stroke" }];
    case "hollow": return [{ points: [tip, at(1, 0.5), at(1, -0.5)], closed: true, paint: "ground" }];
    case "dot": return [{ at: at(0.4, 0), r: size * 0.4, paint: "fill" }];
    case "diamond": return [{ points: [tip, at(0.62, 0.42), at(1.24, 0), at(0.62, -0.42)], closed: true, paint: "fill" }];
    // A little off the shape it joins, whose outline would hide it.
    case "bar": return [{ points: [at(0.5, 0.55), at(0.5, -0.55)], closed: false, paint: "stroke" }];
    case "cross": return [{ points: [at(0.2, 0.4), at(1, -0.4)], closed: false, paint: "stroke" }, { points: [at(0.2, -0.4), at(1, 0.4)], closed: false, paint: "stroke" }];
  }
}
