// What editing a mind map writes. Each function reads the map from the doc (mindTree.ts), makes one change to it, lays
// the map out again (graph/mindmap.ts `relayoutMindMap`) and returns the ops for one `transact`: the change and the nodes
// the layout moved, together, so the edit is one undo step and nothing is written for a node that stayed where it was.
// The root never moves. All pure: the ids and the text measure come from whoever calls.
//
// The layout runs here and only here, on the edit of the person who made it. A teammate's change arriving is not laid out,
// but for one case: two people changed one map at the same moment and branches now lie on each other (two children added to
// one node sit on one spot). Whoever changed the map last puts that right once (`mapMendOps`, useStackMend.ts). The layout never
// leaves two branches overlapping, so the answer to it is nothing more to write.
import { between } from "./fractional";
import { approxMeasure, nodeSize } from "./graph/measure";
import { relayoutMindMap, step } from "./graph/mindmap";
import { walkTree, type Box, type TreeNode } from "./graph/types";
import { branchSides, nodeOfKind, treeToBoard, type BoardTarget, type PlaceResult } from "./graphBoard";
import { isLocked } from "./layerFlags";
import { dirOfRoot, isMindNode, mindForest, mindTree, subtreeOf } from "./mindTree";
import {
  CONNECTOR_STROKE, MAX_TEXT, attached, buildTree, connectorsOf, edgePos, isConnector, transact,
  type BoxKind, type BoxShape, type Connector, type Doc, type DocOp, type Fill, type MindDir, type MindMark, type ParentId, type Rect,
  type Shape, type ShapeId, type Tree,
} from "./model";
import { parseOutline, toOutline } from "./outline";
import { TEXT_SIZE, cutText, textPx, type TextSize } from "./textLayout";
import { inFace, listIn, type Measure } from "./wordLayout";
import { readLook, wordLook, type Looks, type WordLook } from "./wordStyle";
import type { Pt } from "./transform";

export interface MindCtx {
  doc: Doc;
  tree: Tree;
  /** A new shape id each call. */
  nextId: () => ShapeId;
  /** The width of a line of text at the canvas text size. Default: an estimate (graph/measure.ts). */
  measure?: Measure;
}

export interface MindEdit {
  ops: DocOp[];
  /** What to select once the ops are in. */
  select?: ShapeId;
  /** The node whose text to start typing. */
  edit?: ShapeId;
}

/** A top-level branch takes the next of these, and everything under it the same: theme fills, so a map reads in light and dark. */
const BRANCH_COLORS = ["accent", "ok", "progress", "danger", "private"] as const;
export const BRANCH_FILLS: readonly Fill[] = BRANCH_COLORS;
const ROOT_FILL: Fill = "neutral";
const ROOT_KIND: BoxKind = "pill", NODE_KIND: BoxKind = "rect";

const whole = (n: number) => Math.round(n);
const sizeFor = (text: string, kind: BoxKind, measure?: Measure, px?: number, look?: WordLook | null) => nodeSize(text, nodeOfKind(kind) ?? "rect", lookMeasure(text, kind, measure, look), px);
/** The measure for a node whose words have marks, a face or a list: as wide as its widest look, so no line of it is short of room. */
function lookMeasure(text: string, kind: BoxKind, measure: Measure | undefined, look: WordLook | null | undefined): Measure | undefined {
  const list = listIn(kind, text) !== null;
  if (!look && !list) return measure;
  const has = (is: (l: Looks) => boolean) => !!look?.chars?.some((c) => is(readLook(c)));
  const wide = inFace(measure ?? approxMeasure, { bold: has((l) => l.b), italic: has((l) => l.i), font: look?.font });
  return list ? (t) => (t ? wide(t) + TEXT_SIZE * 1.4 : 0) : wide;
}
const lineStroke = (fill: Fill): Fill => (fill === "none" ? CONNECTOR_STROKE : fill);

/** The mark with a change made, written whole (the room merges a nested object as one value) and without empty parts. */
function marked(s: BoxShape, change: MindMark): MindMark {
  const m = { ...s.mind, ...change };
  return { ...(m.dir && m.dir !== "both" ? { dir: m.dir } : {}), ...(m.folded === true ? { folded: true } : {}) };
}

/** One map taken out of the doc to be changed: its tree (a copy), where its boxes are, and what the change has decided so far. */
interface Draft {
  root: ShapeId;
  dir: MindDir;
  tree: TreeNode;
  at: Map<string, TreeNode>;
  up: Map<string, TreeNode>;
  /** The boxes the layout keeps places from. A node left out is placed afresh. */
  prev: Map<string, Box>;
  /** The connector that hangs each node from its parent. */
  line: Map<string, ShapeId>;
  /** Nodes not in the doc yet. */
  made: Map<string, { kind: BoxKind; fill: Fill }>;
  patches: Map<ShapeId, Partial<BoxShape>>;
  /** A node's fill where the change gave it another: its connector follows. */
  fills: Map<string, Fill>;
  first: DocOp[];
}

function index(d: Draft, node: TreeNode, parent: TreeNode | null): void {
  const stack: [TreeNode, TreeNode | null][] = [[node, parent]];
  for (let top = stack.pop(); top; top = stack.pop()) {
    d.at.set(top[0].id, top[0]);
    if (top[1]) d.up.set(top[0].id, top[1]);
    for (const c of top[0].children) stack.push([c, top[0]]);
  }
}

function copyOf(tree: TreeNode): TreeNode {
  const root: TreeNode = { ...tree, children: [] }, stack: [TreeNode, TreeNode][] = [[tree, root]];
  for (let top = stack.pop(); top; top = stack.pop()) {
    for (const c of top[0].children) { const child: TreeNode = { ...c, children: [] }; top[1].children.push(child); stack.push([c, child]); }
  }
  return root;
}

function draftOf(doc: Doc, root: ShapeId): Draft | null {
  const shared = mindTree(doc, root), forest = mindForest(doc);
  if (!shared) return null;
  const d: Draft = {
    root, dir: dirOfRoot(doc.get(root)), tree: copyOf(shared), at: new Map(), up: new Map(), prev: new Map(), line: new Map(),
    made: new Map(), patches: new Map(), fills: new Map(), first: [],
  };
  index(d, d.tree, null);
  for (const id of d.at.keys()) {
    const s = doc.get(id as ShapeId) as BoxShape, line = forest.nodes.get(id as ShapeId)?.line;
    d.prev.set(id, { x: s.x, y: s.y, w: s.w, h: s.h });
    if (line) d.line.set(id, line);
  }
  return d;
}

const patch = (d: Draft, id: ShapeId, change: Partial<BoxShape>) => d.patches.set(id, { ...d.patches.get(id), ...change });
/** A node and everything under it, the node first. */
const under = walkTree;
const fillOf = (ctx: MindCtx, d: Draft, id: string): Fill => d.fills.get(id) ?? d.made.get(id)?.fill ?? (ctx.doc.get(id as ShapeId) as BoxShape).fill;

/** The draft of the map `id` is in, with `id`'s node in it and the node above (null for the root). Null when `id` is not a node. */
function openAt(doc: Doc, id: ShapeId): { d: Draft; node: TreeNode; parent: TreeNode | null } | null {
  const n = mindForest(doc).nodes.get(id), d = n ? draftOf(doc, n.root) : null, node = d?.at.get(id);
  return d && node ? { d, node, parent: d.up.get(id) ?? null } : null;
}

/** The fill for a new top-level branch: the one the fewest branches have, the first of those. */
function branchFill(ctx: MindCtx, d: Draft, but?: TreeNode): Fill {
  const used = new Map<Fill, number>();
  for (const c of d.tree.children) if (c !== but) { const f = fillOf(ctx, d, c.id); used.set(f, (used.get(f) ?? 0) + 1); }
  let best: Fill = BRANCH_COLORS[0];
  for (const f of BRANCH_FILLS) if ((used.get(f) ?? 0) < (used.get(best) ?? 0)) best = f;
  return best;
}

/** In a two-sided map, the side of the root with fewer branches (the right when they are level). */
function emptierSide(d: Draft, but?: TreeNode): "left" | "right" | undefined {
  if (d.dir !== "both") return undefined;
  let left = 0, right = 0;
  for (const c of d.tree.children) if (c !== but) { if (c.side === "left") left++; else right++; }
  return left < right ? "left" : "right";
}

function unfold(ctx: MindCtx, d: Draft, id: ShapeId): void {
  const node = d.at.get(id), s = ctx.doc.get(id);
  if (!node?.collapsed || !isMindNode(s)) return;
  delete node.collapsed;
  patch(d, id, { mind: marked(s, { folded: false }) });
}

/** A new node, not yet among `parent`'s children, in its branch's colour and sized for `text`. */
function born(ctx: MindCtx, d: Draft, parent: TreeNode, id: ShapeId, text: string, side?: "left" | "right"): TreeNode {
  const top = parent === d.tree;
  const node: TreeNode = { id, label: text, size: sizeFor(text, NODE_KIND, ctx.measure), ...(top && side ? { side } : {}), children: [] };
  d.made.set(id, { kind: NODE_KIND, fill: top ? branchFill(ctx, d) : fillOf(ctx, d, parent.id) });
  d.at.set(id, node);
  d.up.set(id, parent);
  return node;
}

/** A new empty node under `parent` at `index`, in its branch's colour. */
function grow(ctx: MindCtx, d: Draft, parent: TreeNode, id: ShapeId, at: number, side?: "left" | "right"): void {
  parent.children.splice(at, 0, born(ctx, d, parent, id, "", side));
}

/**
 * The draft laid out and turned into ops: new nodes and their connectors made, and for the rest only what differs from
 * the doc. A folded node that moves takes the branch it hides along, so it is where it was left when unfolded.
 */
function settle(ctx: MindCtx, d: Draft): DocOp[] {
  const { doc } = ctx;
  const layout = relayoutMindMap(d.tree, d.prev, { direction: d.dir, sizeOf: (n) => n.size ?? sizeFor(n.label, NODE_KIND, ctx.measure) });
  const home = (doc.get(d.root) as BoxShape).parent.id;
  let last: string | null = null;
  const front = () => (last = last ? between(last, null) : edgePos(doc, ctx.tree, home, "front"));
  const creates: DocOp[] = [], lines: DocOp[] = [];

  for (const [id, b] of layout.boxes) {
    const sid = id as ShapeId, made = d.made.get(id), node = d.at.get(id);
    if (!node) continue;
    if (made) {
      const shape: BoxShape = {
        kind: made.kind, parent: { id: home, pos: front() }, x: whole(b.x), y: whole(b.y), w: Math.max(1, whole(b.w)), h: Math.max(1, whole(b.h)), rot: 0,
        fill: made.fill, stroke: made.fill, ...(node.label ? { text: node.label } : {}), mind: {},
      };
      creates.push({ op: "create", id: sid, shape });
      continue;
    }
    const s = doc.get(sid) as BoxShape, dx = whole(b.x) - s.x, dy = whole(b.y) - s.y;
    if (!dx && !dy) continue;
    patch(d, sid, { x: s.x + dx, y: s.y + dy });
    if (!node.collapsed) continue;
    for (const hid of under(node)) {
      const h = doc.get(hid.id as ShapeId);
      if (hid !== node && isMindNode(h)) patch(d, hid.id as ShapeId, { x: h.x + dx, y: h.y + dy });
    }
  }

  for (const [id, b] of layout.boxes) {
    const parent = d.up.get(id), a = parent && layout.boxes.get(parent.id);
    if (!parent || !a) continue;
    const sides = branchSides(a, b), from = { shape: parent.id as ShapeId, side: sides.from }, to = { shape: id as ShapeId, side: sides.to };
    const have = d.line.get(id), line = have ? doc.get(have) : undefined;
    if (!have || !isConnector(line)) {
      const shape: Connector = {
        kind: "connector", parent: { id: home, pos: front() }, from, to, route: "elbow", fromHead: "none", toHead: "none",
        stroke: lineStroke(fillOf(ctx, d, id)),
      };
      lines.push({ op: "create", id: ctx.nextId(), shape });
      continue;
    }
    const change: Partial<Connector> = {};
    if (!attached(line.from) || line.from.shape !== from.shape || line.from.side !== from.side) change.from = from;
    if (!attached(line.to) || line.to.shape !== to.shape || line.to.side !== to.side) change.to = to;
    const fill = d.fills.get(id);
    if (fill && line.stroke !== lineStroke(fill)) change.stroke = lineStroke(fill);
    if (Object.keys(change).length) lines.push({ op: "update", id: have, patch: change });
  }

  const updates: DocOp[] = [];
  for (const [id, change] of d.patches) updates.push({ op: "update", id, patch: change });
  return [...d.first, ...creates, ...updates, ...lines];
}

/** Whether two nodes that are shown in this map lie on each other. */
export function crowded(doc: Doc, root: ShapeId): boolean {
  const { hidden } = mindForest(doc);
  const boxes = subtreeOf(mindForest(doc), root).filter((id) => !hidden.has(id)).map((id) => doc.get(id) as BoxShape).sort((a, b) => a.x - b.x);
  return boxes.some((a, i) => {
    for (let k = i + 1; k < boxes.length; k++) {
      const b = boxes[k];
      if (!b || b.x >= a.x + a.w) return false;
      if (a.y < b.y + b.h && b.y < a.y + a.h) return true;
    }
    return false;
  });
}

/** What moves the branches of this map off each other: nothing when none are. Everyone who asks gets the same answer. */
export function mapMendOps(doc: Doc, tree: Tree, root: ShapeId): DocOp[] {
  const d = crowded(doc, root) ? draftOf(doc, root) : null;
  return d ? settle({ doc, tree, nextId: () => root }, d).filter((op) => op.op === "update") : [];
}

// ---------------------------------------------------------------- the edits

/** A new map: its root, empty, centred on `at` (a point in `parent`'s space). */
export function newMapOps(ctx: MindCtx, parent: ParentId, at: Pt): MindEdit {
  const id = ctx.nextId(), size = sizeFor("", ROOT_KIND, ctx.measure);
  const shape: BoxShape = {
    kind: ROOT_KIND, parent: { id: parent, pos: edgePos(ctx.doc, ctx.tree, parent, "front") },
    x: whole(at.x - size.w / 2), y: whole(at.y - size.h / 2), w: size.w, h: size.h, rot: 0, fill: ROOT_FILL, stroke: ROOT_FILL, mind: {},
  };
  return { ops: [{ op: "create", id, shape }], select: id, edit: id };
}

/** A child of `id`, after the ones it has (on the emptier side of a two-sided root). A folded node unfolds to show it. */
export function addChildOps(ctx: MindCtx, id: ShapeId): MindEdit | null {
  const o = openAt(ctx.doc, id);
  if (!o) return null;
  const { d, node: parent } = o, child = ctx.nextId();
  unfold(ctx, d, id);
  grow(ctx, d, parent, child, parent.children.length, emptierSide(d));
  return { ops: settle(ctx, d), select: child, edit: child };
}

/** A sibling next to `id`, below it or above. A root has no siblings: it gets a child. */
export function addSiblingOps(ctx: MindCtx, id: ShapeId, where: "after" | "before"): MindEdit | null {
  const o = openAt(ctx.doc, id);
  if (!o) return null;
  if (!o.parent) return addChildOps(ctx, id);
  const { d, node, parent } = o, sibling = ctx.nextId();
  grow(ctx, d, parent, sibling, parent.children.indexOf(node) + (where === "after" ? 1 : 0), node.side);
  return { ops: settle(ctx, d), select: sibling, edit: sibling };
}

/**
 * The nodes gone with everything under them and every connector on any of those, but for the locked nodes: each stays where
 * it is with the lines between those that stay, and `kept` names them. Nothing else moves: the layout makes room and never
 * takes it back. The selection goes to the sibling after (else before), else the parent. Null when no picked id is a node.
 */
export function removeNodeOps(ctx: MindCtx, ids: readonly ShapeId[]): (MindEdit & { kept: ShapeId[] }) | null {
  const forest = mindForest(ctx.doc), picked = ids.filter((id) => forest.nodes.has(id));
  const first = picked[0], n = first && forest.nodes.get(first);
  if (!n) return null;
  const gone = new Set<ShapeId>(), kept = new Set<ShapeId>();
  // A locked node that was picked keeps its branch; one under a branch that goes stays by itself.
  for (const id of picked) for (const s of isLocked(ctx.doc.get(id)) ? [id] : subtreeOf(forest, id)) (isLocked(ctx.doc.get(s)) ? kept : gone).add(s);
  const lines = connectorsOf(ctx.doc, gone);
  const ops: DocOp[] = [...lines, ...gone].map((id) => ({ op: "delete", id }));
  const parent = n.parent ? forest.nodes.get(n.parent) : undefined;
  let select: ShapeId | undefined;
  if (parent) {
    const group = parent.children.filter((c) => forest.nodes.get(c)?.side === n.side), i = group.indexOf(n.id);
    select = [...group.slice(i + 1), ...group.slice(0, i).reverse(), parent.id].find((c) => !gone.has(c));
  }
  if (!gone.size) select = undefined;
  return { ops, kept: [...kept], ...(select ? { select } : {}) };
}

/** `id` one place earlier (`by` -1) or later among its siblings on its side. Null at the end of the row. */
export function reorderOps(ctx: MindCtx, id: ShapeId, by: -1 | 1): MindEdit | null {
  const o = openAt(ctx.doc, id);
  if (!o?.parent) return null;
  const { d, node, parent } = o;
  const group = parent.children.filter((c) => c.side === node.side), other = group[group.indexOf(node) + by];
  if (!other) return null;
  const i = parent.children.indexOf(node), j = parent.children.indexOf(other);
  parent.children[i] = other;
  parent.children[j] = node;
  // The one now first takes the place the other had, branch and all; the other is then pushed past it.
  const first = by < 0 ? node : other, second = by < 0 ? other : node;
  const a = d.prev.get(first.id), b = d.prev.get(second.id);
  if (a && b) {
    const dx = d.dir === "down" || d.dir === "up" ? b.x - a.x : 0, dy = dx ? 0 : b.y - a.y;
    for (const m of under(first)) { const box = d.prev.get(m.id); if (box) d.prev.set(m.id, { ...box, x: box.x + dx, y: box.y + dy }); }
  }
  return { ops: settle(ctx, d), select: id };
}

/** Fold the branch under `id` away, or bring it back. Null for a node with nothing under it. */
export function foldOps(ctx: MindCtx, id: ShapeId): MindEdit | null {
  const o = openAt(ctx.doc, id), s = ctx.doc.get(id);
  if (!o?.node.children.length || !isMindNode(s)) return null;
  const { d, node } = o;
  if (node.collapsed) unfold(ctx, d, id);
  else { node.collapsed = true; patch(d, id, { mind: marked(s, { folded: true }) }); }
  return { ops: settle(ctx, d), select: id };
}

/** A node's text, with the marks typed on it when they changed, and the node sized to hold it. No ops when both are what they were; null when `id` is not a node. */
export function textOps(ctx: MindCtx, id: ShapeId, text: string, marks?: Pick<BoxShape, "textMarks">): MindEdit | null {
  const s = ctx.doc.get(id);
  if (!isMindNode(s) || !mindForest(ctx.doc).nodes.has(id)) return null;
  const next = cutText(text, MAX_TEXT);
  if (next === (s.text ?? "") && !marks) return { ops: [] };
  const o = openAt(ctx.doc, id);
  if (!o) return null;
  const { d, node } = o, size = sizeFor(next, s.kind, ctx.measure, textPx(s), wordLook({ ...s, ...marks, text: next } as BoxShape));
  node.label = next;
  node.size = size;
  patch(d, id, { text: next, ...marks, ...(size.w !== s.w ? { w: size.w } : {}), ...(size.h !== s.h ? { h: size.h } : {}) });
  return { ops: settle(ctx, d), select: id };
}

/** These nodes' words at another size (textSize.ts), each node sized to hold them and its map laid out again. Ids that are not nodes are passed over. */
export const nodeTextSizeOps = (ctx: MindCtx, ids: readonly ShapeId[], textSize: TextSize | undefined): DocOp[] => nodeLookOps(ctx, ids, () => ({ textSize }) as Partial<BoxShape>);
/** The same for any change to how their words look (wordOps.ts), or to the words themselves: what `change` gives for each node. */
export function nodeLookOps(ctx: MindCtx, ids: readonly ShapeId[], change: (s: BoxShape) => Partial<BoxShape> | null): DocOp[] {
  const patches = new Map<ShapeId, Partial<Shape>>();
  let { doc, tree } = ctx;
  for (const id of ids) {
    const s = doc.get(id), o = isMindNode(s) && mindForest(doc).nodes.has(id) ? openAt(doc, id) : null;
    if (!o || !isMindNode(s)) continue;
    const made = change(s);
    if (!made) continue;
    const next = { ...s, ...made } as BoxShape, { d, node } = o, size = sizeFor(next.text ?? "", s.kind, ctx.measure, textPx(next), wordLook(next));
    node.size = size;
    node.label = next.text ?? "";
    patch(d, id, { ...made, w: size.w, h: size.h } as Partial<BoxShape>);
    const ops = settle({ ...ctx, doc, tree }, d);
    for (const op of ops) if (op.op === "update") patches.set(op.id, { ...patches.get(op.id), ...op.patch } as Partial<Shape>);
    ({ doc } = transact(doc, ops));
    tree = buildTree(doc);
  }
  return [...patches].map(([id, p]) => ({ op: "update", id, patch: p }));
}

/**
 * Several children of `id` at once, after the ones it has and each made as `addChildOps` makes one (the emptier side of a
 * two-sided root, its branch's colour, a folded node unfolded to show them), but laid out once: one edit. `labels` are
 * cut to the text limit and the empty ones left out. Null when `id` is not a node or no label is left.
 */
export function addChildrenOps(ctx: MindCtx, id: ShapeId, labels: readonly string[]): (MindEdit & { added: ShapeId[] }) | null {
  const o = openAt(ctx.doc, id), texts = labels.map((l) => cutText(l.trim(), MAX_TEXT)).filter(Boolean);
  if (!o || !texts.length) return null;
  const { d, node: parent } = o;
  unfold(ctx, d, id);
  const added = texts.map((text) => {
    const child = ctx.nextId();
    parent.children.push(born(ctx, d, parent, child, text, emptierSide(d)));
    return child;
  });
  return { ops: settle(ctx, d), select: added[0], added };
}

/**
 * What a map is to hold after a replace: a node that stays (the id of its shape) or a new one (null), its text, and the
 * nodes under it in order. A node that stays is under the node it was under: only the children of a node that stays can stay.
 */
export interface MindPlan { id: ShapeId | null; label: string; children: MindPlan[] }

/**
 * The map under `root` made into `plan`: nodes that stay keep their shape, their colour, whether they are folded and
 * the connector that holds them (a changed text is written and the node resized); the others are deleted with everything
 * on them, and new ones are made as `addChildOps` makes them. One layout, one edit. The root stays the root and never
 * moves. Null when `plan` does not start at `root` or names a node twice or one that is not in this map.
 *
 * `root` may also be a node below the map's root: then it is that branch that is replaced. The branch's top node stays
 * where it hangs, on its side and at its place among its siblings; every node outside the branch stays whatever the
 * plan says (it cannot name one), and the whole map is laid out once, so what is outside moves only to make room.
 */
export function replaceMapOps(ctx: MindCtx, root: ShapeId, plan: MindPlan): MindEdit | null {
  const o = openAt(ctx.doc, root);
  if (!o || plan.id !== root) return null;
  const { d, node: start } = o;
  const inside = new Set(under(start).map((n) => n.id)), walk: MindPlan[] = [plan];
  const keep = new Set<string>([...d.at.keys()].filter((id) => !inside.has(id)));
  for (let p = walk.pop(); p; p = walk.pop()) {
    if (p.id) { if (keep.has(p.id) || !d.at.has(p.id)) return null; keep.add(p.id); }
    walk.push(...p.children);
  }
  const gone = [...d.at.keys()].filter((id) => !keep.has(id)) as ShapeId[];
  for (const id of gone) { d.at.delete(id); d.up.delete(id); d.prev.delete(id); }

  // The top level first: the kept branches are in place before a new one picks its colour and its side.
  const kept = (p: MindPlan): TreeNode | undefined => (p.id ? d.at.get(p.id) : undefined);
  const sides = { left: 0, right: 0 };
  if (start === d.tree) {
    d.tree.children = plan.children.map(kept).filter((n): n is TreeNode => !!n);
    for (const n of d.tree.children) sides[n.side === "left" ? "left" : "right"]++;
  }

  const open: [MindPlan, TreeNode][] = [[plan, start]];
  for (let at = open.pop(); at; at = open.pop()) {
    const [p, node] = at, top = node === d.tree, resolved: TreeNode[] = [];
    for (const c of p.children) {
      let child = kept(c);
      if (child) {
        if (d.up.get(child.id) !== node) return null;
        const s = ctx.doc.get(child.id as ShapeId) as BoxShape, text = cutText(c.label, MAX_TEXT);
        if (text !== (s.text ?? "")) {
          const size = sizeFor(text, s.kind, ctx.measure, textPx(s), wordLook(s, text));
          child.label = text;
          child.size = size;
          patch(d, child.id as ShapeId, { text, ...(size.w !== s.w ? { w: size.w } : {}), ...(size.h !== s.h ? { h: size.h } : {}) });
        }
      } else {
        const side = top && d.dir === "both" ? (sides.left < sides.right ? "left" : "right") : undefined;
        if (side) sides[side]++;
        child = born(ctx, d, node, ctx.nextId(), cutText(c.label, MAX_TEXT), side);
        if (top) d.tree.children.push(child);
        unfold(ctx, d, node.id as ShapeId);
      }
      resolved.push(child);
      open.push([c, child]);
    }
    node.children = resolved;
  }

  const lines = connectorsOf(ctx.doc, gone);
  const ops: DocOp[] = [...lines, ...gone].map((id) => ({ op: "delete", id }));
  return { ops: [...ops, ...settle(ctx, d)], select: root };
}

/**
 * `id` and its branch hung from `target` instead: the connector that held it now comes from there (one field of one
 * shape, so a teammate's edit to either node is not lost), and the branch takes its new parent's colour. `at`, where it
 * was dropped in the map's space, picks its place among the siblings and its side of a two-sided root; without it, last.
 * Null when `target` is in the branch, in another frame, or folded away, or already its parent with no place given.
 */
export function reparentOps(ctx: MindCtx, id: ShapeId, target: ShapeId, at?: Pt): MindEdit | null {
  const { doc } = ctx, forest = mindForest(doc), n = forest.nodes.get(id), t = forest.nodes.get(target);
  const s = doc.get(id), ts = doc.get(target);
  if (!n || !t || !isMindNode(s) || !isMindNode(ts) || s.parent.id !== ts.parent.id || forest.hidden.has(target)) return null;
  if (subtreeOf(forest, id).includes(target) || (!at && n.parent === target)) return null;
  const d = draftOf(doc, t.root);
  if (!d) return null;
  let node = d.at.get(id);
  if (node) {
    const old = d.up.get(id);
    if (!old) return null;
    old.children.splice(old.children.indexOf(node), 1);
  } else {
    // From another map: its branch joins this one.
    const from = mindTree(doc, n.root), source = from && under(from).find((m) => m.id === id);
    if (!source) return null;
    node = copyOf(source);
    if (n.line) d.line.set(id, n.line);
    for (const m of under(node)) { const line = forest.nodes.get(m.id as ShapeId)?.line; if (line && m !== node) d.line.set(m.id, line); }
  }
  const parent = d.at.get(target), moved = node;
  if (!parent) return null;
  const top = parent === d.tree, branch = under(node);
  for (const m of branch) { d.prev.delete(m.id); delete m.side; }
  unfold(ctx, d, target);

  const upright = d.dir === "down" || d.dir === "up", box = d.prev.get(d.root);
  if (top && d.dir === "both") node.side = at && box ? (at.x < box.x + box.w / 2 ? "left" : "right") : (emptierSide(d) ?? "right");
  let place = parent.children.length;
  if (at) {
    const before = parent.children.findIndex((c) => {
      const b = d.prev.get(c.id);
      return !!b && c.side === moved.side && (upright ? at.x < b.x + b.w / 2 : at.y < b.y + b.h / 2);
    });
    if (before >= 0) place = before;
  }
  parent.children.splice(place, 0, node);
  index(d, node, parent);

  const stays = top && n.parent === d.root;
  const fill = stays ? s.fill : top ? branchFill(ctx, d, node) : fillOf(ctx, d, target);
  for (const m of branch) {
    const b = doc.get(m.id as ShapeId);
    if (!isMindNode(b) || b.fill === fill) continue;
    patch(d, m.id as ShapeId, { fill, ...(b.stroke === "none" ? {} : { stroke: fill }) });
    d.fills.set(m.id, fill);
  }
  return { ops: settle(ctx, d), select: id };
}

/** `id` and its branch cut loose as a map of their own, growing the way the map they left does. Null for a root. */
export function detachOps(ctx: MindCtx, id: ShapeId): MindEdit | null {
  const { doc } = ctx, n = mindForest(doc).nodes.get(id), s = doc.get(id);
  if (!n?.line || !isMindNode(s)) return null;
  const dir = dirOfRoot(doc.get(n.root));
  const ops: DocOp[] = [{ op: "delete", id: n.line }];
  if (dirOfRoot(s) !== dir) ops.push({ op: "update", id, patch: { mind: marked(s, { dir }) } });
  return { ops, select: id };
}

/** The map `id` is in set to grow another way, and laid out afresh around its root. */
export function directionOps(ctx: MindCtx, id: ShapeId, dir: MindDir): MindEdit | null {
  const { doc } = ctx, n = mindForest(doc).nodes.get(id), root = n && doc.get(n.root);
  if (!n || !isMindNode(root) || dirOfRoot(root) === dir) return null;
  const d = draftOf(doc, n.root);
  if (!d) return null;
  d.dir = dir;
  patch(d, n.root, { mind: marked(root, { dir }) });
  for (const m of d.at.values()) { if (m !== d.tree) d.prev.delete(m.id); delete m.side; }
  return { ops: settle(ctx, d), select: id };
}

// ---------------------------------------------------------------- reading

export type Arrow = "left" | "right" | "up" | "down";

/** The node an arrow key leads to from `id`, as the map is drawn: toward the children, back to the parent, or along the siblings. */
export function arrowTarget(doc: Doc, id: ShapeId, arrow: Arrow): ShapeId | null {
  const n = mindForest(doc).nodes.get(id), tree = n && mindTree(doc, n.root);
  return tree ? (step(tree, id, arrow, dirOfRoot(doc.get(n.root))) as ShapeId | null) : null;
}

/** What is dragged with these: under each node, its whole branch (under a root, the whole map). */
export function carried(doc: Doc, ids: readonly ShapeId[]): ShapeId[] {
  const forest = mindForest(doc);
  if (!ids.some((id) => forest.nodes.has(id))) return [...ids];
  const out = new Set<ShapeId>(ids);
  for (const id of ids) if (forest.nodes.has(id)) for (const s of subtreeOf(forest, id)) out.add(s);
  return [...out];
}

/**
 * The node a dragged node would hang from if dropped with its middle at `at` (canvas coordinates): the one under that
 * point, the nearest when several are, never one of its own branch or in another frame. Null over empty space.
 */
export function dropTarget(doc: Doc, id: ShapeId, at: Pt, rectOf: (id: ShapeId) => Rect | undefined): ShapeId | null {
  const forest = mindForest(doc), s = doc.get(id);
  if (!forest.nodes.has(id) || !isMindNode(s)) return null;
  const own = new Set(subtreeOf(forest, id));
  let best: ShapeId | null = null, near = Infinity;
  for (const other of forest.nodes.keys()) {
    if (own.has(other) || forest.hidden.has(other) || (doc.get(other) as BoxShape).parent.id !== s.parent.id) continue;
    const r = rectOf(other);
    if (!r || at.x < r.x || at.y < r.y || at.x > r.x + r.w || at.y > r.y + r.h) continue;
    const far = Math.hypot(at.x - (r.x + r.w / 2), at.y - (r.y + r.h / 2));
    if (far < near) { best = other; near = far; }
  }
  return best;
}

// ---------------------------------------------------------------- outlines

/** An outline as a new two-sided map on the board, a colour to each top-level branch. Null when the text has no line to read. */
export function outlineOps(text: string, target: BoardTarget): { placed: PlaceResult; left: number } | null {
  const read = parseOutline(text);
  if (!read) return null;
  read.tree.shape = "pill";
  read.tree.color = "neutral";
  read.tree.children.forEach((branch, i) => {
    const color = BRANCH_COLORS[i % BRANCH_COLORS.length] ?? BRANCH_COLORS[0];
    for (const m of under(branch)) m.color = color;
  });
  return { placed: treeToBoard(read.tree, target, { direction: "both" }), left: read.left };
}

/** The branch under `id` as an outline (the whole map from its root). Null when `id` is not a node. */
export function outlineOf(doc: Doc, id: ShapeId): string | null {
  const n = mindForest(doc).nodes.get(id), tree = n && mindTree(doc, n.root);
  const node = tree && under(tree).find((m) => m.id === id);
  return node ? toOutline(node) : null;
}
