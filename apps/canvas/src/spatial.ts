// A uniform grid over shape bounds: which shapes the viewport can see, and which ones lie under the pointer, without
// looking at every shape. Bounds are world coordinates.
import type { Doc, Rect, Shape, ShapeId } from "./model";
import type { Handle } from "./tools";

export const CELL = 256;
/** A shape this many cells big lives in one list checked on every query instead of in thousands of cells. */
const MAX_CELLS = 256;

/** The axis-aligned box around a shape, rotation included. */
export function bounds(s: Pick<Shape, "x" | "y" | "w" | "h" | "rot">): Rect {
  if (!s.rot) return { x: s.x, y: s.y, w: s.w, h: s.h };
  const c = Math.cos(s.rot), n = Math.sin(s.rot), cx = s.x + s.w / 2, cy = s.y + s.h / 2;
  const hw = (Math.abs(s.w * c) + Math.abs(s.h * n)) / 2, hh = (Math.abs(s.w * n) + Math.abs(s.h * c)) / 2;
  return { x: cx - hw, y: cy - hh, w: hw * 2, h: hh * 2 };
}

export const intersects = (a: Rect, b: Rect) => a.x <= b.x + b.w && b.x <= a.x + a.w && a.y <= b.y + b.h && b.y <= a.y + a.h;

export class GridIndex {
  private cells = new Map<string, Set<ShapeId>>();
  private where = new Map<ShapeId, string[] | "big">();
  private big = new Set<ShapeId>();

  constructor(readonly cell = CELL) {}

  get size(): number { return this.where.size; }

  private span(r: Rect): [number, number, number, number] {
    return [Math.floor(r.x / this.cell), Math.floor(r.y / this.cell), Math.floor((r.x + r.w) / this.cell), Math.floor((r.y + r.h) / this.cell)];
  }

  set(id: ShapeId, r: Rect): void {
    this.delete(id);
    const [x0, y0, x1, y1] = this.span(r);
    if ((x1 - x0 + 1) * (y1 - y0 + 1) > MAX_CELLS) { this.big.add(id); this.where.set(id, "big"); return; }
    const keys: string[] = [];
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) {
      const k = `${x},${y}`;
      let cell = this.cells.get(k);
      if (!cell) this.cells.set(k, (cell = new Set()));
      cell.add(id);
      keys.push(k);
    }
    this.where.set(id, keys);
  }

  delete(id: ShapeId): void {
    const at = this.where.get(id);
    if (!at) return;
    this.where.delete(id);
    if (at === "big") { this.big.delete(id); return; }
    for (const k of at) { const cell = this.cells.get(k)!; cell.delete(id); if (!cell.size) this.cells.delete(k); }
  }

  /** Every shape whose cells meet `r`: a superset of what really intersects it. */
  query(r: Rect): Set<ShapeId> {
    const out = new Set(this.big);
    const [x0, y0, x1, y1] = this.span(r);
    if ((x1 - x0 + 1) * (y1 - y0 + 1) > this.cells.size) {
      for (const cell of this.cells.values()) for (const id of cell) out.add(id);
      return out;
    }
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) for (const id of this.cells.get(`${x},${y}`) ?? []) out.add(id);
    return out;
  }
}

/** Index every shape of a doc. */
export function indexDoc(doc: Doc, index = new GridIndex()): GridIndex {
  for (const [id, s] of doc) index.set(id, bounds(s));
  return index;
}

/** Whether a world point is on the shape, with `slop` world units of tolerance for thin things. */
export function contains(s: Shape, px: number, py: number, slop = 0): boolean {
  let x = px, y = py;
  if (s.rot) {
    const cx = s.x + s.w / 2, cy = s.y + s.h / 2, c = Math.cos(-s.rot), n = Math.sin(-s.rot);
    x = cx + (px - cx) * c - (py - cy) * n;
    y = cy + (px - cx) * n + (py - cy) * c;
  }
  if (s.kind === "ellipse") {
    const rx = s.w / 2 + slop, ry = s.h / 2 + slop;
    if (rx <= 0 || ry <= 0) return false;
    const dx = (x - s.x - s.w / 2) / rx, dy = (y - s.y - s.h / 2) / ry;
    return dx * dx + dy * dy <= 1;
  }
  return x >= s.x - slop && x <= s.x + s.w + slop && y >= s.y - slop && y <= s.y + s.h + slop;
}

/** The topmost shape under a point, by paint rank. */
export function hitTest(doc: Doc, index: GridIndex, rank: ReadonlyMap<ShapeId, number>, px: number, py: number, slop = 0): ShapeId | null {
  let best: ShapeId | null = null, top = -1;
  for (const id of index.query({ x: px - slop, y: py - slop, w: slop * 2, h: slop * 2 })) {
    const s = doc.get(id), r = rank.get(id) ?? -1;
    if (s && r > top && contains(s, px, py, slop)) { best = id; top = r; }
  }
  return best;
}

/** The eight resize handles of a box: corners and edge midpoints. */
export function handlePoints(r: Rect): [Handle, number, number][] {
  const mx = r.x + r.w / 2, my = r.y + r.h / 2, x1 = r.x + r.w, y1 = r.y + r.h;
  return [["nw", r.x, r.y], ["n", mx, r.y], ["ne", x1, r.y], ["e", x1, my], ["se", x1, y1], ["s", mx, y1], ["sw", r.x, y1], ["w", r.x, my]];
}

export function handleAt(r: Rect, px: number, py: number, slop: number): Handle | null {
  for (const [h, x, y] of handlePoints(r)) if (Math.abs(px - x) <= slop && Math.abs(py - y) <= slop) return h;
  return null;
}

/** Shapes wholly inside a marquee. */
export function within(doc: Doc, index: GridIndex, r: Rect): ShapeId[] {
  const out: ShapeId[] = [];
  for (const id of index.query(r)) {
    const s = doc.get(id);
    if (!s) continue;
    const b = bounds(s);
    if (b.x >= r.x && b.y >= r.y && b.x + b.w <= r.x + r.w && b.y + b.h <= r.y + r.h) out.push(id);
  }
  return out;
}
