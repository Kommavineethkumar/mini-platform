import { describe, expect, it } from "vitest";
import { approxMeasure, nodeSize, wrapText } from "../../src/graph/measure";
import { MAX_NODES, MAX_TREE_DEPTH, NODE_SHAPES, graphToTree, isTree, treeToGraph, validGraph, validTree, walkTree, type Graph, type TreeNode } from "../../src/graph/types";
import { randomGraph, randomTree } from "./gen";

const leaf = (id: string, children: TreeNode[] = []): TreeNode => ({ id, label: id.toUpperCase(), children });

describe("valid graph", () => {
  const ok: Graph = {
    direction: "LR",
    nodes: [{ id: "a", label: "A", shape: "rect", group: "g" }, { id: "b", label: "", shape: "diamond", color: "ok", size: { w: 10, h: 10 } }],
    edges: [{ from: "a", to: "b", label: "x", head: "circle", tail: "none", line: "dashed" }, { from: "b", to: "b" }],
    groups: [{ id: "g", label: "G" }, { id: "h", label: "H", parent: "g", direction: "TB" }],
  };

  it("accepts a well-formed graph and every generated one", () => {
    expect(validGraph(ok)).toBeNull();
    expect(validGraph({ nodes: [], edges: [] })).toBeNull();
    for (let seed = 1; seed <= 50; seed++) expect(validGraph(randomGraph(seed))).toBeNull();
  });

  it("says what is wrong with a malformed one", () => {
    type Loose = Record<string, unknown>;
    const bad = (patch: (g: { nodes: Loose[]; edges: Loose[]; groups: Loose[] } & Loose) => void) => {
      const g = structuredClone(ok) as never;
      patch(g);
      return validGraph(g);
    };
    expect(validGraph(null)).toBe("the graph is not an object");
    expect(validGraph([])).toBe("the graph is not an object");
    expect(validGraph({ nodes: {}, edges: [] })).toContain("must be lists");
    expect(bad((g) => { g.direction = "up"; })).toBe("unknown direction");
    expect(bad((g) => { g.nodes[0].id = ""; })).toBe("a node has no id");
    expect(bad((g) => { g.nodes[1].id = "a"; })).toBe('duplicate id "a"');
    expect(bad((g) => { g.nodes[1].id = "g"; })).toBe('duplicate id "g"');
    expect(bad((g) => { g.nodes[0].shape = "star"; })).toBe("unknown node shape");
    expect(bad((g) => { g.nodes[0].color = "pink"; })).toBe("unknown node colour");
    expect(bad((g) => { g.nodes[0].label = "x".repeat(4001); })).toContain("too long");
    expect(bad((g) => { g.nodes[1].size = { w: 0, h: 10 }; })).toContain("size");
    expect(bad((g) => { g.nodes[1].size = { w: Number.NaN, h: 10 }; })).toContain("size");
    expect(bad((g) => { g.nodes[0].group = "nope"; })).toBe('unknown group "nope"');
    expect(bad((g) => { g.edges[0].to = "nope"; })).toContain("not in the graph");
    expect(bad((g) => { g.edges[0].head = "star"; })).toBe("unknown arrowhead");
    expect(bad((g) => { g.edges[0].line = "wavy"; })).toBe("unknown line style");
    expect(bad((g) => { g.groups[0].parent = "h"; })).toContain("loop");
    expect(bad((g) => { g.groups[1].parent = "nope"; })).toBe('unknown group "nope"');
    expect(bad((g) => { g.groups.push({ id: "g", label: "" }); })).toBe('duplicate id "g"');
    expect(validGraph({ nodes: Array.from({ length: MAX_NODES + 1 }, (_, i) => ({ id: `n${i}`, label: "", shape: "rect" })), edges: [] })).toBe("too many nodes");
  });
});

describe("valid tree", () => {
  it("accepts a tree and names what is wrong with a malformed one", () => {
    expect(validTree(leaf("a", [leaf("b"), leaf("c", [leaf("d")])]))).toBeNull();
    for (let seed = 1; seed <= 30; seed++) expect(validTree(randomTree(seed))).toBeNull();
    expect(validTree(null)).toBe("a node has no id");
    expect(validTree(leaf("a", [leaf("b"), leaf("b")]))).toBe('duplicate id "b"');
    expect(validTree({ id: "a", label: "A" })).toContain("children");
    expect(validTree({ ...leaf("a"), side: "up" })).toBe("unknown side");
    expect(validTree({ ...leaf("a"), collapsed: 1 })).toContain("collapsed");
  });

  it("refuses a tree that is too deep or loops, without overflowing the stack", () => {
    let deep = leaf("n0");
    for (let i = 1; i <= MAX_TREE_DEPTH; i++) deep = leaf(`n${i}`, [deep]);
    expect(validTree(deep)).toBe("the tree is too deep");
    const loop = leaf("a");
    loop.children.push(loop);
    expect(validTree(loop)).toBe('duplicate id "a"');
    let chain = leaf("c0");
    for (let i = 1; i < 50_000; i++) chain = leaf(`c${i}`, [chain]);
    expect(walkTree(chain)).toHaveLength(50_000);
  });
});

describe("tree and graph", () => {
  const tree: TreeNode = {
    id: "r", label: "Root", shape: "pill", color: "accent", children: [
      { id: "a", label: "A", shape: "rect", size: { w: 90, h: 30 }, children: [{ id: "a1", label: "A1", shape: "sticky", children: [] }] },
      { id: "b", label: "B", shape: "ellipse", children: [] },
    ],
  };

  it("walks parents first, siblings in order", () => {
    expect(walkTree(tree).map((n) => n.id)).toEqual(["r", "a", "a1", "b"]);
  });

  it("turns a tree into a graph and back unchanged", () => {
    const g = treeToGraph(tree);
    expect(g.direction).toBe("LR");
    expect(g.nodes.map((n) => n.id)).toEqual(["r", "a", "a1", "b"]);
    expect(g.edges).toEqual([{ from: "r", to: "a", head: "none" }, { from: "r", to: "b", head: "none" }, { from: "a", to: "a1", head: "none" }]);
    expect(validGraph(g)).toBeNull();
    expect(isTree(g)).toBe(true);
    expect(graphToTree(g)).toEqual(tree);
    expect(treeToGraph({ id: "x", label: "X", children: [] }).nodes[0].shape).toBe("rect");
  });

  it("round trips generated trees, shapes filled in", () => {
    const filled = (t: TreeNode): TreeNode => ({ ...t, shape: t.shape ?? "rect", children: t.children.map(filled) });
    for (let seed = 1; seed <= 40; seed++) {
      const t = randomTree(seed);
      expect(graphToTree(treeToGraph(t))).toEqual(filled(t));
    }
  });

  it("spans a graph that is not a tree from the nearest parent, leaving loops and strays out", () => {
    const g: Graph = {
      nodes: ["a", "b", "c", "d", "stray"].map((id) => ({ id, label: id, shape: "rect" as const })),
      edges: [{ from: "b", to: "c" }, { from: "a", to: "b" }, { from: "a", to: "c" }, { from: "c", to: "a" }, { from: "c", to: "d" }, { from: "d", to: "d" }, { from: "a", to: "ghost" }],
    };
    expect(isTree(g)).toBe(false);
    const shape = (t: TreeNode | null): unknown => t && [t.id, ...t.children.map(shape)];
    // Every node is pointed at except the stray, which is first to have nothing pointing at it.
    expect(shape(graphToTree(g))).toEqual(["stray"]);
    expect(shape(graphToTree(g, "a"))).toEqual(["a", ["b"], ["c", ["d"]]]);
    expect(shape(graphToTree(g, "c"))).toEqual(["c", ["a", ["b"]], ["d"]]);
    expect(graphToTree(g, "ghost")).toBeNull();
    expect(graphToTree({ nodes: [], edges: [] })).toBeNull();
    expect(isTree({ nodes: [], edges: [] })).toBe(false);
    // Two nodes in a loop: no source, so the first node is the root.
    expect(shape(graphToTree({ nodes: g.nodes.slice(0, 2), edges: [{ from: "a", to: "b" }, { from: "b", to: "a" }] }))).toEqual(["a", ["b"]]);
  });
});

describe("node size", () => {
  it("wraps at spaces the way the canvas does, never inside a word", () => {
    const fixed = (t: string) => t.length * 10;
    expect(wrapText("one two three four", 75, fixed)).toEqual(["one two", "three", "four"]);
    expect(wrapText("a\n\nb", 100, fixed)).toEqual(["a", "", "b"]);
    expect(wrapText("unbreakablyLongWord x", 50, fixed)).toEqual(["unbreakablyLongWord", "x"]);
    expect(wrapText("", 50, fixed)).toEqual([""]);
  });

  it("grows with the text and with what each outline takes from its box", () => {
    const short = nodeSize("Go", "rect"), long = nodeSize("A much longer label that has to wrap onto several lines to fit", "rect");
    expect(short).toEqual({ w: 80, h: 45 });
    expect(long.w).toBeLessThanOrEqual(232);
    expect(long.h).toBeGreaterThan(short.h);
    const text = "Is the request valid?";
    const rect = nodeSize(text, "rect");
    for (const shape of NODE_SHAPES) {
      const s = nodeSize(text, shape);
      expect(Number.isInteger(s.w) && Number.isInteger(s.h), shape).toBe(true);
      expect(s.w * s.h, shape).toBeGreaterThanOrEqual(rect.w * rect.h);
    }
    expect(nodeSize(text, "diamond").w).toBeGreaterThan(rect.w * 1.5);
    const sticky = nodeSize(text, "sticky");
    expect(sticky.w).toBe(sticky.h);
    expect(nodeSize("x".repeat(4000)).w).toBeLessThanOrEqual(512);
    expect(approxMeasure("日本語")).toBeGreaterThan(approxMeasure("abc"));
    expect(nodeSize("wide", "rect", () => 300).w).toBe(332);
  });
});
