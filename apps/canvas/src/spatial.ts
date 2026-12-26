// Where shapes are on the canvas. `Layout` derives every shape's world transform from its parent chain, once per doc
// version, and keeps a uniform grid over world bounds: which shapes the viewport can see, and which ones lie under the
// pointer, without looking at every shape.
import type { Outline } from "@mini/boardkit";
import { cableOf, ringsOf, runCables, type CableGroup } from "./cards";
import { linePx, radiusOf } from "./drawStyle";
import { NO_CLIP, clipOf, cornersOf, inClips, sharedClips, shownBounds, type Clip } from "./clip";
import { boxesOf, connectorPath, distanceTo, labelAim, pointAlong, type BoxAt, type ConnectorPath } from "./connector";
import { buildTree, isBox, isConnector, isPlaceholderBox, type BoxShape, type Connector, type Doc, type End, type ParentId, type Rect, type Shape, type ShapeId, type Tree, type World } from "./model";
import { fitInk, inkDistance } from "./ink/ink";
import { isLocked, offBoard } from "./layerFlags";
import { mindForest } from "./mindTree";
import { holds as onShape, isMoreKind, wordBox } from "./moreShapes";
import { LINE, TEXT_SIZE, textPx } from "./textLayout";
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

const CELL_OFFSET = 0x200000;
const CELL_STRIDE = 0x400000;

export class GridIndex {
  private cells = new Map<number, number[]>();
  private where = new Map<number, number[] | "big">();
  private big: number[] = [];
  private idToSlot = new Map<ShapeId, number>();
  private slotToId: ShapeId[] = [];
  private freeSlots: number[] = [];
  private stamps = new Uint32Array(256);
  private queryGen = 0;

  constructor(readonly cell = CELL) {}

  get size(): number { return this.where.size; }

  private ensureSlot(id: ShapeId): number {
    let slot = this.idToSlot.get(id);
    if (slot !== undefined) return slot;
    slot = this.freeSlots.pop() ?? this.slotToId.length;
    this.idToSlot.set(id, slot);
    this.slotToId[slot] = id;
    if (slot >= this.stamps.length) {
      const next = new Uint32Array(Math.max(this.stamps.length * 2, slot + 1));
      next.set(this.stamps);
      this.stamps = next;
    }
    return slot;
  }

  /** True when `r` spans more grid cells than exist, so a full linear paint-order walk beats a grid query + sort. */
  isFullView(r: Rect): boolean {
    if (!this.cells.size) return false;
    const inv = 1 / this.cell;
    const x0 = Math.floor(r.x * inv), y0 = Math.floor(r.y * inv);
    const x1 = Math.floor((r.x + r.w) * inv), y1 = Math.floor((r.y + r.h) * inv);
    return (
      (x1 - x0 + 1) * (y1 - y0 + 1) > this.cells.size ||
      x0 <= -CELL_OFFSET || x1 >= CELL_OFFSET ||
      y0 <= -CELL_OFFSET || y1 >= CELL_OFFSET
    );
  }

  set(id: ShapeId, r: Rect): void {
    this.delete(id);
    const slot = this.ensureSlot(id);
    const inv = 1 / this.cell;
    const x0 = Math.floor(r.x * inv), y0 = Math.floor(r.y * inv);
    const x1 = Math.floor((r.x + r.w) * inv), y1 = Math.floor((r.y + r.h) * inv);
    if (
      (x1 - x0 + 1) * (y1 - y0 + 1) > MAX_CELLS ||
      x0 <= -CELL_OFFSET || x1 >= CELL_OFFSET ||
      y0 <= -CELL_OFFSET || y1 >= CELL_OFFSET
    ) {
      this.big.push(slot);
      this.where.set(slot, "big");
      return;
    }
    const keys: number[] = [];
    for (let x = x0; x <= x1; x++) {
      const row = (x + CELL_OFFSET) * CELL_STRIDE + CELL_OFFSET;
      for (let y = y0; y <= y1; y++) {
        const k = row + y;
        let cell = this.cells.get(k);
        if (!cell) {
          cell = [];
          this.cells.set(k, cell);
        }
        cell.push(slot);
        keys.push(k);
      }
    }
    this.where.set(slot, keys);
  }

  delete(id: ShapeId): void {
    const slot = this.idToSlot.get(id);
    if (slot === undefined) return;
    const at = this.where.get(slot);
    if (at) {
      this.where.delete(slot);
      if (at === "big") {
        const idx = this.big.indexOf(slot);
        if (idx >= 0) {
          const last = this.big.pop();
          if (last !== undefined && idx < this.big.length) this.big[idx] = last;
        }
      } else {
        for (const k of at) {
          const cell = this.cells.get(k);
          if (!cell) throw new Error(`grid cell ${k} is missing for slot ${slot}`);
          const idx = cell.indexOf(slot);
          if (idx >= 0) {
            const last = cell.pop();
            if (last !== undefined && idx < cell.length) cell[idx] = last;
          }
          if (!cell.length) this.cells.delete(k);
        }
      }
    }
    this.idToSlot.delete(id);
    this.freeSlots.push(slot);
  }

  /** Fast array query using flat Uint32Array stamp deduplication (zero Set/Map hash lookups per hit). */
  queryList(r: Rect, hidden?: ReadonlySet<ShapeId>): ShapeId[] {
    let stamp = ++this.queryGen;
    if (stamp >= 0x3fffffff) { this.stamps.fill(0); stamp = this.queryGen = 1; }
    const stamps = this.stamps;
    const slotToId = this.slotToId;
    const hasHidden = !!hidden && hidden.size > 0;
    const out: ShapeId[] = [];
    const big = this.big;
    for (const slot of big) {
      stamps[slot] = stamp;
      const id = slotToId[slot];
      if (id !== undefined && (!hasHidden || !hidden?.has(id))) out.push(id);
    }
    const inv = 1 / this.cell;
    const x0 = Math.floor(r.x * inv), y0 = Math.floor(r.y * inv);
    const x1 = Math.floor((r.x + r.w) * inv), y1 = Math.floor((r.y + r.h) * inv);
    const spanCount = (x1 - x0 + 1) * (y1 - y0 + 1);
    if (spanCount > this.cells.size || x0 <= -CELL_OFFSET || x1 >= CELL_OFFSET || y0 <= -CELL_OFFSET || y1 >= CELL_OFFSET) {
      for (const cell of this.cells.values()) {
        for (const slot of cell) {
          if (stamps[slot] === stamp) continue;
          stamps[slot] = stamp;
          const id = slotToId[slot];
          if (id !== undefined && (!hasHidden || !hidden?.has(id))) out.push(id);
        }
      }
      return out;
    }
    for (let x = x0; x <= x1; x++) {
      const row = (x + CELL_OFFSET) * CELL_STRIDE + CELL_OFFSET;
      for (let y = y0; y <= y1; y++) {
        const cell = this.cells.get(row + y);
        if (!cell) continue;
        for (const slot of cell) {
          if (stamps[slot] === stamp) continue;
          stamps[slot] = stamp;
          const id = slotToId[slot];
          if (id !== undefined && (!hasHidden || !hidden?.has(id))) out.push(id);
        }
      }
    }
    return out;
  }

  /** Every shape whose cells meet `r`: a superset of what really intersects it. */
  query(r: Rect): Set<ShapeId> {
    return new Set(this.queryList(r));
  }
}

/**
 * What `Layout` places as a box: one of this build's box kinds, or an unknown kind that carries a usable box, read as
 * one. Only the geometry of the second is ours to read: its x, y, w and h are finite numbers and its `rot`, when it has
 * one, is too (model.ts `isPlaceholderBox`); nothing else about it is promised, and `isOpaque` still tells the two
 * apart. Undefined for a connector and for an element this build cannot draw.
 */
export const boxed = (s: Shape | undefined): BoxShape | undefined => (isBox(s) || isPlaceholderBox(s) ? (s as unknown as BoxShape) : undefined);

/** A shape and the transform it is drawn with. A connector has no transform of its own (`m` is the identity): it has the line it runs along, or null when it cannot be drawn. */
export type Placed = ({ shape: BoxShape; m: Mat } | { shape: Extract<Shape, { kind: "connector" }>; m: Mat; path: ConnectorPath | null }) & {
  /** The clipping frames it is drawn inside (clip.ts). What a gesture has hold of has none until it is let go, so it cannot vanish under the pointer. */
  clips: readonly Clip[];
};
/** The canvas box around a shape drawn away from the doc. */
export const placedBounds = (p: Placed): Rect | undefined => (isConnector(p.shape) ? (p as Extract<Placed, { path: unknown }>).path?.bounds : boxBounds(p.m, p.shape.w, p.shape.h));

const moves = (old: Shape, now: Shape) => {
  const a = boxed(old), b = boxed(now);
  // A connector or a hidden element has no place of its own: it moves only by becoming, or ceasing to be, a box or another kind.
  if (!a || !b) return a !== b || old.kind !== now.kind;
  return a.x !== b.x || a.y !== b.y || a.w !== b.w || a.h !== b.h || a.rot !== b.rot || clipping(a) !== clipping(b);
};
/** Whether a box is a frame that clips what it holds. Only a frame does: the field on any other kind means nothing. */
const clipping = (s: BoxShape): boolean => s.kind === "frame" && s.clip === true;
/**
 * The clipping frames the children of a box are drawn inside: the ones above it, and the box itself when it clips.
 * `was` (what it gave last time) is given back when it still says the same, so what an unchanged frame holds is left alone.
 */
function holds(s: BoxShape, m: Mat, clips: readonly Clip[], was?: readonly Clip[]): readonly Clip[] {
  if (!clipping(s)) return clips;
  const last = was?.[clips.length];
  if (was && last && was.length === clips.length + 1 && last.w === s.w && last.h === s.h && sameMat(last.m, m) && clips.every((c, i) => c === was[i])) return was;
  return [...clips, clipOf(m, s.w, s.h)];
}
const sameRect = (a: Rect | undefined, b: Rect) => !!a && a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;
/** The field a connector's label is typed in, centred on the middle of its line. */
const LABEL = { w: 160, h: 28 };

function addToSetMap(map: Map<ShapeId, Set<ShapeId>>, key: ShapeId, val: ShapeId): void {
  let s = map.get(key);
  if (!s) { s = new Set(); map.set(key, s); }
  s.add(val);
}

function removeFromSetMap(map: Map<ShapeId, Set<ShapeId>>, key: ShapeId, val: ShapeId): void {
  const s = map.get(key);
  if (!s) return;
  s.delete(val);
  if (!s.size) map.delete(key);
}

/**
 * Every shape's world transform and world bounds for one version of the doc. `update` moves it to the next version and
 * re-places only the shapes whose transform changed: a moved frame and what it holds, not the rest of the canvas.
 */
export class Layout implements World {
  readonly index = new GridIndex();
  private world = new Map<ShapeId, Mat>();
  private box = new Map<ShapeId, Rect>();
  private lines = new Map<ShapeId, ConnectorPath>();
  /** The clipping frames above each shape (clip.ts), and for a box the ones its children are under. */
  private clips = new Map<ShapeId, readonly Clip[]>();
  private held = new Map<ShapeId, readonly Clip[]>();
  /** `visible`, worked out when first asked and kept until the doc changes; null for a shape wholly cut away. */
  private shown = new Map<ShapeId, Rect | null>();
  /** Reverse indices so drag preview and incremental routing touch only affected connectors (O(D) instead of O(N)). */
  private connectorIds = new Set<ShapeId>();
  private connectorsByShape = new Map<ShapeId, Set<ShapeId>>();
  private connectorsByParent = new Map<ShapeId, Set<ShapeId>>();
  /** The connectors drawn as cables between cards (cards.ts), and how each frame's cables were last run. */
  private cableIds = new Set<ShapeId>();
  private cableGroups = new Map<ParentId, CableGroup>();
  /** The lines round the named groups of cards in a frame, worked out when first asked and kept until the doc changes. */
  private ringed = new Map<ShapeId, readonly Outline[]>();
  private connectorDeps = new Map<ShapeId, { from?: ShapeId; to?: ShapeId; parent?: ShapeId }>();

  private offOf: { doc: Doc; off: ReadonlySet<ShapeId>; hidden: ReadonlySet<ShapeId> } | null = null;
  private outOfSight() {
    if (this.offOf?.doc === this.doc) return this.offOf;
    const off = offBoard(this.doc, this.tree), folded = mindForest(this.doc).hidden;
    this.offOf = { doc: this.doc, off, hidden: off.size ? new Set([...folded, ...off]) : folded };
    return this.offOf;
  }
  /** What was hidden from Layers (layerFlags.ts), with all that goes with it. */
  get off(): ReadonlySet<ShapeId> { return this.outOfSight().off; }
  /** What is out of sight, by a folded mind map branch (mindTree.ts) or hidden from Layers: in the doc, but not drawn and not hit. */
  get hidden(): ReadonlySet<ShapeId> { return this.outOfSight().hidden; }
  /** The shapes whose bounds may touch `r` and that are on show: every hit test and the painter ask here. */
  seen(r: Rect): ShapeId[] {
    return this.index.queryList(r, this.hidden);
  }

  /**
   * `lifted` is for a board that holds part of another (exportScope.ts): a shape standing at the root here that a
   * clipping frame of the whole board cuts, with the frames it is under there, so it is drawn as the board shows it.
   */
  constructor(public doc: Doc = new Map(), public tree: Tree = buildTree(doc), private readonly lifted: ReadonlyMap<ShapeId, readonly Clip[]> = new Map()) {
    for (const id of tree.children.get("root") ?? []) this.place(id, IDENTITY, this.under(id, "root"), true);
    for (const [id, s] of doc) {
      if (isConnector(s)) this.indexConnector(id, s, tree.parents.get(id) ?? "root");
    }
    this.route(this.connectorIds);
    this.runCables();
  }

  private indexConnector(id: ShapeId, s: Connector, parent: ParentId): void {
    this.unindexConnector(id);
    this.connectorIds.add(id);
    if (cableOf(s)) this.cableIds.add(id);
    const from = "shape" in s.from ? s.from.shape : undefined;
    const to = "shape" in s.to ? s.to.shape : undefined;
    const p = parent !== "root" ? parent : undefined;
    if (from) addToSetMap(this.connectorsByShape, from, id);
    if (to && to !== from) addToSetMap(this.connectorsByShape, to, id);
    if (p) addToSetMap(this.connectorsByParent, p, id);
    this.connectorDeps.set(id, { from, to, parent: p });
  }

  private unindexConnector(id: ShapeId): void {
    const dep = this.connectorDeps.get(id);
    if (!dep) return;
    this.connectorDeps.delete(id);
    this.connectorIds.delete(id);
    this.cableIds.delete(id);
    if (dep.from) removeFromSetMap(this.connectorsByShape, dep.from, id);
    if (dep.to && dep.to !== dep.from) removeFromSetMap(this.connectorsByShape, dep.to, id);
    if (dep.parent) removeFromSetMap(this.connectorsByParent, dep.parent, id);
  }

  transform(id: ShapeId): Mat | undefined { return this.world.get(id); }
  /** The axis-aligned world box around the shape, rotation included. */
  bounds(id: ShapeId): Rect | undefined { return this.box.get(id); }
  /** The space the children of `parent` are placed in. */
  space(parent: ParentId): Mat { return parent === "root" ? IDENTITY : this.world.get(parent) ?? IDENTITY; }
  /** The clipping frames a shape is drawn and hit inside, outermost first: none for most shapes. */
  clipOf(id: ShapeId): readonly Clip[] { return this.clips.get(id) ?? NO_CLIP; }
  /** The clipping frames `id`, a child of `parent`, is under: what its parent passes down. */
  under(id: ShapeId, parent: ParentId): readonly Clip[] { return parent === "root" ? this.lifted.get(id) ?? NO_CLIP : this.held.get(parent) ?? NO_CLIP; }
  /**
   * The canvas box around the part of a shape that shows: `bounds` when no frame clips it, undefined when a clipping
   * frame cuts all of it away or it is hidden. For a connector the box around its line is cut, which can only say too much shows.
   */
  visible(id: ShapeId): Rect | undefined {
    if (this.off.has(id)) return undefined;
    const clips = this.clips.get(id), b = this.box.get(id);
    if (!clips?.length || !b) return b;
    let v = this.shown.get(id);
    if (v === undefined) {
      const s = boxed(this.doc.get(id)), m = this.world.get(id);
      v = shownBounds(s && m ? cornersOf(m, s.w, s.h) : cornersOf([1, 0, 0, 1, b.x, b.y], b.w, b.h), clips) ?? null;
      this.shown.set(id, v);
    }
    return v ?? undefined;
  }
  /** The shape's box before its own rotation, in canvas coordinates: what resizing and the text field work on. */
  rectOf(id: ShapeId): Rect | undefined {
    const s = boxed(this.doc.get(id));
    if (!s) return undefined;
    const at = apply(this.space(this.tree.parents.get(id) ?? "root"), s);
    return { x: at.x, y: at.y, w: s.w, h: s.h };
  }

  /**
   * The shape's box as it is drawn: `x, y, w, h` on the canvas, turned by `rot` about its own centre, with the turn of
   * every frame above it counted. What a resize works on (tools.ts `resizeTurned`); for a shape nothing turns it is `rectOf`.
   */
  turned(id: ShapeId): Box | undefined {
    const s = boxed(this.doc.get(id)), m = this.world.get(id);
    return s && m ? { ...placementOf(m, s.w, s.h), w: s.w, h: s.h } : undefined;
  }

  /** A connector's line in canvas coordinates, or undefined when it cannot be drawn (an end's shape is missing). */
  path(id: ShapeId): ConnectorPath | undefined { return this.lines.get(id); }
  /** Where a shape's text is typed: its box, or for a connector a field centred on its label. */
  textRect(id: ShapeId): Rect | undefined {
    const line = this.lines.get(id);
    if (!line) {
      const s = this.doc.get(id), r = this.rectOf(id);
      return s && r ? wordBox(s.kind, r) : r;
    }
    // A label being put somewhere along its line is typed there.
    const aim = labelAim(id), at = aim === undefined ? line.mid : pointAlong(line.points, aim);
    return { x: at.x - LABEL.w / 2, y: at.y - LABEL.h / 2, ...LABEL };
  }
  readonly boxAt: BoxAt = (id) => boxesOf(this.doc, (i) => this.world.get(i))(id);

  /** Route only `ids` (all connectors on initial build; affected connectors only on incremental updates). */
  private route(ids: Iterable<ShapeId>): void {
    const boxAt = boxesOf(this.doc, (x) => this.world.get(x));
    for (const id of ids) {
      const s = this.doc.get(id);
      if (!isConnector(s)) continue;
      const parent = this.tree.parents.get(id) ?? "root";
      const line = connectorPath(s, boxAt, this.space(parent));
      this.clips.set(id, this.lineClips(s, this.under(id, parent), (e) => this.clipOf(e)));
      if (!line) { this.lines.delete(id); this.box.delete(id); this.index.delete(id); continue; }
      this.lines.set(id, line);
      if (!sameRect(this.box.get(id), line.bounds)) { this.box.set(id, line.bounds); this.index.set(id, line.bounds); }
    }
  }

  /**
   * The clipping frames a connector is drawn inside: the ones both its ends are under, so a line between two shapes in a
   * clipping frame is cut with them and one that leaves the frame is drawn whole. A loose end counts as under `home`, the
   * frame the connector is kept in, whose space its coordinates are in.
   */
  private lineClips(c: Connector, home: readonly Clip[], of: (id: ShapeId) => readonly Clip[]): readonly Clip[] {
    const under = (e: End) => ("shape" in e ? of(e.shape) : home);
    return sharedClips(under(c.from), under(c.to));
  }

  /**
   * The next version of the doc. A shape is re-placed when its own geometry changed or its parent as drawn did (a frame
   * deleted under it, a loop formed or broken), and its contents only when its transform really moved.
   */
  update(doc: Doc): void {
    const before = this.doc, was = this.tree, tree = buildTree(doc);
    this.doc = doc; this.tree = tree;
    const movedBoxes = new Set<ShapeId>();
    const dirtyConns = new Set<ShapeId>();
    for (const id of before.keys()) {
      if (!doc.has(id)) {
        this.unindexConnector(id);
        this.world.delete(id); this.box.delete(id); this.index.delete(id); this.lines.delete(id); this.clips.delete(id); this.held.delete(id);
        movedBoxes.add(id);
      }
    }
    this.shown.clear();
    this.ringed.clear();
    const dirty: ShapeId[] = [];
    for (const [id, s] of doc) {
      const old = before.get(id);
      const parentChanged = was.parents.get(id) !== tree.parents.get(id);
      if (isConnector(s)) {
        if (!old || old !== s || parentChanged) {
          this.indexConnector(id, s, tree.parents.get(id) ?? "root");
          dirtyConns.add(id);
          if (old && !isConnector(old)) dirty.push(id);
        }
        continue;
      }
      if (old && isConnector(old)) this.unindexConnector(id);
      if (!old || (old !== s && moves(old, s)) || parentChanged) dirty.push(id);
    }
    dirty.sort((a, b) => tree.rank.get(a)! - tree.rank.get(b)!);
    for (const id of dirty) {
      const parent = tree.parents.get(id) ?? "root";
      this.place(id, this.space(parent), this.under(id, parent), false, movedBoxes);
    }
    for (const boxId of movedBoxes) {
      const byEnd = this.connectorsByShape.get(boxId);
      if (byEnd) for (const cid of byEnd) dirtyConns.add(cid);
      const byParent = this.connectorsByParent.get(boxId);
      if (byParent) for (const cid of byParent) dirtyConns.add(cid);
    }
    if (dirtyConns.size) this.route(dirtyConns);
    if (dirtyConns.size || movedBoxes.size) this.runCables();
  }

  rings(frame: ShapeId): readonly Outline[] {
    let r = this.ringed.get(frame);
    if (!r) { r = ringsOf(this.doc, this.tree.children.get(frame) ?? [], (id) => this.box.get(id), (id) => this.lines.get(id)); this.ringed.set(frame, r); }
    return r;
  }
  /** The cards that stand in `parent` with their boxes as drawn: what a cable there must go round. */
  private cardsIn(parent: ParentId, at: (id: ShapeId) => Rect | undefined): Map<ShapeId, Rect> {
    const out = new Map<ShapeId, Rect>();
    for (const id of this.tree.children.get(parent) ?? []) { const s = this.doc.get(id), b = isBox(s) && s.card ? at(id) : undefined; if (b) out.set(id, b); }
    return out;
  }
  /**
   * The cables, frame by frame, once every box is placed: they are run together so that they keep clear of the cards and of each
   * other. A frame whose cards and cables have not changed keeps its lines.
   */
  private runCables(): void {
    if (!this.cableIds.size) { this.cableGroups.clear(); return; }
    const frames = new Map<ParentId, ShapeId[]>();
    for (const id of this.cableIds) { const p = this.tree.parents.get(id) ?? "root"; frames.set(p, [...(frames.get(p) ?? []), id]); }
    for (const p of this.cableGroups.keys()) if (!frames.has(p)) this.cableGroups.delete(p);
    for (const [p, ids] of frames) {
      ids.sort((a, b) => (this.tree.rank.get(a) ?? 0) - (this.tree.rank.get(b) ?? 0));
      const group = runCables(this.doc, ids, this.cardsIn(p, (id) => this.box.get(id)), this.cableGroups.get(p));
      this.cableGroups.set(p, group);
      for (const [id, line] of group.lines) { this.lines.set(id, line); if (!sameRect(this.box.get(id), line.bounds)) { this.box.set(id, line.bounds); this.index.set(id, line.bounds); } }
    }
  }

  private place(id: ShapeId, space: Mat, clips: readonly Clip[], all: boolean, moved?: Set<ShapeId>): void {
    const at = this.doc.get(id), s = boxed(at);
    // A connector has no box of its own: `route` draws it once the boxes are placed. One that was a box before (a teammate rewrote the entry) leaves its place.
    if (isConnector(at)) { this.world.delete(id); this.held.delete(id); moved?.add(id); return; }
    // An element this build cannot draw is in the doc and the tree and nowhere on the canvas: no transform, no bounds, no cell of the grid.
    if (!s) { this.world.delete(id); this.box.delete(id); this.index.delete(id); this.lines.delete(id); this.clips.delete(id); this.held.delete(id); moved?.add(id); return; }
    const m = multiply(space, localMatrix(s)), old = this.world.get(id), was = this.held.get(id), held = holds(s, m, clips, was);
    this.clips.set(id, clips);
    this.held.set(id, held);
    this.lines.delete(id);
    this.world.set(id, m);
    const b = boxBounds(m, s.w, s.h);
    this.box.set(id, b);
    this.index.set(id, b);
    moved?.add(id);
    if (!all && old && sameMat(old, m) && held === was) return;
    for (const c of this.tree.children.get(id) ?? []) this.place(c, m, held, all, moved);
  }

  /**
   * Where shapes would be drawn if `changes` were applied: the changed shapes, everything they hold, and every connector
   * whose line that moves (its own ends changed, a shape it joins moved, or the frame it sits in did).
   */
  preview(changes: ReadonlyMap<ShapeId, Shape>): Map<ShapeId, Placed> {
    const out = new Map<ShapeId, Placed>(), heldNow = new Map<ShapeId, readonly Clip[]>();
    // A changed shape is in someone's hand, so no frame clips it until it is let go; what it holds is clipped by it alone.
    const place = (id: ShapeId, space: Mat, clips: readonly Clip[]) => {
      const shape = boxed(changes.get(id) ?? this.doc.get(id));
      if (!shape) return;
      const m = multiply(space, localMatrix(shape)), held = holds(shape, m, clips);
      out.set(id, { shape, m, clips });
      heldNow.set(id, held);
      for (const c of this.tree.children.get(id) ?? []) place(c, m, held);
    };
    const roots: ShapeId[] = [];
    const candidateConns = new Set<ShapeId>();
    for (const [id, ch] of changes) {
      if (!this.doc.has(id)) continue;
      roots.push(id);
      if (isConnector(ch) || this.connectorIds.has(id)) candidateConns.add(id);
    }
    if (!roots.length) return out;
    if (roots.length > 1) roots.sort((a, b) => (this.tree.rank.get(a) ?? 0) - (this.tree.rank.get(b) ?? 0));
    for (let i = 0; i < roots.length; i++) {
      const id = roots[i];
      if (!out.has(id)) place(id, this.space(this.tree.parents.get(id)!), NO_CLIP);
    }
    for (const movedId of out.keys()) {
      const byEnd = this.connectorsByShape.get(movedId);
      if (byEnd) for (const cid of byEnd) candidateConns.add(cid);
      const byParent = this.connectorsByParent.get(movedId);
      if (byParent) for (const cid of byParent) candidateConns.add(cid);
    }
    if (!candidateConns.size) return out;
    const baseBoxAt = boxesOf(this.doc, (x) => this.world.get(x));
    const boxAt: BoxAt = (id) => { const p = out.get(id); return p && !isConnector(p.shape) ? { shape: p.shape, m: p.m } : baseBoxAt(id); };
    for (const id of candidateConns) {
      const was = this.doc.get(id);
      if (!was) continue;
      const shape = changes.get(id) ?? was;
      if (!isConnector(shape)) continue;
      const parent = this.tree.parents.get(id) ?? "root";
      const space = parent === "root" ? IDENTITY : out.get(parent)?.m ?? this.space(parent);
      const home = parent === "root" ? this.under(id, parent) : heldNow.get(parent) ?? this.under(id, parent);
      const clips = changes.has(id) ? NO_CLIP : this.lineClips(shape, home, (e) => out.get(e)?.clips ?? this.clipOf(e));
      // While a card is in hand each of its cables is run on its own, which is quick; they are run together again when it is let go.
      const own = this.cableIds.has(id) ? runCables(new Map([[id, shape]]), [id], this.cardsIn(this.tree.parents.get(id) ?? "root", (c) => { const p = out.get(c); return p && isBox(p.shape) ? boxBounds(p.m, p.shape.w, p.shape.h) : this.box.get(c); })).lines.get(id) : undefined;
      out.set(id, { shape, m: IDENTITY, path: own ?? connectorPath(shape, boxAt, space), clips });
    }
    return out;
  }
}

/** Whether a world point is on the shape drawn with `m`, with `slop` world units of tolerance for thin things. */
export function contains(s: BoxShape, m: Mat, px: number, py: number, slop = 0): boolean {
  const { x, y }: Pt = isTranslation(m) ? { x: px - m[4], y: py - m[5] } : apply(invert(m), { x: px, y: py });
  if (x < -slop || x > s.w + slop || y < -slop || y > s.h + slop) return false;
  // A drawing is its ink, not its box. Thin, so it is hit within a few pixels more than what has a body.
  if (s.kind === "drawing") { const fit = fitInk(s); return !fit || inkDistance(fit, { x, y }) <= slop * 2; }
  // Each outline as drawn (render.ts `outlineOf`), in the box's own space, with the centre as origin: u, v run from -1 to 1 across the box grown by `slop`.
  const rx = s.w / 2 + slop, ry = s.h / 2 + slop;
  if (rx <= 0 || ry <= 0) return s.kind !== "ellipse";
  if (isMoreKind(s.kind) && s.w > 0 && s.h > 0) return onShape(s.kind, s.w, s.h, x, y, slop);
  const u = Math.abs(x - s.w / 2) / rx, v = Math.abs(y - s.h / 2) / ry;
  if (s.kind === "ellipse") return u * u + v * v <= 1;
  if (s.kind === "diamond") return u + v <= 1;
  if (s.kind === "hexagon") return u <= 1 - HEX_INSET * v;
  const round = radiusOf(s);
  if (s.kind === "pill" || round) {
    // A stadium: the box with its short sides rounded into half circles. Rounded corners are the same with a smaller circle.
    const r = round ? Math.min(round + slop, rx, ry) : Math.min(rx, ry), cx = Math.max(0, Math.abs(x - s.w / 2) - (rx - r)), cy = Math.max(0, Math.abs(y - s.h / 2) - (ry - r));
    return cx * cx + cy * cy <= r * r;
  }
  return true;
}

/** The topmost shape under a point, by paint rank. `free`: a press there, which goes through a locked shape. */
export function hitTest(layout: Layout, px: number, py: number, slop = 0, free = false): ShapeId | null {
  let best: ShapeId | null = null, top = -1;
  for (const id of layout.seen({ x: px - slop, y: py - slop, w: slop * 2, h: slop * 2 })) {
    const s = layout.doc.get(id), r = layout.tree.rank.get(id) ?? -1;
    if (!s || r <= top || (free && isLocked(s)) || !inClips(layout.clipOf(id), { x: px, y: py })) continue;
    if (isConnector(s)) {
      // A line is thin, so it is hit within a few pixels of it however little `slop` the caller gave.
      const line = layout.path(id);
      if (line && distanceTo(line.points, { x: px, y: py }) <= Math.max(slop * 2, LINE_SLOP, linePx(s) / 2 + 2)) { best = id; top = r; }
      continue;
    }
    const m = layout.transform(id), box = boxed(s);
    if (m && box && contains(box, m, px, py, slop)) { best = id; top = r; }
  }
  return best;
}

/** Under this zoom a line's label is not drawn (render.ts), so there is none to press. */
const LABEL_ZOOM = 0.2;
/**
 * The line whose label is under a point, when no shape above that line is there; null when there is none, or it is locked. A
 * cable between cards places its own words. `width` measures at the board's usual text size.
 */
export function labelUnder(layout: Layout, at: Pt, zoom: number, width: (text: string) => number): ShapeId | null {
  if (zoom < LABEL_ZOOM) return null;
  const tall = (textPx({ textSize: "large" }) * LINE) / 2;
  let best: ShapeId | null = null, top = -1;
  for (const id of layout.seen({ x: at.x - tall, y: at.y - tall, w: tall * 2, h: tall * 2 })) {
    const s = layout.doc.get(id), line = layout.path(id), rank = layout.tree.rank.get(id) ?? -1;
    if (!isConnector(s) || !s.text || s.cable || !line || rank <= top || isLocked(s) || !inClips(layout.clipOf(id), at)) continue;
    const px = textPx(s);
    if (Math.abs(at.y - line.mid.y) > (px * LINE) / 2 || Math.abs(at.x - line.mid.x) > (width(s.text) * px) / TEXT_SIZE / 2 + 4) continue;
    best = id; top = rank;
  }
  const hit = best && hitTest(layout, at.x, at.y, 0, true);
  return hit && hit !== best && (layout.tree.rank.get(hit) ?? -1) > top ? null : best;
}

/** The topmost box shape under a point that a connector's end can sit on: not a connector, and not a frame (a press inside a frame means its ground, not the frame). */
export function boxAtPoint(layout: Layout, px: number, py: number, skip: ShapeId | null = null): ShapeId | null {
  let best: ShapeId | null = null, top = -1;
  for (const id of layout.seen({ x: px, y: py, w: 0, h: 0 })) {
    const s = layout.doc.get(id), m = layout.transform(id), r = layout.tree.rank.get(id) ?? -1;
    if (isBox(s) && m && id !== skip && s.kind !== "frame" && r > top && contains(s, m, px, py) && inClips(layout.clipOf(id), { x: px, y: py })) { best = id; top = r; }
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

/** A side shorter than this on screen, in pixels, has no handle of its own: the two at its corners fill it. */
export const HANDLE_ROOM = 24;
/** Whether a box has room for this handle at `zoom`. One too small both ways keeps only its bottom right corner, so the rest of it can be taken hold of. */
export function handleShown(r: Pick<Rect, "w" | "h">, h: Handle, zoom: number): boolean {
  const across = r.w * zoom >= HANDLE_ROOM, down = r.h * zoom >= HANDLE_ROOM;
  if (!across && !down) return h === "se";
  return h === "n" || h === "s" ? across : h === "e" || h === "w" ? down : true;
}

/**
 * The handle under a canvas point: each is a square `slop` either way, turned with the shape (`m`, as for `handlePoints`). With
 * `zoom`, only the handles there is room for count.
 */
export function handleAt(r: Rect, px: number, py: number, slop: number, m: Mat = IDENTITY, zoom?: number): Handle | null {
  const p = isTranslation(m) ? { x: px - m[4], y: py - m[5] } : apply(invert(m), { x: px, y: py });
  for (const [h, x, y] of handlePoints(r)) if ((zoom === undefined || handleShown(r, h, zoom)) && Math.abs(p.x - x) <= slop && Math.abs(p.y - y) <= slop) return h;
  return null;
}

/** The box a shape's handles sit on, from its own top-left corner: pass it with the shape's transform. */
export const ownBox = (s: Pick<BoxShape, "w" | "h">): Rect => ({ x: 0, y: 0, w: s.w, h: s.h });

/** Shapes wholly inside a marquee, by the part of each that shows: one a clipping frame hides altogether is not picked, nor one that is locked. */
export function within(layout: Layout, r: Rect): ShapeId[] {
  const out: ShapeId[] = [];
  for (const id of layout.seen(r)) {
    if (isLocked(layout.doc.get(id))) continue;
    const b = layout.visible(id);
    if (b && b.x >= r.x && b.y >= r.y && b.x + b.w <= r.x + r.w && b.y + b.h <= r.y + r.h) out.push(id);
  }
  return out;
}
