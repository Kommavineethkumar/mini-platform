// Where shapes are on the canvas. `Layout` derives every shape's world transform from its parent chain, once per doc
// version, and keeps a uniform grid over world bounds: which shapes the viewport can see, and which ones lie under the
// pointer, without looking at every shape.
import { boxesOf, connectorPath, distanceTo, type BoxAt, type ConnectorPath } from "./connector";
import { buildTree, isConnector, type BoxShape, type Doc, type ParentId, type Rect, type Shape, type ShapeId, type Tree, type World } from "./model";
import { mindForest } from "./mindTree";
import type { Handle } from "./tools";
import { IDENTITY, apply, boxBounds, invert, isTranslation, localMatrix, multiply, placementOf, sameMat, type Box, type Mat, type Pt } from "./transform";

export const CELL = 256;
/** How near a line a press must be to select it, in canvas units: at least this, or twice the caller's tolerance. */
export const LINE_SLOP = 4;
/** How far a hexagon's left and right points reach in, as a share of half its width. */
export const HEX_INSET = 0.5;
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

/** A shape and the transform it is drawn with. A connector has no transform of its own (`m` is the identity): it has the line it runs along, or null when it cannot be drawn. */
export type Placed = { shape: BoxShape; m: Mat } | { shape: Extract<Shape, { kind: "connector" }>; m: Mat; path: ConnectorPath | null };
/** The canvas box around a shape drawn away from the doc. */
export const placedBounds = (p: Placed): Rect | undefined => (isConnector(p.shape) ? (p as Extract<Placed, { path: unknown }>).path?.bounds : boxBounds(p.m, p.shape.w, p.shape.h));

const moves = (a: Shape, b: Shape) => isConnector(a) || isConnector(b) ? a.kind !== b.kind : a.x !== b.x || a.y !== b.y || a.w !== b.w || a.h !== b.h || a.rot !== b.rot;
const sameRect = (a: Rect | undefined, b: Rect) => !!a && a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;
/** The field a connector's label is typed in, centred on the middle of its line. */
const LABEL = { w: 160, h: 28 };

/**
 * Every shape's world transform and world bounds for one version of the doc. `update` moves it to the next version and
 * re-places only the shapes whose transform changed: a moved frame and what it holds, not the rest of the canvas.
 */
export class Layout implements World {
  readonly index = new GridIndex();
  private world = new Map<ShapeId, Mat>();
  private box = new Map<ShapeId, Rect>();
  private lines = new Map<ShapeId, ConnectorPath>();

  /** What a folded mind map branch keeps out of sight (mindTree.ts): in the doc, but not drawn and not hit. */
  get hidden(): ReadonlySet<ShapeId> { return mindForest(this.doc).hidden; }
  /** The shapes whose bounds may touch `r` and that are on show: every hit test and the painter ask here. */
  seen(r: Rect): ShapeId[] {
    const { hidden } = this, out: ShapeId[] = [];
    for (const id of this.index.query(r)) if (!hidden.has(id)) out.push(id);
    return out;
  }

  constructor(public doc: Doc = new Map(), public tree: Tree = buildTree(doc)) {
    for (const id of tree.children.get("root") ?? []) this.place(id, IDENTITY, true);
    this.route();
  }

  transform(id: ShapeId): Mat | undefined { return this.world.get(id); }
  /** The axis-aligned world box around the shape, rotation included. */
  bounds(id: ShapeId): Rect | undefined { return this.box.get(id); }
  /** The space the children of `parent` are placed in. */
  space(parent: ParentId): Mat { return parent === "root" ? IDENTITY : this.world.get(parent) ?? IDENTITY; }
  /** The shape's box before its own rotation, in canvas coordinates: what resizing and the text field work on. */
  rectOf(id: ShapeId): Rect | undefined {
    const s = this.doc.get(id);
    if (!s || isConnector(s)) return undefined;
    const at = apply(this.space(this.tree.parents.get(id) ?? "root"), s);
    return { x: at.x, y: at.y, w: s.w, h: s.h };
  }

  /**
   * The shape's box as it is drawn: `x, y, w, h` on the canvas, turned by `rot` about its own centre, with the turn of
   * every frame above it counted. What a resize works on (tools.ts `resizeTurned`); for a shape nothing turns it is `rectOf`.
   */
  turned(id: ShapeId): Box | undefined {
    const s = this.doc.get(id), m = this.world.get(id);
    return s && m && !isConnector(s) ? { ...placementOf(m, s.w, s.h), w: s.w, h: s.h } : undefined;
  }

  /** A connector's line in canvas coordinates, or undefined when it cannot be drawn (an end's shape is missing). */
  path(id: ShapeId): ConnectorPath | undefined { return this.lines.get(id); }
  /** Where a shape's text is typed: its box, or for a connector a field centred on its label. */
  textRect(id: ShapeId): Rect | undefined {
    const line = this.lines.get(id);
    return line ? { x: line.mid.x - LABEL.w / 2, y: line.mid.y - LABEL.h / 2, ...LABEL } : this.rectOf(id);
  }
  readonly boxAt: BoxAt = (id) => boxesOf(this.doc, (i) => this.world.get(i))(id);

  /**
   * Every connector's line, from the boxes as they are now. All of them each time: a line depends on two shapes and on
   * every frame above them, and working it out is a few additions, so tracking which ones moved would cost more than it saves.
   */
  private route(): void {
    for (const [id, s] of this.doc) {
      if (!isConnector(s)) continue;
      const line = connectorPath(s, this.boxAt, this.space(this.tree.parents.get(id) ?? "root"));
      if (!line) { this.lines.delete(id); this.box.delete(id); this.index.delete(id); continue; }
      this.lines.set(id, line);
      if (!sameRect(this.box.get(id), line.bounds)) { this.box.set(id, line.bounds); this.index.set(id, line.bounds); }
    }
  }

  /**
   * The next version of the doc. A shape is re-placed when its own geometry changed or its parent as drawn did (a frame
   * deleted under it, a loop formed or broken), and its contents only when its transform really moved.
   */
  update(doc: Doc): void {
    const before = this.doc, was = this.tree, tree = buildTree(doc);
    this.doc = doc; this.tree = tree;
    for (const id of before.keys()) if (!doc.has(id)) { this.world.delete(id); this.box.delete(id); this.index.delete(id); this.lines.delete(id); }
    const dirty: ShapeId[] = [];
    for (const [id, s] of doc) {
      const old = before.get(id);
      if (!old || (old !== s && moves(old, s)) || was.parents.get(id) !== tree.parents.get(id)) dirty.push(id);
    }
    dirty.sort((a, b) => tree.rank.get(a)! - tree.rank.get(b)!);
    for (const id of dirty) this.place(id, this.space(tree.parents.get(id)!), false);
    this.route();
  }

  private place(id: ShapeId, space: Mat, all: boolean): void {
    const s = this.doc.get(id)!;
    // A connector has no box of its own: `route` draws it once the boxes are placed. One that was a box before (a teammate rewrote the entry) leaves its place.
    if (isConnector(s)) { this.world.delete(id); return; }
    const m = multiply(space, localMatrix(s)), old = this.world.get(id);
    this.lines.delete(id);
    this.world.set(id, m);
    const b = boxBounds(m, s.w, s.h);
    this.box.set(id, b);
    this.index.set(id, b);
    if (!all && old && sameMat(old, m)) return;
    for (const c of this.tree.children.get(id) ?? []) this.place(c, m, all);
  }

  /**
   * Where shapes would be drawn if `changes` were applied: the changed shapes, everything they hold, and every connector
   * whose line that moves (its own ends changed, a shape it joins moved, or the frame it sits in did).
   */
  preview(changes: ReadonlyMap<ShapeId, Shape>): Map<ShapeId, Placed> {
    const out = new Map<ShapeId, Placed>();
    const place = (id: ShapeId, space: Mat) => {
      const shape = changes.get(id) ?? this.doc.get(id)!;
      if (isConnector(shape)) return;
      const m = multiply(space, localMatrix(shape));
      out.set(id, { shape, m });
      for (const c of this.tree.children.get(id) ?? []) place(c, m);
    };
    const roots = [...changes.keys()].filter((id) => this.doc.has(id)).sort((a, b) => this.tree.rank.get(a)! - this.tree.rank.get(b)!);
    for (const id of roots) if (!out.has(id)) place(id, this.space(this.tree.parents.get(id)!));
    if (!roots.length) return out;
    const boxAt: BoxAt = (id) => { const p = out.get(id); return p && !isConnector(p.shape) ? { shape: p.shape, m: p.m } : this.boxAt(id); };
    const touched = (e: ParentId | undefined) => e !== undefined && e !== "root" && out.has(e);
    for (const [id, was] of this.doc) {
      const shape = changes.get(id) ?? was;
      if (!isConnector(shape)) continue;
      const parent = this.tree.parents.get(id) ?? "root";
      const ends = [shape.from, shape.to].map((e) => ("shape" in e ? e.shape : undefined));
      if (!changes.has(id) && !touched(parent) && !ends.some(touched)) continue;
      const space = parent === "root" ? IDENTITY : out.get(parent)?.m ?? this.space(parent);
      out.set(id, { shape, m: IDENTITY, path: connectorPath(shape, boxAt, space) });
    }
    return out;
  }
}

/** Whether a world point is on the shape drawn with `m`, with `slop` world units of tolerance for thin things. */
export function contains(s: BoxShape, m: Mat, px: number, py: number, slop = 0): boolean {
  const { x, y }: Pt = isTranslation(m) ? { x: px - m[4], y: py - m[5] } : apply(invert(m), { x: px, y: py });
  if (x < -slop || x > s.w + slop || y < -slop || y > s.h + slop) return false;
  // Each outline as drawn (render.ts `outlineOf`), in the box's own space, with the centre as origin: u, v run from -1 to 1 across the box grown by `slop`.
  const rx = s.w / 2 + slop, ry = s.h / 2 + slop;
  if (rx <= 0 || ry <= 0) return s.kind !== "ellipse";
  const u = Math.abs(x - s.w / 2) / rx, v = Math.abs(y - s.h / 2) / ry;
  if (s.kind === "ellipse") return u * u + v * v <= 1;
  if (s.kind === "diamond") return u + v <= 1;
  if (s.kind === "hexagon") return u <= 1 - HEX_INSET * v;
  if (s.kind === "pill") {
    // A stadium: the box with its short sides rounded into half circles.
    const r = Math.min(rx, ry), cx = Math.max(0, Math.abs(x - s.w / 2) - (rx - r)), cy = Math.max(0, Math.abs(y - s.h / 2) - (ry - r));
    return cx * cx + cy * cy <= r * r;
  }
  return true;
}

/** The topmost shape under a point, by paint rank. */
export function hitTest(layout: Layout, px: number, py: number, slop = 0): ShapeId | null {
  let best: ShapeId | null = null, top = -1;
  for (const id of layout.seen({ x: px - slop, y: py - slop, w: slop * 2, h: slop * 2 })) {
    const s = layout.doc.get(id), r = layout.tree.rank.get(id) ?? -1;
    if (!s || r <= top) continue;
    if (isConnector(s)) {
      // A line is thin, so it is hit within a few pixels of it however little `slop` the caller gave.
      const line = layout.path(id);
      if (line && distanceTo(line.points, { x: px, y: py }) <= Math.max(slop * 2, LINE_SLOP)) { best = id; top = r; }
      continue;
    }
    const m = layout.transform(id);
    if (m && contains(s, m, px, py, slop)) { best = id; top = r; }
  }
  return best;
}

/** The topmost box shape under a point that a connector's end can sit on: not a connector, and not a frame (a press inside a frame means its ground, not the frame). */
export function boxAtPoint(layout: Layout, px: number, py: number, skip: ShapeId | null = null): ShapeId | null {
  let best: ShapeId | null = null, top = -1;
  for (const id of layout.seen({ x: px, y: py, w: 0, h: 0 })) {
    const s = layout.doc.get(id), m = layout.transform(id), r = layout.tree.rank.get(id) ?? -1;
    if (s && m && id !== skip && !isConnector(s) && s.kind !== "frame" && r > top && contains(s, m, px, py)) { best = id; top = r; }
  }
  return best;
}

/** Which end of a connector's line is under a point, for dragging it somewhere else. */
export function endAt(line: ConnectorPath, px: number, py: number, slop: number): "from" | "to" | null {
  const near = (p: Pt) => Math.abs(px - p.x) <= slop && Math.abs(py - p.y) <= slop;
  return near(line.to.p) ? "to" : near(line.from.p) ? "from" : null;
}

/**
 * The eight resize handles of a box: corners and edge midpoints. With `m` (a shape's world transform, and `r` its own
 * box from 0, 0) they are where the shape's own corners and sides are on the canvas, turned with it.
 */
export function handlePoints(r: Rect, m: Mat = IDENTITY): [Handle, number, number][] {
  const mx = r.x + r.w / 2, my = r.y + r.h / 2, x1 = r.x + r.w, y1 = r.y + r.h;
  const at: [Handle, number, number][] = [["nw", r.x, r.y], ["n", mx, r.y], ["ne", x1, r.y], ["e", x1, my], ["se", x1, y1], ["s", mx, y1], ["sw", r.x, y1], ["w", r.x, my]];
  if (isTranslation(m) && !m[4] && !m[5]) return at;
  return at.map(([h, x, y]) => { const p = apply(m, { x, y }); return [h, p.x, p.y]; });
}

/** The handle under a canvas point: each is a square `slop` either way, turned with the shape (`m`, as for `handlePoints`). */
export function handleAt(r: Rect, px: number, py: number, slop: number, m: Mat = IDENTITY): Handle | null {
  const p = isTranslation(m) ? { x: px - m[4], y: py - m[5] } : apply(invert(m), { x: px, y: py });
  for (const [h, x, y] of handlePoints(r)) if (Math.abs(p.x - x) <= slop && Math.abs(p.y - y) <= slop) return h;
  return null;
}

/** The box a shape's handles sit on, from its own top-left corner: pass it with the shape's transform. */
export const ownBox = (s: Pick<BoxShape, "w" | "h">): Rect => ({ x: 0, y: 0, w: s.w, h: s.h });

/** Shapes wholly inside a marquee. */
export function within(layout: Layout, r: Rect): ShapeId[] {
  const out: ShapeId[] = [];
  for (const id of layout.seen(r)) {
    const b = layout.bounds(id);
    if (b && b.x >= r.x && b.y >= r.y && b.x + b.w <= r.x + r.w && b.y + b.h <= r.y + r.h) out.push(id);
  }
  return out;
}
