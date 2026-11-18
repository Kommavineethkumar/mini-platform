// The canvas document: one room entry per shape (docs/design/collaboration-framework.md, "Data shapes"), and the pure
// rules for changing it. Creating and deleting are explicit ops: an update to an id that is not there does nothing, so
// a late edit can never bring back a shape someone deleted. Undo keeps a deleted shape's props, so only the person who
// deleted it can bring it back. A shape's x, y are relative to its parent frame, so moving a frame is one write.
import { between, validPos } from "./fractional";
import { IDENTITY, apply, applyLinear, invert, localMatrix, multiply, placementOf, type Mat, type Pt } from "./transform";

export type ShapeKind = "rect" | "ellipse" | "text" | "frame";
export const SHAPE_KINDS: readonly ShapeKind[] = ["rect", "ellipse", "text", "frame"];
/** Client id plus a counter: made offline, unique without asking the server. */
export type ShapeId = `${string}:${number}`;
export type ParentId = ShapeId | "root";
/** Fills are token names, drawn with the theme's colours, so a canvas reads in light and dark alike. */
export const FILLS = ["neutral", "accent", "ok", "progress", "danger", "private", "none"] as const;
export type Fill = (typeof FILLS)[number];

export interface Shape {
  kind: ShapeKind;
  /** The parent and the position among its children are one property, so they always change together. */
  parent: { id: ParentId; pos: string };
  /** The top-left corner in the parent frame's space: relative to its origin (the canvas origin at the root). */
  x: number; y: number; w: number; h: number; rot: number;
  fill: Fill; stroke: Fill;
  text?: string;
}
export type Doc = ReadonlyMap<ShapeId, Shape>;

export type DocOp =
  | { op: "create"; id: ShapeId; shape: Shape }
  | { op: "update"; id: ShapeId; patch: Partial<Shape> }
  | { op: "delete"; id: ShapeId };

export interface Rect { x: number; y: number; w: number; h: number }

export const MAX_TEXT = 4000;
const SHAPE_ID = /^[a-z0-9]{1,16}:\d{1,9}$/;
export const isShapeId = (s: unknown): s is ShapeId => typeof s === "string" && SHAPE_ID.test(s);
const finite = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n);

/** The room's `validate`: a teammate's malformed write must not break the canvas. */
export function validShape(id: string, value: unknown): string | null {
  if (!isShapeId(id)) return "a shape id is <client>:<counter>";
  const s = value as Partial<Shape> | null;
  if (!s || typeof s !== "object") return "a shape is an object";
  if (!SHAPE_KINDS.includes(s.kind as ShapeKind)) return "unknown shape kind";
  const p = s.parent;
  if (!p || typeof p !== "object" || !(p.id === "root" || isShapeId(p.id)) || !validPos(p.pos)) return "the parent is {id, pos}";
  if (![s.x, s.y, s.w, s.h, s.rot].every(finite) || s.w! < 0 || s.h! < 0) return "the geometry is not numbers";
  if (!FILLS.includes(s.fill as Fill) || !FILLS.includes(s.stroke as Fill)) return "unknown fill";
  if (s.text !== undefined && (typeof s.text !== "string" || s.text.length > MAX_TEXT)) return "the text is too long";
  return null;
}

/** One op. Returns the same doc when the op does nothing (create over an existing id, update or delete of a missing one). */
export function applyOp(doc: Doc, op: DocOp): Doc {
  const cur = doc.get(op.id);
  if (op.op === "create" ? cur : !cur) return doc;
  const next = new Map(doc);
  if (op.op === "delete") next.delete(op.id);
  else next.set(op.id, op.op === "create" ? op.shape : { ...cur!, ...op.patch });
  return next;
}

/** What puts `op` back, read from the doc before it applies. */
function inverseOf(doc: Doc, op: DocOp): DocOp {
  const cur = doc.get(op.id);
  if (op.op === "create") return { op: "delete", id: op.id };
  if (op.op === "delete") return { op: "create", id: op.id, shape: cur! };
  const patch: Record<string, unknown> = {};
  for (const k of Object.keys(op.patch) as (keyof Shape)[]) patch[k] = cur![k];
  return { op: "update", id: op.id, patch: patch as Partial<Shape> };
}

/**
 * Several ops as one change. `applied` leaves out the ones that did nothing; `inverse` undoes the rest. Undo and redo
 * both go through here, so each rewrites the other's history against the doc as it is then (Figma's undo rule:
 * undo a lot, redo back, and the document has not changed).
 */
export function transact(doc: Doc, ops: DocOp[]): { doc: Doc; applied: DocOp[]; inverse: DocOp[] } {
  const applied: DocOp[] = [], inverse: DocOp[] = [];
  for (const op of ops) {
    const next = applyOp(doc, op);
    if (next === doc) continue;
    inverse.unshift(inverseOf(doc, op));
    applied.push(op);
    doc = next;
  }
  return { doc, applied, inverse };
}

// ------------------------------------------------------------------ undo history

export interface History { undo: DocOp[][]; redo: DocOp[][] }
export const emptyHistory = (): History => ({ undo: [], redo: [] });
const HISTORY_MAX = 200;

/** A new change: its inverse goes on the undo stack and the redo stack is dropped. `extend` folds it into the last step (a drag written in parts). */
export function record(h: History, inverse: DocOp[], extend = false): History {
  if (!inverse.length) return h;
  if (extend && h.undo.length) return { undo: [...h.undo.slice(0, -1), squash([...inverse, ...h.undo[h.undo.length - 1]!])], redo: [] };
  return { undo: [...h.undo, inverse].slice(-HISTORY_MAX), redo: [] };
}

/** Merge updates of one id into one, the later op winning per field, as long as nothing creates or deletes it in between. */
function squash(ops: DocOp[]): DocOp[] {
  if (ops.some((o) => o.op !== "update")) return ops;
  const byId = new Map<ShapeId, Partial<Shape>>();
  for (const o of ops as Extract<DocOp, { op: "update" }>[]) byId.set(o.id, { ...byId.get(o.id), ...o.patch });
  return [...byId].map(([id, patch]) => ({ op: "update", id, patch }));
}

/** Step back (or forward). The ops to write are what `transact` applied; the step taken goes on the other stack. */
export function stepHistory(h: History, doc: Doc, dir: "undo" | "redo"): { history: History; doc: Doc; applied: DocOp[] } | null {
  const from = dir === "undo" ? h.undo : h.redo;
  const ops = from[from.length - 1];
  if (!ops) return null;
  const r = transact(doc, ops);
  const rest = from.slice(0, -1), other = [...(dir === "undo" ? h.redo : h.undo), r.inverse].filter((x) => x.length);
  return { history: dir === "undo" ? { undo: rest, redo: other } : { undo: other, redo: rest }, doc: r.doc, applied: r.applied };
}

// ------------------------------------------------------------------ tree and order

/** Whether walking up the declared parents from `from` meets `target`. */
function chainHas(doc: Doc, from: ParentId, target: ShapeId): boolean {
  const seen = new Set<ShapeId>();
  for (let p = from; p !== "root"; ) {
    if (p === target) return true;
    const s = doc.get(p);
    if (!s || seen.has(p)) return false;
    seen.add(p);
    p = s.parent.id;
  }
  return false;
}

/**
 * Each shape's parent as drawn. Only a frame holds shapes. A parent that is missing, not a frame, or would close a
 * loop (two people reparenting at once; the portal cannot see the tree) counts as the root, the same on every device.
 */
export function effectiveParents(doc: Doc): Map<ShapeId, ParentId> {
  const out = new Map<ShapeId, ParentId>();
  for (const [id, s] of doc) {
    const p = s.parent.id;
    out.set(id, p !== "root" && doc.get(p)?.kind === "frame" && !chainHas(doc, p, id) ? p : "root");
  }
  return out;
}

const byPos = (doc: Doc) => (a: ShapeId, b: ShapeId) => {
  const pa = doc.get(a)!.parent.pos, pb = doc.get(b)!.parent.pos;
  return pa < pb ? -1 : pa > pb ? 1 : a < b ? -1 : a > b ? 1 : 0;
};

export interface Tree { parents: Map<ShapeId, ParentId>; children: Map<ParentId, ShapeId[]>; order: ShapeId[]; rank: Map<ShapeId, number> }

/** Children by parent, sorted by position (ties by id), and the paint order: a frame, then what it holds. */
export function buildTree(doc: Doc): Tree {
  const parents = effectiveParents(doc);
  const children = new Map<ParentId, ShapeId[]>([["root", []]]);
  for (const [id, p] of parents) { let list = children.get(p); if (!list) children.set(p, (list = [])); list.push(id); }
  for (const list of children.values()) list.sort(byPos(doc));
  const order: ShapeId[] = [];
  const walk = (p: ParentId) => { for (const id of children.get(p) ?? []) { order.push(id); walk(id); } };
  walk("root");
  return { parents, children, order, rank: new Map(order.map((id, i) => [id, i])) };
}

export function descendants(tree: Tree, id: ShapeId): ShapeId[] {
  const out: ShapeId[] = [];
  const walk = (p: ShapeId) => { for (const c of tree.children.get(p) ?? []) { out.push(c); walk(c); } };
  walk(id);
  return out;
}

/** The selection plus everything inside selected frames, each once: what a move carries. */
export function withContents(tree: Tree, ids: ShapeId[]): ShapeId[] {
  const out = new Set<ShapeId>();
  for (const id of ids) { out.add(id); for (const d of descendants(tree, id)) out.add(d); }
  return [...out];
}

/** A position in front of every child of `parent` (or behind all of them). */
export function edgePos(doc: Doc, tree: Tree, parent: ParentId, side: "front" | "back"): string {
  const list = tree.children.get(parent) ?? [];
  if (!list.length) return between(null, null);
  return side === "front" ? between(doc.get(list[list.length - 1]!)!.parent.pos, null) : between(null, doc.get(list[0]!)!.parent.pos);
}

/** Bring to front or send to back, keeping the shapes' order among themselves. */
export function reorder(doc: Doc, tree: Tree, ids: ShapeId[], side: "front" | "back"): DocOp[] {
  const ops: DocOp[] = [];
  const sorted = [...ids].filter((id) => doc.has(id)).sort((a, b) => tree.rank.get(a)! - tree.rank.get(b)!);
  if (side === "back") sorted.reverse();
  let scratch = doc, t = tree;
  for (const id of sorted) {
    const parent = t.parents.get(id)!;
    const pos = edgePos(scratch, t, parent, side);
    const op: DocOp = { op: "update", id, patch: { parent: { id: parent, pos } } };
    ops.push(op);
    scratch = applyOp(scratch, op);
    t = buildTree(scratch);
  }
  return ops;
}

/** Delete shapes and what their frames hold. */
export function removeOps(tree: Tree, ids: ShapeId[]): DocOp[] {
  return withContents(tree, ids).reverse().map((id) => ({ op: "delete", id }));
}

export const center = (s: Rect) => ({ x: s.x + s.w / 2, y: s.y + s.h / 2 });

/** Where shapes are on the canvas, for one version of the doc (spatial.ts `Layout` keeps it). */
export interface World {
  readonly doc: Doc;
  readonly tree: Tree;
  /** From a shape's own box to canvas coordinates: the transforms up its parent chain. */
  transform(id: ShapeId): Mat | undefined;
}
/** The space the children of `parent` are placed in. */
export const frameMatrix = (w: World, parent: ParentId): Mat => (parent === "root" ? IDENTITY : w.transform(parent) ?? IDENTITY);
/** A canvas point in the space of `parent`'s children. */
export const toLocal = (w: World, parent: ParentId, p: Pt): Pt => apply(invert(frameMatrix(w, parent)), p);

/** The x, y (rounded, like every write) and rotation that put a shape at `world` inside `space`. */
export function placeIn(space: Mat, world: Mat, s: Shape): Pick<Shape, "x" | "y"> & Partial<Pick<Shape, "rot">> {
  const at = placementOf(multiply(invert(space), world), s.w, s.h);
  return { x: Math.round(at.x), y: Math.round(at.y), ...(Math.abs(at.rot - s.rot) > 1e-9 ? { rot: at.rot } : {}) };
}

/** The topmost frame under a canvas point, leaving out `skip` (what is being moved). */
export function frameAt(w: World, p: Pt, skip: ReadonlySet<ShapeId> = new Set()): ParentId {
  const { doc, tree } = w;
  for (let i = tree.order.length - 1; i >= 0; i--) {
    const id = tree.order[i]!, s = doc.get(id)!;
    if (s.kind !== "frame" || skip.has(id)) continue;
    const q = apply(invert(w.transform(id)!), p);
    if (q.x >= 0 && q.x <= s.w && q.y >= 0 && q.y <= s.h) return id;
  }
  return "root";
}

/**
 * Move shapes by a canvas offset. Only the top-level ones are written: a frame carries what it holds. With `drop`, each
 * lands in the frame under its centre (or out on the root), and its parent, a new position there and its x, y in the new
 * parent's space go in one write, so it stays where it was dropped. Every reparent writes a new `pos` too: the portal
 * merges nested fields one by one, and a fresh `pos` keeps the pair from being merged apart.
 */
export function moveOps(w: World, ids: ShapeId[], dx: number, dy: number, drop: boolean): DocOp[] {
  const { doc, tree } = w;
  const top = topLevel(tree, ids.filter((id) => doc.has(id)));
  const moving = new Set(withContents(tree, top));
  const front = new Map<ParentId, string>();
  const ops: DocOp[] = [];
  for (const id of top) {
    const s = doc.get(id)!, parent = tree.parents.get(id)!, space = frameMatrix(w, parent);
    const by = applyLinear(invert(space), { x: dx, y: dy });
    const moved = { ...s, x: s.x + by.x, y: s.y + by.y };
    let patch: Partial<Shape> = { x: Math.round(moved.x), y: Math.round(moved.y) };
    if (drop) {
      const world = multiply(space, localMatrix(moved));
      const target = frameAt(w, apply(world, { x: s.w / 2, y: s.h / 2 }), moving);
      if (target !== parent) {
        const last = front.get(target);
        const pos = last ? between(last, null) : edgePos(doc, tree, target, "front");
        front.set(target, pos);
        patch = { parent: { id: target, pos }, ...placeIn(frameMatrix(w, target), world, s) };
      }
    }
    if (patch.parent || patch.x !== s.x || patch.y !== s.y) ops.push({ op: "update", id, patch });
  }
  return ops;
}

/** The selection's top-level shapes: those whose frame is not selected too (a frame carries its contents). */
export function topLevel(tree: Tree, ids: ShapeId[]): ShapeId[] {
  const set = new Set(ids);
  return ids.filter((id) => {
    for (let p = tree.parents.get(id); p && p !== "root"; p = tree.parents.get(p)) if (set.has(p)) return false;
    return true;
  });
}

export const DEFAULT_FILL: Record<ShapeKind, { fill: Fill; stroke: Fill }> = {
  rect: { fill: "accent", stroke: "accent" }, ellipse: { fill: "ok", stroke: "ok" },
  text: { fill: "none", stroke: "none" }, frame: { fill: "neutral", stroke: "neutral" },
};

/** A new client id for this session: short, because presence carries ids and is capped at 4 KB. */
export function newClientId(): string {
  const c = (globalThis as { crypto?: { getRandomValues?: (a: Uint32Array) => Uint32Array } }).crypto;
  const n = c?.getRandomValues ? c.getRandomValues(new Uint32Array(2)) : [Math.random() * 2 ** 32, Math.random() * 2 ** 32];
  return (n[0]! >>> 0).toString(36) + (n[1]! >>> 0).toString(36).slice(0, 3);
}
