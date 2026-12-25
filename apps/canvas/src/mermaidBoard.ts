// Mermaid in and out of the board, as pure steps the UI strings together (mermaid.tsx): read a text into a diagram and
// what it would add, put it on the board (graphBoard.ts), and write shapes back as a flowchart. The text is anyone's
// (a paste, a model's reply): the parser caps its size and never throws, and nothing here writes a shape itself.
import { graphCost, graphToBoard, treeCost, treeToBoard, boardToGraph, type BoardTarget, type PlaceResult, type Skipped } from "./graphBoard";
import { mermaidKind, parseFlowchart, parseMindmap, serializeFlowchart, type MermaidWarning } from "./graph/mermaid";
import type { Graph, TreeNode } from "./graph/types";
import { isBox, isPlaceholderBox, withContents, type Doc, type ShapeId, type Tree } from "./model";

/** What a diagram adds to the board. */
export interface Cost { nodes: number; groups: number; edges: number; total: number }

export type MermaidRead =
  | { ok: true; kind: "flowchart"; graph: Graph; cost: Cost; warnings: MermaidWarning[] }
  | { ok: true; kind: "mindmap"; tree: TreeNode; cost: Cost; warnings: MermaidWarning[] }
  /** `line` is 0 when the fault is not on one line (the text is not a diagram read here). */
  | { ok: false; error: string; line: number };

export const NO_NODES = "This diagram has no nodes yet.";
export const NOT_MERMAID = "This is not a Mermaid flowchart or mind map. A flowchart starts with \"flowchart TD\", a mind map with \"mindmap\".";

/** A text read as the diagram it opens as, with what it would add to the board. */
export function readMermaid(src: string): MermaidRead {
  const kind = mermaidKind(src);
  if (kind === "flowchart") {
    const r = parseFlowchart(src);
    if (!r.ok) return { ok: false, error: r.error, line: r.line };
    const cost = graphCost(r.value);
    return cost.nodes ? { ok: true, kind, graph: r.value, cost, warnings: r.warnings } : { ok: false, error: NO_NODES, line: 0 };
  }
  if (kind === "mindmap") {
    const r = parseMindmap(src);
    return r.ok ? { ok: true, kind, tree: r.value, cost: { ...treeCost(r.value), groups: 0 }, warnings: r.warnings } : { ok: false, error: r.error, line: r.line };
  }
  return { ok: false, error: NOT_MERMAID, line: 0 };
}

const count = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

/** "3 shapes, 2 connectors and 1 frame": what inserting adds, as the person reads it. */
export function costWords(cost: Cost): string {
  const parts = [count(cost.nodes, "shape", "shapes"), count(cost.edges, "connector", "connectors"), ...(cost.groups ? [count(cost.groups, "frame", "frames")] : [])];
  return parts.length === 3 ? `${parts[0]}, ${parts[1]} and ${parts[2]}` : parts.join(" and ");
}

/** "1 line was not read": said over the list of what the parser left out. */
export const unreadWords = (n: number): string => (n === 1 ? "1 line was not read" : `${n} lines were not read`);

/** The ops that put a read diagram on the board, or why not. */
export function placeMermaid(read: Extract<MermaidRead, { ok: true }>, target: BoardTarget): PlaceResult {
  return read.kind === "flowchart" ? graphToBoard(read.graph, target) : treeToBoard(read.tree, target);
}

export interface MermaidCopy {
  /** The flowchart, or null when none of the shapes is a node. */
  text: string | null;
  /** Shapes written as nodes. */
  nodes: number;
  skipped: Skipped & { newer: number };
  /** What a flowchart cannot say of the shapes written, each a count: mind map branches that were folded (written open). */
  lost: { folded: number };
}

/** These shapes as a Mermaid flowchart; the whole board when `selection` is empty. */
export function boardMermaid(doc: Doc, tree: Tree, selection: readonly ShapeId[]): MermaidCopy {
  const picked = selection.length ? selection : tree.order;
  const { graph, ids, skipped } = boardToGraph(doc, tree, picked);
  let newer = 0;
  for (const id of selection.length ? withContents(tree, selection.filter(id => doc.has(id))) : tree.order) {
    if (isPlaceholderBox(doc.get(id))) newer++;
  }
  const nodes = new Set(graph.nodes.map((n) => n.id));
  let folded = 0;
  for (const [id, name] of ids) { const s = doc.get(id); if (nodes.has(name) && isBox(s) && s.mind?.folded === true) folded++; }
  return { text: graph.nodes.length ? serializeFlowchart(graph) : null, nodes: graph.nodes.length, skipped: { ...skipped, newer, total: skipped.total + newer }, lost: { folded } };
}

/** What a copy says once it is done: how much was copied, and what was left out. */
export function copyWords(copy: MermaidCopy): string {
  const left = [
    ...(copy.skipped.connectors ? [count(copy.skipped.connectors, "connector with a loose end", "connectors with a loose end")] : []),
    ...(copy.skipped.text ? [count(copy.skipped.text, "text shape", "text shapes")] : []),
    ...(copy.skipped.newer ? [count(copy.skipped.newer, "newer shape this Canvas can't copy", "newer shapes this Canvas can't copy")] : []),
  ];
  const out = left.length ? ` ${count(copy.skipped.total, "shape was", "shapes were")} left out: ${left.length === 3 ? `${left[0]}, ${left[1]} and ${left[2]}` : left.join(" and ")}.` : "";
  const open = copy.lost.folded ? ` ${count(copy.lost.folded, "folded branch was", "folded branches were")} written open.` : "";
  return `Copied ${count(copy.nodes, "shape", "shapes")} as Mermaid.${out}${open}`;
}
