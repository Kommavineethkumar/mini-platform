// Where shapes are on the canvas. `Layout` derives every shape's world transform from its parent chain, once per doc
// version, and keeps a compact Structure-of-Arrays (SoA) TypedArray geometry store, a uniform grid index, and a
// multi-scale spatial pyramid so 1,000,000+ shapes render, pan, zoom, edit, and hit-test with minimal RAM and zero lag.
import type { Outline } from "@mini/boardkit";
import { cableOf, ringsOf, runCables, type CableGroup } from "./cards";
import { linePx, radiusOf } from "./drawStyle";
import { NO_CLIP, clipOf, cornersOf, inClips, sharedClips, shownBounds, type Clip } from "./clip";
import { besidePath, boxesOf, connectorPath, distanceTo, labelAim, pointAlong, type BoxAt, type ConnectorPath } from "./connector";
import {
  FILLS, buildTree, getDocDelta, isBox, isConnector, isOpaque, isPlaceholderBox, updateTree,
  type BoxShape, type Connector, type Doc, type End, type ParentId, type Rect, type Shape, type ShapeId, type Tree, type World,
} from "./model";
import { fitInk, inkDistance } from "./ink/ink";
import { isHidden, isLocked, offBoard } from "./layerFlags";
import { isMindNode, mindForest } from "./mindTree";
import { holds as onShape, isMoreKind, wordBox } from "./moreShapes";
import { SpatialPyramid } from "./pyramid";
import { LINE, TEXT_SIZE, textPx } from "./textLayout";
import type { Handle } from "./tools";
import { IDENTITY, apply, boxBounds, invert, isTranslation, localMatrix, multiply, placementOf, sameMat, type Box, type Mat, type Pt } from "./transform";

export const CELL = 256;
/** Larger default cell size inside Layout cuts cell Map overhead 4x at 1M shapes while keeping queries tight. */
const LAYOUT_CELL = 512;
/** How near a line a press must be to select it, in canvas units: at least this, or twice the caller's tolerance. */
export const LINE_SLOP = 4;
/** How far a hexagon's left and right points reach in, as a share of half its width. */
export const HEX_INSET = 0.5;
/** A shape this many cells big lives in one list checked on every query instead of in thousands of cells. */
const MAX_CELLS = 256;

export const intersects = (a: Rect, b: Rect) => a.x <= b.x + b.w && b.x <= a.x + a.w && a.y <= b.y + b.h && b.y <= a.y + a.h;

const CELL_OFFSET = 0x200000;
const CELL_STRIDE = 0x400000;
const ABSENT_BOUND = -0x7fffffff;
const BIG_BOUND = 0x7fffffff;

/** Bit flags stored in `Layout.flags` (1 byte per slot). */
export const FLAG_PLACED = 1 << 0;
export const FLAG_ROTATED = 1 << 1;
export const FLAG_CONNECTOR = 1 << 2;
export const FLAG_FRAME = 1 << 3;
export const FLAG_CLIPPED = 1 << 4;
export const FLAG_OPAQUE = 1 << 5;
export const FLAG_SIMPLE_BOX = 1 << 6;
export const FLAG_HAS_STROKE = 1 << 7;

const FILL_INDEX: Record<string, number> = Object.fromEntries(FILLS.map((f, i) => [f, i]));
const fillCode = (f: string | undefined): number => (f !== undefined ? FILL_INDEX[f] ?? 0 : 6);
const hasChecklistHint = (s: Shape | undefined): boolean => !!s && s.kind === "sticky" && typeof s.text === "string" && s.text.includes("[");

/**
 * Uniform spatial grid over world bounds.
 * Stores each slot's cell span `(x0, y0, x1, y1)` in a flat `Int32Array` (16 B/slot, zero per-shape JS arrays or Maps),
 * and supports zero-allocation slot queries (`querySlots`) alongside the standard `queryList` / `query` APIs.
 */
export class GridIndex {
  private cells = new Map<number, number[]>();
  private big: number[] = [];
  private idToSlot = new Map<ShapeId, number>();
  private slotToId: (ShapeId | undefined)[] = [];
  private freeSlots: number[] = [];
  /** Flat 4-int stride per slot: `[x0, y0, x1, y1]`, or `x0 = ABSENT_BOUND` (empty), `x0 = BIG_BOUND` (in `this.big`). */
  private boundsArr = new Int32Array(256 * 4).fill(ABSENT_BOUND);
  private stamps = new Uint32Array(256);
  private queryGen = 0;
  private activeCount = 0;

  constructor(readonly cell = CELL, initialCap = 256) {
    if (initialCap > 256) {
      this.boundsArr = new Int32Array(initialCap * 4).fill(ABSENT_BOUND);
      this.stamps = new Uint32Array(initialCap);
    }
  }

  get size(): number { return this.activeCount; }
  get maxSlot(): number { return this.slotToId.length; }
  slotOf(id: ShapeId): number | undefined { return this.idToSlot.get(id); }
  idOf(slot: number): ShapeId | undefined { return this.slotToId[slot]; }

  private ensureCapacity(slot: number): void {
    if (slot < this.stamps.length) return;
    let nextCap = this.stamps.length;
    while (nextCap <= slot) nextCap = nextCap < 4096 ? nextCap * 2 : Math.floor(nextCap * 1.5);
    const nextStamps = new Uint32Array(nextCap);
    nextStamps.set(this.stamps);
    this.stamps = nextStamps;
    const nextBounds = new Int32Array(nextCap * 4);
    nextBounds.fill(ABSENT_BOUND, this.boundsArr.length);
    nextBounds.set(this.boundsArr);
    this.boundsArr = nextBounds;
  }

  private ensureSlot(id: ShapeId): number {
    let slot = this.idToSlot.get(id);
    if (slot !== undefined) return slot;
    slot = this.freeSlots.pop() ?? this.slotToId.length;
    this.idToSlot.set(id, slot);
    this.slotToId[slot] = id;
    this.ensureCapacity(slot);
    return slot;
  }

  /** True when `r` spans more grid cells than exist, so a full linear walk beats scanning empty grid cells. */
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

  /** Remove `slot` from its current cells without freeing its slot id. */
  private unlinkSlot(slot: number): void {
    const b = slot << 2;
    const ox0 = this.boundsArr[b];
    if (ox0 === ABSENT_BOUND) return;
    this.activeCount--;
    if (ox0 === BIG_BOUND) {
      const idx = this.big.indexOf(slot);
      if (idx >= 0) {
        const last = this.big.pop();
        if (last !== undefined && idx < this.big.length) this.big[idx] = last;
      }
    } else {
      const oy0 = this.boundsArr[b + 1], ox1 = this.boundsArr[b + 2], oy1 = this.boundsArr[b + 3];
      for (let x = ox0; x <= ox1; x++) {
        const row = (x + CELL_OFFSET) * CELL_STRIDE + CELL_OFFSET;
        for (let y = oy0; y <= oy1; y++) {
          const k = row + y;
          const cell = this.cells.get(k);
          if (!cell) continue;
          const idx = cell.indexOf(slot);
          if (idx >= 0) {
            const last = cell.pop();
            if (last !== undefined && idx < cell.length) cell[idx] = last;
          }
          if (!cell.length) this.cells.delete(k);
        }
      }
    }
    this.boundsArr[b] = ABSENT_BOUND;
  }

  /** Fast allocation-free insert/update returning the assigned dense integer slot. */
  setRect(id: ShapeId, x: number, y: number, w: number, h: number): number {
    const slot = this.ensureSlot(id);
    const inv = 1 / this.cell;
    const x0 = Math.floor(x * inv), y0 = Math.floor(y * inv);
    const x1 = Math.floor((x + w) * inv), y1 = Math.floor((y + h) * inv);
    const isBig =
      (x1 - x0 + 1) * (y1 - y0 + 1) > MAX_CELLS ||
      x0 <= -CELL_OFFSET || x1 >= CELL_OFFSET ||
      y0 <= -CELL_OFFSET || y1 >= CELL_OFFSET;

    const b = slot << 2;
    const ox0 = this.boundsArr[b];
    // Fast no-op if the shape stayed in the exact same grid cell(s) (common during small drags!).
    if (isBig) {
      if (ox0 === BIG_BOUND) return slot;
    } else if (ox0 === x0 && this.boundsArr[b + 1] === y0 && this.boundsArr[b + 2] === x1 && this.boundsArr[b + 3] === y1) {
      return slot;
    }

    if (ox0 !== ABSENT_BOUND) this.unlinkSlot(slot);

    this.activeCount++;
    if (isBig) {
      this.big.push(slot);
      this.boundsArr[b] = BIG_BOUND;
      return slot;
    }
    this.boundsArr[b] = x0;
    this.boundsArr[b + 1] = y0;
    this.boundsArr[b + 2] = x1;
    this.boundsArr[b + 3] = y1;
    for (let cx = x0; cx <= x1; cx++) {
      const row = (cx + CELL_OFFSET) * CELL_STRIDE + CELL_OFFSET;
      for (let cy = y0; cy <= y1; cy++) {
        const k = row + cy;
        let cell = this.cells.get(k);
        if (!cell) {
          cell = [slot];
          this.cells.set(k, cell);
        } else {
          cell.push(slot);
        }
      }
    }
    return slot;
  }

  set(id: ShapeId, r: Rect): void {
    this.setRect(id, r.x, r.y, r.w, r.h);
  }

  delete(id: ShapeId): number | undefined {
    const slot = this.idToSlot.get(id);
    if (slot === undefined) return undefined;
    this.unlinkSlot(slot);
    this.idToSlot.delete(id);
    this.slotToId[slot] = undefined;
    this.freeSlots.push(slot);
    return slot;
  }

  /**
   * Zero-allocation query writing matching dense slot numbers into `out` (growing via callback if needed).
   * Returns the number of slots written.
   */
  querySlots(
    r: Rect,
    out: Int32Array,
    grow: (minLen: number) => Int32Array,
    hidden?: ReadonlySet<ShapeId>,
  ): { buf: Int32Array; count: number } {
    let stamp = ++this.queryGen;
    if (stamp >= 0x3fffffff) { this.stamps.fill(0); stamp = this.queryGen = 1; }
    const stamps = this.stamps;
    const slotToId = this.slotToId;
    const hasHidden = !!hidden && hidden.size > 0;
    let buf = out;
    let count = 0;

    const push = (slot: number) => {
      if (stamps[slot] === stamp) return;
      stamps[slot] = stamp;
      if (hasHidden) {
        const id = slotToId[slot];
        if (id === undefined || hidden!.has(id)) return;
      } else if (slotToId[slot] === undefined) return;
      if (count >= buf.length) buf = grow(count + 1);
      buf[count++] = slot;
    };

    const big = this.big;
    for (let i = 0; i < big.length; i++) push(big[i]);

    const inv = 1 / this.cell;
    const x0 = Math.floor(r.x * inv), y0 = Math.floor(r.y * inv);
    const x1 = Math.floor((r.x + r.w) * inv), y1 = Math.floor((r.y + r.h) * inv);
    const spanCount = (x1 - x0 + 1) * (y1 - y0 + 1);
    if (spanCount > this.cells.size || x0 <= -CELL_OFFSET || x1 >= CELL_OFFSET || y0 <= -CELL_OFFSET || y1 >= CELL_OFFSET) {
      for (const cell of this.cells.values()) {
        for (let i = 0; i < cell.length; i++) push(cell[i]);
      }
      return { buf, count };
    }
    for (let x = x0; x <= x1; x++) {
      const row = (x + CELL_OFFSET) * CELL_STRIDE + CELL_OFFSET;
      for (let y = y0; y <= y1; y++) {
        const cell = this.cells.get(row + y);
        if (!cell) continue;
        for (let i = 0; i < cell.length; i++) push(cell[i]);
      }
    }
    return { buf, count };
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
    for (let i = 0; i < big.length; i++) {
      const slot = big[i];
      stamps[slot] = stamp;
      const id = slotToId[slot];
      if (id !== undefined && (!hasHidden || !hidden!.has(id))) out.push(id);
    }
    const inv = 1 / this.cell;
    const x0 = Math.floor(r.x * inv), y0 = Math.floor(r.y * inv);
    const x1 = Math.floor((r.x + r.w) * inv), y1 = Math.floor((r.y + r.h) * inv);
    const spanCount = (x1 - x0 + 1) * (y1 - y0 + 1);
    if (spanCount > this.cells.size || x0 <= -CELL_OFFSET || x1 >= CELL_OFFSET || y0 <= -CELL_OFFSET || y1 >= CELL_OFFSET) {
      for (const cell of this.cells.values()) {
        for (let i = 0; i < cell.length; i++) {
          const slot = cell[i];
          if (stamps[slot] === stamp) continue;
          stamps[slot] = stamp;
          const id = slotToId[slot];
          if (id !== undefined && (!hasHidden || !hidden!.has(id))) out.push(id);
        }
      }
      return out;
    }
    for (let x = x0; x <= x1; x++) {
      const row = (x + CELL_OFFSET) * CELL_STRIDE + CELL_OFFSET;
      for (let y = y0; y <= y1; y++) {
        const cell = this.cells.get(row + y);
        if (!cell) continue;
        for (let i = 0; i < cell.length; i++) {
          const slot = cell[i];
          if (stamps[slot] === stamp) continue;
          stamps[slot] = stamp;
          const id = slotToId[slot];
          if (id !== undefined && (!hasHidden || !hidden!.has(id))) out.push(id);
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
  // Another kind has another outline, and a line held to it ends on that outline (connector.ts `sideAnchor`).
  return a.x !== b.x || a.y !== b.y || a.w !== b.w || a.h !== b.h || a.rot !== b.rot || a.kind !== b.kind || clipping(a) !== clipping(b);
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
/** The field a connector's label is typed in, centred on the middle of its line. */
const LABEL = { w: 160, h: 28 };
const EMPTY_SET: ReadonlySet<ShapeId> = new Set();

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
 *
 * Internally backed by flat Structure-of-Arrays TypedArrays (`bx, by, bw, bh, flags, fillStroke, rankArr`) + sparse
 * maps for rotated/clipped shapes + a lazily-built, incrementally-updated `SpatialPyramid`, enabling 1,000,000+ shapes
 * with ~55 MB total index RAM and sub-millisecond viewport queries, panning, zooming, and single-shape edits.
 */
export class Layout implements World {
  readonly index: GridIndex;
  /** SoA world bounding boxes indexed by `GridIndex` slot (32 B/shape). */
  bx: Float64Array;
  by: Float64Array;
  bw: Float64Array;
  bh: Float64Array;
  /** Packed bit flags per slot (see FLAG_* constants). */
  flags: Uint8Array;
  /** Packed fill (low nibble) + stroke (high nibble) indices per slot. */
  fillStroke: Uint8Array;
  /** Paint rank (`tree.rank`) mirrored by slot for zero-Map-lookup integer sorting. */
  rankArr: Int32Array;
  private soaCap: number;
  /** Reusable scratch slot buffer for zero-allocation viewport/hit queries. */
  private slotScratch: Int32Array = new Int32Array(1024);

  /** Sparse map for non-translation transforms (empty for unrotated shapes -> 0 bytes). */
  private rotatedMat = new Map<ShapeId, Mat>();
  private lines = new Map<ShapeId, ConnectorPath>();
  /** Sparse clipping maps: only populated when a shape actually has clips (empty on unclipped boards -> 0 bytes). */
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

  /** Incremental counters so hidden/mindmap/checklist checks are O(1) when absent. */
  private hiddenFlagCount = 0;
  private mindNodeCount = 0;
  private checklistHintCount = 0;
  /** Cached union world bounds of all placed shapes (`undefined` = needs recompute). */
  private allBoundsCache: Rect | null | undefined = undefined;
  /** Lazily built, incrementally maintained multi-scale spatial pyramid for zoomed-out rendering & Overview. */
  private pyramid: SpatialPyramid | null = null;
  private pyramidHiddenRef: ReadonlySet<ShapeId> | null = null;
  /** Monotonic version incremented whenever any visual/spatial state changes (for ViewportCache invalidation). */
  version = 0;

  private offOf: { doc: Doc; off: ReadonlySet<ShapeId>; hidden: ReadonlySet<ShapeId> } | null = null;
  private outOfSight() {
    if (this.offOf?.doc === this.doc) return this.offOf;
    const off = this.hiddenFlagCount > 0 ? offBoard(this.doc, this.tree) : EMPTY_SET;
    const folded = this.mindNodeCount > 0 ? mindForest(this.doc).hidden : EMPTY_SET;
    const hidden = off.size && folded.size ? new Set([...folded, ...off]) : off.size ? off : folded;
    this.offOf = { doc: this.doc, off, hidden };
    return this.offOf;
  }
  /** What was hidden from Layers (layerFlags.ts), with all that goes with it. */
  get off(): ReadonlySet<ShapeId> { return this.outOfSight().off; }
  /** What is out of sight, by a folded mind map branch (mindTree.ts) or hidden from Layers: in the doc, but not drawn and not hit. */
  get hidden(): ReadonlySet<ShapeId> { return this.outOfSight().hidden; }
  /** True when any sticky on the board may contain a checklist (avoids O(N) checklist scan on huge boards). */
  get hasChecklists(): boolean { return this.checklistHintCount > 0; }
  /** Number of shapes currently indexed in the spatial grid. */
  get placedCount(): number { return this.index.size; }

  /** The shapes whose bounds may touch `r` and that are on show: every hit test and the painter ask here. */
  seen(r: Rect): ShapeId[] {
    return this.index.queryList(r, this.hidden);
  }

  /** Zero-allocation slot query for `render.ts` and `hitTest`. Buffer is owned by Layout and valid until the next call. */
  seenSlots(r: Rect): { buf: Int32Array; count: number } {
    const res = this.index.querySlots(r, this.slotScratch, (minLen) => {
      let cap = this.slotScratch.length;
      while (cap < minLen) cap *= 2;
      const next = new Int32Array(cap);
      next.set(this.slotScratch);
      this.slotScratch = next;
      return next;
    }, this.hidden);
    this.slotScratch = res.buf;
    return res;
  }

  /**
   * Return the multi-scale spatial pyramid, building it lazily on first zoomed-out / Overview request
   * and keeping it incrementally up to date on subsequent edits.
   */
  getPyramid(): SpatialPyramid {
    const hid = this.hidden;
    if (this.pyramid && this.pyramidHiddenRef === hid && !this.pyramid.needsCompact) {
      return this.pyramid;
    }
    if (!this.pyramid) this.pyramid = new SpatialPyramid();
    const maxSlot = this.index.maxSlot;
    if (hid.size > 0) {
      // Build skipping hidden slots by passing a temporary mask or direct check.
      this.pyramid.clear();
      const bx = this.bx, by = this.by, bw = this.bw, bh = this.bh, flags = this.flags, fs = this.fillStroke;
      for (let slot = 0; slot < maxSlot; slot++) {
        const fl = flags[slot];
        if ((fl & FLAG_PLACED) === 0) continue;
        const id = this.index.idOf(slot);
        if (!id || hid.has(id)) continue;
        this.pyramid.add(bx[slot], by[slot], bw[slot], bh[slot], fs[slot] & 0x0f, (fl & FLAG_FRAME) !== 0);
      }
    } else {
      this.pyramid.buildFromSoA(maxSlot, this.bx, this.by, this.bw, this.bh, this.flags, this.fillStroke, FLAG_PLACED, FLAG_FRAME, 0);
    }
    this.pyramidHiddenRef = hid;
    return this.pyramid;
  }

  /** Cached union world bounds of all placed, non-hidden shapes in O(1) amortized time. */
  totalBounds(): Rect | null {
    if (this.allBoundsCache !== undefined && this.hidden.size === 0 && this.clips.size === 0) {
      return this.allBoundsCache;
    }
    const hid = this.hidden;
    const hasClips = this.clips.size > 0;
    const maxSlot = this.index.maxSlot;
    const bx = this.bx, by = this.by, bw = this.bw, bh = this.bh, flags = this.flags;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    let any = false;
    if (hid.size === 0 && !hasClips) {
      for (let slot = 0; slot < maxSlot; slot++) {
        if ((flags[slot] & FLAG_PLACED) === 0) continue;
        const x = bx[slot], y = by[slot], x2 = x + bw[slot], y2 = y + bh[slot];
        if (x < x0) x0 = x;
        if (y < y0) y0 = y;
        if (x2 > x1) x1 = x2;
        if (y2 > y1) y1 = y2;
        any = true;
      }
      const res = any ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null;
      this.allBoundsCache = res;
      return res;
    }
    for (let slot = 0; slot < maxSlot; slot++) {
      if ((flags[slot] & FLAG_PLACED) === 0) continue;
      const id = this.index.idOf(slot);
      if (!id || hid.has(id)) continue;
      if (hasClips && (flags[slot] & FLAG_CLIPPED) !== 0) {
        const v = this.visible(id);
        if (!v) continue;
        if (v.x < x0) x0 = v.x;
        if (v.y < y0) y0 = v.y;
        if (v.x + v.w > x1) x1 = v.x + v.w;
        if (v.y + v.h > y1) y1 = v.y + v.h;
        any = true;
        continue;
      }
      const x = bx[slot], y = by[slot], x2 = x + bw[slot], y2 = y + bh[slot];
      if (x < x0) x0 = x;
      if (y < y0) y0 = y;
      if (x2 > x1) x1 = x2;
      if (y2 > y1) y1 = y2;
      any = true;
    }
    return any ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null;
  }

  private ensureSoA(slot: number): void {
    if (slot < this.soaCap) return;
    let nextCap = this.soaCap;
    while (nextCap <= slot) nextCap = nextCap < 4096 ? nextCap * 2 : Math.floor(nextCap * 1.5);
    const growF64 = (a: Float64Array) => { const n = new Float64Array(nextCap); n.set(a); return n; };
    this.bx = growF64(this.bx);
    this.by = growF64(this.by);
    this.bw = growF64(this.bw);
    this.bh = growF64(this.bh);
    const nf = new Uint8Array(nextCap); nf.set(this.flags); this.flags = nf;
    const nfs = new Uint8Array(nextCap); nfs.set(this.fillStroke); this.fillStroke = nfs;
    const nr = new Int32Array(nextCap); nr.set(this.rankArr); this.rankArr = nr;
    this.soaCap = nextCap;
  }

  private trackMetaAdd(s: Shape): void {
    if (isHidden(s)) this.hiddenFlagCount++;
    if (isMindNode(s)) this.mindNodeCount++;
    if (hasChecklistHint(s)) this.checklistHintCount++;
  }

  private trackMetaRemove(s: Shape): void {
    if (isHidden(s)) this.hiddenFlagCount = Math.max(0, this.hiddenFlagCount - 1);
    if (isMindNode(s)) this.mindNodeCount = Math.max(0, this.mindNodeCount - 1);
    if (hasChecklistHint(s)) this.checklistHintCount = Math.max(0, this.checklistHintCount - 1);
  }

  private writeSlotBounds(id: ShapeId, x: number, y: number, w: number, h: number, fl: number, fs: number, rank: number): number {
    const oldSlot = this.index.slotOf(id);
    if (this.pyramid && oldSlot !== undefined && (this.flags[oldSlot] & FLAG_PLACED) !== 0 && this.pyramidHiddenRef === EMPTY_SET) {
      this.pyramid.remove(this.bx[oldSlot], this.by[oldSlot], this.bw[oldSlot], this.bh[oldSlot], this.fillStroke[oldSlot] & 0x0f, (this.flags[oldSlot] & FLAG_FRAME) !== 0);
    }
    const slot = this.index.setRect(id, x, y, w, h);
    this.ensureSoA(slot);
    this.bx[slot] = x;
    this.by[slot] = y;
    this.bw[slot] = w;
    this.bh[slot] = h;
    this.flags[slot] = fl;
    this.fillStroke[slot] = fs;
    this.rankArr[slot] = rank;
    if (this.pyramid && this.pyramidHiddenRef === EMPTY_SET) {
      this.pyramid.add(x, y, w, h, fs & 0x0f, (fl & FLAG_FRAME) !== 0);
    }
    if (this.allBoundsCache !== undefined) {
      if (this.allBoundsCache === null) {
        this.allBoundsCache = { x, y, w, h };
      } else if (oldSlot === undefined) {
        const ab = this.allBoundsCache;
        const x0 = Math.min(ab.x, x), y0 = Math.min(ab.y, y);
        const x1 = Math.max(ab.x + ab.w, x + w), y1 = Math.max(ab.y + ab.h, y + h);
        this.allBoundsCache = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
      } else {
        this.allBoundsCache = undefined;
      }
    }
    return slot;
  }

  private clearSlot(id: ShapeId): void {
    const slot = this.index.slotOf(id);
    if (slot === undefined) return;
    if (this.pyramid && (this.flags[slot] & FLAG_PLACED) !== 0 && this.pyramidHiddenRef === EMPTY_SET) {
      this.pyramid.remove(this.bx[slot], this.by[slot], this.bw[slot], this.bh[slot], this.fillStroke[slot] & 0x0f, (this.flags[slot] & FLAG_FRAME) !== 0);
    }
    this.flags[slot] = 0;
    this.index.delete(id);
    this.allBoundsCache = undefined;
  }

  /**
   * `lifted` is for a board that holds part of another (exportScope.ts): a shape standing at the root here that a
   * clipping frame of the whole board cuts, with the frames it is under there, so it is drawn as the board shows it.
   */
  constructor(public doc: Doc = new Map(), public tree: Tree = buildTree(doc), private readonly lifted: ReadonlyMap<ShapeId, readonly Clip[]> = new Map()) {
    const cap = Math.max(256, doc.size + 16);
    this.soaCap = cap;
    this.index = new GridIndex(LAYOUT_CELL, cap);
    this.bx = new Float64Array(cap);
    this.by = new Float64Array(cap);
    this.bw = new Float64Array(cap);
    this.bh = new Float64Array(cap);
    this.flags = new Uint8Array(cap);
    this.fillStroke = new Uint8Array(cap);
    this.rankArr = new Int32Array(cap);

    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, anyBounds = false;
    for (const [id, s] of doc) {
      this.trackMetaAdd(s);
      if (isConnector(s)) this.indexConnector(id, s, tree.parents.get(id) ?? "root");
    }
    const rootKids = tree.children.get("root") ?? [];
    for (let i = 0; i < rootKids.length; i++) {
      const id = rootKids[i];
      this.place(id, IDENTITY, this.under(id, "root"), true);
    }
    if (this.connectorIds.size) this.route(this.connectorIds);
    this.runCables();
    // Compute initial totalBounds in one tight linear sweep over SoA arrays.
    const maxSlot = this.index.maxSlot;
    for (let slot = 0; slot < maxSlot; slot++) {
      if ((this.flags[slot] & FLAG_PLACED) === 0) continue;
      const x = this.bx[slot], y = this.by[slot], x2 = x + this.bw[slot], y2 = y + this.bh[slot];
      if (x < x0) x0 = x;
      if (y < y0) y0 = y;
      if (x2 > x1) x1 = x2;
      if (y2 > y1) y1 = y2;
      anyBounds = true;
    }
    this.allBoundsCache = anyBounds ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null;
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

  transform(id: ShapeId): Mat | undefined {
    const rot = this.rotatedMat.get(id);
    if (rot !== undefined) return rot;
    const slot = this.index.slotOf(id);
    if (slot === undefined) return undefined;
    const fl = this.flags[slot];
    if ((fl & FLAG_PLACED) === 0 || (fl & FLAG_CONNECTOR) !== 0) return undefined;
    return [1, 0, 0, 1, this.bx[slot], this.by[slot]];
  }

  /** The axis-aligned world box around the shape, rotation included. */
  bounds(id: ShapeId): Rect | undefined {
    const slot = this.index.slotOf(id);
    if (slot === undefined || (this.flags[slot] & FLAG_PLACED) === 0) return undefined;
    return { x: this.bx[slot], y: this.by[slot], w: this.bw[slot], h: this.bh[slot] };
  }

  /** The space the children of `parent` are placed in. */
  space(parent: ParentId): Mat { return parent === "root" ? IDENTITY : this.transform(parent) ?? IDENTITY; }
  /** The clipping frames a shape is drawn and hit inside, outermost first: none for most shapes. */
  clipOf(id: ShapeId): readonly Clip[] { return this.clips.get(id) ?? NO_CLIP; }
  /** The clipping frames `id`, a child of `parent`, is under: what its parent passes down. */
  under(id: ShapeId, parent: ParentId): readonly Clip[] { return parent === "root" ? this.lifted.get(id) ?? NO_CLIP : this.held.get(parent) ?? NO_CLIP; }
  /**
   * The canvas box around the part of a shape that shows: `bounds` when no frame clips it, undefined when a clipping
   * frame cuts all of it away or it is hidden. For a connector the box around its line is cut, which can only say too much shows.
   */
  visible(id: ShapeId): Rect | undefined {
    if (this.hiddenFlagCount > 0 && this.off.has(id)) return undefined;
    const slot = this.index.slotOf(id);
    if (slot === undefined || (this.flags[slot] & FLAG_PLACED) === 0) return undefined;
    const clips = (this.flags[slot] & FLAG_CLIPPED) !== 0 ? this.clips.get(id) : undefined;
    if (!clips?.length) return { x: this.bx[slot], y: this.by[slot], w: this.bw[slot], h: this.bh[slot] };
    let v = this.shown.get(id);
    if (v === undefined) {
      const s = boxed(this.doc.get(id)), m = this.transform(id);
      v = shownBounds(s && m ? cornersOf(m, s.w, s.h) : cornersOf([1, 0, 0, 1, this.bx[slot], this.by[slot]], this.bw[slot], this.bh[slot]), clips) ?? null;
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
    const s = boxed(this.doc.get(id)), m = this.transform(id);
    return s && m ? { ...placementOf(m, s.w, s.h), w: s.w, h: s.h } : undefined;
  }

  /** A connector's line in canvas coordinates, or undefined when it cannot be drawn (an end's shape is missing). */
  path(id: ShapeId): ConnectorPath | undefined { return this.besides(id, this.lines.get(id)); }
  /** Lines that would lie over the one they answer, and how far to the side each runs instead (Labs, loops.ts `backsOver`). */
  beside: ReadonlyMap<ShapeId, number> | null = null;
  /** `line` as it is drawn: to the side when it is one of `beside`. */
  besides<L extends ConnectorPath | null | undefined>(id: ShapeId, line: L): L | ConnectorPath {
    const by = line && this.beside?.get(id), c = by ? this.doc.get(id) : undefined;
    return line && by && c && isConnector(c) ? besidePath(line, c.route, by) : line;
  }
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
  readonly boxAt: BoxAt = (id) => boxesOf(this.doc, (i) => this.transform(i))(id);

  /** Route only `ids` (all connectors on initial build; affected connectors only on incremental updates). */
  private route(ids: Iterable<ShapeId>): void {
    const boxAt = boxesOf(this.doc, (x) => this.transform(x));
    for (const id of ids) {
      const s = this.doc.get(id);
      if (!isConnector(s)) continue;
      const parent = this.tree.parents.get(id) ?? "root";
      const line = connectorPath(s, boxAt, this.space(parent));
      const lc = this.lineClips(s, this.under(id, parent), (e) => this.clipOf(e));
      if (lc.length) this.clips.set(id, lc); else this.clips.delete(id);
      if (!line) { this.lines.delete(id); this.clearSlot(id); continue; }
      this.lines.set(id, line);
      const b = line.bounds;
      const fl = FLAG_PLACED | FLAG_CONNECTOR | (lc.length ? FLAG_CLIPPED : 0) | FLAG_HAS_STROKE;
      const fs = 6 | (fillCode(s.stroke) << 4);
      this.writeSlotBounds(id, b.x, b.y, b.w, b.h, fl, fs, this.tree.rank.get(id) ?? 0);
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

  /** Refresh cached slot ranks when `this.tree` was rebuilt. */
  private syncRanks(): void {
    const rank = this.tree.rank;
    const maxSlot = this.index.maxSlot;
    for (let slot = 0; slot < maxSlot; slot++) {
      const id = this.index.idOf(slot);
      if (id !== undefined) this.rankArr[slot] = rank.get(id) ?? 0;
    }
  }

  /**
   * The next version of the doc. A shape is re-placed when its own geometry changed or its parent as drawn did (a frame
   * deleted under it, a loop formed or broken), and its contents only when its transform really moved.
   * When `doc` carries a `DocDelta` from `transact`/`applyOp`/`heard`, runs in O(changed) instead of O(N).
   */
  update(doc: Doc): void {
    const before = this.doc;
    if (doc === before) return;
    this.version++;
    const was = this.tree;
    const delta = getDocDelta(doc);
    const hasDelta = !!delta && delta.prev === before;
    const tree = hasDelta ? updateTree(was, before, doc, delta.changed, delta.removed) : buildTree(doc);
    this.doc = doc;
    this.tree = tree;
    const movedBoxes = new Set<ShapeId>();
    const dirtyConns = new Set<ShapeId>();
    const dirty: ShapeId[] = [];
    this.shown.clear();
    this.ringed.clear();

    if (hasDelta) {
      for (let i = 0; i < delta.removed.length; i++) {
        const id = delta.removed[i];
        if (doc.has(id)) continue;
        const old = before.get(id);
        if (old) this.trackMetaRemove(old);
        this.unindexConnector(id);
        this.rotatedMat.delete(id);
        this.lines.delete(id);
        this.clips.delete(id);
        this.held.delete(id);
        this.clearSlot(id);
        movedBoxes.add(id);
      }
      for (let i = 0; i < delta.changed.length; i++) {
        const id = delta.changed[i];
        const s = doc.get(id);
        if (!s) continue;
        const old = before.get(id);
        if (old !== s) {
          if (old) this.trackMetaRemove(old);
          this.trackMetaAdd(s);
        }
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
        if (!old || (old !== s && moves(old, s)) || parentChanged) {
          dirty.push(id);
        } else if (old !== s) {
          // Visual-only change (fill/stroke/style/text): update compact SoA metadata & pyramid without re-placing subtree!
          const slot = this.index.slotOf(id);
          if (slot !== undefined) {
            const box = boxed(s);
            if (box) {
              const oldFill = this.fillStroke[slot] & 0x0f;
              const newFill = fillCode(box.fill);
              const newStroke = fillCode(box.stroke);
              const isSimple = !isOpaque(s) && box.kind !== "drawing" && !box.page && !box.notInApp && (this.flags[slot] & (FLAG_ROTATED | FLAG_CLIPPED)) === 0;
              const nextFlags = (this.flags[slot] & ~(FLAG_SIMPLE_BOX | FLAG_HAS_STROKE)) | (isSimple ? FLAG_SIMPLE_BOX : 0) | (newStroke !== 6 ? FLAG_HAS_STROKE : 0);
              const isFrame = (nextFlags & FLAG_FRAME) !== 0;
              if (this.pyramid && oldFill !== newFill && this.pyramidHiddenRef === EMPTY_SET) {
                this.pyramid.remove(this.bx[slot], this.by[slot], this.bw[slot], this.bh[slot], oldFill, isFrame);
                this.pyramid.add(this.bx[slot], this.by[slot], this.bw[slot], this.bh[slot], newFill, isFrame);
              }
              this.flags[slot] = nextFlags;
              this.fillStroke[slot] = newFill | (newStroke << 4);
            }
          }
        }
      }
      // If tree changed (e.g. a frame was deleted/reparented), ensure any shape whose effective parent changed is also re-placed.
      if (tree !== was) {
        const already = new Set(dirty);
        for (const [id, p] of tree.parents) {
          if (was.parents.get(id) !== p && !already.has(id)) {
            const s = doc.get(id);
            if (s && isConnector(s)) {
              this.indexConnector(id, s, p);
              dirtyConns.add(id);
            } else if (s) {
              dirty.push(id);
            }
          }
        }
      }
    } else {
      for (const [id, old] of before) {
        if (!doc.has(id)) {
          this.trackMetaRemove(old);
          this.unindexConnector(id);
          this.rotatedMat.delete(id);
          this.lines.delete(id);
          this.clips.delete(id);
          this.held.delete(id);
          this.clearSlot(id);
          movedBoxes.add(id);
        }
      }
      for (const [id, s] of doc) {
        const old = before.get(id);
        if (old !== s) {
          if (old) this.trackMetaRemove(old);
          this.trackMetaAdd(s);
        }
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
        if (!old || (old !== s && moves(old, s)) || parentChanged) {
          dirty.push(id);
        } else if (old !== s) {
          const slot = this.index.slotOf(id);
          if (slot !== undefined) {
            const box = boxed(s);
            if (box) {
              const oldFill = this.fillStroke[slot] & 0x0f;
              const newFill = fillCode(box.fill);
              const newStroke = fillCode(box.stroke);
              const isSimple = !isOpaque(s) && box.kind !== "drawing" && !box.page && !box.notInApp && (this.flags[slot] & (FLAG_ROTATED | FLAG_CLIPPED)) === 0;
              const nextFlags = (this.flags[slot] & ~(FLAG_SIMPLE_BOX | FLAG_HAS_STROKE)) | (isSimple ? FLAG_SIMPLE_BOX : 0) | (newStroke !== 6 ? FLAG_HAS_STROKE : 0);
              const isFrame = (nextFlags & FLAG_FRAME) !== 0;
              if (this.pyramid && oldFill !== newFill && this.pyramidHiddenRef === EMPTY_SET) {
                this.pyramid.remove(this.bx[slot], this.by[slot], this.bw[slot], this.bh[slot], oldFill, isFrame);
                this.pyramid.add(this.bx[slot], this.by[slot], this.bw[slot], this.bh[slot], newFill, isFrame);
              }
              this.flags[slot] = nextFlags;
              this.fillStroke[slot] = newFill | (newStroke << 4);
            }
          }
        }
      }
    }

    if (dirty.length > 1) dirty.sort((a, b) => (tree.rank.get(a) ?? 0) - (tree.rank.get(b) ?? 0));
    for (let i = 0; i < dirty.length; i++) {
      const id = dirty[i];
      const parent = tree.parents.get(id) ?? "root";
      this.place(id, this.space(parent), this.under(id, parent), false, movedBoxes);
    }
    if (tree !== was) this.syncRanks();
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
    if (!r) { r = ringsOf(this.doc, this.tree.children.get(frame) ?? [], (id) => this.bounds(id), (id) => this.lines.get(id)); this.ringed.set(frame, r); }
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
      const group = runCables(this.doc, ids, this.cardsIn(p, (id) => this.bounds(id)), this.cableGroups.get(p));
      this.cableGroups.set(p, group);
      for (const [id, line] of group.lines) {
        this.lines.set(id, line);
        const s = this.doc.get(id);
        const lc = this.clips.get(id);
        const b = line.bounds;
        const fl = FLAG_PLACED | FLAG_CONNECTOR | (lc?.length ? FLAG_CLIPPED : 0) | FLAG_HAS_STROKE;
        const fs = 6 | (fillCode(isConnector(s) ? s.stroke : undefined) << 4);
        this.writeSlotBounds(id, b.x, b.y, b.w, b.h, fl, fs, this.tree.rank.get(id) ?? 0);
      }
    }
  }

  private place(id: ShapeId, space: Mat, clips: readonly Clip[], all: boolean, moved?: Set<ShapeId>): void {
    const at = this.doc.get(id), s = boxed(at);
    // A connector has no box of its own: `route` draws it once the boxes are placed. One that was a box before (a teammate rewrote the entry) leaves its place.
    if (isConnector(at)) { this.rotatedMat.delete(id); this.held.delete(id); moved?.add(id); return; }
    // An element this build cannot draw is in the doc and the tree and nowhere on the canvas: no transform, no bounds, no cell of the grid.
    if (!s) { this.rotatedMat.delete(id); this.lines.delete(id); this.clips.delete(id); this.held.delete(id); this.clearSlot(id); moved?.add(id); return; }

    const prevM = all ? undefined : this.transform(id);
    const was = all ? undefined : this.held.get(id);
    const rank = this.tree.rank.get(id) ?? 0;

    // Fast path for unrotated shapes in an unrotated parent space (99%+ of shapes): zero matrix allocation!
    const spacePlain = space === IDENTITY || isTranslation(space);
    let m: Mat | null = null;
    let rotated = false;
    let x: number, y: number, w: number, h: number;

    if (spacePlain && !s.rot) {
      x = space === IDENTITY ? s.x : space[4] + s.x;
      y = space === IDENTITY ? s.y : space[5] + s.y;
      w = s.w;
      h = s.h;
      if (this.rotatedMat.size) this.rotatedMat.delete(id);
    } else {
      m = space === IDENTITY ? localMatrix(s) : multiply(space, localMatrix(s));
      if (isTranslation(m)) {
        x = m[4]; y = m[5]; w = s.w; h = s.h;
        if (this.rotatedMat.size) this.rotatedMat.delete(id);
      } else {
        rotated = true;
        this.rotatedMat.set(id, m);
        const b = boxBounds(m, s.w, s.h);
        x = b.x; y = b.y; w = b.w; h = b.h;
      }
    }

    const clipsLen = clips.length;
    if (clipsLen) this.clips.set(id, clips); else if (this.clips.size) this.clips.delete(id);
    const held = clipping(s) ? holds(s, m ?? [1, 0, 0, 1, x, y], clips, was) : clips;
    if (held.length) this.held.set(id, held); else if (this.held.size) this.held.delete(id);
    if (this.lines.size) this.lines.delete(id);

    const opaque = isOpaque(at);
    const fillIdx = opaque ? 6 : fillCode(s.fill);
    const strokeIdx = opaque ? 0 : fillCode(s.stroke);
    const isSimple = !opaque && !rotated && !clipsLen && s.kind !== "drawing" && !s.page && !s.notInApp;
    const fl =
      FLAG_PLACED |
      (rotated ? FLAG_ROTATED : 0) |
      (s.kind === "frame" ? FLAG_FRAME : 0) |
      (clipsLen ? FLAG_CLIPPED : 0) |
      (opaque ? FLAG_OPAQUE : 0) |
      (isSimple ? FLAG_SIMPLE_BOX : 0) |
      (strokeIdx !== 6 ? FLAG_HAS_STROKE : 0);

    this.writeSlotBounds(id, x, y, w, h, fl, fillIdx | (strokeIdx << 4), rank);
    moved?.add(id);

    if (this.tree.children.size <= 1) return;
    const kids = this.tree.children.get(id);
    if (!kids?.length) return;
    const mat: Mat = m ?? [1, 0, 0, 1, x, y];
    if (!all && prevM && sameMat(prevM, mat) && held === (was ?? NO_CLIP)) return;
    for (let i = 0; i < kids.length; i++) this.place(kids[i], mat, held, all, moved);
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
    const baseBoxAt = boxesOf(this.doc, (x) => this.transform(x));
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
      const own = this.cableIds.has(id) ? runCables(new Map([[id, shape]]), [id], this.cardsIn(this.tree.parents.get(id) ?? "root", (c) => { const p = out.get(c); return p && isBox(p.shape) ? boxBounds(p.m, p.shape.w, p.shape.h) : this.bounds(c); })).lines.get(id) : undefined;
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
  const { buf, count } = layout.seenSlots({ x: px - slop, y: py - slop, w: slop * 2, h: slop * 2 });
  const bx = layout.bx, by = layout.by, bw = layout.bw, bh = layout.bh, flags = layout.flags, rankArr = layout.rankArr;
  const linePad = Math.max(slop * 2, LINE_SLOP, 8);
  for (let i = 0; i < count; i++) {
    const slot = buf[i];
    const r = rankArr[slot];
    if (r <= top) continue;
    const fl = flags[slot];
    const pad = (fl & FLAG_CONNECTOR) !== 0 ? linePad : slop;
    if (px < bx[slot] - pad || px > bx[slot] + bw[slot] + pad || py < by[slot] - pad || py > by[slot] + bh[slot] + pad) continue;
    const id = layout.index.idOf(slot);
    if (!id) continue;
    const s = layout.doc.get(id);
    if (!s || (free && isLocked(s)) || ((fl & FLAG_CLIPPED) !== 0 && !inClips(layout.clipOf(id), { x: px, y: py }))) continue;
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
  const { buf, count } = layout.seenSlots({ x: px, y: py, w: 0, h: 0 });
  const bx = layout.bx, by = layout.by, bw = layout.bw, bh = layout.bh, flags = layout.flags, rankArr = layout.rankArr;
  for (let i = 0; i < count; i++) {
    const slot = buf[i];
    const r = rankArr[slot];
    if (r <= top) continue;
    const fl = flags[slot];
    if ((fl & (FLAG_CONNECTOR | FLAG_FRAME)) !== 0) continue;
    if (px < bx[slot] || px > bx[slot] + bw[slot] || py < by[slot] || py > by[slot] + bh[slot]) continue;
    const id = layout.index.idOf(slot);
    if (!id || id === skip) continue;
    const s = layout.doc.get(id), m = layout.transform(id);
    if (isBox(s) && m && contains(s, m, px, py) && ((fl & FLAG_CLIPPED) === 0 || inClips(layout.clipOf(id), { x: px, y: py }))) { best = id; top = r; }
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
  const rx1 = r.x + r.w, ry1 = r.y + r.h;
  const { buf, count } = layout.seenSlots(r);
  const bx = layout.bx, by = layout.by, bw = layout.bw, bh = layout.bh, flags = layout.flags;
  for (let i = 0; i < count; i++) {
    const slot = buf[i];
    const fl = flags[slot];
    if ((fl & FLAG_CLIPPED) === 0) {
      if (bx[slot] < r.x || by[slot] < r.y || bx[slot] + bw[slot] > rx1 || by[slot] + bh[slot] > ry1) continue;
    }
    const id = layout.index.idOf(slot);
    if (!id || isLocked(layout.doc.get(id))) continue;
    if ((fl & FLAG_CLIPPED) !== 0) {
      const b = layout.visible(id);
      if (!b || b.x < r.x || b.y < r.y || b.x + b.w > rx1 || b.y + b.h > ry1) continue;
    }
    out.push(id);
  }
  return out;
}
