// The bridge between the neutral graph types (graph/types.ts) and the board (model.ts), both ways. A `Graph` or a
// `TreeNode` goes on as ops for one `transact`: a box per node, a frame per group with its members inside, a connector
// per edge. A set of shapes comes back as the `Graph` they form. Pure: the ids, the text measure and the place all come
// from whoever calls, and a diagram that does not fit the room is refused whole, never written in part.
//
// What the board cannot say is written as the nearest thing it can, and counted (`Losses`): a hidden edge (it shapes the
// layout and is not drawn) writes nothing. A circle or a cross at an end is a mark of the line's (drawStyle.ts), and an end the
// text has no word for goes out as an arrow. An edge from a node to itself writes nothing either: a connector joins two different shapes (model.ts
// `validConnector`). A dashed or thick line is kept as the connector's `line`.
import { capacity } from "./collab";
import { markOf } from "./drawStyle";
import { between } from "./fractional";
import { layoutGraph, type LayoutOptions } from "./graph/layout";
import { nodeSize, type Measure } from "./graph/measure";
import { layoutMindMap, type MindMapOptions } from "./graph/mindmap";
import {
  GRAPH_COLORS, NODE_SHAPES, validGraph, validTree, walkTree,
  type Arrowhead, type Box, type Direction, type Graph, type GraphColor, type GraphEdge, type GraphGroup, type GraphNode,
  type NodeShape, type Size, type TreeNode,
} from "./graph/types";
import { artName, isArtKind } from "./art";
import { defaultFillOf, kindName } from "./kinds";
import {
  CONNECTOR_STROKE, DEFAULT_FILL, MAX_TEXT, attached, edgePos, isBox, isConnector, withContents,
  type BoxKind, type BoxShape, type Connector, type Doc, type DocOp, type Fill, type Head, type Mark, type ParentId, type Rect, type Shape,
  type ShapeId, type Side, type Tree,
} from "./model";
import { FRAME_LABEL, cutText } from "./textLayout";
import { apply, localMatrix, type Pt } from "./transform";

// ---------------------------------------------------------------- the mapping

/** The board kind a graph node is drawn as. Every node shape has a box kind of the same name. */
export const kindOfNode = (shape: NodeShape | undefined): BoxKind => (shape && NODE_SHAPES.includes(shape) ? shape : "rect");

/** The graph shape a box stands for, or null for a kind with no graph meaning (a frame is a group, text is a note). */
export const nodeOfKind = (kind: BoxKind): NodeShape | null => ((NODE_SHAPES as readonly string[]).includes(kind) ? (kind as NodeShape) : null);

/** A node's fill and stroke: its colour as a theme fill, else what a shape of its kind is drawn with. A sticky has no outline. */
export function fillOfNode(kind: BoxKind, color: GraphColor | undefined): { fill: Fill; stroke: Fill } {
  if (!color || !GRAPH_COLORS.includes(color)) return defaultFillOf(kind);
  return { fill: color, stroke: kind === "sticky" ? "none" : color };
}

/** A box's colour as a graph says it: nothing when it is its kind's own, or has no fill at all. */
export function colorOfBox(s: Pick<BoxShape, "kind" | "fill">): GraphColor | undefined {
  if (s.fill === defaultFillOf(s.kind).fill || !(GRAPH_COLORS as readonly string[]).includes(s.fill)) return undefined;
  return s.fill as GraphColor;
}

/** A connector's head for an edge's; `marksOf` says when it is not a plain arrow. */
export const headOfArrow = (a: Arrowhead): Head => (a === "none" ? "none" : "arrow");
const MARK_OF: Partial<Record<Arrowhead, Mark>> = { circle: "dot", cross: "cross" };
/** The marks at the ends of a line drawn for an edge that ends in a circle or a cross: only those that do. */
export const marksOf = (e: Pick<GraphEdge, "head" | "tail">): Pick<Connector, "fromMark" | "toMark"> => {
  const from = MARK_OF[e.tail ?? "none"], to = MARK_OF[e.head ?? "arrow"];
  return { ...(from ? { fromMark: from } : {}), ...(to ? { toMark: to } : {}) };
};
/** The nearest end a diagram's text can say for what a line has there. */
const arrowOf = (c: Connector, end: "from" | "to"): Arrowhead => { const mark = markOf(c, end); return mark === "none" ? "none" : mark === "dot" ? "circle" : mark === "cross" ? "cross" : "arrow"; };

// ---------------------------------------------------------------- onto the board

/** Where a diagram goes, and what writing it needs from the app. */
export interface BoardTarget {
  /** The board as it is now. */
  doc: Doc;
  tree: Tree;
  /** The frame the diagram goes in, or the root. */
  parent: ParentId;
  /** A point in that parent's space. */
  anchor: Pt;
  /** What of the diagram sits on the anchor. Default: its centre. */
  align?: "center" | "top-left";
  /** A new shape id each call. Called only once the diagram is known to fit. */
  nextId: () => ShapeId;
  /** The width of a line of text at the canvas text size. Default: an estimate (graph/measure.ts). */
  measure?: Measure;
}

/** What the board could not say as written. Each is a count of edges or nodes. */
export interface Losses {
  /** Hidden edges, left out. */
  hidden: number;
  /** Edges from a node to itself, left out. */
  loops: number;
  /** Nodes folded away under a collapsed one, left out. */
  folded: number;
  /** Labels cut to the board's text limit. */
  clipped: number;
}

export interface PlacedDiagram {
  ok: true;
  /** For one `transact`: every shape is a create. */
  ops: DocOp[];
  /** Graph node id to the box made for it. */
  nodes: Map<string, ShapeId>;
  /** Graph group id to the frame made for it. */
  groups: Map<string, ShapeId>;
  /** The connectors, in the order of the edges that have one. */
  lines: ShapeId[];
  /** What to select: the outermost shapes made, in paint order (a frame stands for what is inside it). */
  top: ShapeId[];
  /** The diagram's box in the parent's space. */
  bounds: Rect;
  losses: Losses;
}

/** Why nothing was written. `message` is for the person. */
export interface Refused {
  ok: false;
  reason: "full" | "empty" | "invalid";
  message: string;
  /** The shapes the diagram needs and the room left, when it is "full". */
  needed?: number;
  free?: number;
}

export type PlaceResult = PlacedDiagram | Refused;

const noLosses = (): Losses => ({ hidden: 0, loops: 0, folded: 0, clipped: 0 });

/** Whether anything was lost, and the words for it ("1 hidden edge left out"), or "". */
export function lossWords(l: Losses): string {
  const n = (count: number, one: string, many: string) => (count ? [`${count} ${count === 1 ? one : many}`] : []);
  return [
    ...n(l.hidden, "hidden edge left out", "hidden edges left out"),
    ...n(l.loops, "self-loop left out", "self-loops left out"),
    ...n(l.folded, "folded node left out", "folded nodes left out"),
    ...n(l.clipped, "label shortened", "labels shortened"),
  ].join(", ");
}

/** An edge the board draws: not hidden, between two different nodes. */
const drawn = (e: GraphEdge): boolean => e.line !== "hidden" && e.from !== e.to;

/** The shapes a graph becomes: a box per node, a frame per group, a connector per edge that is drawn. */
export function graphCost(graph: Graph): { nodes: number; groups: number; edges: number; total: number } {
  const nodes = graph.nodes.length, groups = graph.groups?.length ?? 0, edges = graph.edges.filter(drawn).length;
  return { nodes, groups, edges, total: nodes + groups + edges };
}

/** The shapes a tree becomes: a box per node in view and a connector to each from its parent. */
export function treeCost(tree: TreeNode): { nodes: number; edges: number; total: number } {
  let nodes = 0;
  const stack = [tree];
  for (let n = stack.pop(); n; n = stack.pop()) { nodes++; if (!n.collapsed) for (const c of n.children) stack.push(c); }
  return { nodes, edges: nodes - 1, total: nodes * 2 - 1 };
}

/** The refusal for a diagram of `needed` shapes on a board of `size`, or null when it fits (the rule App.tsx `fits` keeps). */
export function refusalFor(size: number, needed: number): Refused | null {
  if (needed <= 0) return { ok: false, reason: "empty", message: "There is nothing to add: the diagram has no nodes." };
  const cap = capacity(size + needed - 1);
  if (cap.state !== "full") return null;
  const free = Math.max(0, cap.max - size);
  return {
    ok: false, reason: "full", needed, free,
    message: `This diagram needs ${needed} shapes and the board has room for ${free} (it holds ${cap.max}). Delete some shapes or import a smaller diagram.`,
  };
}

/**
 * Whether a placed diagram sits inside the frame it was put in. One that does not is better on the board itself: in a
 * frame, the part past its edge would be painted under the next frame along.
 */
export function insideFrame(doc: Doc, parent: ParentId, b: Box): boolean {
  const f = parent === "root" ? undefined : doc.get(parent);
  return !f || !isBox(f) || (b.x >= 0 && b.y >= 0 && b.x + b.w <= f.w && b.y + b.h <= f.h);
}

/** Hands out positions in a parent, each in front of the last: after everything there now, or first in a new frame. */
function fronts(doc: Doc, tree: Tree, fresh: ReadonlySet<ParentId>): (parent: ParentId) => string {
  const last = new Map<ParentId, string>();
  return (parent) => {
    const prev = last.get(parent);
    const pos = prev ? between(prev, null) : fresh.has(parent) ? between(null, null) : edgePos(doc, tree, parent, "front");
    last.set(parent, pos);
    return pos;
  };
}

interface Writer { ops: DocOp[]; losses: Losses; text: (label: string) => string }

function writer(): Writer {
  const losses = noLosses();
  return { ops: [], losses, text: (label) => { if (label.length <= MAX_TEXT) return label; losses.clipped++; return cutText(label, MAX_TEXT); } };
}

const whole = (n: number): number => (Number.isFinite(n) ? Math.round(n) : 0);

function box(kind: BoxKind, parent: BoxShape["parent"], b: Box, off: Pt, fills: { fill: Fill; stroke: Fill }, text: string): BoxShape {
  return {
    kind, parent, x: whole(b.x - off.x), y: whole(b.y - off.y), w: Math.max(1, whole(b.w)), h: Math.max(1, whole(b.h)), rot: 0,
    ...fills, ...(text ? { text } : {}),
  };
}

/** Where the layout's own origin goes so the diagram sits on the anchor. */
function shiftOf(bounds: Box, target: BoardTarget): Pt {
  const centre = target.align !== "top-left";
  return { x: Math.round(target.anchor.x - bounds.x - (centre ? bounds.w / 2 : 0)), y: Math.round(target.anchor.y - bounds.y - (centre ? bounds.h / 2 : 0)) };
}

/**
 * A graph as shapes: a box per node sized to its label, a frame per group holding its members (and the groups nested
 * in it), a connector per edge on the sides the layout chose. Nothing is written when the graph is not a usable one or
 * the board has no room for all of it.
 */
export function graphToBoard(graph: Graph, target: BoardTarget, opts: LayoutOptions = {}): PlaceResult {
  const bad = validGraph(graph);
  if (bad) return { ok: false, reason: "invalid", message: `This diagram cannot be drawn: ${bad}.` };
  const cost = graphCost(graph);
  const refused = cost.nodes === 0 && cost.groups === 0 ? refusalFor(target.doc.size, 0) : refusalFor(target.doc.size, cost.total);
  if (refused) return refused;

  const measure = target.measure;
  const sizeOf = opts.sizeOf ?? ((n: GraphNode): Size => n.size ?? nodeSize(n.label, n.shape, measure));
  const layout = layoutGraph(graph, { ...opts, sizeOf });
  const shift = shiftOf(layout.bounds, target);
  const w = writer();

  // Ids first: a member's parent is its group's frame, which may come later in the list.
  const groups = new Map<string, ShapeId>(), nodes = new Map<string, ShapeId>();
  const byGroup = new Map<string, GraphGroup>();
  for (const g of graph.groups ?? []) { groups.set(g.id, target.nextId()); byGroup.set(g.id, g); }
  for (const n of graph.nodes) nodes.set(n.id, target.nextId());
  const pos = fronts(target.doc, target.tree, new Set(groups.values()));
  const origin = (group: string | undefined): Pt => { const b = group === undefined ? undefined : layout.groups.get(group); return b ?? { x: -shift.x, y: -shift.y }; };
  const home = (group: string | undefined): ParentId => (group !== undefined && groups.get(group)) || target.parent;
  const top: ShapeId[] = [];

  for (const g of graph.groups ?? []) {
    const b = layout.groups.get(g.id), id = groups.get(g.id);
    if (!b || !id) continue;
    const parent = home(g.parent);
    w.ops.push({ op: "create", id, shape: box("frame", { id: parent, pos: pos(parent) }, b, origin(g.parent), DEFAULT_FILL.frame, w.text(g.label)) });
    if (parent === target.parent) top.push(id);
  }
  for (const n of graph.nodes) {
    const b = layout.nodes.get(n.id), id = nodes.get(n.id);
    if (!b || !id) continue;
    const parent = home(n.group), kind = kindOfNode(n.shape);
    w.ops.push({ op: "create", id, shape: box(kind, { id: parent, pos: pos(parent) }, b, origin(n.group), fillOfNode(kind, n.color), w.text(n.label)) });
    if (parent === target.parent) top.push(id);
  }

  /** A group and the groups around it, innermost first. */
  const chain = (group: string | undefined): string[] => {
    const out: string[] = [];
    for (let g = group; g !== undefined && byGroup.has(g) && !out.includes(g); g = byGroup.get(g)?.parent) out.push(g);
    return out;
  };
  const groupOf = new Map(graph.nodes.map((n) => [n.id, n.group]));
  const lines: ShapeId[] = [];
  graph.edges.forEach((e, i) => {
    if (e.line === "hidden") { w.losses.hidden++; return; }
    if (e.from === e.to) { w.losses.loops++; return; }
    const from = nodes.get(e.from), to = nodes.get(e.to);
    if (!from || !to) return;
    // It lives in the innermost frame both ends share, so it moves with that frame and paints over its members.
    const around = chain(groupOf.get(e.to)), shared = chain(groupOf.get(e.from)).find((g) => around.includes(g));
    const parent = home(shared), sides = layout.edges[i], id = target.nextId();
    const line: Connector = {
      kind: "connector", parent: { id: parent, pos: pos(parent) },
      from: { shape: from, side: sides?.fromSide ?? "auto" }, to: { shape: to, side: sides?.toSide ?? "auto" },
      route: "elbow", fromHead: headOfArrow(e.tail ?? "none"), toHead: headOfArrow(e.head ?? "arrow"), stroke: CONNECTOR_STROKE,
      // Written only when it is not plain: a build from before `line` refuses a connector that carries the key.
      ...(e.line === "dashed" || e.line === "thick" ? { line: e.line } : {}),
      ...marksOf(e),
      ...(e.label ? { text: w.text(e.label) } : {}),
    };
    w.ops.push({ op: "create", id, shape: line });
    lines.push(id);
    if (parent === target.parent) top.push(id);
  });

  const b = layout.bounds;
  return { ok: true, ops: w.ops, nodes, groups, lines, top, bounds: { x: b.x + shift.x, y: b.y + shift.y, w: b.w, h: b.h }, losses: w.losses };
}

/** The sides a branch leaves its parent and enters its child by: across the gap between them, sideways before up or down. */
export function branchSides(parent: Box, child: Box): { from: Side; to: Side } {
  if (child.x >= parent.x + parent.w) return { from: "right", to: "left" };
  if (child.x + child.w <= parent.x) return { from: "left", to: "right" };
  return child.y >= parent.y ? { from: "bottom", to: "top" } : { from: "top", to: "bottom" };
}

/**
 * A mind map as shapes: a box per node where the tidy layout puts it, and a plain line from each parent to each child.
 * Every box carries the `mind` mark and the root says where the map grows, so the board reads it back as a mind map (mindTree.ts).
 * Nodes folded away under a collapsed one are not drawn (and are counted in `losses.folded`). `groups` is empty.
 */
export function treeToBoard(tree: TreeNode, target: BoardTarget, opts: MindMapOptions = {}): PlaceResult {
  const bad = validTree(tree);
  if (bad) return { ok: false, reason: "invalid", message: `This mind map cannot be drawn: ${bad}.` };
  const cost = treeCost(tree);
  const refused = refusalFor(target.doc.size, cost.total);
  if (refused) return refused;

  const measure = target.measure;
  const sizeOf = opts.sizeOf ?? ((n: TreeNode): Size => n.size ?? nodeSize(n.label, n.shape ?? "rect", measure));
  const layout = layoutMindMap(tree, { ...opts, sizeOf });
  const direction = opts.direction ?? "right";
  const shift = shiftOf(layout.bounds, target), off = { x: -shift.x, y: -shift.y };
  const w = writer();
  w.losses.folded = walkTree(tree).length - cost.nodes;

  const nodes = new Map<string, ShapeId>(), lines: ShapeId[] = [], top: ShapeId[] = [];
  const pos = fronts(target.doc, target.tree, new Set());
  const seen: { node: TreeNode; parent: TreeNode | null }[] = [];
  const stack: { node: TreeNode; parent: TreeNode | null }[] = [{ node: tree, parent: null }];
  for (let at = stack.pop(); at; at = stack.pop()) {
    if (!layout.boxes.has(at.node.id)) continue;
    seen.push(at);
    if (!at.node.collapsed) for (const child of [...at.node.children].reverse()) stack.push({ node: child, parent: at.node });
  }
  for (const { node } of seen) {
    const b = layout.boxes.get(node.id);
    if (!b) continue;
    const id = target.nextId(), kind = kindOfNode(node.shape);
    nodes.set(node.id, id);
    const made = box(kind, { id: target.parent, pos: pos(target.parent) }, b, off, fillOfNode(kind, node.color), w.text(node.label));
    w.ops.push({ op: "create", id, shape: { ...made, mind: node === tree && direction !== "both" ? { dir: direction } : {} } });
    top.push(id);
  }
  for (const { node, parent } of seen) {
    if (!parent) continue;
    const a = layout.boxes.get(parent.id), b = layout.boxes.get(node.id), from = nodes.get(parent.id), to = nodes.get(node.id);
    if (!a || !b || !from || !to) continue;
    const sides = branchSides(a, b), id = target.nextId();
    const line: Connector = {
      kind: "connector", parent: { id: target.parent, pos: pos(target.parent) },
      from: { shape: from, side: sides.from }, to: { shape: to, side: sides.to },
      route: "elbow", fromHead: "none", toHead: "none", stroke: CONNECTOR_STROKE,
    };
    w.ops.push({ op: "create", id, shape: line });
    lines.push(id);
    top.push(id);
  }
  const b = layout.bounds;
  return { ok: true, ops: w.ops, nodes, groups: new Map(), lines, top, bounds: { x: b.x + shift.x, y: b.y + shift.y, w: b.w, h: b.h }, losses: w.losses };
}

// ---------------------------------------------------------------- back to a graph

/** Shapes that are on the board and not in the graph, by why. */
export interface Skipped {
  /** Connectors with a free end, or an end on a shape outside the set or on a frame. */
  connectors: number;
  /** Text shapes: notes beside a diagram, not nodes of it. */
  text: number;
  total: number;
}

export interface BoardGraph {
  graph: Graph;
  /** The graph id each shape was given ("n1", "g1"), for nodes and groups. */
  ids: Map<ShapeId, string>;
  skipped: Skipped;
}

/** The way most edges run, from where their ends are on the board: the direction a layout of this graph should take. */
function flowOf(runs: readonly Pt[]): Direction {
  let across = 0, down = 0;
  for (const r of runs) { if (Math.abs(r.x) >= Math.abs(r.y)) across += Math.sign(r.x); else down += Math.sign(r.y); }
  if (Math.abs(across) > Math.abs(down)) return across < 0 ? "RL" : "LR";
  return down < 0 ? "BT" : "TB";
}

/**
 * The graph these shapes form, with everything inside a frame among them: a box is a node (its kind the shape, its
 * colour when it is not the kind's own, its size as drawn), a frame is a group, a connector with both ends on nodes of
 * the set is an edge. Nodes come in paint order, so a diagram put on the board comes back in the order it was written.
 * Rotation, exact positions, the sides and route of a connector and its colour are not part of a graph.
 */
export function boardToGraph(doc: Doc, tree: Tree, ids: Iterable<ShapeId>): BoardGraph {
  const set = new Set(withContents(tree, [...ids].filter((id) => doc.has(id))));
  const order = tree.order.filter((id) => set.has(id));
  const names = new Map<ShapeId, string>();
  const skipped: Skipped = { connectors: 0, text: 0, total: 0 };
  const nodes: GraphNode[] = [], groups: GraphGroup[] = [], edges: GraphEdge[] = [];
  const nodeIds = new Set<ShapeId>();
  let n = 0, g = 0;
  for (const id of order) { if (doc.get(id)?.kind === "frame") names.set(id, `g${++g}`); }
  /** The nearest frame around a shape that is in the set. */
  const groupOf = (id: ShapeId): string | undefined => {
    const seen = new Set<ShapeId>();
    for (let p = tree.parents.get(id); p && p !== "root" && !seen.has(p); p = tree.parents.get(p)) { seen.add(p); const name = names.get(p); if (name) return name; }
    return undefined;
  };
  const joined = new Set<ShapeId>();
  for (const id of order) { const c = doc.get(id); if (isConnector(c)) for (const e of [c.from, c.to]) if (attached(e)) joined.add(e.shape); }
  for (const id of order) {
    const s = doc.get(id) as Shape;
    if (!isBox(s)) continue;
    const parent = groupOf(id);
    if (s.kind === "frame") {
      const group = names.get(id);
      if (group) groups.push({ id: group, label: s.text?.trim() || FRAME_LABEL.fallback, ...(parent ? { parent } : {}) });
      continue;
    }
    // An icon or a sticker is part of a diagram only where a line joins it, and is a box with its name there.
    const art = isArtKind(s.kind) && joined.has(id) ? artName(s) ?? kindName(s.kind) : null, shape = art ? "rect" : nodeOfKind(s.kind);
    if (!shape) { skipped.text++; continue; }
    const name = `n${++n}`, color = colorOfBox(s);
    names.set(id, name);
    nodeIds.add(id);
    nodes.push({ id: name, label: art ?? s.text ?? "", shape, ...(color ? { color } : {}), size: { w: s.w, h: s.h }, ...(parent ? { group: parent } : {}) });
  }
  const runs: Pt[] = [];
  const centre = (id: ShapeId): Pt => {
    const node = doc.get(id);
    if (!isBox(node)) return { x: 0, y: 0 };
    let p = { x: node.w / 2, y: node.h / 2 };
    const seen = new Set<ShapeId>();
    for (let at: ParentId | undefined = id; at && at !== "root" && !seen.has(at); at = tree.parents.get(at)) {
      seen.add(at);
      const s = doc.get(at);
      if (!isBox(s)) break;
      p = apply(localMatrix(s), p);
    }
    return p;
  };
  for (const id of order) {
    const s = doc.get(id);
    if (!isConnector(s)) continue;
    if (!attached(s.from) || !attached(s.to) || !nodeIds.has(s.from.shape) || !nodeIds.has(s.to.shape)) { skipped.connectors++; continue; }
    const label = s.text?.trim(), from = names.get(s.from.shape), to = names.get(s.to.shape);
    if (!from || !to) { skipped.connectors++; continue; }
    const head = arrowOf(s, "to"), tail = arrowOf(s, "from");
    edges.push({
      from, to, ...(label ? { label } : {}),
      ...(head === "arrow" ? {} : { head }), ...(tail === "none" ? {} : { tail }),
      ...(s.line ? { line: s.line } : {}),
    });
    const a = centre(s.from.shape), b = centre(s.to.shape);
    runs.push({ x: b.x - a.x, y: b.y - a.y });
  }
  skipped.total = skipped.connectors + skipped.text;
  return { graph: { direction: flowOf(runs), nodes, edges, ...(groups.length ? { groups } : {}) }, ids: names, skipped };
}
