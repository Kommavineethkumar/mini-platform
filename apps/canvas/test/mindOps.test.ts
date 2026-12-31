// What editing a mind map writes (mindOps.ts): every edit is one transaction of ops the room's validation accepts, it
// leaves a tree with no two nodes on top of each other, it writes only the nodes that moved, and one undo takes it
// back. Two people editing the same map at once still end with a tree.
import { describe, expect, it } from "vitest";
import {
  BRANCH_FILLS, addChildOps, addSiblingOps, arrowTarget, carried, detachOps, directionOps, dropTarget, foldOps, newMapOps, outlineOf,
  crowded, mapMendOps, outlineOps, removeNodeOps, reorderOps, reparentOps, textOps, type MindCtx, type MindEdit,
} from "../src/mindOps";
import { isMindNode, mindForest, subtreeOf } from "../src/mindTree";
import {
  buildTree, isBox, isConnector, transact, validShape,
  type BoxShape, type Connector, type Doc, type DocOp, type Shape, type ShapeId,
} from "../src/model";

/** The value, or a failed test where there is none. */
const must = <T>(v: T | null | undefined): T => {
  if (v === null || v === undefined) throw new Error("expected a value");
  return v;
};
const sid = (s: string) => s as ShapeId;
const EMPTY: Doc = new Map();

/** A board one person edits: ids count up under their client number, every op is checked the way the room checks it. */
class Board {
  doc: Doc;
  undo: DocOp[][] = [];
  last: DocOp[] = [];
  private n = 0;
  constructor(doc: Doc = EMPTY, private client = 1) { this.doc = doc; }
  get ctx(): MindCtx { return { doc: this.doc, tree: buildTree(this.doc), nextId: () => `${this.client}:${++this.n}` as ShapeId }; }
  apply(ops: DocOp[]): void {
    for (const op of ops) if (op.op === "create") expect(validShape(op.id, op.shape), `create ${op.id}`).toBeNull();
    const done = transact(this.doc, ops);
    for (const op of done.applied) if (op.op !== "delete") expect(validShape(op.id, done.doc.get(op.id)), `${op.op} ${op.id}`).toBeNull();
    this.doc = done.doc;
    this.undo.push(done.inverse);
    this.last = done.applied;
  }
  /** Runs an edit that must do something, and returns what it selected. */
  run(edit: (ctx: MindCtx) => MindEdit | null): ShapeId {
    const e = must(edit(this.ctx));
    this.apply(e.ops);
    return (e.select ?? e.edit) as ShapeId;
  }
  back(): void { this.doc = transact(this.doc, must(this.undo.pop())).doc; }
  box(id: ShapeId): BoxShape { return this.doc.get(id) as BoxShape; }
  root(): ShapeId { return this.run((c) => newMapOps(c, "root", { x: 0, y: 0 })); }
  child(of: ShapeId, text = ""): ShapeId { const id = this.run((c) => addChildOps(c, of)); if (text) this.run((c) => textOps(c, id, text)); return id; }
  written(): string[] { return this.last.map((o) => `${o.op} ${o.id}`); }
}

const lines = (doc: Doc) => [...doc].filter(([, s]) => isConnector(s)) as [ShapeId, Connector][];
const boxes = (doc: Doc) => [...doc].filter(([, s]) => isBox(s)) as [ShapeId, BoxShape][];
const meet = (a: BoxShape, b: BoxShape) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** What holds after every edit: marked boxes and whole connectors only, a forest that loses no node, and no overlap among the nodes shown. */
function sound(doc: Doc): void {
  const f = mindForest(doc);
  expect(f.nodes.size).toBe(boxes(doc).filter(([, s]) => isMindNode(s)).length);
  for (const [id, l] of lines(doc)) {
    for (const end of [l.from, l.to]) expect("shape" in end && doc.has(end.shape), `${id} ends on a shape`).toBe(true);
  }
  expect(lines(doc).length, "one connector a node that has a parent").toBe([...f.nodes.values()].filter((n) => n.parent).length);
  const shown = boxes(doc).filter(([id]) => !f.hidden.has(id));
  for (let i = 0; i < shown.length; i++) {
    for (let j = i + 1; j < shown.length; j++) expect(meet(shown[i][1], shown[j][1]), `${shown[i][0]} on ${shown[j][0]}`).toBe(false);
  }
}

/** r with a, b, c under it and a1, a2 under a. In a two-sided map a and c are on the right, b on the left. */
function family(dir?: "right" | "down") {
  const b = new Board(), r = b.root();
  if (dir) b.run((c) => directionOps(c, r, dir));
  const a = b.child(r, "a"), bb = b.child(r, "b"), c = b.child(r, "c"), a1 = b.child(a, "a1"), a2 = b.child(a, "a2");
  return { b, r, a, bb, c, a1, a2 };
}

describe("starting a map", () => {
  it("puts an empty root centred on the point, ready to type in", () => {
    const b = new Board(), e = newMapOps(b.ctx, "root", { x: 500, y: 300 });
    expect(e.ops).toHaveLength(1);
    b.apply(e.ops);
    const root = b.box(must(e.select));
    expect(e.edit).toBe(e.select);
    expect(isMindNode(root)).toBe(true);
    expect(Math.abs(root.x + root.w / 2 - 500)).toBeLessThanOrEqual(1);
    expect(Math.abs(root.y + root.h / 2 - 300)).toBeLessThanOrEqual(1);
  });
});

describe("adding nodes", () => {
  it("adds a child with its connector in one step, and edits it", () => {
    const b = new Board(), r = b.root(), e = must(addChildOps(b.ctx, r));
    b.apply(e.ops);
    expect(e.edit).toBe(e.select);
    expect(b.written().sort()).toHaveLength(2);
    const f = mindForest(b.doc);
    expect(f.nodes.get(must(e.select))).toMatchObject({ parent: r });
    expect(b.box(must(e.select)).x).toBeGreaterThan(b.box(r).x + b.box(r).w);
    sound(b.doc);
    b.back();
    expect(b.doc.size).toBe(1);
  });

  it("never moves the root, and writes nothing for a node that stayed where it was", () => {
    const { b, r, a, a1 } = family("right");
    const before = new Map(b.doc), at = { ...b.box(r) };
    const added = b.run((c) => addChildOps(c, a1));
    expect(b.box(r)).toEqual(at);
    const updates = b.last.filter((o) => o.op === "update").map((o) => o.id);
    for (const id of updates) expect(b.doc.get(id), `${id} changed`).not.toEqual(before.get(id));
    expect(updates).not.toContain(r);
    expect(updates).not.toContain(a);
    expect(b.doc.has(added)).toBe(true);
    sound(b.doc);
  });

  it("adds a sibling below or above, and gives a root a child instead", () => {
    const { b, r, a, bb } = family("right");
    const below = b.run((c) => addSiblingOps(c, a, "after"));
    expect(must(mindForest(b.doc).nodes.get(r)).children.slice(0, 3)).toEqual([a, below, bb]);
    const above = b.run((c) => addSiblingOps(c, a, "before"));
    expect(must(mindForest(b.doc).nodes.get(r)).children.slice(0, 2)).toEqual([above, a]);
    const under = b.run((c) => addSiblingOps(c, r, "after"));
    expect(must(mindForest(b.doc).nodes.get(under)).parent).toBe(r);
    sound(b.doc);
  });

  it("balances the two sides of a root, and keeps a sibling on its side", () => {
    const { b, r, a, bb, c } = family();
    const side = (id: ShapeId) => must(mindForest(b.doc).nodes.get(id)).side;
    expect([side(a), side(bb), side(c)]).toEqual(["right", "left", "right"]);
    expect(b.box(bb).x + b.box(bb).w).toBeLessThan(b.box(r).x);
    expect(side(b.run((x) => addSiblingOps(x, a, "after")))).toBe("right");
    expect(side(b.run((x) => addChildOps(x, r)))).toBe("left");
    sound(b.doc);
  });

  it("gives each top-level branch a colour and everything under it the same", () => {
    const { b, a, bb, c, a1 } = family();
    const fills = [a, bb, c].map((id) => b.box(id).fill);
    expect(new Set(fills).size).toBe(3);
    for (const f of fills) expect(BRANCH_FILLS).toContain(f);
    expect(b.box(a1).fill).toBe(b.box(a).fill);
    const [, line] = must(lines(b.doc).find(([, l]) => "shape" in l.to && l.to.shape === a1));
    expect(line.stroke).toBe(b.box(a).fill);
  });

  it("does nothing on a shape that is no mind map node", () => {
    const plain: BoxShape = { kind: "rect", parent: { id: "root", pos: "V" }, x: 0, y: 0, w: 100, h: 100, rot: 0, fill: "accent", stroke: "accent" };
    const b = new Board(new Map([[sid("p:1"), plain as Shape]]));
    for (const e of [addChildOps(b.ctx, sid("p:1")), addSiblingOps(b.ctx, sid("p:1"), "after"), removeNodeOps(b.ctx, [sid("p:1")]), reorderOps(b.ctx, sid("p:1"), 1),
      foldOps(b.ctx, sid("p:1")), textOps(b.ctx, sid("p:1"), "x"), detachOps(b.ctx, sid("p:1")), directionOps(b.ctx, sid("p:1"), "down"), addChildOps(b.ctx, sid("zz:9"))]) expect(e).toBeNull();
    expect(arrowTarget(b.doc, sid("p:1"), "right")).toBeNull();
  });
});

describe("removing, reordering, folding, retyping", () => {
  it("removes a node with everything under it and their connectors, in one undo step", () => {
    const { b, r, a, bb, c, a1, a2 } = family("right");
    const before = b.doc, select = b.run((x) => removeNodeOps(x, [a]));
    for (const id of [a, a1, a2]) expect(b.doc.has(id)).toBe(false);
    expect(select).toBe(bb);
    expect(must(mindForest(b.doc).nodes.get(r)).children).toEqual([bb, c]);
    sound(b.doc);
    b.back();
    expect(b.doc).toEqual(before);
  });

  it("keeps the locked nodes under it where they are, with the lines between them, and says which", () => {
    const { b, r, a, a1, a2 } = family("right");
    const deep = b.run((c) => addChildOps(c, a1)), lock = (id: ShapeId) => b.apply([{ op: "update", id, patch: { locked: true } as Partial<Shape> }]);
    lock(a1); lock(deep);
    const was = { ...b.box(a1) }, e = must(removeNodeOps(b.ctx, [a]));
    expect(new Set(e.kept)).toEqual(new Set([a1, deep]));
    b.apply(e.ops);
    expect([a, a2, a1, deep].map((id) => b.doc.has(id))).toEqual([false, false, true, true]);
    expect(b.box(a1)).toEqual(was);
    expect(must(mindForest(b.doc).nodes.get(a1))).toMatchObject({ parent: null, children: [deep] });
    expect(must(mindForest(b.doc).nodes.get(r)).children).not.toContain(a1);
    // A locked node that is itself selected stays, and so does its branch.
    b.apply([{ op: "update", id: deep, patch: { locked: undefined } as Partial<Shape> }]);
    expect(removeNodeOps(b.ctx, [a1])).toEqual({ ops: [], kept: [a1] });
  });

  it("selects the parent when the last child goes, and removes a whole map by its root", () => {
    const { b, r, a, a1, a2 } = family("right");
    b.run((x) => removeNodeOps(x, [a1]));
    expect(b.run((x) => removeNodeOps(x, [a2]))).toBe(a);
    const e = must(removeNodeOps(b.ctx, [r]));
    b.apply(e.ops);
    expect(e.select).toBeUndefined();
    expect(b.doc.size).toBe(0);
  });

  it("takes the connectors to shapes outside the map with it", () => {
    const { b, a, a1 } = family("right");
    const note: BoxShape = { kind: "sticky", parent: { id: "root", pos: "Z" }, x: 2000, y: 2000, w: 100, h: 100, rot: 0, fill: "accent", stroke: "accent" };
    const link: Connector = { kind: "connector", parent: { id: "root", pos: "Zz" }, from: { shape: a1, side: "right" }, to: { shape: sid("s:1"), side: "left" }, route: "elbow", fromHead: "none", toHead: "arrow", stroke: "accent" };
    b.apply([{ op: "create", id: sid("s:1"), shape: note }, { op: "create", id: sid("s:2"), shape: link }]);
    b.run((x) => removeNodeOps(x, [a]));
    expect(b.doc.has(sid("s:2"))).toBe(false);
    expect(b.doc.has(sid("s:1"))).toBe(true);
  });

  it("moves a node among its siblings, with its branch", () => {
    const { b, r, a, bb, c, a1 } = family("right");
    expect(reorderOps(b.ctx, a, -1)).toBeNull();
    expect(reorderOps(b.ctx, r, 1)).toBeNull();
    const y = b.box(a1).y - b.box(a).y;
    expect(b.run((x) => reorderOps(x, a, 1))).toBe(a);
    expect(must(mindForest(b.doc).nodes.get(r)).children).toEqual([bb, a, c]);
    expect(b.box(a).y).toBeGreaterThan(b.box(bb).y);
    expect(b.box(a1).y - b.box(a).y).toBe(y);
    sound(b.doc);
    b.run((x) => reorderOps(x, a, 1));
    expect(must(mindForest(b.doc).nodes.get(r)).children).toEqual([bb, c, a]);
    expect(reorderOps(b.ctx, a, 1)).toBeNull();
    sound(b.doc);
  });

  it("reorders within one side of a two-sided root", () => {
    const { b, r, a, bb, c } = family();
    expect(reorderOps(b.ctx, bb, 1)).toBeNull();
    b.run((x) => reorderOps(x, a, 1));
    const f = mindForest(b.doc);
    expect(must(f.nodes.get(r)).children.filter((id) => must(f.nodes.get(id)).side === "right")).toEqual([c, a]);
    expect(must(f.nodes.get(bb)).side).toBe("left");
    sound(b.doc);
  });

  it("folds a branch away and brings it back where it was", () => {
    const { b, a, bb, a1, a2 } = family("right");
    const open = new Map(b.doc);
    expect(foldOps(b.ctx, a1)).toBeNull();
    b.run((x) => foldOps(x, a));
    expect(b.box(a).mind).toMatchObject({ folded: true });
    expect([...mindForest(b.doc).hidden].filter((id) => isBox(b.doc.get(id))).sort()).toEqual([a1, a2].sort());
    expect(b.box(bb).y).toBeLessThanOrEqual((open.get(bb) as BoxShape).y);
    sound(b.doc);
    b.run((x) => foldOps(x, a));
    expect(b.box(a).mind?.folded).toBeFalsy();
    expect(mindForest(b.doc).hidden.size).toBe(0);
    for (const id of [a, bb, a1, a2]) expect({ x: b.box(id).x, y: b.box(id).y }).toEqual({ x: (open.get(id) as BoxShape).x, y: (open.get(id) as BoxShape).y });
    sound(b.doc);
  });

  it("unfolds a node to show a child added to it", () => {
    const { b, a, a1 } = family("right");
    b.run((x) => foldOps(x, a));
    const added = b.child(a);
    const f = mindForest(b.doc);
    expect(f.hidden.size).toBe(0);
    expect(must(f.nodes.get(a)).children).toEqual([a1, expect.anything(), added]);
    sound(b.doc);
  });

  it("resizes a node to its text and makes room for it, and writes nothing when the text is the same", () => {
    const { b, r, a, bb } = family("right");
    expect(must(textOps(b.ctx, a, "a")).ops).toEqual([]);
    const was = { ...b.box(a) }, root = { ...b.box(r) };
    b.run((x) => textOps(x, a, "a much longer label that will not fit on a single line of a node however wide the node is allowed to be\nand a second paragraph"));
    expect(b.box(a).h).toBeGreaterThan(was.h);
    expect(b.box(a).w).toBeGreaterThan(was.w);
    expect(b.box(bb).y).toBeGreaterThanOrEqual(b.box(a).y + b.box(a).h);
    expect({ x: b.box(r).x, y: b.box(r).y }).toEqual({ x: root.x, y: root.y });
    sound(b.doc);
    b.run((x) => textOps(x, a, ""));
    expect(b.box(a).text ?? "").toBe("");
    sound(b.doc);
  });
});

describe("moving a branch", () => {
  it("hangs it from another node: the same connector, the new branch's colour", () => {
    const { b, r, a, bb, a1 } = family("right");
    const line = must(must(mindForest(b.doc).nodes.get(a1)).line);
    expect(b.run((x) => reparentOps(x, a1, bb))).toBe(a1);
    const f = mindForest(b.doc);
    expect(f.nodes.get(a1)).toMatchObject({ parent: bb, line });
    expect(b.box(a1).fill).toBe(b.box(bb).fill);
    expect((b.doc.get(line) as Connector).stroke).toBe(b.box(bb).fill);
    expect(must(f.nodes.get(r)).children).toEqual([a, bb, expect.anything()]);
    sound(b.doc);
  });

  it("refuses to hang a node from itself, from its own branch, or from where it already hangs with no place given", () => {
    const { b, r, a, a1 } = family("right");
    expect(reparentOps(b.ctx, a, a)).toBeNull();
    expect(reparentOps(b.ctx, a, a1)).toBeNull();
    expect(reparentOps(b.ctx, r, a1)).toBeNull();
    expect(reparentOps(b.ctx, a1, a)).toBeNull();
  });

  it("joins a root to another map, and cuts a branch loose as a map of its own", () => {
    const { b, r, a, bb, a1, a2 } = family("right");
    const other = b.run((x) => newMapOps(x, "root", { x: 3000, y: 3000 })), leaf = b.child(other, "leaf");
    b.run((x) => reparentOps(x, other, bb));
    let f = mindForest(b.doc);
    expect(f.roots).toEqual([r]);
    expect(subtreeOf(f, bb)).toEqual([bb, other, leaf]);
    expect(b.box(leaf).fill).toBe(b.box(bb).fill);
    sound(b.doc);
    expect(detachOps(b.ctx, r)).toBeNull();
    b.run((x) => detachOps(x, a));
    f = mindForest(b.doc);
    expect([...f.roots].sort()).toEqual([r, a].sort());
    expect(subtreeOf(f, a)).toEqual([a, a1, a2]);
    expect(lines(b.doc)).toHaveLength(f.nodes.size - 2);
  });

  it("turns a map to grow another way", () => {
    const { b, r, a, bb, a1 } = family();
    expect(directionOps(b.ctx, r, "both")).toBeNull();
    expect(directionOps(b.ctx, a, "both")).toBeNull();
    const at = { x: b.box(r).x, y: b.box(r).y };
    b.run((x) => directionOps(x, r, "down"));
    expect({ x: b.box(r).x, y: b.box(r).y }).toEqual(at);
    for (const id of [a, bb]) expect(b.box(id).y).toBeGreaterThanOrEqual(b.box(r).y + b.box(r).h);
    expect(b.box(a1).y).toBeGreaterThanOrEqual(b.box(a).y + b.box(a).h);
    sound(b.doc);
    b.run((x) => directionOps(x, r, "left"));
    for (const id of [a, bb]) expect(b.box(id).x + b.box(id).w).toBeLessThanOrEqual(b.box(r).x);
    sound(b.doc);
  });

  it("carries a whole branch with a dragged node, and finds the node a drop lands on", () => {
    const { b, r, a, bb, c, a1, a2 } = family("right");
    expect(carried(b.doc, [a]).sort()).toEqual([a, a1, a2].sort());
    expect(carried(b.doc, [a1, a]).sort()).toEqual([a, a1, a2].sort());
    expect(carried(b.doc, [r])).toHaveLength(6);
    const rectOf = (id: ShapeId) => { const s = b.doc.get(id); return s && isBox(s) ? { x: s.x, y: s.y, w: s.w, h: s.h } : undefined; };
    const mid = (id: ShapeId) => ({ x: b.box(id).x + b.box(id).w / 2, y: b.box(id).y + b.box(id).h / 2 });
    expect(dropTarget(b.doc, a1, mid(bb), rectOf)).toBe(bb);
    expect(dropTarget(b.doc, a, mid(a1), rectOf)).toBeNull();
    expect(dropTarget(b.doc, a, mid(a), rectOf)).toBeNull();
    expect(dropTarget(b.doc, a1, { x: 9000, y: 9000 }, rectOf)).toBeNull();
    expect(dropTarget(b.doc, c, mid(r), rectOf)).toBe(r);
  });
});

describe("arrow keys", () => {
  it("lead to the children, back to the parent, and along the siblings", () => {
    const { b, r, a, bb, c, a1, a2 } = family("right");
    expect(arrowTarget(b.doc, r, "right")).toBe(a);
    expect(arrowTarget(b.doc, a, "left")).toBe(r);
    expect(arrowTarget(b.doc, a, "down")).toBe(bb);
    expect(arrowTarget(b.doc, bb, "up")).toBe(a);
    expect(arrowTarget(b.doc, c, "down")).toBeNull();
    expect(arrowTarget(b.doc, a, "right")).toBe(a1);
    expect(arrowTarget(b.doc, a1, "down")).toBe(a2);
    expect(arrowTarget(b.doc, r, "left")).toBeNull();
  });
  it("follow the map as it is drawn: both sides, and downward", () => {
    const two = family();
    expect(arrowTarget(two.b.doc, two.r, "left")).toBe(two.bb);
    expect(arrowTarget(two.b.doc, two.bb, "right")).toBe(two.r);
    expect(arrowTarget(two.b.doc, two.r, "right")).toBe(two.a);
    const down = family("down");
    expect(arrowTarget(down.b.doc, down.r, "down")).toBe(down.a);
    expect(arrowTarget(down.b.doc, down.a, "right")).toBe(down.bb);
    expect(arrowTarget(down.b.doc, down.a, "up")).toBe(down.r);
  });
});

describe("outlines", () => {
  it("puts an outline on the board as a map, and reads it back", () => {
    const b = new Board(), text = "- Plan\n  - Build\n    - Parser\n    - Layout\n  - Ship\n  - Learn\n";
    const got = outlineOps(text, { doc: b.doc, tree: buildTree(b.doc), parent: "root", anchor: { x: 0, y: 0 }, nextId: b.ctx.nextId });
    if (!got) throw new Error("the outline reads as a map");
    expect(got.placed.ok).toBe(true);
    if (!got.placed.ok) return;
    b.apply(got.placed.ops);
    const f = mindForest(b.doc);
    expect(f.roots).toHaveLength(1);
    expect(f.nodes.size).toBe(6);
    sound(b.doc);
    expect(outlineOf(b.doc, f.roots[0])).toBe(text);
    const build = [...f.nodes.keys()].find((id) => b.box(id).text === "Build");
    if (!build) throw new Error("the outline has a Build node");
    expect(outlineOf(b.doc, build)).toBe("- Build\n  - Parser\n  - Layout\n");
    expect(outlineOps("   \n", { doc: b.doc, tree: buildTree(b.doc), parent: "root", anchor: { x: 0, y: 0 }, nextId: b.ctx.nextId })).toBeNull();
    expect(outlineOf(b.doc, sid("zz:1"))).toBeNull();
  });
});

describe("two people in one map", () => {
  /** Both start from `doc`; each one's ops reach the other, in either order. */
  const both = (doc: Doc, one: (b: Board) => void, two: (b: Board) => void): Doc[] => {
    const p = new Board(doc, 7), q = new Board(doc, 8);
    one(p); two(q);
    return [transact(transact(doc, p.last).doc, q.last).doc, transact(transact(doc, q.last).doc, p.last).doc];
  };

  it("keeps both children when two add one under the same node, and the next edit lays them apart", () => {
    const { b, a } = family("right");
    for (const doc of both(b.doc, (p) => p.child(a), (q) => q.child(a))) {
      const f = mindForest(doc);
      expect(must(f.nodes.get(a)).children).toHaveLength(4);
      expect(f.roots).toHaveLength(1);
      const next = new Board(doc, 9);
      next.child(a);
      sound(next.doc);
    }
  });

  it("ends as a tree when one deletes a branch the other is adding to", () => {
    const { b, a, a1 } = family("right");
    for (const doc of both(b.doc, (p) => p.run((x) => removeNodeOps(x, [a])), (q) => q.child(a1))) {
      const f = mindForest(doc);
      expect(doc.has(a)).toBe(false);
      for (const n of f.nodes.values()) expect(n.parent === null || f.nodes.has(n.parent)).toBe(true);
      // The node added under the branch that went is left a root of its own, and can be picked up or removed.
      const stray = f.roots.filter((id) => id.startsWith("8:"));
      expect(stray).toHaveLength(1);
      const next = new Board(doc, 9);
      next.run((x) => removeNodeOps(x, stray));
      sound(next.doc);
    }
  });

  it("ends as a tree when two hang each of two branches under the other", () => {
    const { b, a, bb } = family("right");
    const docs = both(b.doc, (p) => p.run((x) => reparentOps(x, a, bb)), (q) => q.run((x) => reparentOps(x, bb, a)));
    for (const doc of docs) {
      const f = mindForest(doc);
      expect(f.nodes.size).toBe(6);
      expect([...f.roots].flatMap((r) => subtreeOf(f, r)).sort()).toEqual([...f.nodes.keys()].sort());
    }
    expect(mindForest(docs[0]).roots).toEqual(mindForest(docs[1]).roots);
  });
});

describe("any run of edits", () => {
  it("leaves a sound map, and undoes back to the start", () => {
    let seed = 20261210;
    const rnd = (n: number) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
    for (const dir of ["both", "right", "down", "left", "up"] as const) {
      const b = new Board(), r = b.root();
      if (dir !== "both") b.run((c) => directionOps(c, r, dir));
      const start = b.doc, steps = b.undo.length;
      for (let i = 0; i < 120; i++) {
        const ids = [...mindForest(b.doc).nodes.keys()], id = ids[rnd(ids.length)], other = ids[rnd(ids.length)];
        const edits: ((c: MindCtx) => MindEdit | null)[] = [
          (c) => addChildOps(c, id), (c) => addChildOps(c, id), (c) => addSiblingOps(c, id, "after"), (c) => addSiblingOps(c, id, "before"),
          (c) => textOps(c, id, "word ".repeat(rnd(30)).trim()), (c) => reorderOps(c, id, rnd(2) ? 1 : -1), (c) => foldOps(c, id),
          (c) => reparentOps(c, id, other), (c) => (id === r || rnd(3) ? null : removeNodeOps(c, [id])),
        ];
        const e = edits[rnd(edits.length)](b.ctx);
        if (!e?.ops.length) continue;
        b.apply(e.ops);
        sound(b.doc);
        expect(mindForest(b.doc).roots, `step ${i} keeps one map`).toEqual([r]);
        if (e.select) expect(b.doc.has(e.select)).toBe(true);
      }
      expect(mindForest(b.doc).nodes.size).toBeGreaterThan(5);
      while (b.undo.length > steps) b.back();
      expect(b.doc).toEqual(start);
    }
  });
});

describe("one map, two people at once", () => {
  it("two nodes on one spot are moved apart, the same way for everyone, and then there is nothing left to do", () => {
    const b = new Board(), r = b.root(), a = b.child(r, "A"), n = b.child(a, "N"), m = b.child(a, "M"), under = b.child(m, "Under");
    expect(crowded(b.doc, r)).toBe(false);
    expect(mapMendOps(b.doc, buildTree(b.doc), r)).toEqual([]);
    const spot = b.box(n), by = spot.y - b.box(m).y;
    b.apply([m, under].map((id) => ({ op: "update", id, patch: { y: b.box(id).y + by } })));
    expect(crowded(b.doc, r)).toBe(true);
    const ops = mapMendOps(b.doc, buildTree(b.doc), r), other = new Map([...b.doc].reverse());
    expect(mapMendOps(other, buildTree(other), r)).toEqual(ops);
    b.apply(ops);
    expect(crowded(b.doc, r)).toBe(false);
    sound(b.doc);
    expect(mapMendOps(b.doc, buildTree(b.doc), r)).toEqual([]);
  });

  it("nodes that a folded branch hides are not in anybody's way", () => {
    const b = new Board(), r = b.root(), a = b.child(r, "A"), n = b.child(a, "N"), m = b.child(a, "M");
    b.run((c) => foldOps(c, a));
    b.apply([{ op: "update", id: m, patch: { x: b.box(n).x, y: b.box(n).y } }]);
    expect(crowded(b.doc, r)).toBe(false);
  });
});
