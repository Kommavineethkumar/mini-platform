// Refining a diagram that is already on the board (Labs: `labsDiagram`). The shapes are read as a graph and sent as
// Mermaid; the graph that comes back is not drawn afresh but diffed against the one that went out, by node id:
//
//   a node in both     its shape stays, with its id, its place and whatever hangs off it; only a changed label or
//                      outline is written
//   a node only in new a new shape, laid out beside the kept node it is nearest to in the new graph
//   a node only in old its shape and the connectors on it are deleted
//   edges              matched by the two nodes they join; the rest are created or deleted
//
// All of it is one `transact`. Before any of it, the shapes are compared with what they were when the request went out:
// if a teammate changed or removed one meanwhile, nothing is written and the person is told. Moving or resizing a shape
// is not such a change, since a refine never writes where a kept shape is.
//
// Frames stay as they are: a new node goes into the frame of the shape it is placed beside. Pure, no DOM.
import { between } from "./fractional";
import { parseFlowchart, serializeFlowchart } from "./graph/mermaid";
import type { Measure } from "./graph/measure";
import { validGraph, type Graph, type GraphEdge, type GraphNode, type TreeNode } from "./graph/types";
import { boardToGraph, colorOfBox, fillOfNode, graphToBoard, headOfArrow, kindOfNode, marksOf, refusalFor, type Refused, type Skipped } from "./graphBoard";
import {
  MAX_TEXT, attached, boxOf, buildTree, edgePos, isBox, isConnector, removeOps, withContents,
  type BoxShape, type Connector, type Doc, type DocOp, type ParentId, type Shape, type ShapeId, type Tree,
} from "./model";
import { cutText } from "./textLayout";

/** A diagram as it was on the board when a refine was asked for. */
export interface RefineBase {
  graph: Graph;
  /** The Mermaid that is sent. */
  text: string;
  /** The graph the Mermaid reads back as: what the model was shown, so what its answer is compared with. */
  seen: Graph;
  /** The shape behind each node id. */
  shapes: Map<string, ShapeId>;
  /** The connector behind each of `graph.edges`, in their order. */
  lines: ShapeId[];
  /** Each of those shapes and connectors as it was, less where it sits. */
  stamp: Map<ShapeId, string>;
  /** Attached connectors that a node removal might delete, even if outside the Mermaid selection. */
  attachmentStamp: Map<ShapeId, string>;
  skipped: Skipped;
}

/** What of a shape a teammate's edit can change under a refine: everything but a box's place and size. */
function stampOf(s: Shape): string {
  if (isConnector(s)) return JSON.stringify(["line", attached(s.from) ? s.from.shape : null, attached(s.to) ? s.to.shape : null, s.fromHead, s.toHead, s.text ?? "", s.line ?? "", s.stroke, s.route, ...[s.curve, s.fromMark, s.toMark, s.weight, s.dash].map((v) => v ?? "")]);
  return JSON.stringify(["box", s.kind, s.fill, s.stroke, s.text ?? "", ...[s.weight, s.dash, s.corners, s.sheer, s.shadow].map((v) => v ?? "")]);
}

const edgeKey = (from: string, to: string): string => `${from}\n${to}`;
/** An edge the board draws: not hidden, and between two different nodes. */
const drawn = (e: GraphEdge): boolean => e.line !== "hidden" && e.from !== e.to;

/** The selection read for a refine, or null when it holds no shape a graph can carry. */
export function refineBase(doc: Doc, tree: Tree, ids: readonly ShapeId[]): RefineBase | null {
  const { graph, ids: names, skipped } = boardToGraph(doc, tree, ids);
  if (!graph.nodes.length) return null;
  const text = serializeFlowchart(graph);
  const back = parseFlowchart(text);
  const nodeIds = new Set(graph.nodes.map((n) => n.id));
  const shapes = new Map<string, ShapeId>();
  for (const [id, name] of names) if (nodeIds.has(name)) shapes.set(name, id);
  // The connectors between those shapes, queued by the nodes they join, in the order the graph's edges were read.
  const queues = new Map<string, ShapeId[]>();
  for (const id of withContents(tree, [...ids])) {
    const s = doc.get(id);
    if (!isConnector(s) || !attached(s.from) || !attached(s.to)) continue;
    const from = names.get(s.from.shape), to = names.get(s.to.shape);
    if (!from || !to) continue;
    const key = edgeKey(from, to);
    queues.set(key, [...(queues.get(key) ?? []), id]);
  }
  const lines: ShapeId[] = [];
  for (const e of graph.edges) {
    const id = queues.get(edgeKey(e.from, e.to))?.shift();
    if (id) lines.push(id);
  }
  // An edge with no connector found would shift every later pairing: without all of them, edges are not diffed.
  const paired = lines.length === graph.edges.length;
  const stamp = new Map<ShapeId, string>();
  for (const id of [...shapes.values(), ...(paired ? lines : [])]) { const s = doc.get(id); if (s) stamp.set(id, stampOf(s)); }
  const attachmentStamp = new Map<ShapeId, string>();
  for (const { id } of removeOps(doc, tree, [...shapes.values()])) {
    const s = doc.get(id);
    if (isConnector(s)) attachmentStamp.set(id, stampOf(s));
  }
  const seen = back.ok && back.value.nodes.length === graph.nodes.length && back.value.edges.length === graph.edges.length ? back.value : graph;
  return { graph: paired ? graph : { ...graph, edges: [] }, text, seen: paired ? seen : { ...seen, edges: [] }, shapes, lines: paired ? lines : [], stamp, attachmentStamp, skipped };
}

/** What a refine does to the board, counted. */
export interface Changes { kept: number; added: number; removed: number; relabelled: number; reshaped: number; linesAdded: number; linesRemoved: number; linesChanged: number }

export interface Refined {
  ok: true;
  /** For one `transact`. Empty when the answer changes nothing. */
  ops: DocOp[];
  /** The diagram's shapes afterwards: the kept and the new, to select. */
  select: ShapeId[];
  changes: Changes;
}
export interface RefineRefused { ok: false; reason: "changed" | Refused["reason"]; message: string }
export type RefineResult = Refined | RefineRefused;

export interface RefineTarget {
  doc: Doc;
  tree: Tree;
  nextId: () => ShapeId;
  measure?: Measure;
}

const GAP = 24;
const NUDGES = 12;
const overlaps = (a: Pick<BoxShape, "x" | "y" | "w" | "h">, b: Pick<BoxShape, "x" | "y" | "w" | "h">): boolean =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** How many of the shapes a refine was asked about are not as they were. */
export function changedSince(base: RefineBase, doc: Doc): number {
  let n = 0;
  for (const [id, was] of base.stamp) { const s = doc.get(id); if (!s || stampOf(s) !== was) n++; }
  return n;
}

/**
 * The ops that turn the diagram `base` was read from into `next`, or why they are not written: the shapes changed on the
 * board since, the board has no room for what is new, or `next` is not a graph.
 */
export function refineOps(base: RefineBase, next: Graph, target: RefineTarget): RefineResult {
  const bad = validGraph(next);
  if (bad) return { ok: false, reason: "invalid", message: `This diagram cannot be drawn: ${bad}.` };
  const moved = changedSince(base, target.doc);
  if (moved) {
    return { ok: false, reason: "changed", message: `${moved === 1 ? "A shape of this diagram was" : `${moved} shapes of this diagram were`} changed on the board while the request was out, so nothing was replaced. Ask again to refine the diagram as it is now.` };
  }
  const { doc, tree } = target;
  const nextIds = new Set(next.nodes.map((n) => n.id));
  const gone = [...base.shapes].filter(([name]) => !nextIds.has(name)).map(([, id]) => id);
  const deletes = new Set<ShapeId>(removeOps(doc, tree, gone).map((op) => op.id));
  // Deleting a node also deletes its current attachments, which can include work added after the ask.
  for (const id of deletes) {
    const s = doc.get(id);
    if (isConnector(s) && base.attachmentStamp.get(id) !== stampOf(s)) {
      return { ok: false, reason: "changed", message: "A connector on a shape this refinement would remove was added or changed on the board. Nothing was replaced. Ask again to refine the current diagram." };
    }
  }
  const changes: Changes = { kept: 0, added: 0, removed: gone.length, relabelled: 0, reshaped: 0, linesAdded: 0, linesRemoved: 0, linesChanged: 0 };

  // The new graph laid out on an empty board, for the size and relative place of what is new. Groups are left out, so
  // every box is in one space.
  const empty: Doc = new Map();
  const flat: Graph = { ...(next.direction ? { direction: next.direction } : {}), nodes: next.nodes.map(({ group: _group, ...n }) => n), edges: next.edges };
  const laid = graphToBoard(flat, { doc: empty, tree: buildTree(empty), parent: "root", anchor: { x: 0, y: 0 }, nextId: target.nextId, ...(target.measure ? { measure: target.measure } : {}) });
  if (!laid.ok) return { ok: false, reason: laid.reason, message: laid.message };
  const sketch = new Map<ShapeId, Shape>();
  for (const op of laid.ops) if (op.op === "create") sketch.set(op.id, op.shape);
  const sketchBox = (name: string): BoxShape | undefined => { const id = laid.nodes.get(name); const s = id ? sketch.get(id) : undefined; return isBox(s) ? s : undefined; };

  const seenNode = new Map(base.seen.nodes.map((n) => [n.id, n]));
  const real = new Map<string, ShapeId>();
  for (const n of next.nodes) { const id = base.shapes.get(n.id); if (id) real.set(n.id, id); }

  const updates: DocOp[] = [], creates: DocOp[] = [];
  // Kept nodes: the label and the outline, when the answer changed them.
  for (const n of next.nodes) {
    const id = real.get(n.id), was = seenNode.get(n.id), cur = id ? boxOf(doc, id) : undefined;
    if (!id || !cur) continue;
    changes.kept++;
    const patch: Partial<BoxShape> = {};
    if (was && n.label.trim() !== was.label.trim()) {
      patch.text = cutText(n.label, MAX_TEXT);
      const fit = sketchBox(n.id);
      if (fit && fit.w > cur.w) patch.w = fit.w;
      if (fit && fit.h > cur.h) patch.h = fit.h;
      changes.relabelled++;
    }
    if (was && kindOfNode(n.shape) !== kindOfNode(was.shape)) {
      patch.kind = kindOfNode(n.shape);
      Object.assign(patch, fillOfNode(patch.kind, colorOfBox(cur)));
      changes.reshaped++;
    }
    if (Object.keys(patch).length) updates.push({ op: "update", id, patch });
  }

  // New nodes. Each is placed as the sketch has it relative to the nearest kept node, in that node's frame.
  const near = new Map<string, string[]>();
  for (const e of next.edges) {
    near.set(e.from, [...(near.get(e.from) ?? []), e.to]);
    near.set(e.to, [...(near.get(e.to) ?? []), e.from]);
  }
  const nearestKept = (from: string): string | undefined => {
    const seen = new Set([from]);
    const queue = [from];
    // Reads what the loop adds: a breadth-first walk.
    for (const at of queue) {
      if (real.has(at) && base.shapes.has(at)) return at;
      for (const n of near.get(at) ?? []) if (!seen.has(n)) { seen.add(n); queue.push(n); }
    }
    return next.nodes.find((n) => base.shapes.has(n.id))?.id;
  };
  const boxAt = (id: ShapeId | undefined): BoxShape | undefined => (id === undefined ? undefined : boxOf(doc, id));
  const fallback = boxAt([...base.shapes.values()][0]);
  const last = new Map<ParentId, string>();
  const front = (parent: ParentId): string => {
    const prev = last.get(parent), pos = prev ? between(prev, null) : edgePos(doc, tree, parent, "front");
    last.set(parent, pos);
    return pos;
  };
  const taken = new Map<ParentId, Pick<BoxShape, "x" | "y" | "w" | "h">[]>();
  const boxesIn = (parent: ParentId) => {
    let list = taken.get(parent);
    if (!list) {
      list = (tree.children.get(parent) ?? []).filter((id) => !deletes.has(id)).map((id) => boxOf(doc, id)).filter((s): s is BoxShape => !!s && s.kind !== "frame");
      taken.set(parent, list);
    }
    return list;
  };
  const added: ShapeId[] = [];
  for (const n of next.nodes) {
    if (real.has(n.id)) continue;
    const id = laid.nodes.get(n.id), box = sketchBox(n.id);
    if (!id || !box) continue;
    const beside = nearestKept(n.id), anchor = beside ? boxAt(base.shapes.get(beside)) : undefined, from = beside ? sketchBox(beside) : undefined;
    const home = anchor ?? fallback;
    const parent = home?.parent.id ?? "root";
    const shape: BoxShape = {
      ...box, parent: { id: parent, pos: front(parent) },
      x: Math.round(box.x + (anchor && from ? anchor.x - from.x : (home?.x ?? 0) - laid.bounds.x)),
      y: Math.round(box.y + (anchor && from ? anchor.y - from.y : (home?.y ?? 0) - laid.bounds.y)),
    };
    const others = boxesIn(parent);
    for (let i = 0; i < NUDGES && others.some((o) => overlaps(shape, o)); i++) shape.y += shape.h + GAP;
    others.push(shape);
    creates.push({ op: "create", id, shape });
    real.set(n.id, id);
    added.push(id);
  }
  changes.added = added.length;

  // Edges, matched by the nodes they join. What is left of the old ones is deleted, of the new ones created.
  const parentOf = (name: string): ParentId | undefined => {
    const id = real.get(name);
    if (!id) return undefined;
    const made = creates.find((op) => op.id === id);
    return made && made.op === "create" ? made.shape.parent.id : doc.get(id)?.parent.id;
  };
  const old = new Map<string, number[]>();
  for (const [i, e] of base.graph.edges.entries()) old.set(edgeKey(e.from, e.to), [...(old.get(edgeKey(e.from, e.to)) ?? []), i]);
  let line = 0;
  for (const e of next.edges) {
    if (!drawn(e)) continue;
    const sketchId = laid.lines[line++];
    const i = old.get(edgeKey(e.from, e.to))?.shift();
    const id = i === undefined ? undefined : base.lines[i], cur = id ? doc.get(id) : undefined, was = i === undefined ? undefined : (base.seen.edges[i] ?? base.graph.edges[i]);
    if (id && isConnector(cur) && was && !deletes.has(id)) {
      const patch: Partial<Connector> = {};
      if ((e.label ?? "").trim() !== (was.label ?? "").trim()) patch.text = cutText(e.label ?? "", MAX_TEXT);
      if (headOfArrow(e.head ?? "arrow") !== headOfArrow(was.head ?? "arrow")) patch.toHead = headOfArrow(e.head ?? "arrow");
      if (headOfArrow(e.tail ?? "none") !== headOfArrow(was.tail ?? "none")) patch.fromHead = headOfArrow(e.tail ?? "none");
      const ends = marksOf(e), had = marksOf(was);
      for (const k of ["fromMark", "toMark"] as const) if (ends[k] !== had[k]) patch[k] = ends[k];
      if (Object.keys(patch).length) { updates.push({ op: "update", id, patch }); changes.linesChanged++; }
      continue;
    }
    const made = sketchId ? sketch.get(sketchId) : undefined, from = real.get(e.from), to = real.get(e.to);
    if (!sketchId || !isConnector(made) || !attached(made.from) || !attached(made.to) || !from || !to) continue;
    const a = parentOf(e.from), b = parentOf(e.to), parent: ParentId = a !== undefined && a === b ? a : "root";
    creates.push({ op: "create", id: sketchId, shape: { ...made, parent: { id: parent, pos: front(parent) }, from: { ...made.from, shape: from }, to: { ...made.to, shape: to } } });
    changes.linesAdded++;
  }
  for (const rest of old.values()) for (const i of rest) { const id = base.lines[i]; if (id && doc.has(id)) { deletes.add(id); changes.linesRemoved++; } }

  if (creates.length) {
    const refused = refusalFor(doc.size - deletes.size, creates.length);
    if (refused) return { ok: false, reason: refused.reason, message: refused.message };
  }
  const order = new Map(tree.order.map((id, i) => [id, i]));
  const removed: DocOp[] = [...deletes].sort((a, b) => (isConnector(doc.get(a)) ? 0 : 1) - (isConnector(doc.get(b)) ? 0 : 1) || (order.get(b) ?? 0) - (order.get(a) ?? 0)).map((id) => ({ op: "delete", id }));
  const select = [...next.nodes.map((n) => real.get(n.id)).filter((id): id is ShapeId => !!id)];
  return { ok: true, ops: [...updates, ...creates, ...removed], select, changes };
}

const count = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

/** "2 shapes added, 1 relabelled and 1 connector removed": what applying does, as the person reads it. Empty for nothing. */
export function changeWords(c: Changes): string {
  const parts = [
    ...(c.added ? [`${count(c.added, "shape", "shapes")} added`] : []),
    ...(c.removed ? [`${count(c.removed, "shape", "shapes")} removed`] : []),
    ...(c.relabelled ? [`${count(c.relabelled, "shape", "shapes")} relabelled`] : []),
    ...(c.reshaped ? [`${count(c.reshaped, "outline", "outlines")} changed`] : []),
    ...(c.linesAdded ? [`${count(c.linesAdded, "connector", "connectors")} added`] : []),
    ...(c.linesRemoved ? [`${count(c.linesRemoved, "connector", "connectors")} removed`] : []),
    ...(c.linesChanged ? [`${count(c.linesChanged, "connector", "connectors")} changed`] : []),
  ];
  return parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}` : (parts[0] ?? "");
}

/**
 * "Suggest children" as a refine: the one node of `base` with the first-level ideas of a mind map `tree` hung off it.
 * Only the labels are taken from the answer, so it cannot rename or remove the node it was asked about.
 */
export function childrenGraph(base: RefineBase, tree: TreeNode, max: number): Graph | null {
  const [root] = base.graph.nodes;
  if (!root || base.graph.nodes.length !== 1) return null;
  const labels = tree.children.map((c) => c.label.trim()).filter(Boolean).slice(0, max);
  if (!labels.length) return null;
  // A child is drawn in its parent's outline.
  const child = (label: string, i: number): GraphNode => ({ id: `c${i + 1}`, label, shape: root.shape });
  const nodes: GraphNode[] = [root, ...labels.map(child)];
  return { ...base.graph, nodes, edges: labels.map((_, i) => ({ from: root.id, to: `c${i + 1}`, head: "none" as const })) };
}
