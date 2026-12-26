// Neutral graph and tree types: what the Mermaid parser, the layout engines and the
// board agent all speak. Nothing here knows the document model, so a later step
// converts a `Graph` to shapes and connectors (and a group to a frame) and back.

import { MORE_KINDS, type MoreKind } from "../moreShapes";

export type NodeShape = "rect" | "pill" | "diamond" | "hexagon" | "cylinder" | "ellipse" | "sticky" | MoreKind;
export const NODE_SHAPES: readonly NodeShape[] = ["rect", "pill", "diamond", "hexagon", "cylinder", "ellipse", "sticky", ...MORE_KINDS];

/** Theme colour names, the drawable ones of the model's `FILLS`. */
export const GRAPH_COLORS = ["neutral", "accent", "ok", "progress", "danger", "private"] as const;
export type GraphColor = (typeof GRAPH_COLORS)[number];

/** Flow direction: top to bottom, bottom to top, left to right, right to left. */
export const DIRECTIONS = ["TB", "BT", "LR", "RL"] as const;
export type Direction = (typeof DIRECTIONS)[number];

export const ARROWHEADS = ["none", "arrow", "circle", "cross"] as const;
export type Arrowhead = (typeof ARROWHEADS)[number];

/** `hidden` is an edge that shapes the layout and is not drawn. */
export const LINE_STYLES = ["solid", "dashed", "thick", "hidden"] as const;
export type LineStyle = (typeof LINE_STYLES)[number];

export type Side = "top" | "right" | "bottom" | "left" | "auto";

export interface Size { w: number; h: number }
export interface Box { x: number; y: number; w: number; h: number }

export interface GraphNode {
  id: string;
  label: string;
  shape: NodeShape;
  color?: GraphColor;
  /** Absent: the layout measures the label. */
  size?: Size;
  /** The group that holds it; absent at the top level. */
  group?: string;
}

export interface GraphEdge {
  from: string;
  to: string;
  label?: string;
  /** The end at `to`. Absent means "arrow". */
  head?: Arrowhead;
  /** The end at `from`. Absent means "none". */
  tail?: Arrowhead;
  /** Absent means "solid". */
  line?: LineStyle;
}

/** A subgraph; becomes a frame. Ids share one namespace with nodes. */
export interface GraphGroup {
  id: string;
  label: string;
  parent?: string;
  /** Its own flow direction; absent inherits from the parent. */
  direction?: Direction;
}

export interface Graph {
  /** Absent means "TB". */
  direction?: Direction;
  nodes: GraphNode[];
  edges: GraphEdge[];
  groups?: GraphGroup[];
}

/** A mind map: a node with ordered children. */
export interface TreeNode {
  id: string;
  label: string;
  shape?: NodeShape;
  color?: GraphColor;
  size?: Size;
  /** Children are kept and not laid out. */
  collapsed?: boolean;
  /** For a child of the root in a two-sided map: the side it grows on. */
  side?: "left" | "right";
  children: TreeNode[];
}

export const MAX_NODES = 2000;
export const MAX_EDGES = 4000;
export const MAX_GROUPS = 200;
export const MAX_GROUP_DEPTH = 8;
export const MAX_TREE_DEPTH = 100;
/** The model's `MAX_TEXT`. */
export const MAX_LABEL = 4000;
export const MAX_ID = 128;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isId = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= MAX_ID;
const isLabel = (v: unknown): v is string => typeof v === "string" && v.length <= MAX_LABEL;
const oneOf = (list: readonly string[], v: unknown) => typeof v === "string" && list.includes(v);
const optional = (list: readonly string[], v: unknown) => v === undefined || oneOf(list, v);

function validSize(v: unknown): boolean {
  if (v === undefined) return true;
  if (!isObj(v)) return false;
  return [v.w, v.h].every((n) => typeof n === "number" && Number.isFinite(n) && n > 0 && n <= 1e5);
}

/**
 * Why a value is not a usable graph, or null when it is. For graphs that arrive
 * from outside (a model's reply, a paste): the engines take any `Graph` without
 * crashing, and this is the stricter check to run before turning one into shapes.
 */
export function validGraph(value: unknown): string | null {
  if (!isObj(value)) return "the graph is not an object";
  if (!optional(DIRECTIONS, value.direction)) return "unknown direction";
  const { nodes, edges, groups = [] } = value;
  if (!Array.isArray(nodes) || !Array.isArray(edges) || !Array.isArray(groups)) return "nodes, edges and groups must be lists";
  if (nodes.length > MAX_NODES) return "too many nodes";
  if (edges.length > MAX_EDGES) return "too many edges";
  if (groups.length > MAX_GROUPS) return "too many groups";

  const parent = new Map<string, string | undefined>();
  for (const g of groups) {
    if (!isObj(g) || !isId(g.id)) return "a group has no id";
    if (parent.has(g.id)) return `duplicate id "${g.id}"`;
    if (!isLabel(g.label)) return "a group label is missing or too long";
    if (g.parent !== undefined && !isId(g.parent)) return "a group parent is not an id";
    if (!optional(DIRECTIONS, g.direction)) return "unknown group direction";
    parent.set(g.id, g.parent as string | undefined);
  }
  for (const id of parent.keys()) {
    let depth = 1;
    for (let p = parent.get(id); p !== undefined; p = parent.get(p)) {
      if (!parent.has(p)) return `unknown group "${p}"`;
      if (++depth > MAX_GROUP_DEPTH) return "groups nest too deep or in a loop";
    }
  }

  const ids = new Set<string>();
  for (const n of nodes) {
    if (!isObj(n) || !isId(n.id)) return "a node has no id";
    if (ids.has(n.id) || parent.has(n.id)) return `duplicate id "${n.id}"`;
    ids.add(n.id);
    if (!isLabel(n.label)) return "a node label is missing or too long";
    if (!oneOf(NODE_SHAPES, n.shape)) return "unknown node shape";
    if (!optional(GRAPH_COLORS, n.color)) return "unknown node colour";
    if (!validSize(n.size)) return "a node size is not two positive numbers";
    if (n.group !== undefined && !(typeof n.group === "string" && parent.has(n.group))) return `unknown group "${String(n.group)}"`;
  }
  for (const e of edges) {
    if (!isObj(e)) return "an edge is not an object";
    if (typeof e.from !== "string" || !ids.has(e.from) || typeof e.to !== "string" || !ids.has(e.to)) return "an edge joins a node that is not in the graph";
    if (e.label !== undefined && !isLabel(e.label)) return "an edge label is too long";
    if (!optional(ARROWHEADS, e.head) || !optional(ARROWHEADS, e.tail)) return "unknown arrowhead";
    if (!optional(LINE_STYLES, e.line)) return "unknown line style";
  }
  return null;
}

/** Why a value is not a usable tree, or null when it is. Walks without recursion. */
export function validTree(value: unknown): string | null {
  const ids = new Set<string>();
  const stack: [unknown, number][] = [[value, 1]];
  for (let top = stack.pop(); top; top = stack.pop()) {
    const [n, depth] = top;
    if (!isObj(n) || !isId(n.id)) return "a node has no id";
    if (ids.has(n.id)) return `duplicate id "${n.id}"`;
    ids.add(n.id);
    if (ids.size > MAX_NODES) return "too many nodes";
    if (depth > MAX_TREE_DEPTH) return "the tree is too deep";
    if (!isLabel(n.label)) return "a node label is missing or too long";
    if (!optional(NODE_SHAPES, n.shape)) return "unknown node shape";
    if (!optional(GRAPH_COLORS, n.color)) return "unknown node colour";
    if (!validSize(n.size)) return "a node size is not two positive numbers";
    if (n.collapsed !== undefined && typeof n.collapsed !== "boolean") return "collapsed is not a flag";
    if (!optional(["left", "right"], n.side)) return "unknown side";
    if (!Array.isArray(n.children)) return "a node has no list of children";
    for (const c of n.children) stack.push([c, depth + 1]);
  }
  return null;
}

/** Every node of a tree, parents before children, siblings in order. No recursion. */
export function walkTree(tree: TreeNode): TreeNode[] {
  const out: TreeNode[] = [];
  const stack = [tree];
  for (let n = stack.pop(); n; n = stack.pop()) {
    out.push(n);
    for (let i = n.children.length - 1; i >= 0; i--) stack.push(n.children[i]);
  }
  return out;
}

/**
 * A tree as a graph: one node each (shape "rect" where the tree names none), one
 * plain line from each parent to each child in order, flowing left to right.
 * `collapsed` and `side` have no place in a graph and are dropped.
 */
export function treeToGraph(tree: TreeNode): Graph {
  const nodes: GraphNode[] = [];
  const edges: GraphEdge[] = [];
  for (const n of walkTree(tree)) {
    const node: GraphNode = { id: n.id, label: n.label, shape: n.shape ?? "rect" };
    if (n.color) node.color = n.color;
    if (n.size) node.size = { ...n.size };
    nodes.push(node);
  }
  for (const n of walkTree(tree)) for (const c of n.children) edges.push({ from: n.id, to: c.id, head: "none" });
  return { direction: "LR", nodes, edges };
}

/** Whether the edges make one rooted tree over every node: the case `graphToTree` keeps whole. */
export function isTree(graph: Graph): boolean {
  const n = graph.nodes.length;
  if (n === 0 || graph.edges.length !== n - 1) return false;
  const tree = graphToTree(graph);
  return tree !== null && walkTree(tree).length === n;
}

/**
 * The tree a graph spans from a root: the given one, else the first node nothing
 * points at, else the first node. Breadth first, so each node hangs from the
 * nearest parent, children in edge order. Nodes the root does not reach, and
 * edges that close a loop or give a second parent, are left out. Null when the
 * graph is empty or the root is not in it.
 */
export function graphToTree(graph: Graph, rootId?: string): TreeNode | null {
  const byId = new Map<string, GraphNode>();
  for (const n of graph.nodes) if (!byId.has(n.id)) byId.set(n.id, n);
  const out = new Map<string, string[]>();
  const pointedAt = new Set<string>();
  for (const e of graph.edges) {
    if (e.from === e.to || !byId.has(e.from) || !byId.has(e.to)) continue;
    const list = out.get(e.from);
    if (list) list.push(e.to); else out.set(e.from, [e.to]);
    pointedAt.add(e.to);
  }
  const start = rootId !== undefined ? byId.get(rootId) : graph.nodes.find((n) => !pointedAt.has(n.id)) ?? graph.nodes[0];
  if (!start) return null;

  const make = (n: GraphNode): TreeNode => {
    const t: TreeNode = { id: n.id, label: n.label, shape: n.shape, children: [] };
    if (n.color) t.color = n.color;
    if (n.size) t.size = { ...n.size };
    return t;
  };
  const root = make(start);
  const seen = new Set([start.id]);
  const queue = [root];
  for (let i = 0; i < queue.length; i++) {
    const t = queue[i];
    for (const id of out.get(t.id) ?? []) {
      const node = byId.get(id);
      if (!node || seen.has(id)) continue;
      seen.add(id);
      const child = make(node);
      t.children.push(child);
      queue.push(child);
    }
  }
  return root;
}
