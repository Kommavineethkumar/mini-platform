// The bridge between graphs and the board (graphBoard.ts) and Mermaid's use of it (mermaidBoard.ts): a graph or a tree
// goes on as ops every teammate's validation accepts, in one transaction, or is refused whole; shapes come back as the
// graph they form; and a flowchart survives the trip onto the board and back.
import { describe, expect, it } from "vitest";
import { ROOM_MAX } from "../src/collab";
import {
  boardToGraph, colorOfBox, fillOfNode, graphCost, graphToBoard, headOfArrow, insideFrame, kindOfNode, lossWords, nodeOfKind, treeCost, treeToBoard,
  type BoardTarget, type PlaceResult, type PlacedDiagram,
} from "../src/graphBoard";
import { layoutGraph } from "../src/graph/layout";
import { parseFlowchart, parseMindmap } from "../src/graph/mermaid";
import { NODE_SHAPES, type Graph, type GraphEdge, type TreeNode } from "../src/graph/types";
import { NO_NODES, NOT_MERMAID, boardMermaid, copyWords, costWords, placeMermaid, readMermaid } from "../src/mermaidBoard";
import {
  DEFAULT_FILL, buildTree, isBox, isConnector, transact, validShape,
  type BoxShape, type Connector, type Doc, type Shape, type ShapeId,
} from "../src/model";
import { Layout } from "../src/spatial";

const sid = (s: string) => s as ShapeId;
const box = (o: Partial<BoxShape> = {}): BoxShape => ({ kind: "rect", parent: { id: "root", pos: "V" }, x: 0, y: 0, w: 100, h: 100, rot: 0, fill: "accent", stroke: "accent", ...o });
const docOf = (entries: [string, Shape][]): Doc => new Map(entries as [ShapeId, Shape][]);
const EMPTY: Doc = new Map();

/** A target on `doc` whose ids count up from n:1, and how many were handed out. */
function onto(doc: Doc = EMPTY, o: Partial<BoardTarget> = {}) {
  let n = 0;
  const target: BoardTarget = { doc, tree: buildTree(doc), parent: "root", anchor: { x: 0, y: 0 }, nextId: () => `n:${++n}` as ShapeId, ...o };
  return { target, minted: () => n };
}
function placed(r: PlaceResult): PlacedDiagram { if (!r.ok) throw new Error(`Refused: ${r.message}`); return r; }
function need<T>(v: T | null | undefined): T { if (v == null) throw new Error("Expected a value."); return v; }
/** The board after the ops, having checked that each shape passes the room's validation and each op applied. */
function applied(doc: Doc, p: PlacedDiagram): Doc {
  for (const op of p.ops) {
    if (op.op !== "create") throw new Error("Only creates are expected.");
    expect(validShape(op.id, op.shape)).toBeNull();
  }
  const t = transact(doc, p.ops);
  expect(t.applied).toHaveLength(p.ops.length);
  return t.doc;
}
const boxAt = (doc: Doc, id: ShapeId | undefined): BoxShape => { const s = id && doc.get(id); if (!isBox(s)) throw new Error("Expected a box."); return s; };
const lineAt = (doc: Doc, id: ShapeId | undefined): Connector => { const s = id && doc.get(id); if (!isConnector(s)) throw new Error("Expected a connector."); return s; };
const flow = (src: string): Graph => { const r = parseFlowchart(src); if (!r.ok) throw new Error(r.error); return r.value; };
const mind = (src: string): TreeNode => { const r = parseMindmap(src); if (!r.ok) throw new Error(r.error); return r.value; };

describe("a graph onto the board", () => {
  it("draws every node shape as the box kind of the same name, in its kind's own colours", () => {
    const graph: Graph = { nodes: NODE_SHAPES.map((shape) => ({ id: shape, label: `A ${shape}`, shape })), edges: [] };
    const { target } = onto();
    const p = placed(graphToBoard(graph, target));
    const doc = applied(EMPTY, p);
    expect(doc.size).toBe(NODE_SHAPES.length);
    for (const shape of NODE_SHAPES) {
      const s = boxAt(doc, p.nodes.get(shape));
      expect(s).toMatchObject({ kind: shape, text: `A ${shape}`, rot: 0, ...DEFAULT_FILL[shape], parent: { id: "root" } });
      expect(kindOfNode(shape)).toBe(shape);
      expect(nodeOfKind(shape)).toBe(shape);
    }
    expect(nodeOfKind("frame")).toBeNull();
    expect(nodeOfKind("text")).toBeNull();
    expect(p.top).toEqual([...p.nodes.values()]);
  });

  it("maps a node's colour to the theme fill of that name, and back", () => {
    const graph: Graph = { nodes: [{ id: "a", label: "A", shape: "rect", color: "danger" }, { id: "b", label: "B", shape: "sticky", color: "ok" }, { id: "c", label: "C", shape: "rect" }], edges: [] };
    const p = placed(graphToBoard(graph, onto().target));
    const doc = applied(EMPTY, p);
    expect(boxAt(doc, p.nodes.get("a"))).toMatchObject({ fill: "danger", stroke: "danger" });
    expect(boxAt(doc, p.nodes.get("b"))).toMatchObject({ fill: "ok", stroke: "none" });
    expect(fillOfNode("diamond", undefined)).toEqual(DEFAULT_FILL.diamond);
    expect(colorOfBox(boxAt(doc, p.nodes.get("a")))).toBe("danger");
    expect(colorOfBox(boxAt(doc, p.nodes.get("c")))).toBeUndefined();
    expect(colorOfBox({ kind: "rect", fill: "none" })).toBeUndefined();
  });

  it("sizes a box with the measure it is given, so the label fits as the canvas draws it", () => {
    const graph: Graph = { nodes: [{ id: "a", label: "A label of some length", shape: "rect" }, { id: "b", label: "Fixed", shape: "rect", size: { w: 300, h: 90 } }], edges: [] };
    const narrow = placed(graphToBoard(graph, onto(EMPTY, { measure: (t) => t.length * 2 }).target));
    const wide = placed(graphToBoard(graph, onto(EMPTY, { measure: (t) => t.length * 9 }).target));
    const w = (p: PlacedDiagram, id: string) => boxAt(applied(EMPTY, p), p.nodes.get(id)).w;
    expect(w(wide, "a")).toBeGreaterThan(w(narrow, "a"));
    expect(boxAt(applied(EMPTY, wide), wide.nodes.get("b"))).toMatchObject({ w: 300, h: 90 });
  });

  it("joins the shapes with a connector per edge, on the sides the layout chose", () => {
    const graph: Graph = { direction: "LR", nodes: [{ id: "a", label: "A", shape: "rect" }, { id: "b", label: "B", shape: "rect" }], edges: [{ from: "a", to: "b", label: "go" }] };
    const p = placed(graphToBoard(graph, onto().target));
    const doc = applied(EMPTY, p);
    const sides = need(layoutGraph(graph).edges[0]);
    expect(p.lines).toHaveLength(1);
    expect(lineAt(doc, p.lines[0])).toEqual({
      kind: "connector", parent: { id: "root", pos: expect.any(String) },
      from: { shape: p.nodes.get("a"), side: sides.fromSide }, to: { shape: p.nodes.get("b"), side: sides.toSide },
      route: "elbow", fromHead: "none", toHead: "arrow", stroke: "accent", text: "go",
    });
    expect(sides).toEqual({ fromSide: "right", toSide: "left" });
    // The connector paints over the boxes it joins.
    const tree = buildTree(doc);
    expect(need(tree.rank.get(need(p.lines[0])))).toBeGreaterThan(need(tree.rank.get(need(p.nodes.get("b")))));
  });

  it("draws what a connector cannot say as the nearest thing it can, and counts each loss", () => {
    const edge = (o: Partial<GraphEdge>): GraphEdge => ({ from: "a", to: "b", ...o });
    const graph: Graph = {
      nodes: [{ id: "a", label: "A", shape: "rect" }, { id: "b", label: "B", shape: "rect" }],
      edges: [
        edge({ head: "circle", tail: "cross" }), edge({ line: "dashed", head: "none" }), edge({ line: "thick", tail: "arrow" }),
        edge({ line: "hidden" }), { from: "a", to: "a" },
      ],
    };
    expect(graphCost(graph)).toEqual({ nodes: 2, groups: 0, edges: 3, total: 5 });
    const p = placed(graphToBoard(graph, onto().target));
    const doc = applied(EMPTY, p);
    expect(p.lines.map((id) => { const c = lineAt(doc, id); return [c.fromHead, c.toHead]; })).toEqual([["arrow", "arrow"], ["none", "none"], ["arrow", "arrow"]]);
    // A circle and a cross are marks of the line, beside the arrow a Canvas that does not know them draws.
    expect(lineAt(doc, p.lines[0] as ShapeId)).toMatchObject({ fromMark: "cross", toMark: "dot" });
    expect(p.losses).toEqual({ hidden: 1, loops: 1, folded: 0, clipped: 0 });
    expect(lossWords(p.losses)).toBe("1 hidden edge left out, 1 self-loop left out");
    expect(lossWords(placed(graphToBoard({ nodes: graph.nodes, edges: [] }, onto().target)).losses)).toBe("");
    expect(headOfArrow("cross")).toBe("arrow");
    expect(headOfArrow("none")).toBe("none");
  });

  it("keeps a dashed or thick line as the connector's `line`, and writes nothing on a plain one", () => {
    const graph: Graph = {
      nodes: [{ id: "a", label: "A", shape: "rect" }, { id: "b", label: "B", shape: "rect" }],
      edges: [{ from: "a", to: "b", line: "dashed" }, { from: "a", to: "b", line: "thick" }, { from: "a", to: "b" }, { from: "a", to: "b", line: "solid" }],
    };
    const p = placed(graphToBoard(graph, onto().target));
    const doc = applied(EMPTY, p);
    expect(lossWords(p.losses)).toBe("");
    expect(p.lines.map((id) => lineAt(doc, id).line)).toEqual(["dashed", "thick", undefined, undefined]);
    // A plain connector is stored exactly as the build before `line` stored it, so that build still reads it.
    const plain = "from,fromHead,kind,parent,route,stroke,to,toHead", styled = "from,fromHead,kind,line,parent,route,stroke,to,toHead";
    expect(p.lines.map((id) => Object.keys(lineAt(doc, id)).sort().join())).toEqual([styled, styled, plain, plain]);
    for (const id of p.lines) expect(validShape(id, lineAt(doc, id))).toBeNull();
    expect(validShape(p.lines[0], { ...lineAt(doc, p.lines[0]), line: "dotted" })).toBe("unknown line style");
    expect(validShape(p.lines[0], { ...lineAt(doc, p.lines[0]), line: "solid" })).toBe("unknown line style");
    // And back: the graph read off the board says the same styles.
    expect(boardToGraph(doc, buildTree(doc), doc.keys()).graph.edges.map((e) => e.line)).toEqual(["dashed", "thick", undefined, undefined]);
  });

  it("makes a frame per group with its members inside, nested as the groups are", () => {
    const graph: Graph = {
      nodes: [
        { id: "in", label: "Inner", shape: "rect", group: "inner" }, { id: "mid", label: "Middle", shape: "pill", group: "outer" },
        { id: "out", label: "Outside", shape: "rect" },
      ],
      edges: [{ from: "in", to: "mid" }, { from: "mid", to: "out" }, { from: "in", to: "in" }],
      groups: [{ id: "outer", label: "Outer" }, { id: "inner", label: "Inner group", parent: "outer" }],
    };
    const p = placed(graphToBoard(graph, onto(EMPTY, { anchor: { x: 500, y: 300 }, align: "top-left" }).target));
    const doc = applied(EMPTY, p);
    const outer = need(p.groups.get("outer")), inner = need(p.groups.get("inner"));
    expect(boxAt(doc, outer)).toMatchObject({ kind: "frame", text: "Outer", parent: { id: "root" }, ...DEFAULT_FILL.frame });
    expect(boxAt(doc, inner)).toMatchObject({ kind: "frame", text: "Inner group", parent: { id: outer } });
    expect(boxAt(doc, p.nodes.get("in")).parent.id).toBe(inner);
    expect(boxAt(doc, p.nodes.get("mid")).parent.id).toBe(outer);
    expect(boxAt(doc, p.nodes.get("out")).parent.id).toBe("root");
    // An edge lives in the innermost frame both its ends are in.
    expect(lineAt(doc, p.lines[0]).parent.id).toBe(outer);
    expect(lineAt(doc, p.lines[1]).parent.id).toBe("root");
    // Selecting the outermost shapes selects the diagram: the frame stands for what is inside it.
    expect(p.top).toEqual([outer, p.nodes.get("out"), p.lines[1]]);

    // Every shape is where the layout put it, whatever frame its coordinates are written in.
    const layout = layoutGraph(graph), world = new Layout(doc);
    for (const [id, b] of [...layout.nodes, ...layout.groups]) {
      const shape = need(p.nodes.get(id) ?? p.groups.get(id)), at = need(world.bounds(shape));
      expect(at).toEqual({ x: Math.round(b.x - layout.bounds.x) + 500, y: Math.round(b.y - layout.bounds.y) + 300, w: Math.round(b.w), h: Math.round(b.h) });
    }
    expect(p.bounds).toEqual({ x: 500, y: 300, w: layout.bounds.w, h: layout.bounds.h });
  });

  it("puts the diagram's centre on the anchor, in the space of the frame it is given", () => {
    const frame = sid("f:1");
    const doc = docOf([[frame, box({ kind: "frame", x: 1000, y: 1000, w: 800, h: 600 })], ["f:2", box({ parent: { id: frame, pos: "V" } })]]);
    const graph = flow("flowchart TD\nA --> B");
    const { target } = onto(doc, { parent: frame, anchor: { x: 400, y: 300 } });
    const p = placed(graphToBoard(graph, target));
    const next = applied(doc, p);
    expect(p.bounds.x + p.bounds.w / 2).toBeCloseTo(400, 0);
    expect(p.bounds.y + p.bounds.h / 2).toBeCloseTo(300, 0);
    for (const id of p.top) expect(need(next.get(id)).parent.id).toBe(frame);
    // In front of what the frame already holds.
    const tree = buildTree(next);
    for (const id of p.top) expect(need(tree.rank.get(id))).toBeGreaterThan(need(tree.rank.get(sid("f:2"))));
    const a = need(new Layout(next).bounds(need(p.nodes.get("A"))));
    expect(a.x).toBeGreaterThan(1000);
  });

  it("refuses a diagram the board has no room for, and writes none of it", () => {
    const full = ROOM_MAX;
    const doc = docOf(Array.from({ length: full - 2 }, (_, i): [string, Shape] => [`s:${i + 1}`, box()]));
    const graph = flow("flowchart TD\nA --> B");
    const { target, minted } = onto(doc);
    const r = graphToBoard(graph, target);
    expect(r).toMatchObject({ ok: false, reason: "full", needed: 3, free: 2 });
    expect(r.ok ? "" : r.message).toContain(`needs 3 shapes and the board has room for 2 (it holds ${full})`);
    expect(minted()).toBe(0);
    // One fewer shape on the board and it fits exactly.
    const roomy = new Map(doc);
    roomy.delete(sid("s:1"));
    expect(graphToBoard(graph, onto(roomy).target).ok).toBe(true);
    expect(treeToBoard(mind("mindmap\n  root\n    a\n    b"), onto(doc).target)).toMatchObject({ ok: false, reason: "full", needed: 5 });
  });

  it("refuses a graph that is not a usable one, and an empty one", () => {
    const { target, minted } = onto();
    expect(graphToBoard({ nodes: [], edges: [] }, target)).toMatchObject({ ok: false, reason: "empty" });
    expect(graphToBoard({ nodes: [{ id: "a", label: "A", shape: "blob" as never }], edges: [] }, target)).toMatchObject({ ok: false, reason: "invalid" });
    expect(graphToBoard({ nodes: [{ id: "a", label: "A", shape: "rect" }], edges: [{ from: "a", to: "gone" }] }, target)).toMatchObject({ ok: false, reason: "invalid" });
    expect(graphToBoard(null as never, target)).toMatchObject({ ok: false, reason: "invalid" });
    expect(minted()).toBe(0);
  });

  it("writes a large graph as shapes that all pass validation", () => {
    const n = 400;
    const graph: Graph = {
      nodes: Array.from({ length: n }, (_, i) => ({ id: `n${i}`, label: `Node ${i}`, shape: NODE_SHAPES[i % NODE_SHAPES.length] ?? "rect" })),
      edges: Array.from({ length: n - 1 }, (_, i) => ({ from: `n${Math.floor(i / 3)}`, to: `n${i + 1}` })),
    };
    const p = placed(graphToBoard(graph, onto().target));
    const doc = applied(EMPTY, p);
    expect(doc.size).toBe(graphCost(graph).total);
    expect(new Set([...doc.values()].map((s) => s.parent.pos)).size).toBe(doc.size);
  });
});

describe("a diagram dropped on a frame", () => {
  it("is inside only when all of it fits", () => {
    const doc = docOf([["f", box({ kind: "frame", w: 200, h: 100 })]]);
    expect(insideFrame(doc, sid("f"), { x: 0, y: 0, w: 200, h: 100 })).toBe(true);
    expect(insideFrame(doc, sid("f"), { x: 20, y: 0, w: 200, h: 100 })).toBe(false);
    expect(insideFrame(doc, sid("f"), { x: -1, y: 0, w: 10, h: 10 })).toBe(false);
    expect(insideFrame(doc, "root", { x: -900, y: 0, w: 5000, h: 10 })).toBe(true);
  });
});

describe("a tree onto the board", () => {
  const tree = mind("mindmap\n  root((Plan))\n    Build\n      Test\n    Ship");

  it("draws a box per node and a plain line from each parent to each child", () => {
    const p = placed(treeToBoard(tree, onto().target));
    const doc = applied(EMPTY, p);
    expect(treeCost(tree)).toEqual({ nodes: 4, edges: 3, total: 7 });
    expect(doc.size).toBe(7);
    expect(p.groups.size).toBe(0);
    const label = (id: ShapeId) => boxAt(doc, id).text;
    const joins = p.lines.map((id) => { const c = lineAt(doc, id); return `${label((c.from as { shape: ShapeId }).shape)}>${label((c.to as { shape: ShapeId }).shape)}`; });
    expect(joins.sort()).toEqual(["Build>Test", "Plan>Build", "Plan>Ship"]);
    for (const id of p.lines) expect(lineAt(doc, id)).toMatchObject({ fromHead: "none", toHead: "none", from: { side: "right" }, to: { side: "left" }, route: "elbow" });
    expect(boxAt(doc, p.nodes.get(tree.id)).kind).toBe("ellipse");
    // Children are to the right of their parent, and no two boxes overlap.
    const world = new Layout(doc), boxes = [...p.nodes.values()].map((id) => need(world.bounds(id)));
    for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
      const a = need(boxes[i]), b = need(boxes[j]);
      expect(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y).toBe(true);
    }
  });

  it("leaves out what is folded away under a collapsed node, and says so", () => {
    const folded: TreeNode = { ...tree, children: tree.children.map((c, i) => (i === 0 ? { ...c, collapsed: true } : c)) };
    const p = placed(treeToBoard(folded, onto().target));
    expect(applied(EMPTY, p).size).toBe(5);
    expect(p.losses.folded).toBe(1);
    expect(lossWords(p.losses)).toBe("1 folded node left out");
  });

  it("enters a child below its parent from the top when the map grows down", () => {
    const p = placed(treeToBoard(tree, onto().target, { direction: "down" }));
    const doc = applied(EMPTY, p);
    for (const id of p.lines) expect(lineAt(doc, id)).toMatchObject({ from: { side: "bottom" }, to: { side: "top" } });
  });
});

describe("the board back to a graph", () => {
  const frame = sid("b:1");
  const doc = docOf([
    [frame, box({ kind: "frame", text: "Stage", x: 0, y: 0, w: 600, h: 400, parent: { id: "root", pos: "a" } })],
    ["b:2", box({ kind: "pill", text: "Start", x: 20, y: 20, parent: { id: frame, pos: "a" } })],
    ["b:3", box({ kind: "diamond", text: "Ok?", x: 20, y: 220, fill: "danger", stroke: "danger", parent: { id: frame, pos: "b" } })],
    ["b:4", box({ kind: "text", text: "a note", x: 700, parent: { id: "root", pos: "b" } })],
    ["b:5", box({ kind: "cylinder", text: "Store", x: 900, y: 500, fill: "neutral", stroke: "neutral", parent: { id: "root", pos: "c" } })],
    ["b:6", { kind: "connector", parent: { id: frame, pos: "c" }, from: { shape: sid("b:2"), side: "auto" }, to: { shape: sid("b:3"), side: "top" }, route: "elbow", fromHead: "none", toHead: "arrow", stroke: "accent", text: "then" }],
    ["b:7", { kind: "connector", parent: { id: "root", pos: "d" }, from: { shape: sid("b:3"), side: "auto" }, to: { shape: sid("b:5"), side: "auto" }, route: "straight", fromHead: "arrow", toHead: "none", stroke: "ok" }],
    ["b:8", { kind: "connector", parent: { id: "root", pos: "e" }, from: { shape: sid("b:5"), side: "auto" }, to: { x: 1200, y: 0 }, route: "elbow", fromHead: "none", toHead: "arrow", stroke: "accent" }],
    ["b:9", { kind: "connector", parent: { id: "root", pos: "f" }, from: { shape: sid("b:5"), side: "auto" }, to: { shape: frame, side: "auto" }, route: "elbow", fromHead: "none", toHead: "arrow", stroke: "accent" }],
  ]);
  const tree = buildTree(doc);

  it("reads boxes as nodes, frames as groups and attached connectors as edges, and counts the rest", () => {
    const r = boardToGraph(doc, tree, doc.keys());
    expect(r.graph).toEqual({
      direction: "TB",
      nodes: [
        { id: "n1", label: "Start", shape: "pill", size: { w: 100, h: 100 }, group: "g1" },
        { id: "n2", label: "Ok?", shape: "diamond", color: "danger", size: { w: 100, h: 100 }, group: "g1" },
        { id: "n3", label: "Store", shape: "cylinder", size: { w: 100, h: 100 } },
      ],
      edges: [{ from: "n1", to: "n2", label: "then" }, { from: "n2", to: "n3", head: "none", tail: "arrow" }],
      groups: [{ id: "g1", label: "Stage" }],
    });
    expect(r.skipped).toEqual({ connectors: 2, text: 1, total: 3 });
    expect(r.ids.get(sid("b:3"))).toBe("n2");
    expect(r.ids.get(frame)).toBe("g1");
  });

  it("takes a frame with everything in it, and leaves out a connector to a shape outside the set", () => {
    const r = boardToGraph(doc, tree, [frame]);
    expect(r.graph.nodes.map((n) => n.label)).toEqual(["Start", "Ok?"]);
    expect(r.graph.edges).toHaveLength(1);
    expect(r.skipped).toEqual({ connectors: 0, text: 0, total: 0 });
    const two = boardToGraph(doc, tree, [sid("b:3"), sid("b:7"), sid("b:1:gone" as never)]);
    expect(two.graph.nodes).toEqual([{ id: "n1", label: "Ok?", shape: "diamond", color: "danger", size: { w: 100, h: 100 } }]);
    expect(two.skipped).toEqual({ connectors: 1, text: 0, total: 1 });
    expect(two.graph.groups).toBeUndefined();
  });

  it("copies the visible flow direction through a teammate's rotated frame", () => {
    const outer = sid("r:1"), inner = sid("r:2");
    const row = docOf([
      [outer, box({ kind: "frame", w: 500, h: 300, rot: Math.PI / 2 })],
      [inner, box({ kind: "frame", w: 450, h: 150, x: 15, y: 35, parent: { id: outer, pos: "V" } })],
      ["r:3", box({ text: "Draft", parent: { id: inner, pos: "V" } })],
      ["r:4", box({ text: "Review", x: 300, parent: { id: inner, pos: "b" } })],
      ["r:5", { kind: "connector", parent: { id: inner, pos: "c" }, from: { shape: sid("r:3"), side: "auto" },
        to: { shape: sid("r:4"), side: "auto" }, route: "elbow", fromHead: "none", toHead: "arrow", stroke: "accent" }],
    ]);
    const result = boardToGraph(row, buildTree(row), [outer]);
    expect(result.graph.direction).toBe("TB");
    expect(result.graph.nodes.map(node => node.label)).toEqual(["Draft", "Review"]);
    expect(result.graph.edges).toEqual([{ from: "n1", to: "n2" }]);
  });

  it("reads the way the edges run as the graph's direction", () => {
    const row = docOf([
      ["r:1", box({ x: 0 })], ["r:2", box({ x: 300, parent: { id: "root", pos: "b" } })],
      ["r:3", { kind: "connector", parent: { id: "root", pos: "c" }, from: { shape: sid("r:1"), side: "auto" }, to: { shape: sid("r:2"), side: "auto" }, route: "elbow", fromHead: "none", toHead: "arrow", stroke: "accent" }],
    ]);
    expect(boardToGraph(row, buildTree(row), row.keys()).graph.direction).toBe("LR");
    const back = new Map(row);
    back.set(sid("r:2"), box({ x: -300, parent: { id: "root", pos: "b" } }));
    expect(boardToGraph(back, buildTree(back), back.keys()).graph.direction).toBe("RL");
  });
});

describe("a flowchart through the board and back", () => {
  const src = [
    "flowchart LR",
    "  start([Start]) --> check{Ready?}",
    "  check -->|yes| build[Build it]",
    "  check -->|no| wait[(Queue)]",
    "  subgraph ship[Ship]",
    "    build --> pack{{Pack}}",
    "    subgraph last[Last mile]",
    "      pack --> done((Done))",
    "    end",
    "  end",
    "  wait --- start",
  ].join("\n");
  /** A graph without the ids and sizes, which the trip renames and measures. */
  const outline = (g: Graph) => {
    const label = new Map([...g.nodes, ...(g.groups ?? [])].map((x) => [x.id, x.label]));
    return {
      direction: g.direction,
      nodes: g.nodes.map((n) => `${n.shape}:${n.label}@${n.group ? label.get(n.group) : ""}`).sort(),
      groups: (g.groups ?? []).map((x) => `${x.label}@${x.parent ? label.get(x.parent) : ""}`).sort(),
      edges: g.edges.map((e) => `${label.get(e.from)}>${label.get(e.to)}|${e.label ?? ""}|${e.head ?? "arrow"}|${e.tail ?? "none"}`).sort(),
    };
  };

  it("comes back with the same nodes, shapes, groups, labels, arrowheads and direction", () => {
    const read = readMermaid(src);
    if (!read.ok || read.kind !== "flowchart") throw new Error("Expected a flowchart.");
    expect(read.cost).toEqual({ nodes: 6, groups: 2, edges: 6, total: 14 });
    expect(costWords(read.cost)).toBe("6 shapes, 6 connectors and 2 frames");
    const p = placed(placeMermaid(read, onto().target));
    const doc = applied(EMPTY, p), tree = buildTree(doc);
    expect(doc.size).toBe(14);
    expect(outline(boardToGraph(doc, tree, p.top).graph)).toEqual(outline(read.graph));

    // And once more through Mermaid's own text.
    const copy = boardMermaid(doc, tree, []);
    expect(copy).toMatchObject({ nodes: 6, skipped: { total: 0 } });
    expect(outline(flow(need(copy.text)))).toEqual(outline(read.graph));
    expect(copyWords(copy)).toBe("Copied 6 shapes as Mermaid.");
  });

  it("writes every box kind Mermaid can spell as that shape, and reads it back as the same kind", () => {
    // Mermaid spells all of these; a sticky has no spelling of its own and is a rectangle of class `sticky`, which this
    // app reads back as a sticky. A text shape has no Mermaid meaning and is left out (counted as skipped), a frame is a subgraph.
    const spelled: Record<string, string> = {
      rect: 'n1["x"]', pill: 'n1(["x"])', diamond: 'n1{"x"}', hexagon: 'n1{{"x"}}', cylinder: 'n1[("x")]', ellipse: 'n1(("x"))', sticky: 'n1["x"]:::sticky',
      parallelogram: 'n1[/"x"/]', trapezoid: 'n1[/"x"\\]', subprocess: 'n1[["x"]]', triangle: 'n1@{ shape: tri, label: "x" }', document: 'n1@{ shape: doc, label: "x" }', delay: 'n1@{ shape: delay, label: "x" }',
    };
    // The rest are shapes of ours that Mermaid does not have: a box of a class named after each, as a sticky is.
    for (const shape of NODE_SHAPES) spelled[shape] ??= `n1["x"]:::${shape}`;
    for (const shape of NODE_SHAPES) {
      const doc = docOf([["c:1", box({ kind: shape, text: "x" })]]);
      const copy = boardMermaid(doc, buildTree(doc), []);
      expect(copy.text, shape).toContain(`  ${spelled[shape]}\n`);
      const back = flow(need(copy.text));
      expect(back.nodes.map((n) => [n.shape, n.label]), shape).toEqual([[shape, "x"]]);
      expect(kindOfNode(back.nodes[0].shape), shape).toBe(shape);
    }
    const doc = docOf([
      ["c:1", box({ kind: "text", text: "note" })], ["c:2", box({ kind: "frame", text: "Group", parent: { id: "root", pos: "b" } })],
      ["c:3", box({ text: "in", parent: { id: "c:2", pos: "V" } })],
    ]);
    const copy = boardMermaid(doc, buildTree(doc), []);
    expect(copy).toMatchObject({ nodes: 1, skipped: { text: 1, total: 1 } });
    expect(flow(need(copy.text))).toMatchObject({ groups: [{ label: "Group" }], nodes: [{ label: "in", shape: "rect" }] });
  });

  it("keeps connector labels and every node shape through the board and Mermaid, whatever the text says", () => {
    const hostile = ['q"uo', "a|b", "x]y[", "{b}", "(p)", "l1\nl2", "#35;", "&amp;", "<b>", "`t`", "-->", "end", "a;b", "%% c", "--- x", "[(c)]", "subgraph s", "'; drop"];
    const nodes = NODE_SHAPES.map((shape, i) => ({ id: `n${i}`, label: hostile[i] ?? "x", shape }));
    const edges = hostile.map((label, i) => ({ from: `n${i % nodes.length}`, to: `n${(i + 1) % nodes.length}`, label }));
    const graph: Graph = { direction: "LR", nodes, edges };
    const p = placed(graphToBoard(graph, onto().target));
    const doc = applied(EMPTY, p), tree = buildTree(doc);
    const text = need(boardMermaid(doc, tree, []).text);
    const back = flow(text);
    const label = (g: Graph) => new Map(g.nodes.map((n) => [n.id, n.label]));
    const edgeKey = (g: Graph) => g.edges.map((e) => `${label(g).get(e.from)}>${label(g).get(e.to)}|${e.label}`).sort();
    expect(back.nodes.map((n) => `${n.shape}:${n.label}`).sort()).toEqual(nodes.map((n) => `${n.shape}:${n.label}`).sort());
    expect(edgeKey(back)).toEqual(edgeKey(graph));
    // Written again, the same text: nothing in a label moved a statement.
    expect(boardMermaid(doc, tree, []).text).toBe(text);
  });

  it("copies the selection alone, and says what it left out", () => {
    const doc = docOf([
      ["c:1", box({ text: "One" })], ["c:2", box({ text: "Two", x: 0, y: 300, parent: { id: "root", pos: "b" } })],
      ["c:3", box({ kind: "text", text: "note", parent: { id: "root", pos: "c" } })],
      ["c:4", { kind: "connector", parent: { id: "root", pos: "d" }, from: { shape: sid("c:1"), side: "auto" }, to: { x: 9, y: 9 }, route: "elbow", fromHead: "none", toHead: "arrow", stroke: "accent" }],
    ]);
    const tree = buildTree(doc);
    const all = boardMermaid(doc, tree, []);
    expect(all.text).toContain("One");
    expect(all.text).toContain("Two");
    expect(copyWords(all)).toBe("Copied 2 shapes as Mermaid. 2 shapes were left out: 1 connector with a loose end and 1 text shape.");
    const one = boardMermaid(doc, tree, [sid("c:2")]);
    expect(one.text).toContain("Two");
    expect(one.text).not.toContain("One");
    expect(boardMermaid(doc, tree, [sid("c:3")])).toMatchObject({ text: null, nodes: 0, skipped: { text: 1 } });
  });

  it("reads a mind map, and says why a text is neither", () => {
    const read = readMermaid("mindmap\n  root\n    a\n    b");
    expect(read).toMatchObject({ ok: true, kind: "mindmap", cost: { nodes: 3, groups: 0, edges: 2, total: 5 } });
    expect(costWords({ nodes: 1, groups: 0, edges: 0, total: 1 })).toBe("1 shape and 0 connectors");
    expect(readMermaid("just some words")).toEqual({ ok: false, error: NOT_MERMAID, line: 0 });
    expect(readMermaid("sequenceDiagram\nA->>B: hi")).toEqual({ ok: false, error: NOT_MERMAID, line: 0 });
    expect(readMermaid("flowchart TD\n")).toEqual({ ok: false, error: NO_NODES, line: 0 });
  });
});
