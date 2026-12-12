// What Mermaid text keeps of a board's nodes and what it loses, in each path that writes or reads it: every flowchart
// shape kind through text and the board, a mind map's shapes and colours through its text, and the losses that remain
// (sizes, folds, sides, and the two shapes a mind map cannot spell) counted rather than dropped in silence.
import { describe, expect, it } from "vitest";
import { graphToBoard, type BoardTarget } from "../src/graphBoard";
import { mindmapLossWords, mindmapLosses, parseFlowchart, parseMindmap, serializeFlowchart, serializeMindmap } from "../src/graph/mermaid";
import { GRAPH_COLORS, NODE_SHAPES, walkTree, type Graph, type NodeShape, type TreeNode } from "../src/graph/types";
import { boardMermaid, copyWords } from "../src/mermaidBoard";
import { buildTree, transact, type BoxShape, type Doc, type Shape, type ShapeId } from "../src/model";

const tree = (label: string, children: TreeNode[] = [], rest: Partial<TreeNode> = {}): TreeNode => ({ id: label, label, children, ...rest });
const mind = (src: string): TreeNode => { const r = parseMindmap(src); if (!r.ok) throw new Error(r.error); return r.value; };
const flow = (src: string): Graph => { const r = parseFlowchart(src); if (!r.ok) throw new Error(r.error); return r.value; };

describe("flowchart shapes through text", () => {
  const graph: Graph = { nodes: NODE_SHAPES.map((shape) => ({ id: shape, label: `A ${shape}`, shape })), edges: [] };

  it("writes each kind with its own bracket and reads it back as the same kind", () => {
    const text = serializeFlowchart(graph);
    for (const line of ["rect[", "pill([", "diamond{", "hexagon{{", "cylinder[(", "ellipse((", "sticky["]) expect(text, line).toContain(`  ${line}`);
    expect(text).toContain(":::sticky");
    expect(flow(text).nodes.map((n) => n.shape)).toEqual([...NODE_SHAPES]);
  });

  it("keeps each kind through the board and Copy as Mermaid, for the whole board and for a selection", () => {
    let n = 0;
    const target: BoardTarget = { doc: new Map(), tree: buildTree(new Map()), parent: "root", anchor: { x: 0, y: 0 }, nextId: () => `n:${++n}` as ShapeId };
    const placed = graphToBoard(graph, target);
    if (!placed.ok) throw new Error(placed.message);
    const doc = transact(new Map(), placed.ops).doc, t = buildTree(doc);
    for (const pick of [[], placed.top]) {
      const copy = boardMermaid(doc, t, pick);
      expect(flow(copy.text ?? "").nodes.map((x) => x.shape)).toEqual([...NODE_SHAPES]);
    }
  });
});

describe("mind map shapes through text", () => {
  it("writes each shape a mind map can spell and reads it back as the same kind", () => {
    const shapes: NodeShape[] = ["rect", "pill", "ellipse", "hexagon", "sticky"];
    const root = tree("Root", shapes.map((s) => tree(`A ${s}`, [], { shape: s })));
    const text = serializeMindmap(root);
    expect(text).toContain("[\"A rect\"]");
    expect(text).toContain("(\"A pill\")");
    expect(text).toContain("((\"A ellipse\"))");
    expect(text).toContain("{{\"A hexagon\"}}");
    expect(text).toContain("))\"A sticky\"((");
    expect(mind(text).children.map((c) => c.shape)).toEqual(shapes);
  });

  it("writes a diamond and a cylinder as boxes, since Mermaid's mind map has no such outline, and counts them", () => {
    const root = tree("Root", [tree("D", [], { shape: "diamond" }), tree("C", [], { shape: "cylinder" })]);
    const text = serializeMindmap(root);
    expect(text).toContain("[\"D\"]");
    expect(text).toContain("[\"C\"]");
    expect(mindmapLosses(root).shapes).toBe(2);
    expect(mindmapLossWords(mindmapLosses(root))).toBe("2 shapes written as boxes");
  });
});

describe("mind map colours through text", () => {
  it("writes each theme colour as a class line under its node and reads it back", () => {
    const root = tree("Root", GRAPH_COLORS.map((c) => tree(`Is ${c}`, [], { color: c, shape: "pill" })), { color: "accent" });
    const text = serializeMindmap(root);
    expect(text).toContain("  Root\n  :::accent\n");
    expect(text).toContain("    (\"Is danger\")\n    :::danger\n");
    expect(text).not.toContain("classDef");
    const back = mind(text);
    expect(walkTree(back).map((n) => n.color)).toEqual(["accent", ...GRAPH_COLORS]);
    expect(walkTree(back).map((n) => n.label)).toEqual(walkTree(root).map((n) => n.label));
    expect(serializeMindmap(back)).toBe(text);
  });

  it("reads a class line of several names by the first that is a theme colour, and ignores the rest", () => {
    const t = mind("mindmap\n  Root\n    A\n    :::urgent ok large\n    B\n    :::urgent\n    ::icon(fa fa-book)\n");
    expect(walkTree(t).map((n) => n.color)).toEqual([undefined, "ok", undefined]);
    expect(mind("mindmap\n  :::danger\n  Root\n").color).toBeUndefined();
  });
});

describe("what a mind map's text still loses, counted", () => {
  const rich = tree("Root", [
    tree("A", [tree("A1")], { size: { w: 200, h: 90 }, collapsed: true, side: "left" }),
    tree("B", [], { size: { w: 150, h: 60 }, side: "right" }),
    tree("C", [], { shape: "cylinder", color: "ok" }),
  ]);

  it("counts sizes, folded nodes, sides and unspellable shapes, and not what is written", () => {
    expect(mindmapLosses(rich)).toEqual({ shapes: 1, sizes: 2, folded: 1, sides: 2 });
    expect(mindmapLosses(tree("Plain", [tree("x", [], { color: "ok", shape: "pill" })]))).toEqual({ shapes: 0, sizes: 0, folded: 0, sides: 0 });
  });

  it("says them in words, and says nothing when nothing is lost", () => {
    expect(mindmapLossWords(mindmapLosses(rich))).toBe("1 shape written as a box, 2 sizes not kept, 1 folded branch not kept, 2 branch sides not kept");
    expect(mindmapLossWords({ shapes: 0, sizes: 1, folded: 0, sides: 0 })).toBe("1 size not kept");
    expect(mindmapLossWords({ shapes: 0, sizes: 0, folded: 0, sides: 0 })).toBe("");
  });

  it("writes the fold, size and side nowhere in the text", () => {
    const text = serializeMindmap(rich);
    expect(text).toBe("mindmap\n  Root\n    A\n      A1\n    B\n    [\"C\"]\n    :::ok\n");
  });
});

it("reports newer visible shapes omitted from a shared Mermaid diagram, only within the copied scope", () => {
  const frame = "peer:1" as ShapeId, known = "peer:2" as ShapeId, newer = "peer:3" as ShapeId;
  const outside = "peer:4" as ShapeId, hidden = "peer:5" as ShapeId;
  const geometry = { x: 0, y: 0, w: 100, h: 60, rot: 0, fill: "accent", stroke: "accent" };
  const root = { id: "root", pos: "V" }, inFrame = { id: frame, pos: "V" };
  const doc: Doc = new Map<ShapeId, Shape>([
    [frame, { kind: "frame", parent: root, ...geometry } as Shape],
    [known, { kind: "rect", parent: inFrame, text: "Review", ...geometry } as Shape],
    [newer, { kind: "future-sparkle", parent: inFrame, ...geometry } as unknown as Shape],
    [outside, { kind: "future-sparkle", parent: root, ...geometry } as unknown as Shape],
    [hidden, { kind: "future-data", parent: inFrame } as unknown as Shape],
  ]);
  const tree = buildTree(doc);
  expect(copyWords(boardMermaid(doc, tree, [frame]))).toBe("Copied 1 shape as Mermaid. 1 shape was left out: 1 newer shape this Canvas can't copy.");
  expect(copyWords(boardMermaid(doc, tree, []))).toBe("Copied 1 shape as Mermaid. 2 shapes were left out: 2 newer shapes this Canvas can't copy.");
  expect(copyWords(boardMermaid(doc, tree, [known]))).toBe("Copied 1 shape as Mermaid.");
});

describe("a folded branch in Copy as Mermaid", () => {
  it("is written in full and the fold is counted", () => {
    const box = (o: Partial<BoxShape>): BoxShape => ({ kind: "rect", parent: { id: "root", pos: "V" }, x: 0, y: 0, w: 100, h: 60, rot: 0, fill: "accent", stroke: "accent", text: "x", ...o });
    const doc: Doc = new Map([[ "a" as ShapeId, box({ text: "A", mind: { folded: true } }) ], [ "b" as ShapeId, box({ text: "B", mind: { folded: true } }) ], [ "c" as ShapeId, box({ text: "C" }) ]]);
    const copy = boardMermaid(doc, buildTree(doc), []);
    expect(copy.nodes).toBe(3);
    expect(copy.lost).toEqual({ folded: 2 });
    expect(copyWords(copy)).toBe("Copied 3 shapes as Mermaid. 2 folded branches were written open.");
    const plain = boardMermaid(new Map([["c" as ShapeId, box({})]]), buildTree(new Map([["c" as ShapeId, box({})]])), []);
    expect(copyWords(plain)).toBe("Copied 1 shape as Mermaid.");
  });
});
