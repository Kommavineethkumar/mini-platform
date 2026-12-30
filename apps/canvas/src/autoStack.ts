// Stacks: a frame that arranges what it holds in a row, a column or a grid and keeps its own spacing. What a stack is stands on the
// frame (`BoxShape.stack`); where its items go is worked out from their order and sizes, and written as plain places in the same change
// that made it necessary, so one undo takes back both. A build that does not know stacks sees an ordinary frame with its items in place.
// Nothing to do with front and back, which is stacking.ts. Pure.
import { between } from "./fractional";
import { frameAroundOps, unframeOps } from "./framing";
import { isHidden } from "./layerFlags";
import { leaveCopyOps } from "./leaveCopy";
import {
  buildTree, isBox, isPlaceholderBox, moveOps, topLevel, transact,
  type BoxShape, type Doc, type DocOp, type ParentId, type Rect, type Shape, type ShapeId, type Tree,
} from "./model";
import { pieceOf } from "./parts";
import type { Layout } from "./spatial";
import { apply, boxBounds, invert, localMatrix, placementOf, type Box, type Pt } from "./transform";

export type StackDir = "row" | "column" | "grid";
export type StackAlign = "start" | "center" | "end";
export const STACK_DIRS: readonly StackDir[] = ["row", "column", "grid"];
export const STACK_ALIGNS: readonly StackAlign[] = ["start", "center", "end"];
/** What a stack keeps: which way it runs, the space between items and round them, and how items line up across it. */
export interface Stack {
  v: 1;
  dir: StackDir;
  gap: number;
  pad: number;
  align: StackAlign;
  /** On a row: it keeps the frame's width and goes on in a new line, rather than growing wider. */
  wrap?: boolean;
  /** On a grid: how many columns. */
  cols?: number;
}

export const GAP_MAX = 400;
export const PAD_MAX = 400;
export const COLS_MAX = 24;
export const DEFAULT_GAP = 16;
export const DEFAULT_PAD = 24;
/** The most items one stack arranges as they are dragged about: past it a drop still lands, without the others making room first. */
const PREVIEW_MOST = 400;

const whole = (v: unknown, least: number, most: number, otherwise: number): number =>
  typeof v === "number" && Number.isFinite(v) ? Math.min(most, Math.max(least, Math.round(v))) : otherwise;

/** The stack a frame is, or undefined for any other shape. Read leniently: a number out of range is brought in, and only a way to run that is not known makes it a plain frame. In a copy of a part the original says where things stand (parts.ts), so nothing is arranged there. */
export function stackOf(s: Shape | undefined): Stack | undefined {
  if (!isBox(s) || s.kind !== "frame" || s.timeline !== undefined || pieceOf(s)?.b) return undefined;
  const k = s.stack as Partial<Stack> | undefined;
  if (!k || typeof k !== "object" || Array.isArray(k) || !STACK_DIRS.includes(k.dir as StackDir)) return undefined;
  const dir = k.dir as StackDir;
  return {
    v: 1, dir, gap: whole(k.gap, 0, GAP_MAX, DEFAULT_GAP), pad: whole(k.pad, 0, PAD_MAX, DEFAULT_PAD),
    align: STACK_ALIGNS.includes(k.align as StackAlign) ? k.align as StackAlign : "start",
    ...(dir === "row" && k.wrap === true ? { wrap: true } : {}),
    ...(dir === "grid" ? { cols: whole(k.cols, 1, COLS_MAX, 3) } : {}),
  };
}

export const isStack = (s: Shape | undefined): boolean => stackOf(s) !== undefined;

// ------------------------------------------------------------------ arranging

export interface Size { w: number; h: number }
export interface Arranged extends Size {
  /** The top left corner of each item, in the frame's own space. */
  at: Pt[];
  /** Which line each item stands on, from 0. */
  line: number[];
}

/** Where items of these sizes go, and the size the frame takes. `width` is the frame's own, which only a row that wraps keeps. */
export function arrange(k: Stack, items: readonly Size[], width: number): Arranged {
  const { gap, pad, align } = k, share = align === "start" ? 0 : align === "end" ? 1 : 0.5;
  const at: Pt[] = [], line: number[] = [];
  if (k.dir === "column") {
    const wide = Math.max(0, ...items.map((i) => i.w));
    let y = pad;
    items.forEach((i, n) => { at.push({ x: Math.round(pad + (wide - i.w) * share), y: Math.round(y) }); line.push(n); y += i.h + gap; });
    return { at, line, w: Math.ceil(wide + pad * 2), h: Math.ceil(y - (items.length ? gap : 0) + pad) };
  }
  if (k.dir === "grid") {
    const cols = Math.max(1, Math.min(k.cols ?? 3, items.length || 1)), widths = new Array<number>(cols).fill(0), heights: number[] = [];
    items.forEach((i, n) => { const c = n % cols, r = Math.floor(n / cols); widths[c] = Math.max(widths[c] ?? 0, i.w); heights[r] = Math.max(heights[r] ?? 0, i.h); });
    const xs: number[] = [], ys: number[] = [];
    let x = pad, y = pad;
    for (const w of widths) { xs.push(x); x += w + gap; }
    for (const h of heights) { ys.push(y); y += h + gap; }
    items.forEach((i, n) => {
      const c = n % cols, r = Math.floor(n / cols);
      at.push({ x: Math.round((xs[c] ?? pad) + ((widths[c] ?? i.w) - i.w) * share), y: Math.round((ys[r] ?? pad) + ((heights[r] ?? i.h) - i.h) * share) });
      line.push(r);
    });
    return { at, line, w: Math.ceil(x - gap + pad), h: Math.ceil(y - (heights.length ? gap : 0) + pad) };
  }
  const lines: { from: number; to: number; h: number; w: number }[] = [], room = k.wrap ? Math.max(0, width - pad * 2) : Infinity;
  items.forEach((i, n) => {
    const cur = lines[lines.length - 1];
    // Half a unit of grace: a frame that was rounded to hold a line still holds it.
    if (cur && cur.w + gap + i.w <= room + 0.5) { cur.to = n + 1; cur.w += gap + i.w; cur.h = Math.max(cur.h, i.h); }
    else lines.push({ from: n, to: n + 1, h: i.h, w: i.w });
  });
  let y = pad, wide = 0;
  lines.forEach((l, r) => {
    let x = pad;
    for (let n = l.from; n < l.to; n++) {
      const i = items[n];
      if (!i) continue;
      at.push({ x: Math.round(x), y: Math.round(y + (l.h - i.h) * share) });
      line.push(r);
      x += i.w + gap;
    }
    wide = Math.max(wide, l.w);
    y += l.h + gap;
  });
  // A row that wraps keeps its width, unless one item alone is wider than that.
  return { at, line, w: Math.ceil(k.wrap ? Math.max(width, wide + pad * 2) : wide + pad * 2), h: Math.ceil(y - (lines.length ? gap : 0) + pad) };
}

/** What stands in a stack in its order: shapes with a box that can be seen. A line follows what it joins, and a hidden shape leaves no hole. */
export const itemsOf = (doc: Doc, tree: Pick<Tree, "children">, id: ParentId): ShapeId[] =>
  (tree.children.get(id) ?? []).filter((c) => { const s = doc.get(c); return (isBox(s) || isPlaceholderBox(s)) && !isHidden(s); });

/** The upright box round a shape in its frame's space, turned as it is. */
function boxIn(s: Shape): Rect {
  const b = { ...(s as unknown as Box), rot: (s as Partial<BoxShape>).rot ?? 0 };
  return boxBounds(localMatrix(b), b.w, b.h);
}

/** A stack as it stands: its items, their sizes, and where each belongs. */
export function stackNow(doc: Doc, tree: Pick<Tree, "children">, id: ShapeId): { stack: Stack; items: ShapeId[]; sizes: Rect[]; to: Arranged } | null {
  const s = doc.get(id), stack = stackOf(s);
  if (!stack || !isBox(s)) return null;
  const items = itemsOf(doc, tree, id), sizes = items.map((i) => boxIn(doc.get(i) as Shape));
  return { stack, items, sizes, to: arrange(stack, sizes, s.w) };
}

/** Where one stack's items and its own edges have to go; none for an empty one, which keeps the size it has. */
function settleOne(doc: Doc, tree: Tree, id: ShapeId): Map<ShapeId, Partial<BoxShape>> {
  const out = new Map<ShapeId, Partial<BoxShape>>(), now = stackNow(doc, tree, id), frame = doc.get(id);
  if (!now?.items.length || !isBox(frame)) return out;
  now.items.forEach((item, n) => {
    const s = doc.get(item) as unknown as Box, b = now.sizes[n], p = now.to.at[n];
    if (!b || !p) return;
    const x = Math.round(s.x + p.x - b.x), y = Math.round(s.y + p.y - b.y);
    if (x !== s.x || y !== s.y) out.set(item, { x, y });
  });
  const { w, h } = now.to;
  if (w !== frame.w || h !== frame.h) {
    // It grows from its top left corner, also when it is turned.
    const at = frame.rot ? placementOf(localMatrix(frame), w, h) : frame;
    out.set(id, { w, h, ...(frame.rot ? { x: Math.round(at.x), y: Math.round(at.y) } : {}) });
  }
  return out;
}

const depthOf = (tree: Tree, id: ShapeId): number => { let n = 0; for (let p = tree.parents.get(id); p && p !== "root"; p = tree.parents.get(p)) n++; return n; };

/** A frame pulled to another size by hand: a row then wraps at that width, and a grid takes as many columns as fit. A column goes back to what it holds. */
function pulled(doc: Doc, tree: Tree, id: ShapeId, was: BoxShape, w: number): Partial<BoxShape> | null {
  const now = stackNow(doc, tree, id);
  if (!now?.items.length || w === was.w) return null;
  if (now.stack.dir === "row") return now.stack.wrap ? null : { stack: { ...now.stack, wrap: true } };
  if (now.stack.dir !== "grid") return null;
  const cell = Math.max(1, ...now.sizes.map((s) => s.w)), { gap, pad } = now.stack;
  const cols = Math.min(now.items.length, COLS_MAX, Math.max(1, Math.round((w - pad * 2 + gap) / (cell + gap))));
  return cols === now.stack.cols ? null : { stack: { ...now.stack, cols } };
}

/**
 * `ops` with what they make necessary in the stacks they touch: items make room or close up, a stack grows or shrinks to hold them, and so
 * does a stack round it. The same list when no stack is touched. `moved` are the shapes that go along and were not in `ops`.
 */
export function settleStacks(doc: Doc, ops: DocOp[]): { ops: DocOp[]; moved: ShapeId[] } {
  const none = { ops, moved: [] };
  if (!ops.some((op) => touches(doc, op))) return none;
  let next = transact(doc, ops).doc;
  const tree = buildTree(next), todo = new Set<ShapeId>(), patches = new Map<ShapeId, Partial<BoxShape>>();
  const lay = (id: ShapeId, patch: Partial<BoxShape>) => {
    patches.set(id, { ...patches.get(id), ...patch });
    const m = new Map(next); m.set(id, { ...next.get(id), ...patch } as Shape); next = m;
  };
  const add = (id: ParentId | undefined) => { if (id && id !== "root" && isStack(next.get(id))) todo.add(id); };
  for (const op of ops) {
    const was = doc.get(op.id), now = next.get(op.id);
    add(was?.parent.id); add(now ? tree.parents.get(op.id) : undefined); add(op.id);
    if (op.op === "update" && isBox(was) && !("stack" in op.patch) && typeof (op.patch as Partial<BoxShape>).w === "number") {
      const turned = pulled(next, tree, op.id, was, (op.patch as Partial<BoxShape>).w as number);
      if (turned) lay(op.id, turned);
    }
  }
  if (!todo.size) return none;
  // From the inside out: what a stack comes to is the size its own stack arranges.
  const depth = new Map<ShapeId, number>([...todo].map((id) => [id, depthOf(tree, id)]));
  while (todo.size) {
    const id = [...todo].reduce((a, b) => ((depth.get(b) ?? 0) > (depth.get(a) ?? 0) ? b : a));
    todo.delete(id);
    const set = settleOne(next, tree, id);
    if (set.size) { const m = new Map(next); for (const [k, p] of set) { patches.set(k, { ...patches.get(k), ...p }); m.set(k, { ...m.get(k), ...p } as Shape); } next = m; }
    if (set.has(id)) { const p = tree.parents.get(id); if (p && p !== "root" && isStack(next.get(p))) { todo.add(p); depth.set(p, depthOf(tree, p)); } }
  }
  const asked = new Set(ops.map((op) => op.id)), out: DocOp[] = [];
  for (const op of ops) {
    const p = patches.get(op.id);
    if (!p || op.op === "delete") { out.push(op); continue; }
    if (op.op === "create") out.push({ ...op, shape: { ...op.shape, ...p } as Shape });
    // What comes to the same as before is not written: an item let go in its own place changes nothing.
    else { const patch = lessSame(doc.get(op.id), heldEdge(doc.get(op.id), { ...op.patch, ...p } as Partial<BoxShape>) as Partial<Shape>); if (Object.keys(patch).length) out.push({ ...op, patch }); }
  }
  const moved: ShapeId[] = [];
  for (const [id, p] of patches) {
    if (asked.has(id)) continue;
    const patch = lessSame(doc.get(id), p as Partial<Shape>);
    if (Object.keys(patch).length) { out.push({ op: "update", id, patch }); moved.push(id); }
  }
  return { ops: out, moved };
}

/** What puts these stacks right as the board is now: nothing for one whose items and edges stand where they belong. */
export function mendOps(doc: Doc, ids: readonly ShapeId[]): DocOp[] {
  const asked = ids.filter((id) => isStack(doc.get(id))).map((id): DocOp => ({ op: "update", id, patch: {} }));
  return asked.length ? settleStacks(doc, asked).ops.filter((op) => op.op === "update" && Object.keys(op.patch).length > 0) : [];
}

/** A frame pulled by its left or top side that comes back to the size it had stays where it was. */
function heldEdge(was: Shape | undefined, patch: Partial<BoxShape>): Partial<BoxShape> {
  if (!isBox(was) || !isStack(was) || was.rot) return patch;
  const out = { ...patch };
  if (out.w !== undefined && out.w === was.w) delete out.x;
  if (out.h !== undefined && out.h === was.h) delete out.y;
  return out;
}

function touches(doc: Doc, op: DocOp): boolean {
  if (op.op === "create") return isStack(op.shape) || (op.shape.parent.id !== "root" && isStack(doc.get(op.shape.parent.id)));
  const was = doc.get(op.id);
  if (!was) return false;
  if (isStack(was) || (was.parent.id !== "root" && isStack(doc.get(was.parent.id)))) return true;
  if (op.op !== "update") return false;
  const to = op.patch.parent?.id;
  return "stack" in op.patch || (to !== undefined && to !== "root" && isStack(doc.get(to)));
}

function lessSame(was: Shape | undefined, patch: Partial<Shape>): Partial<Shape> {
  if (!was) return patch;
  const now = was as unknown as Record<string, unknown>, out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(patch)) if (v !== now[k] || !(k in now)) out[k] = v;
  return out as Partial<Shape>;
}

// ------------------------------------------------------------------ order

/** The writes that put a stack's items in this order. Only what has to move is written; places that no longer sort are given out afresh. */
export function orderPos(doc: Doc, order: readonly ShapeId[], moving: ReadonlySet<ShapeId>): Map<ShapeId, string> {
  const out = new Map<ShapeId, string>(), pos = (id: ShapeId | undefined) => (id === undefined ? null : out.get(id) ?? doc.get(id)?.parent.pos ?? null);
  for (let n = 0; n < order.length; n++) {
    const id = order[n];
    if (id === undefined || !moving.has(id)) continue;
    const low = pos(order[n - 1]);
    let m = n + 1;
    while (m < order.length && moving.has(order[m] as ShapeId)) m++;
    const high = pos(order[m]);
    if (low !== null && high !== null && low >= high) {
      // Two people put something in the same place at once: the whole stack gets new places, in this order.
      let last: string | null = null;
      out.clear();
      for (const each of order) { last = between(last, null); out.set(each, last); }
      return out;
    }
    out.set(id, between(low, high));
  }
  return out;
}

export interface StackDrop {
  into: ShapeId;
  /** The items let go there, in the order they stand. */
  items: ShapeId[];
  /** The whole order the stack takes. */
  order: ShapeId[];
  /** The place of the first of them, from 0. */
  index: number;
}

/** The place nearest to `p` for `extra` among `rest`: each place is tried as if they were let go there. */
export function nearestPlace(k: Stack, rest: readonly Size[], extra: readonly Size[], width: number, p: Pt): number {
  const first = extra[0];
  if (!first) return rest.length;
  let best = rest.length, near = Infinity;
  for (let n = 0; n <= rest.length; n++) {
    const at = arrange(k, [...rest.slice(0, n), ...extra, ...rest.slice(n)], width).at[n];
    if (!at) continue;
    const d = Math.hypot(at.x + first.w / 2 - p.x, at.y + first.h / 2 - p.y);
    if (d < near - 0.01) { near = d; best = n; }
  }
  return best;
}

/**
 * A move that ends over a stack takes its place in it: `ops` are what `moveOps` writes for the drop, and come back with the order the
 * items take there. `drops` says where, for the marker and the words. Lines and locked shapes are left as they are.
 */
export function stackDrop(layout: Layout, ids: readonly ShapeId[], ops: DocOp[], dx: number, dy: number): { ops: DocOp[]; drops: StackDrop[] } {
  const { doc, tree } = layout, top = topLevel(tree, ids.filter((id) => isBox(doc.get(id)) || isPlaceholderBox(doc.get(id))));
  const by = new Map(ops.flatMap((op) => (op.op === "update" ? [[op.id, op] as const] : []))), into = new Map<ShapeId, ShapeId[]>();
  for (const id of top) {
    const to = by.get(id)?.patch.parent?.id ?? tree.parents.get(id);
    if (!to || to === "root" || !isStack(doc.get(to))) continue;
    const list = into.get(to);
    if (list) list.push(id); else into.set(to, [id]);
  }
  if (!into.size) return { ops, drops: [] };
  const moving = new Set(top), out = [...ops], drops: StackDrop[] = [];
  for (const [id, list] of into) {
    const now = stackNow(doc, tree, id), frame = doc.get(id);
    if (!now || !isBox(frame)) continue;
    const back = layout.space(id), rest = now.items.filter((x) => !moving.has(x)), sizeOf = (x: ShapeId): Rect => boxIn({ ...doc.get(x), ...by.get(x)?.patch } as Shape);
    // As they stood: along the stack they came from, else as they are drawn.
    const items = list.sort((a, b) => (tree.rank.get(a) ?? 0) - (tree.rank.get(b) ?? 0)), [lead] = items;
    if (!lead) continue;
    const b = layout.bounds(lead);
    if (!b) continue;
    const p = apply(invert(back), { x: b.x + b.w / 2 + dx, y: b.y + b.h / 2 + dy });
    const index = nearestPlace(now.stack, rest.map(sizeOf), items.map(sizeOf), frame.w, p), order = [...rest.slice(0, index), ...items, ...rest.slice(index)];
    drops.push({ into: id, items, order, index });
    const same = order.length === now.items.length && order.every((x, n) => x === now.items[n]);
    if (same) continue;
    for (const [x, pos] of orderPos(doc, order, new Set(items))) {
      const patch = { parent: { id, pos } } as Partial<Shape>, n = out.findIndex((op) => op.id === x);
      const had = n < 0 ? undefined : out[n];
      if (had?.op === "update") out[n] = { ...had, patch: { ...had.patch, ...patch } as Partial<Shape> }; else out.push({ op: "update", id: x, patch });
    }
  }
  return { ops: out, drops };
}

/** A new shape made over a stack takes its place there, not the end. The ops of anything else come back as they are. */
export function placeNew(layout: Layout, ops: DocOp[]): DocOp[] {
  const { doc, tree } = layout;
  return ops.map((op) => {
    if (op.op !== "create" || op.shape.parent.id === "root" || !(isBox(op.shape) || isPlaceholderBox(op.shape))) return op;
    const id = op.shape.parent.id, now = stackNow(doc, tree, id), frame = doc.get(id);
    if (!now?.items.length || !isBox(frame)) return op;
    const b = boxIn(op.shape), n = nearestPlace(now.stack, now.sizes, [b], frame.w, { x: b.x + b.w / 2, y: b.y + b.h / 2 });
    const low = n ? doc.get(now.items[n - 1] as ShapeId)?.parent.pos ?? null : null, high = n < now.items.length ? doc.get(now.items[n] as ShapeId)?.parent.pos ?? null : null;
    if (low !== null && high !== null && low >= high) return op;
    return { ...op, shape: { ...op.shape, parent: { id, pos: between(low, high) } } as Shape };
  });
}

/** Copies made of items in a stack go right after what they were copied from, not to its end. */
export function placeCopies(layout: Layout, ids: readonly ShapeId[], ops: DocOp[]): DocOp[] {
  const { doc, tree } = layout, last = new Map<ShapeId, string | null>();
  return ops.map((op) => {
    if (op.op !== "create" || op.shape.parent.id === "root" || !isStack(doc.get(op.shape.parent.id))) return op;
    const id = op.shape.parent.id, items = tree.children.get(id) ?? [], at = items.reduce((n, x, i) => (ids.includes(x) ? i : n), -1);
    if (at < 0) return op;
    const low = last.get(id) ?? doc.get(items[at] as ShapeId)?.parent.pos ?? null, next = items[at + 1], high = next === undefined ? null : doc.get(next)?.parent.pos ?? null;
    if (low !== null && high !== null && low >= high) return op;
    const pos = between(low, high);
    last.set(id, pos);
    return { ...op, shape: { ...op.shape, parent: { id, pos } } as Shape };
  });
}

/** What a drag would leave if it ended here: where everything but the shapes in hand would stand, and the empty places waiting for those. Null when no stack would change. */
export interface StackPreview { changes: Map<ShapeId, Shape>; slots: { into: ShapeId; box: Box }[]; drops: StackDrop[] }
export function stackPreview(layout: Layout, ids: readonly ShapeId[], dx: number, dy: number, copy = false): StackPreview | null {
  const { doc, tree } = layout, top = topLevel(tree, ids.filter((id) => doc.has(id)));
  if (!anyStack(doc) || top.length > PREVIEW_MOST) return null;
  if (copy) return copyPreview(layout, top, dx, dy);
  const moved = moveOps(layout, top, dx, dy, true), { ops, drops } = stackDrop(layout, top, moved, dx, dy);
  const settled = settleStacks(doc, ops);
  if (settled.ops === ops && !drops.length) return null;
  const next = transact(doc, settled.ops).doc, mine = new Set(top), changes = new Map<ShapeId, Shape>();
  for (const op of settled.ops) { const s = next.get(op.id); if (!mine.has(op.id) && s) changes.set(op.id, s); }
  const slots = drops.flatMap((d) => d.items.flatMap((id) => { const s = next.get(id); return s ? [{ into: d.into, box: { ...boxIn(s), rot: 0 } }] : []; }));
  return { changes, slots, drops };
}

/** The same for a copy in hand (Alt held): what it is a copy of stays where it is, and room is made for the new one. */
function copyPreview(layout: Layout, ids: ShapeId[], dx: number, dy: number): StackPreview | null {
  const { doc } = layout;
  let n = 0;
  const made = leaveCopyOps(layout, ids, () => `copy:${++n}` as ShapeId, dx, dy), ops = placeNew(layout, made.ops), settled = settleStacks(doc, ops);
  if (settled.ops === ops) return null;
  const next = transact(doc, settled.ops).doc, changes = new Map<ShapeId, Shape>();
  for (const id of settled.moved) { const s = next.get(id); if (s) changes.set(id, s); }
  const slots = made.ids.flatMap((id) => { const s = next.get(id), into = s?.parent.id; return s && into && into !== "root" && isStack(next.get(into)) ? [{ into, box: { ...boxIn(s), rot: 0 } }] : []; });
  return { changes, slots, drops: [] };
}

const stacked = new WeakMap<Doc, boolean>();
/** Whether a board has a stack at all: asked at every paint of a drag, so the answer is kept with the board as it is. */
export function anyStack(doc: Doc): boolean {
  let is = stacked.get(doc);
  if (is === undefined) {
    is = false;
    for (const s of doc.values()) if (s.kind === "frame" && (s as BoxShape).stack !== undefined) { is = true; break; }
    stacked.set(doc, is);
  }
  return is;
}

// ------------------------------------------------------------------ making one, and taking it apart

/** Shapes in the order they are read along `dir`: along a row or down a column, and line by line for a grid. */
export function readOrder(boxes: readonly { id: ShapeId; b: Rect }[], dir: StackDir): ShapeId[] {
  const mid = (r: Rect) => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 });
  if (dir !== "grid") return [...boxes].sort((p, q) => { const a = mid(p.b), b = mid(q.b); return dir === "row" ? a.x - b.x || a.y - b.y : a.y - b.y || a.x - b.x; }).map((x) => x.id);
  return linesOf(boxes).flatMap((l) => l.map((x) => x.id));
}

/** The lines that shapes stand in: one starts a new line when its middle is under everything before it on this one. */
function linesOf(boxes: readonly { id: ShapeId; b: Rect }[]): { id: ShapeId; b: Rect }[][] {
  const lines: { id: ShapeId; b: Rect }[][] = [];
  let foot = -Infinity;
  for (const x of [...boxes].sort((p, q) => p.b.y - q.b.y || p.b.x - q.b.x)) {
    const line = lines[lines.length - 1];
    if (!line || x.b.y + x.b.h / 2 > foot) { lines.push([x]); foot = x.b.y + x.b.h; } else line.push(x);
  }
  for (const l of lines) l.sort((p, q) => p.b.x - q.b.x);
  return lines;
}

/** The stack that fits shapes as they stand now: the way they already run, and about the space they already have. */
export function guessStack(boxes: readonly { id: ShapeId; b: Rect }[], dir?: StackDir): Stack {
  const lines = linesOf(boxes), most = Math.max(1, ...lines.map((l) => l.length));
  const way: StackDir = dir ?? (lines.length === 1 ? "row" : most === 1 ? "column" : "grid"), spaces: number[] = [];
  const list = readOrder(boxes, way).map((id) => boxes.find((x) => x.id === id)?.b).filter((b): b is Rect => !!b);
  if (way === "grid") for (const l of lines) l.forEach((x, n) => { const p = l[n - 1]; if (p) spaces.push(x.b.x - p.b.x - p.b.w); });
  else list.forEach((b, n) => { const p = list[n - 1]; if (p) spaces.push(way === "row" ? b.x - p.x - p.w : b.y - p.y - p.h); });
  spaces.sort((a, b) => a - b);
  const mid = spaces[Math.floor((spaces.length - 1) / 2)], gap = mid === undefined || mid < 0 || mid > 160 ? DEFAULT_GAP : Math.round(mid);
  return { v: 1, dir: way, gap, pad: DEFAULT_PAD, align: "start", ...(way === "grid" ? { cols: Math.min(COLS_MAX, dir && lines.length === 1 || most === 1 ? Math.ceil(Math.sqrt(boxes.length)) : most) } : {}) };
}

/** What can be made a stack: one frame that is not a timeline, or shapes that a frame can go round. */
export function canStack(layout: Layout, ids: readonly ShapeId[]): boolean {
  const [one, more] = ids, s = one === undefined ? undefined : layout.doc.get(one);
  if (one !== undefined && more === undefined && isBox(s) && s.kind === "frame") return s.timeline === undefined && !pieceOf(s)?.b && !stackOf(s);
  return ids.filter((id) => isBox(layout.doc.get(id))).length > 1;
}

/**
 * The selection made a stack: one frame arranges what it holds, and anything else gets a new frame `id` round it. `dir` left out goes by
 * how the shapes stand. Null when there is nothing to arrange.
 */
export function makeStack(layout: Layout, ids: readonly ShapeId[], id: ShapeId, dir?: StackDir): { ops: DocOp[]; id: ShapeId; stack: Stack } | null {
  const { doc, tree } = layout;
  if (!canStack(layout, ids)) return null;
  const [one, more] = ids, own = one !== undefined && more === undefined ? one : null;
  const base: DocOp[] | null = own ? [] : frameAroundOps(layout, ids, id);
  if (!base) return null;
  const items = own ? itemsOf(doc, tree, own) : topLevel(tree, ids.filter((x) => isBox(doc.get(x)) && !isHidden(doc.get(x))));
  const boxes = items.flatMap((x) => { const b = own ? boxIn(doc.get(x) as Shape) : layout.bounds(x); return b ? [{ id: x, b }] : []; });
  const stack = guessStack(boxes, dir), into = own ?? id;
  let last: string | null = null;
  const pos = new Map<ShapeId, string>(readOrder(boxes, stack.dir).map((x) => { last = between(last, null); return [x, last]; }));
  // The lines go in front of what they join, as they did.
  const placed = (x: ShapeId): string | undefined => { const p = pos.get(x); if (p !== undefined) return p; if (own) return undefined; last = between(last, null); return last; };
  if (own) return { id: own, stack, ops: [{ op: "update", id: own, patch: { stack } as Partial<Shape> }, ...boxes.map((x): DocOp => ({ op: "update", id: x.id, patch: { parent: { id: into, pos: pos.get(x.id) as string } } }))] };
  return { id, stack, ops: base.map((op): DocOp => {
    if (op.op === "create") return { ...op, shape: { ...op.shape, stack } as Shape };
    if (op.op !== "update" || !op.patch.parent) return op;
    return { ...op, patch: { ...op.patch, parent: { id: into, pos: placed(op.id) ?? op.patch.parent.pos } } as Partial<Shape> };
  }) };
}

/** A stack turned back into loose items: its frame goes and each item stays where it is. */
export const looseOps = (layout: Layout, id: ShapeId) => (isStack(layout.doc.get(id)) ? unframeOps(layout, id) : { ops: [], kept: [] });
/** A stack that stops arranging and stays as a plain frame. */
export const plainOps = (doc: Doc, ids: readonly ShapeId[]): DocOp[] => ids.filter((id) => isStack(doc.get(id))).map((id) => ({ op: "update", id, patch: { stack: undefined } as Partial<Shape> }));

/** A change to what the stacks among `ids` keep, one write for each it changes. A row made a column loses its wrap; anything made a grid gets columns. */
export function stackOps(doc: Doc, tree: Pick<Tree, "children">, ids: readonly ShapeId[], change: Partial<Omit<Stack, "v">>): DocOp[] {
  return ids.flatMap((id): DocOp[] => {
    const was = stackOf(doc.get(id));
    if (!was) return [];
    const now: Stack = { ...was, ...change };
    if (now.dir === "grid" && now.cols === undefined) now.cols = Math.max(1, Math.min(COLS_MAX, Math.ceil(Math.sqrt(itemsOf(doc, tree, id).length))));
    const next = stackOf({ ...(doc.get(id) as BoxShape), stack: now } as Shape);
    return next && JSON.stringify(next) !== JSON.stringify(was) ? [{ op: "update", id, patch: { stack: next } as Partial<Shape> }] : [];
  });
}

/** What the stacks in a selection share, for the controls: a field that differs is left out. Undefined with no stack, or with anything that is not one. */
export function sharedStack(doc: Doc, ids: readonly ShapeId[]): { ids: ShapeId[]; now: Partial<Stack> } | undefined {
  const all = ids.map((id) => stackOf(doc.get(id))), [first] = all;
  if (!first || all.some((s) => !s)) return undefined;
  const now: Partial<Stack> = {};
  for (const k of ["dir", "gap", "pad", "align", "wrap", "cols"] as const) if (all.every((s) => s?.[k] === first[k])) Object.assign(now, { [k]: first[k] });
  return { ids: [...ids], now };
}

// ------------------------------------------------------------------ keyboard

/** An arrow key on items of one stack takes them a place along it (or a line up or down). Null when the selection is not all in one stack. */
export function stepInStack(layout: Layout, ids: readonly ShapeId[], dx: number, dy: number): { ops: DocOp[]; place: number; of: number } | null {
  const { doc, tree } = layout, top = topLevel(tree, ids.filter((id) => doc.has(id))), [lead] = top, into = lead === undefined ? undefined : tree.parents.get(lead);
  if (!into || into === "root" || top.some((id) => tree.parents.get(id) !== into)) return null;
  const now = stackNow(doc, tree, into), frame = doc.get(into);
  if (!now || !isBox(frame)) return null;
  const mine = new Set(top), items = now.items.filter((id) => mine.has(id)), rest = now.items.filter((id) => !mine.has(id)), first = items[0];
  if (!first) return null;
  const at = now.items.indexOf(first), was = rest.filter((id) => now.items.indexOf(id) < at).length, back = dx < 0 || dy < 0, { stack } = now;
  let to = was;
  if (stack.dir === "column" ? dy : dx) to += back ? -1 : 1;
  else if (stack.dir === "grid") { const step = back ? -(stack.cols ?? 1) : stack.cols ?? 1; if (was + step >= 0 && (was + step <= rest.length || Math.floor(was / (stack.cols ?? 1)) < Math.floor(rest.length / (stack.cols ?? 1)))) to += step; }
  else if (stack.dir === "row" && stack.wrap) {
    const lines = Math.max(0, ...now.to.line), line = now.to.line[at] ?? 0, p = now.to.at[at], size = now.sizes[at], next = line + (back ? -1 : 1);
    if (p && size && next >= 0 && next <= lines) {
      const n = now.to.line.indexOf(next), y = (now.to.at[n]?.y ?? 0) + (now.sizes[n]?.h ?? 0) / 2, sizes = (list: ShapeId[]) => list.map((id) => now.sizes[now.items.indexOf(id)] as Rect);
      to = nearestPlace(stack, sizes(rest), sizes(items), frame.w, { x: p.x + size.w / 2, y });
    }
  }
  to = Math.max(0, Math.min(rest.length, to));
  const order = [...rest.slice(0, to), ...items, ...rest.slice(to)], ops: DocOp[] = [];
  if (order.some((id, n) => id !== now.items[n])) for (const [id, pos] of orderPos(doc, order, mine)) ops.push({ op: "update", id, patch: { parent: { id: into, pos } } });
  return { ops, place: to + 1, of: now.items.length };
}

// ------------------------------------------------------------------ handles

export type StackGrip = { what: "gap"; box: Rect; axis: "x" | "y" } | { what: "pad"; side: "top" | "right" | "bottom" | "left"; box: Rect };
/** The spaces of a stack that can be pulled, in the frame's own space: those between items along a line, and its four edges. */
export function gripsOf(doc: Doc, tree: Tree, id: ShapeId): StackGrip[] {
  const now = stackNow(doc, tree, id), f = doc.get(id);
  if (!now?.items.length || !isBox(f)) return [];
  const { stack: k, to, sizes } = now, out: StackGrip[] = [], across = (n: number) => now.items.flatMap((_, i) => (to.line[i] === n && sizes[i] && to.at[i] ? [{ at: to.at[i] as Pt, size: sizes[i] as Rect }] : []));
  const lines = [...new Set(to.line)].map(across), span = (l: ReturnType<typeof across>) => ({ y: Math.min(...l.map((x) => x.at.y)), foot: Math.max(...l.map((x) => x.at.y + x.size.h)) });
  if (k.dir === "column") lines.forEach((_, n) => { const p = lines[n - 1]?.[0]; if (p) out.push({ what: "gap", axis: "y", box: { x: k.pad, y: p.at.y + p.size.h, w: Math.max(0, f.w - k.pad * 2), h: k.gap } }); });
  else {
    // The widest item of a grid's column starts where the column does, however the others line up in it.
    const left = (c: number, own: number) => (k.dir === "grid" ? Math.min(...lines.flatMap((l) => l[c]?.at.x ?? [])) : own);
    for (const l of lines) { const { y, foot } = span(l); l.forEach((x, n) => { if (n) out.push({ what: "gap", axis: "x", box: { x: left(n, x.at.x) - k.gap, y, w: k.gap, h: foot - y } }); }); }
    if (k.dir === "grid" || k.wrap) lines.forEach((l, n) => { const p = lines[n - 1]; if (p) out.push({ what: "gap", axis: "y", box: { x: k.pad, y: span(p).foot, w: Math.max(0, f.w - k.pad * 2), h: Math.max(0, span(l).y - span(p).foot) } }); });
  }
  out.push({ what: "pad", side: "top", box: { x: 0, y: 0, w: f.w, h: k.pad } }, { what: "pad", side: "right", box: { x: f.w - k.pad, y: k.pad, w: k.pad, h: Math.max(0, f.h - k.pad * 2) } },
    { what: "pad", side: "bottom", box: { x: 0, y: f.h - k.pad, w: f.w, h: k.pad } }, { what: "pad", side: "left", box: { x: 0, y: k.pad, w: k.pad, h: Math.max(0, f.h - k.pad * 2) } });
  return out;
}

/** "Row of 4 items, 16 apart": a stack in words, for the status line. */
export function stackWords(doc: Doc, tree: Pick<Tree, "children">, id: ShapeId): string {
  const k = stackOf(doc.get(id)), n = itemsOf(doc, tree, id).length;
  if (!k) return "";
  const what = k.dir === "row" ? "Row" : k.dir === "column" ? "Column" : `Grid of ${k.cols === 1 ? "1 column" : `${k.cols} columns`} with`;
  return `${what}${k.dir === "grid" ? " " : " of "}${n} ${n === 1 ? "item" : "items"}, ${k.gap} apart`;
}
