// Seeded generators for the graph engine tests: the same graphs and trees on every run.
import { DIRECTIONS, GRAPH_COLORS, NODE_SHAPES, type Box, type Graph, type GraphEdge, type GraphGroup, type GraphNode, type TreeNode } from "../../src/graph/types";

export function rng(seed: number) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (n: number) => Math.floor(next() * n);
  return { next, int, pick: <T>(list: readonly T[]) => list[int(list.length)] };
}

const WORDS = ["Start", "is it ok?", "données", "日本語のラベル", "a \"quoted\" one", "50% | half", "x < y && y > z", "#1; [draft] {v2}", "line one\nline two", "🙂 done", "`code`", "(maybe)"];

/** A graph with loops, self-loops, parallel edges and nested groups, every optional field in play. */
export function randomGraph(seed: number, size = 12): Graph {
  const r = rng(seed);
  const groups: GraphGroup[] = [];
  for (let i = 0, count = r.int(4); i < count; i++) {
    const g: GraphGroup = { id: `g${i}`, label: r.pick(["", "Group", "Étape 2", "a [b] c"]) };
    if (i && r.next() < 0.5) g.parent = `g${r.int(i)}`;
    if (r.next() < 0.3) g.direction = r.pick(DIRECTIONS);
    groups.push(g);
  }
  const nodes: GraphNode[] = [];
  for (let i = 0, count = 1 + r.int(size); i < count; i++) {
    const node: GraphNode = { id: `${r.pick(["a", "o", "x", "end_"])}${i}`, label: r.pick(WORDS), shape: r.pick(NODE_SHAPES) };
    if (r.next() < 0.3) node.color = r.pick(GRAPH_COLORS);
    if (groups.length && r.next() < 0.5) node.group = r.pick(groups).id;
    nodes.push(node);
  }
  const edges: GraphEdge[] = [];
  for (let i = 0, count = r.int(nodes.length * 2); i < count; i++) {
    const line = r.pick(["solid", "dashed", "thick", "hidden"] as const);
    const edge: GraphEdge = {
      from: r.pick(nodes).id, to: r.pick(nodes).id, line,
      head: line === "hidden" ? "none" : r.pick(["none", "arrow", "circle", "cross"] as const),
      tail: line === "hidden" ? "none" : r.pick(["none", "none", "arrow", "circle", "cross"] as const),
    };
    if (r.next() < 0.4) edge.label = r.pick(WORDS);
    edges.push(edge);
  }
  const graph: Graph = { nodes, edges };
  if (r.next() < 0.8) graph.direction = r.pick(DIRECTIONS);
  if (groups.length) graph.groups = groups;
  return graph;
}

export function randomTree(seed: number, size = 30): TreeNode {
  const r = rng(seed);
  const root: TreeNode = { id: "n0", label: "Root", children: [] };
  const all = [root];
  for (let i = 1, count = 1 + r.int(size); i < count; i++) {
    const node: TreeNode = { id: `n${i}`, label: r.pick(WORDS), children: [] };
    if (r.next() < 0.3) node.size = { w: 40 + r.int(200), h: 20 + r.int(120) };
    if (r.next() < 0.2) node.shape = r.pick(NODE_SHAPES);
    r.pick(all).children.push(node);
    all.push(node);
  }
  return root;
}

/** Pairs of boxes that share any area. Touching edges do not count. */
export function overlaps(boxes: Iterable<[string, Box]>): [string, string][] {
  const list = [...boxes];
  const out: [string, string][] = [];
  for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
    const a = list[i][1], b = list[j][1];
    if (a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h) out.push([list[i][0], list[j][0]]);
  }
  return out;
}

export const contains = (outer: Box, inner: Box) =>
  outer.x <= inner.x && outer.y <= inner.y && inner.x + inner.w <= outer.x + outer.w && inner.y + inner.h <= outer.y + outer.h;

/** The value, or a failed test when it is missing. */
export function must<T>(value: T | null | undefined): T {
  if (value == null) throw new Error("expected a value");
  return value;
}
