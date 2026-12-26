// The order a person reads shapes in, from where they stand: rows from top to bottom, columns from left to right. Pure.
//
// The shapes are cut apart along the empty lanes between them. A lane that runs right across makes rows, one that runs from top to bottom
// makes columns; each piece is then read the same way. Where both would do (an even grid) rows come first, as in a page of text, unless
// the lanes between the columns are clearly wider than those between the rows: then somebody made columns ("To do", "Doing"), and each
// is read to its end. Only the widest lanes of a piece are cut at a time, so shapes that stand close together are read together.
import type { Rect } from "./model";

/** Two shapes that overlap by no more than this still have a lane between them. */
const TOUCH = 6;
/** How much wider the lanes between columns must be for the columns to be read first. */
const COLUMNS = 1.5;
/** A lane this much of the widest one is cut with it. */
const ALIKE = 0.6;
/** Shapes no lane parts (a pile) are read in rows of tops this close, then from left to right. */
const ROW = 40;

interface Item<T> { of: T; at: Rect }
type Axis = "x" | "y";

/** The items in runs along `axis`, parted at its widest empty lanes, and how wide those are. One run when there is none. */
function cut<T>(items: readonly Item<T>[], axis: Axis): { runs: Item<T>[][]; lane: number } {
  const size = axis === "x" ? "w" : "h", sorted = [...items].sort((a, b) => a.at[axis] - b.at[axis]);
  const lanes: { before: number; width: number }[] = [];
  let end = -Infinity;
  for (const [i, { at }] of sorted.entries()) {
    if (i && at[axis] - end >= -TOUCH) lanes.push({ before: i, width: Math.max(1, at[axis] - end) });
    end = Math.max(end, at[axis] + at[size]);
  }
  const lane = Math.max(0, ...lanes.map((l) => l.width)), runs: Item<T>[][] = [];
  let from = 0;
  for (const l of lanes) if (l.width >= lane * ALIKE) { runs.push(sorted.slice(from, l.before)); from = l.before; }
  return { runs: [...runs, sorted.slice(from)], lane };
}

function flow<T>(items: readonly Item<T>[]): Item<T>[] {
  if (items.length < 2) return [...items];
  const rows = cut(items, "y"), columns = cut(items, "x");
  const across = columns.runs.length > 1 && (rows.runs.length < 2 || columns.lane > rows.lane * COLUMNS);
  const runs = across ? columns.runs : rows.runs;
  if (runs.length > 1) return runs.flatMap(flow);
  const left = [...items].sort((a, b) => a.at.y - b.at.y), out: Item<T>[] = [];
  while (left.length) {
    const top = left[0]?.at.y ?? 0, n = left.findIndex((i) => i.at.y - top >= ROW);
    out.push(...left.splice(0, n < 0 ? left.length : n).sort((a, b) => a.at.x - b.at.x));
  }
  return out;
}

/** `list` in the order a person reads it. What has no place on the board (`at` answers undefined) keeps its order and comes last. */
export function inReadingOrder<T>(list: readonly T[], at: (of: T) => Rect | undefined): T[] {
  const placed: Item<T>[] = [], lost: T[] = [];
  for (const of of list) {
    const r = at(of);
    if (r && [r.x, r.y, r.w, r.h].every(Number.isFinite)) placed.push({ of, at: r }); else lost.push(of);
  }
  return [...flow(placed).map((i) => i.of), ...lost];
}
