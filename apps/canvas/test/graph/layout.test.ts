import { describe, expect, it } from "vitest";
import { layoutGraph } from "../../src/graph/layout";
import { parseFlowchart } from "../../src/graph/mermaid";
import { DIRECTIONS, type Box, type Graph, type GraphNode } from "../../src/graph/types";
import { contains, must, overlaps, randomGraph, rng } from "./gen";

const n = (id: string, extra: Partial<GraphNode> = {}): GraphNode => ({ id, label: id, shape: "rect", size: { w: 100, h: 40 }, ...extra });
const graph = (ids: string, edges: string, extra: Partial<Graph> = {}): Graph => ({
  nodes: ids.split(" ").filter(Boolean).map((id) => n(id)),
  edges: edges.split(" ").filter(Boolean).map((e) => ({ from: e.split(">")[0], to: e.split(">")[1] })),
  ...extra,
});
const mid = (b: Box) => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 });

/** Every promise the layout makes about boxes, checked on one result. */
function check(g: Graph, label: string) {
  const out = layoutGraph(g);
  const groups = new Map((g.groups ?? []).map((x) => [x.id, x]));
  const chain = (id: string | undefined) => {
    const ids: string[] = [];
    for (let p = id; p !== undefined && groups.has(p) && !ids.includes(p); p = must(groups.get(p)).parent) ids.push(p);
    return ids;
  };
  expect(overlaps(out.nodes), label).toEqual([]);
  expect(out.nodes.size, label).toBe(new Set(g.nodes.map((x) => x.id)).size);
  expect(out.edges, label).toHaveLength(g.edges.length);
  for (const [, box] of [...out.nodes, ...out.groups]) {
    expect(contains(out.bounds, box), label).toBe(true);
    expect([box.x, box.y, box.w, box.h].every(Number.isFinite), label).toBe(true);
  }
  for (const node of g.nodes) {
    const inside = chain(node.group);
    for (const [id, box] of out.groups) {
      const nodeBox = must(out.nodes.get(node.id));
      if (inside.includes(id)) expect(contains(box, nodeBox), `${label}: ${node.id} in ${id}`).toBe(true);
      else expect(overlaps([["n", nodeBox], ["g", box]]), `${label}: ${node.id} clear of ${id}`).toEqual([]);
    }
  }
  for (const [a, boxA] of out.groups) for (const [b, boxB] of out.groups) {
    if (a === b) continue;
    if (chain(a).includes(b)) expect(contains(boxB, boxA), `${label}: ${a} in ${b}`).toBe(true);
    else if (!chain(b).includes(a)) expect(overlaps([[a, boxA], [b, boxB]]), `${label}: ${a} clear of ${b}`).toEqual([]);
  }
  return out;
}

describe("layered layout", () => {
  it("ranks a chain along each direction and says which sides edges use", () => {
    const want = {
      TB: { axis: "y", step: 1, sides: ["bottom", "top"] }, BT: { axis: "y", step: -1, sides: ["top", "bottom"] },
      LR: { axis: "x", step: 1, sides: ["right", "left"] }, RL: { axis: "x", step: -1, sides: ["left", "right"] },
    } as const;
    for (const direction of DIRECTIONS) {
      const out = check(graph("a b c", "a>b b>c", { direction }), direction);
      const { axis, step, sides } = want[direction];
      const other = axis === "y" ? "x" : "y";
      const [a, b, c] = ["a", "b", "c"].map((id) => must(out.nodes.get(id)));
      expect(Math.sign(b[axis] - a[axis]), direction).toBe(step);
      expect(Math.sign(c[axis] - b[axis]), direction).toBe(step);
      expect([a[other], b[other], c[other]], direction).toEqual([0, 0, 0]);
      expect(out.edges, direction).toEqual([{ fromSide: sides[0], toSide: sides[1] }, { fromSide: sides[0], toSide: sides[1] }]);
      expect(Math.min(a[axis], b[axis], c[axis]), direction).toBe(0);
    }
    expect(must(layoutGraph(graph("a b", "a>b", { direction: "TB" }), { direction: "LR" }).nodes.get("b")).x).toBeGreaterThan(0);
    expect(must(layoutGraph(graph("a b", "a>b")).nodes.get("b")).y).toBe(100);
  });

  it("leaves the gaps asked for and centres a parent over its children", () => {
    const out = layoutGraph(graph("root a b c", "root>a root>b root>c"), { nodeGap: 30, rankGap: 50 });
    const [root, a, b, c] = ["root", "a", "b", "c"].map((id) => must(out.nodes.get(id)));
    expect([a.x, b.x, c.x]).toEqual([0, 130, 260]);
    expect([a.y, b.y, c.y]).toEqual([90, 90, 90]);
    expect(mid(root).x).toBe(mid(b).x);
    expect(out.bounds).toEqual({ x: 0, y: 0, w: 360, h: 130 });
  });

  it("centres boxes of different heights within a rank", () => {
    const g = graph("a b c", "a>b a>c");
    g.nodes[1].size = { w: 100, h: 200 };
    const out = layoutGraph(g);
    expect(mid(must(out.nodes.get("b"))).y).toBe(mid(must(out.nodes.get("c"))).y);
  });

  it("orders ranks to avoid crossings", () => {
    // Written so that the given order crosses: a feeds d and b feeds c.
    const out = layoutGraph(graph("a b c d", "a>d b>c"));
    const x = (id: string) => must(out.nodes.get(id)).x;
    expect(x("a") < x("b")).toBe(x("d") < x("c"));
    // A long edge keeps a lane beside the ranks it passes.
    const long = check(graph("a b c d", "a>b b>c c>d a>d"), "long edge");
    expect(new Set(["a", "b", "c", "d"].map((id) => must(long.nodes.get(id)).y)).size).toBe(4);
  });

  it("lays out loops, self-loops and parallel edges", () => {
    const out = check(graph("a b c", "a>b b>c c>a a>a a>b b>a"), "loops");
    const y = (id: string) => must(out.nodes.get(id)).y;
    expect(y("a")).toBeLessThan(y("b"));
    expect(y("b")).toBeLessThan(y("c"));
    expect(out.edges[2]).toEqual({ fromSide: "top", toSide: "bottom" });
    expect(out.edges[3]).toEqual({ fromSide: "auto", toSide: "auto" });
    expect(out.edges[5]).toEqual({ fromSide: "top", toSide: "bottom" });
  });

  it("pulls a late source down next to what it feeds", () => {
    const out = layoutGraph(graph("a b c late", "a>b b>c late>c"));
    expect(must(out.nodes.get("late")).y).toBe(must(out.nodes.get("b")).y);
  });

  it("boxes a group round its members, with room for a title, and nests", () => {
    const g = graph("a b c d", "a>b b>c c>d", { groups: [{ id: "outer", label: "Outer" }, { id: "inner", label: "Inner", parent: "outer", direction: "LR" }, { id: "empty", label: "" }] });
    g.nodes[1].group = "outer";
    g.nodes[2].group = g.nodes[3].group = "inner";
    const out = check(g, "groups");
    const inner = must(out.groups.get("inner")), c = must(out.nodes.get("c")), d = must(out.nodes.get("d"));
    expect(c.y).toBe(d.y);
    expect(d.x).toBeGreaterThan(c.x);
    expect(c.x - inner.x).toBe(24);
    expect(c.y - inner.y).toBe(24 + 28);
    expect(out.groups.get("empty")).toMatchObject({ w: 120 + 48, h: 40 + 48 + 28 });
    // The edge from b into the inner group runs between b and the group's box, down the outer flow.
    expect(out.edges[1]).toEqual({ fromSide: "bottom", toSide: "top" });
    expect(out.edges[2]).toEqual({ fromSide: "right", toSide: "left" });
    expect(inner.y).toBeGreaterThan(must(out.nodes.get("b")).y);
  });

  it("holds its promises over generated graphs", () => {
    for (let seed = 1; seed <= 300; seed++) {
      const g = randomGraph(seed, 4 + (seed % 40));
      const r = rng(seed);
      for (const node of g.nodes) if (r.next() < 0.5) node.size = { w: 20 + r.int(300), h: 20 + r.int(150) + r.next() };
      check(g, `seed ${seed}`);
    }
  });

  it("gives the same layout every time, and follows input order", () => {
    for (let seed = 1; seed <= 20; seed++) {
      const g = randomGraph(seed, 30);
      const once = layoutGraph(g), twice = layoutGraph(structuredClone(g));
      expect([...twice.nodes]).toEqual([...once.nodes]);
      expect([...twice.groups]).toEqual([...once.groups]);
      expect(twice.edges).toEqual(once.edges);
    }
    const out = layoutGraph(graph("r c b a", "r>c r>b r>a"));
    expect(["c", "b", "a"].map((id) => must(out.nodes.get(id)).x)).toEqual([0, 140, 280]);
  });

  it("measures a node that has no size, or asks the caller", () => {
    const g: Graph = { nodes: [{ id: "a", label: "A fairly long label for a node", shape: "diamond" }, { id: "b", label: "b", shape: "rect" }], edges: [] };
    const out = layoutGraph(g);
    expect(must(out.nodes.get("a")).w).toBeGreaterThan(must(out.nodes.get("b")).w);
    expect(layoutGraph(g, { sizeOf: () => ({ w: 7, h: 9 }) }).nodes.get("a")).toMatchObject({ w: 7, h: 9 });
  });

  it("takes a graph it should never be given without throwing", () => {
    expect(layoutGraph({ nodes: [], edges: [] })).toEqual({ nodes: new Map(), groups: new Map(), edges: [], bounds: { x: 0, y: 0, w: 0, h: 0 } });
    const g: Graph = {
      nodes: [n("a", { group: "ghost" }), n("a"), n("g1"), n("b", { group: "g2", size: { w: 0, h: -5 } })],
      edges: [{ from: "a", to: "nowhere" }, { from: "nowhere", to: "a" }, { from: "a", to: "b" }],
      groups: [{ id: "g1", label: "", parent: "g2" }, { id: "g2", label: "", parent: "g1" }, { id: "g1", label: "again" }, { id: "g3", label: "", parent: "g3" }],
    };
    const out = layoutGraph(g, { nodeGap: -10, rankGap: 0 });
    expect([...out.nodes.keys()]).toEqual(["a", "b"]);
    expect([...out.groups.keys()].sort()).toEqual(["g1", "g2", "g3"]);
    expect(overlaps(out.nodes)).toEqual([]);
    expect(out.edges.slice(0, 2)).toEqual([{ fromSide: "auto", toSide: "auto" }, { fromSide: "auto", toSide: "auto" }]);
  });

  it("lays out a few hundred nodes, and the largest graph the parser allows, quickly", () => {
    const r = rng(3);
    const build = (count: number, edges: number): Graph => ({
      nodes: Array.from({ length: count }, (_, i) => n(`n${i}`)),
      edges: Array.from({ length: edges }, () => ({ from: `n${r.int(count)}`, to: `n${r.int(count)}` })),
    });
    let start = performance.now();
    const mid = layoutGraph(build(400, 700));
    const midTime = performance.now() - start;
    expect(overlaps(mid.nodes)).toEqual([]);
    expect(midTime).toBeLessThan(1000);
    start = performance.now();
    const big = layoutGraph(build(2000, 4000));
    expect(big.nodes.size).toBe(2000);
    expect(performance.now() - start).toBeLessThan(10_000);
    // A chain as deep as the graph is large: nothing recurses.
    const chain = build(2000, 0);
    chain.edges = chain.nodes.slice(1).map((node, i) => ({ from: `n${i}`, to: node.id }));
    expect(layoutGraph(chain).bounds.h).toBe(2000 * 40 + 1999 * 60);
  });

  it("lays out what the parser reads", () => {
    const parsed = parseFlowchart("flowchart LR\n A([Start]) --> B{OK?}\n B -->|yes| C[Ship]\n B -->|no| D[Fix] --> B\n subgraph Review\n  D\n end");
    if (!parsed.ok) throw new Error(parsed.error);
    const out = check(parsed.value, "parsed");
    expect(must(out.nodes.get("A")).x).toBeLessThan(must(out.nodes.get("B")).x);
    expect(contains(must(out.groups.get("Review")), must(out.nodes.get("D")))).toBe(true);
  });
});
