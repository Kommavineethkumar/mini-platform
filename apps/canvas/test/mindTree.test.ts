// Reading mind maps off the board (mindTree.ts): the marked boxes are the nodes and the connectors between them the
// tree, the same on every client whatever order the shapes arrived in, with no node ever lost: a loop is cut, a node
// without a parent is a root, and shapes that are not marked are no part of it.
import { describe, expect, it } from "vitest";
import { dirOfRoot, isMindNode, mindForest, mindTree, subtreeOf } from "../src/mindTree";
import { buildTree, validShape, type BoxShape, type Connector, type Doc, type Shape, type ShapeId } from "../src/model";

/** The value, or a failed test where there is none. */
const must = <T>(v: T | null | undefined): T => {
  if (v === null || v === undefined) throw new Error("expected a value");
  return v;
};
const sid = (s: string) => s as ShapeId;
const box = (o: Partial<BoxShape> = {}): BoxShape => ({ kind: "rect", parent: { id: "root", pos: "V" }, x: 0, y: 0, w: 100, h: 40, rot: 0, fill: "accent", stroke: "accent", ...o });
const node = (x: number, y: number, o: Partial<BoxShape> = {}): BoxShape => box({ x, y, mind: {}, ...o });
const line = (from: string, to: string, o: Partial<Connector> = {}): Connector => ({
  kind: "connector", parent: { id: "root", pos: "W" }, from: { shape: sid(from), side: "right" }, to: { shape: sid(to), side: "left" },
  route: "elbow", fromHead: "none", toHead: "none", stroke: "accent", ...o,
});
const docOf = (entries: [string, Shape][]): Doc => new Map(entries as [ShapeId, Shape][]);
const shape = (f: ReturnType<typeof mindForest>) => [...f.nodes.values()].map((n) => `${n.id}<${n.parent ?? "-"}[${n.children.join(",")}]`).sort().join(" ");

/** r:1 with children a:1 (above) and b:1 (below) to its right, and c:1 under a:1. */
const small = (): [string, Shape][] => [
  ["r:1", node(0, 100)], ["a:1", node(200, 50)], ["b:1", node(200, 150)], ["c:1", node(400, 50)],
  ["l:1", line("r:1", "a:1")], ["l:2", line("r:1", "b:1")], ["l:3", line("a:1", "c:1")],
];

describe("the mark", () => {
  it("is accepted by the room's validation, and a build without it accepts the shape too", () => {
    expect(validShape("a:1", node(0, 0))).toBeNull();
    expect(validShape("a:1", node(0, 0, { mind: { dir: "down", folded: true } }))).toBeNull();
    expect(validShape("a:1", node(0, 0, { mind: { dir: "sideways" } as unknown as BoxShape["mind"] }))).toMatch(/mind map mark/);
    expect(validShape("a:1", node(0, 0, { mind: [] as unknown as BoxShape["mind"] }))).toMatch(/mind map mark/);
  });
  it("makes a box a node, but never a frame or a connector", () => {
    expect(isMindNode(node(0, 0))).toBe(true);
    expect(isMindNode(box())).toBe(false);
    expect(isMindNode(node(0, 0, { kind: "frame" }))).toBe(false);
    expect(isMindNode(line("a:1", "b:1"))).toBe(false);
    expect(isMindNode(undefined)).toBe(false);
  });
});

describe("deriving the tree", () => {
  it("reads parents from the connectors and the order of siblings from where they are", () => {
    const f = mindForest(docOf(small()));
    expect(f.roots).toEqual(["r:1"]);
    expect(must(f.nodes.get(sid("r:1"))).children).toEqual(["a:1", "b:1"]);
    expect(f.nodes.get(sid("c:1"))).toMatchObject({ parent: "a:1", line: "l:3", root: "r:1" });
    expect(subtreeOf(f, sid("r:1"))).toEqual(["r:1", "a:1", "c:1", "b:1"]);
    const swapped = docOf(small().map(([id, s]) => (id === "a:1" ? [id, node(200, 300)] : [id, s])));
    expect(must(mindForest(swapped).nodes.get(sid("r:1"))).children).toEqual(["b:1", "a:1"]);
  });

  it("gives the same forest whatever order the shapes are in", () => {
    const entries = small(), want = shape(mindForest(docOf(entries)));
    for (let turn = 1; turn < entries.length; turn++) {
      const turned = [...entries.slice(turn), ...entries.slice(0, turn)].reverse();
      expect(shape(mindForest(docOf(turned)))).toBe(want);
    }
  });

  it("keeps two maps apart, each with its own root", () => {
    const f = mindForest(docOf([...small(), ["s:1", node(0, 900)], ["t:1", node(200, 900)], ["l:9", line("s:1", "t:1")]]));
    expect(f.roots).toEqual(["r:1", "s:1"]);
    expect(must(f.nodes.get(sid("t:1"))).root).toBe("s:1");
    expect(must(f.nodes.get(sid("c:1"))).root).toBe("r:1");
  });

  it("leaves shapes that are not marked out, and the connectors to them (a mixed diagram)", () => {
    const f = mindForest(docOf([
      ...small(), ["p:1", box({ x: 600, y: 50 })], ["p:2", box({ x: -300, y: 100 })],
      ["l:7", line("c:1", "p:1")], ["l:8", line("p:2", "r:1")], ["l:9", line("p:2", "p:1")],
    ]));
    expect([...f.nodes.keys()].sort()).toEqual(["a:1", "b:1", "c:1", "r:1"]);
    expect(f.roots).toEqual(["r:1"]);
    expect(mindForest(docOf([["p:1", box()], ["p:2", box()], ["l:1", line("p:1", "p:2")]])).nodes.size).toBe(0);
  });

  it("makes a node with no parent a root: alone, or hung from a shape that is gone", () => {
    const f = mindForest(docOf([["r:1", node(0, 0)], ["o:1", node(300, 0)], ["o:2", node(600, 0)], ["l:1", line("z:9", "o:2")]]));
    expect(f.roots).toEqual(["o:1", "o:2", "r:1"]);
    expect(f.nodes.get(sid("o:2"))).toMatchObject({ parent: null, line: null });
  });

  it("cuts a loop at its smallest id, and loses no node", () => {
    const two = mindForest(docOf([["x:1", node(0, 0)], ["y:1", node(200, 0)], ["l:1", line("x:1", "y:1")], ["l:2", line("y:1", "x:1")]]));
    expect(two.roots).toEqual(["x:1"]);
    expect(must(two.nodes.get(sid("y:1"))).parent).toBe("x:1");
    // A loop of three with a tail hanging from it, and a map that has nothing to do with it.
    const f = mindForest(docOf([
      ["m:1", node(0, 0)], ["k:1", node(200, 0)], ["n:1", node(400, 0)], ["t:1", node(600, 0)], ["r:1", node(0, 500)],
      ["l:1", line("m:1", "k:1")], ["l:2", line("k:1", "n:1")], ["l:3", line("n:1", "m:1")], ["l:4", line("n:1", "t:1")],
    ]));
    expect(f.roots).toEqual(["k:1", "r:1"]);
    expect(subtreeOf(f, sid("k:1"))).toEqual(["k:1", "n:1", "m:1", "t:1"]);
    expect(f.nodes.size).toBe(5);
    expect(must(mindTree(docOf([["x:1", node(0, 0)], ["l:1", line("x:1", "x:1")]]), sid("x:1"))).children).toEqual([]);
  });

  it("takes the connector with the smallest id when a node has two coming in", () => {
    const f = mindForest(docOf([["p:1", node(0, 0)], ["q:1", node(0, 200)], ["c:1", node(300, 100)], ["l:5", line("q:1", "c:1")], ["l:2", line("p:1", "c:1")]]));
    expect(f.nodes.get(sid("c:1"))).toMatchObject({ parent: "p:1", line: "l:2" });
    expect(f.roots).toEqual(["p:1", "q:1"]);
  });

  it("keeps connected branches together when a teammate's missing frame falls back to the visible board root", () => {
    const doc = docOf([
      ["r:1", node(0, 0, { mind: { folded: true } })],
      ["a:1", node(200, 0, { parent: { id: sid("missing:1"), pos: "V" } })],
      ["l:1", line("r:1", "a:1")],
    ]);
    expect(buildTree(doc).parents.get(sid("a:1"))).toBe("root");
    const forest = mindForest(doc);
    expect(forest.roots).toEqual(["r:1"]);
    expect(forest.nodes.get(sid("a:1"))).toMatchObject({ parent: "r:1", line: "l:1" });
    expect(forest.hidden).toEqual(new Set(["a:1", "l:1"]));
  });

  it("does not join nodes in different frames, or count a connector with a loose end", () => {
    const f = mindForest(docOf([
      ["f:1", box({ kind: "frame", w: 500, h: 500 })], ["r:1", node(0, 0)], ["a:1", node(200, 0, { parent: { id: sid("f:1"), pos: "V" } })], ["b:1", node(200, 200)],
      ["l:1", line("r:1", "a:1")], ["l:2", line("r:1", "b:1", { to: { x: 5, y: 5 } })],
    ]));
    expect(f.roots).toEqual(["a:1", "b:1", "r:1"]);
  });

  it("tells the side of a two-sided root each branch is on, and which way a map grows", () => {
    const doc = docOf([["r:1", node(0, 0)], ["a:1", node(300, 0)], ["b:1", node(-300, 0)], ["l:1", line("r:1", "a:1")], ["l:2", line("r:1", "b:1")]]);
    const f = mindForest(doc);
    expect(must(f.nodes.get(sid("a:1"))).side).toBe("right");
    expect(must(f.nodes.get(sid("b:1"))).side).toBe("left");
    expect(dirOfRoot(doc.get(sid("r:1")))).toBe("both");
    expect(dirOfRoot(node(0, 0, { mind: { dir: "down" } }))).toBe("down");
    // In a map that grows down the siblings read left to right, and have no side.
    const down = mindForest(docOf([["r:1", node(0, 0, { mind: { dir: "down" } })], ["a:1", node(300, 200)], ["b:1", node(-300, 200)], ["l:1", line("r:1", "a:1")], ["l:2", line("r:1", "b:1")]]));
    expect(must(down.nodes.get(sid("r:1"))).children).toEqual(["b:1", "a:1"]);
    expect(must(down.nodes.get(sid("a:1"))).side).toBeUndefined();
  });

  it("hides what is under a folded node, with the connectors to it", () => {
    const entries = small().map(([id, s]): [string, Shape] => (id === "a:1" ? [id, node(200, 50, { mind: { folded: true } })] : [id, s]));
    const f = mindForest(docOf([...entries, ["p:1", box({ x: 900 })], ["l:7", line("c:1", "p:1")]]));
    expect([...f.hidden].sort()).toEqual(["c:1", "l:3", "l:7"]);
    expect(f.nodes.has(sid("c:1"))).toBe(true);
    expect(must(mindTree(docOf(entries), sid("r:1"))).children[0]).toMatchObject({ id: "a:1", collapsed: true });
    expect(mindForest(docOf(small())).hidden.size).toBe(0);
  });

  it("works a doc out once", () => {
    const doc = docOf(small());
    expect(mindForest(doc)).toBe(mindForest(doc));
    expect(mindTree(doc, sid("r:1"))).toBe(mindTree(doc, sid("r:1")));
    expect(mindTree(doc, sid("r:1"))).toMatchObject({ id: "r:1", size: { w: 100, h: 40 }, children: [{ id: "a:1", children: [{ id: "c:1" }] }, { id: "b:1" }] });
    expect(mindTree(doc, sid("zz:1"))).toBeNull();
  });
});
