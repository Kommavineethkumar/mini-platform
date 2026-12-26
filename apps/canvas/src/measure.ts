// Measure (Labs, `labsMeasure`, off by default): with shapes selected, hold Alt (Option on a Mac) and the board shows how
// far the selection stands from what is round it. Each side gets one line: to the nearest shape beside it in the same
// frame, or, with nothing there, to the inside edge of that frame. Point at another shape while holding Alt and the
// lines go to that shape instead (or to its inside edges, when it holds the selection). Two opposite sides that come to
// the same number are drawn in the "ok" colour, so a centred card reads as centred at a glance. The numbers are in the
// frame's own units, the ones the grid and Inspect use. It is light only: nothing on the board changes, it is never
// printed or exported, and it shows only while Alt is held with nothing in hand.
import { boxOf, topLevel, type ParentId, type Rect, type ShapeId } from "./model";
import type { Guide } from "./snap";
import type { Layout } from "./spatial";
import { apply, boxBounds, localMatrix, type Mat } from "./transform";

/** The Canvas app's own Labs switch (manifest setting `labsMeasure`): only an explicit `true` turns it on. */
export const measureLab = (settings: unknown): boolean =>
  !!settings && typeof settings === "object" && (settings as Record<string, unknown>).labsMeasure === true;

/** A side of the selection a line is measured from. */
export type MeasureSide = "left" | "right" | "top" | "bottom";
export const MEASURE_SIDES: readonly MeasureSide[] = ["left", "right", "top", "bottom"];

/**
 * One measured space, in the parent's units: along x for left and right, along y for top and bottom, from `from` to
 * `to`, at `at` across it. `even` when the opposite side measured the same.
 */
export interface MeasureSpan { side: MeasureSide; from: number; to: number; at: number; size: number; even?: boolean }

/** Opposite sides with the same displayed size still need to be within this subpixel tolerance. */
export const EVEN_SLOP = 0.5;
/** A sibling further than this many shapes from the selection is not looked at: a busy frame stays quick. */
export const MEASURE_MAX = 400;

/** Where two ranges overlap, or null when they do not. */
const overlap = (a0: number, a1: number, b0: number, b1: number): [number, number] | null => {
  const lo = Math.max(a0, b0), hi = Math.min(a1, b1);
  return hi > lo ? [lo, hi] : null;
};
const mid = (r: [number, number]) => (r[0] + r[1]) / 2;
const right = (r: Rect) => r.x + r.w;
const bottom = (r: Rect) => r.y + r.h;
const holds = (outer: Rect, inner: Rect) => outer.x <= inner.x && outer.y <= inner.y && right(outer) >= right(inner) && bottom(outer) >= bottom(inner);

const shownSize = (size: number) => Math.round(size);

/** Marks only opposite sides that can honestly share the centred cue in both the guide and narration. */
function evenUp(spans: MeasureSpan[]): MeasureSpan[] {
  const by = new Map(spans.map((s) => [s.side, s]));
  for (const [a, b] of [["left", "right"], ["top", "bottom"]] as const) {
    const x = by.get(a), y = by.get(b);
    if (x && y && Math.abs(x.size - y.size) < EVEN_SLOP && shownSize(x.size) === shownSize(y.size)) { x.even = true; y.even = true; }
  }
  return spans;
}

/** The four inside spaces from `box` to the edges of `outer`, which holds it. */
function inside(box: Rect, outer: Rect): MeasureSpan[] {
  const cy = box.y + box.h / 2, cx = box.x + box.w / 2;
  const spans: MeasureSpan[] = [
    { side: "left", from: outer.x, to: box.x, at: cy, size: box.x - outer.x },
    { side: "right", from: right(box), to: right(outer), at: cy, size: right(outer) - right(box) },
    { side: "top", from: outer.y, to: box.y, at: cx, size: box.y - outer.y },
    { side: "bottom", from: bottom(box), to: bottom(outer), at: cx, size: bottom(outer) - bottom(box) },
  ];
  return spans.filter((s) => s.size > 0);
}

/**
 * The spaces round `box` (all in one parent's space): to the nearest of `others` beside it on each side, the ones that
 * overlap it across; with none, to the inside edge of `frame` (the parent frame's own box, when there is one).
 */
export function measureAround(box: Rect, others: readonly Rect[], frame?: Rect): MeasureSpan[] {
  const best: Partial<Record<MeasureSide, { edge: number; across: [number, number] }>> = {};
  const take = (side: MeasureSide, edge: number, across: [number, number], nearer: (a: number, b: number) => boolean) => {
    const had = best[side];
    if (!had || nearer(edge, had.edge)) best[side] = { edge, across };
  };
  let looked = 0;
  for (const o of others) {
    if (++looked > MEASURE_MAX) break;
    const ys = overlap(box.y, bottom(box), o.y, bottom(o)), xs = overlap(box.x, right(box), o.x, right(o));
    if (ys && right(o) <= box.x) take("left", right(o), ys, (a, b) => a > b);
    if (ys && o.x >= right(box)) take("right", o.x, ys, (a, b) => a < b);
    if (xs && bottom(o) <= box.y) take("top", bottom(o), xs, (a, b) => a > b);
    if (xs && o.y >= bottom(box)) take("bottom", o.y, xs, (a, b) => a < b);
  }
  const edges = frame ? inside(box, frame) : [];
  const out: MeasureSpan[] = [];
  for (const side of MEASURE_SIDES) {
    const b = best[side];
    if (!b) { const e = edges.find((s) => s.side === side); if (e) out.push(e); continue; }
    const at = mid(b.across);
    if (side === "left") out.push({ side, from: b.edge, to: box.x, at, size: box.x - b.edge });
    else if (side === "right") out.push({ side, from: right(box), to: b.edge, at, size: b.edge - right(box) });
    else if (side === "top") out.push({ side, from: b.edge, to: box.y, at, size: box.y - b.edge });
    else out.push({ side, from: bottom(box), to: b.edge, at, size: b.edge - bottom(box) });
  }
  return evenUp(out.filter((s) => s.size > 0));
}

/**
 * The spaces between `box` and one other shape `to`: its inside edges when it holds the box, otherwise the space
 * between them across each axis they are apart on, drawn where they overlap or from the box's middle.
 */
export function measureTo(box: Rect, to: Rect): MeasureSpan[] {
  if (holds(to, box)) return evenUp(inside(box, to));
  const out: MeasureSpan[] = [];
  const ys = overlap(box.y, bottom(box), to.y, bottom(to)), xs = overlap(box.x, right(box), to.x, right(to));
  const cy = ys ? mid(ys) : box.y + box.h / 2, cx = xs ? mid(xs) : box.x + box.w / 2;
  if (right(to) <= box.x) out.push({ side: "left", from: right(to), to: box.x, at: cy, size: box.x - right(to) });
  if (to.x >= right(box)) out.push({ side: "right", from: right(box), to: to.x, at: cy, size: to.x - right(box) });
  if (bottom(to) <= box.y) out.push({ side: "top", from: bottom(to), to: box.y, at: cx, size: box.y - bottom(to) });
  if (to.y >= bottom(box)) out.push({ side: "bottom", from: bottom(box), to: to.y, at: cx, size: to.y - bottom(box) });
  return out.filter((s) => s.size > 0);
}

/** A shape's bounding box in its parent's space, its own rotation included. */
const boxIn = (layout: Layout, id: ShapeId): Rect | undefined => {
  const s = boxOf(layout.doc, id);
  return s ? boxBounds(localMatrix(s), s.w, s.h) : undefined;
};

/** What a measure draws: the guides, in canvas space, and the same spaces for a screen reader. */
export interface Measured { guides: Guide[]; spans: MeasureSpan[] }

/**
 * Measure the selection `ids`: in one parent only (a selection spread over frames has no one space to measure in).
 * `over` is the shape under the pointer, when it is a sibling of the selection or the frame that holds it.
 */
export function measure(layout: Layout, ids: readonly ShapeId[], over: ShapeId | null): Measured | null {
  const top = topLevel(layout.tree, ids.filter((id) => layout.doc.has(id)));
  if (!top.length) return null;
  const parent: ParentId = layout.tree.parents.get(top[0]) ?? "root";
  if (top.some((id) => (layout.tree.parents.get(id) ?? "root") !== parent)) return null;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const id of top) {
    const b = boxIn(layout, id);
    if (!b) return null; // a connector in the selection: no box to measure from
    x0 = Math.min(x0, b.x); y0 = Math.min(y0, b.y); x1 = Math.max(x1, right(b)); y1 = Math.max(y1, bottom(b));
  }
  const box = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }, picked = new Set(top);
  const frame = parent === "root" ? undefined : boxOf(layout.doc, parent);
  const frameBox = frame ? { x: 0, y: 0, w: frame.w, h: frame.h } : undefined;
  let spans: MeasureSpan[];
  const target = over && !picked.has(over) ? over : null;
  if (target && target === parent && frameBox) spans = evenUp(inside(box, frameBox));
  else if (target && (layout.tree.parents.get(target) ?? "root") === parent && layout.visible(target)) {
    const b = boxIn(layout, target);
    spans = b ? measureTo(box, b) : [];
  } else {
    const others: Rect[] = [];
    for (const id of layout.tree.children.get(parent) ?? []) {
      if (picked.has(id) || !layout.visible(id)) continue;
      const b = boxIn(layout, id);
      if (b) others.push(b);
    }
    spans = measureAround(box, others, frameBox);
  }
  return { guides: measureGuides(layout.space(parent), spans), spans };
}

/** The spans as guides in canvas space, each labelled with its size in whole units. */
export function measureGuides(space: Mat, spans: readonly MeasureSpan[]): Guide[] {
  return spans.map((sp) => {
    const along = sp.side === "left" || sp.side === "right";
    const a = apply(space, along ? { x: sp.from, y: sp.at } : { x: sp.at, y: sp.from });
    const b = apply(space, along ? { x: sp.to, y: sp.at } : { x: sp.at, y: sp.to });
    return { x1: a.x, y1: a.y, x2: b.x, y2: b.y, gap: shownSize(sp.size), ...(sp.even ? { even: true } : {}) };
  });
}

/** The spaces in words, for a screen reader: "Left 24, right 24, centred across. Top 16." */
export function measureWords(spans: readonly MeasureSpan[]): string {
  if (!spans.length) return "Nothing to measure from here.";
  const n = (s: MeasureSide) => spans.find((x) => x.side === s);
  const part = (a: MeasureSide, b: MeasureSide, centred: string): string | null => {
    const x = n(a), y = n(b), bits = [x && `${a} ${shownSize(x.size)}`, y && `${b} ${shownSize(y.size)}`].filter(Boolean) as string[];
    if (!bits.length) return null;
    const s = bits.join(", ");
    return (s.charAt(0).toUpperCase() + s.slice(1)) + (x?.even && y?.even ? `, ${centred}` : "");
  };
  return [part("left", "right", "centred across"), part("top", "bottom", "centred down")].filter(Boolean).map((s) => `${s}.`).join(" ");
}
