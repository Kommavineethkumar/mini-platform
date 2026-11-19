// Where shapes are on the canvas. `Layout` derives every shape's world transform from its parent chain, once per doc
// version, and keeps a uniform grid over world bounds: which shapes the viewport can see, and which ones lie under the
// pointer, without looking at every shape.
import { buildTree, type Doc, type ParentId, type Rect, type Shape, type ShapeId, type Tree, type World } from "./model";
import type { Handle } from "./tools";
import { IDENTITY, apply, boxBounds, invert, isTranslation, localMatrix, multiply, sameMat, type Mat, type Pt } from "./transform";

export const CELL = 256;
/** A shape this many cells big lives in one list checked on every query instead of in thousands of cells. */
const MAX_CELLS = 256;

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

/** A shape and the transform it is drawn with. */
export interface Placed { shape: Shape; m: Mat }

const moves = (a: Shape, b: Shape) => a.x !== b.x || a.y !== b.y || a.w !== b.w || a.h !== b.h || a.rot !== b.rot;

/**
 * Every shape's world transform and world bounds for one version of the doc. `update` moves it to the next version and
 * re-places only the shapes whose transform changed: a moved frame and what it holds, not the rest of the canvas.
 */
export class Layout implements World {
  readonly index = new GridIndex();
  private world = new Map<ShapeId, Mat>();
  private box = new Map<ShapeId, Rect>();

  constructor(public doc: Doc = new Map(), public tree: Tree = buildTree(doc)) {
    for (const id of tree.children.get("root") ?? []) this.place(id, IDENTITY, true);
  }

  transform(id: ShapeId): Mat | undefined { return this.world.get(id); }
  /** The axis-aligned world box around the shape, rotation included. */
  bounds(id: ShapeId): Rect | undefined { return this.box.get(id); }
  /** The space the children of `parent` are placed in. */
  space(parent: ParentId): Mat { return parent === "root" ? IDENTITY : this.world.get(parent) ?? IDENTITY; }
  /** The shape's box before its own rotation, in canvas coordinates: what resizing and the text field work on. */
  rectOf(id: ShapeId): Rect | undefined {
    const s = this.doc.get(id);
    if (!s) return undefined;
    const at = apply(this.space(this.tree.parents.get(id) ?? "root"), s);
    return { x: at.x, y: at.y, w: s.w, h: s.h };
  }

  /**
   * The next version of the doc. A shape is re-placed when its own geometry changed or its parent as drawn did (a frame
   * deleted under it, a loop formed or broken), and its contents only when its transform really moved.
   */
  update(doc: Doc): void {
    const before = this.doc, was = this.tree, tree = buildTree(doc);
    this.doc = doc; this.tree = tree;
    for (const id of before.keys()) if (!doc.has(id)) { this.world.delete(id); this.box.delete(id); this.index.delete(id); }
    const dirty: ShapeId[] = [];
    for (const [id, s] of doc) {
      const old = before.get(id);
      if (!old || (old !== s && moves(old, s)) || was.parents.get(id) !== tree.parents.get(id)) dirty.push(id);
    }
    dirty.sort((a, b) => tree.rank.get(a)! - tree.rank.get(b)!);
    for (const id of dirty) this.place(id, this.space(tree.parents.get(id)!), false);
  }

  private place(id: ShapeId, space: Mat, all: boolean): void {
    const s = this.doc.get(id)!, m = multiply(space, localMatrix(s)), old = this.world.get(id);
    this.world.set(id, m);
    const b = boxBounds(m, s.w, s.h);
    this.box.set(id, b);
    this.index.set(id, b);
    if (!all && old && sameMat(old, m)) return;
    for (const c of this.tree.children.get(id) ?? []) this.place(c, m, all);
  }

  /** Where shapes would be drawn if `changes` were applied: the changed shapes and everything they hold. */
  preview(changes: ReadonlyMap<ShapeId, Shape>): Map<ShapeId, Placed> {
    const out = new Map<ShapeId, Placed>();
    const place = (id: ShapeId, space: Mat) => {
      const shape = changes.get(id) ?? this.doc.get(id)!, m = multiply(space, localMatrix(shape));
      out.set(id, { shape, m });
      for (const c of this.tree.children.get(id) ?? []) place(c, m);
    };
    const roots = [...changes.keys()].filter((id) => this.doc.has(id)).sort((a, b) => this.tree.rank.get(a)! - this.tree.rank.get(b)!);
    for (const id of roots) if (!out.has(id)) place(id, this.space(this.tree.parents.get(id)!));
    return out;
  }
}

/** Whether a world point is on the shape drawn with `m`, with `slop` world units of tolerance for thin things. */
export function contains(s: Shape, m: Mat, px: number, py: number, slop = 0): boolean {
  const { x, y }: Pt = isTranslation(m) ? { x: px - m[4], y: py - m[5] } : apply(invert(m), { x: px, y: py });
  if (s.kind === "ellipse") {
    const rx = s.w / 2 + slop, ry = s.h / 2 + slop;
    if (rx <= 0 || ry <= 0) return false;
    const dx = (x - s.w / 2) / rx, dy = (y - s.h / 2) / ry;
    return dx * dx + dy * dy <= 1;
  }
  return x >= -slop && x <= s.w + slop && y >= -slop && y <= s.h + slop;
}

/** The topmost shape under a point, by paint rank. */
export function hitTest(layout: Layout, px: number, py: number, slop = 0): ShapeId | null {
  let best: ShapeId | null = null, top = -1;
  for (const id of layout.index.query({ x: px - slop, y: py - slop, w: slop * 2, h: slop * 2 })) {
    const s = layout.doc.get(id), m = layout.transform(id), r = layout.tree.rank.get(id) ?? -1;
    if (s && m && r > top && contains(s, m, px, py, slop)) { best = id; top = r; }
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
export function within(layout: Layout, r: Rect): ShapeId[] {
  const out: ShapeId[] = [];
  for (const id of layout.index.query(r)) {
    const b = layout.bounds(id);
    if (b && b.x >= r.x && b.y >= r.y && b.x + b.w <= r.x + r.w && b.y + b.h <= r.y + r.h) out.push(id);
  }
  return out;
}
