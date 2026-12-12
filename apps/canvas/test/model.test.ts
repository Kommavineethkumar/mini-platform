import { describe, expect, it } from "vitest";
import { between, validPos } from "../src/fractional";
import {
  applyOp, buildTree, emptyHistory, moveOps, record, removeOps, reorder, stepHistory, transact, validShape, withContents,
  type BoxShape as Shape, type Connector, type Doc, type DocOp, type ShapeId,
} from "../src/model";
import { Layout, hitTest } from "../src/spatial";

const shape = (o: Partial<Shape> = {}): Shape => ({ kind: "rect", parent: { id: "root", pos: "V" }, x: 0, y: 0, w: 10, h: 10, rot: 0, fill: "accent", stroke: "accent", ...o });
const must = <T,>(v: T | undefined): T => { if (v === undefined) throw new Error("missing"); return v; };
const docOf = (entries: [ShapeId, Shape][]): Doc => new Map(entries);

describe("fractional index", () => {
  it("puts a key strictly between its neighbours, and before or after the ends", () => {
    const keys = ["V"];
    for (let i = 0; i < 200; i++) keys.push(between(keys[keys.length - 1]!, null));
    for (let i = 0; i < 200; i++) keys.unshift(between(null, keys[0]!));
    for (let i = 0; i < 200; i++) { const at = (i * 7) % (keys.length - 1); keys.splice(at + 1, 0, between(keys[at]!, keys[at + 1]!)); }
    expect([...keys].sort()).toEqual(keys);
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys.every(validPos)).toBe(true);
    // appending stays short: one character per 30 or so
    expect(keys.reduce((m, k) => Math.max(m, k.length), 0)).toBeLessThan(40);
    expect(() => between("b", "a")).toThrow();
  });
});

describe("applyOp", () => {
  it("creates and deletes explicitly; an update or delete of a missing shape changes nothing", () => {
    const d0: Doc = new Map();
    const d1 = applyOp(d0, { op: "create", id: "a:1", shape: shape() });
    expect(d1.get("a:1")).toEqual(shape());
    expect(applyOp(d1, { op: "create", id: "a:1", shape: shape({ x: 9 }) })).toBe(d1);
    const d2 = applyOp(d1, { op: "update", id: "a:1", patch: { x: 5 } });
    expect((d2.get("a:1") as Shape).x).toBe(5);
    expect((d1.get("a:1") as Shape).x).toBe(0); // pure
    expect(applyOp(d2, { op: "update", id: "a:2", patch: { x: 5 } })).toBe(d2);
    const d3 = applyOp(d2, { op: "delete", id: "a:1" });
    expect(d3.has("a:1")).toBe(false);
    expect(applyOp(d3, { op: "delete", id: "a:1" })).toBe(d3);
    expect(applyOp(d3, { op: "update", id: "a:1", patch: { x: 1 } })).toBe(d3); // a late edit does not bring it back
  });

  it("a connector keeps a field this build does not know, through an edit and its undo, and still refuses a box's", () => {
    const wire: Connector = { kind: "connector", parent: { id: "root", pos: "V" }, from: { x: 0, y: 0 }, to: { x: 5, y: 5 }, route: "straight", fromHead: "none", toHead: "arrow", stroke: "accent" };
    const later = { ...wire, weight: 3 } as Connector;
    expect(validShape("a:1", later)).toBeNull();
    const edited = transact(new Map([["a:1", later]]), [{ op: "update", id: "a:1", patch: { route: "elbow" } }]);
    expect(edited.doc.get("a:1")).toEqual({ ...later, route: "elbow" });
    expect(applyOp(edited.doc, must(edited.inverse[0])).get("a:1")).toEqual(later);
    for (const k of ["x", "y", "w", "h", "rot", "fill", "mind", "skip"]) expect(validShape("a:1", { ...wire, [k]: 1 })).toBe(`a connector has no ${k}`);
    expect(validShape("a:1", { ...wire, line: "dotted" })).toBe("unknown line style");
    // A box has always kept what it does not know.
    expect(validShape("a:2", { ...shape(), weight: 3 })).toBeNull();
  });

  it("an update whose value is undefined removes that key, and its inverse puts the key back or leaves it absent", () => {
    const wire: Connector = { kind: "connector", parent: { id: "root", pos: "V" }, from: { x: 0, y: 0 }, to: { x: 5, y: 5 }, route: "straight", fromHead: "none", toHead: "arrow", stroke: "accent" };
    const dashed: Connector = { ...wire, line: "dashed" };
    const cleared = transact(new Map([["a:1", dashed]]), [{ op: "update", id: "a:1", patch: { line: undefined } }]);
    expect(Object.keys(must(cleared.doc.get("a:1")))).not.toContain("line");
    expect(validShape("a:1", cleared.doc.get("a:1"))).toBeNull();
    expect(applyOp(cleared.doc, must(cleared.inverse[0])).get("a:1")).toEqual(dashed);
    const set = transact(new Map([["a:1", wire]]), [{ op: "update", id: "a:1", patch: { line: "thick" } }]);
    const back = must(applyOp(set.doc, must(set.inverse[0])).get("a:1"));
    expect(Object.keys(back)).toEqual(Object.keys(wire)); // absent again, not `line: undefined`
  });

  it("refuses malformed shapes from the room", () => {
    expect(validShape("a:1", shape())).toBeNull();
    expect(validShape("nope", shape())).toMatch(/id/);
    // A kind this build does not know is kept (see "a kind this build does not know"); one that is not a name is refused.
    expect(validShape("a:1", { ...shape(), kind: "star" })).toBeNull();
    expect(validShape("a:1", { ...shape(), kind: 7 })).toMatch(/kind/);
    expect(validShape("a:1", { ...shape(), parent: { id: "root", pos: "" } })).toMatch(/parent/);
    expect(validShape("a:1", { ...shape(), x: Number.NaN })).toMatch(/geometry/);
    expect(validShape("a:1", { ...shape(), fill: "#ff0000" })).toMatch(/fill/);
  });
});

describe("undo and redo", () => {
  it("keep a deleted shape's props and restore only what the step changed", () => {
    let doc: Doc = docOf([["a:1", shape({ fill: "ok" })]]);
    let h = emptyHistory();
    const del = transact(doc, [{ op: "delete", id: "a:1" }]);
    doc = del.doc; h = record(h, del.inverse);
    expect(doc.size).toBe(0);
    const back = stepHistory(h, doc, "undo")!;
    expect(back.doc.get("a:1")).toEqual(shape({ fill: "ok" }));
    expect(back.applied).toEqual([{ op: "create", id: "a:1", shape: shape({ fill: "ok" }) }]);

    // An undone move leaves a teammate's later change to another property alone.
    doc = back.doc; h = back.history;
    const move = transact(doc, [{ op: "update", id: "a:1", patch: { x: 40 } }]);
    doc = applyOp(move.doc, { op: "update", id: "a:1", patch: { w: 77 } }); // the teammate
    h = record(h, move.inverse);
    const undone = stepHistory(h, doc, "undo")!;
    expect(undone.doc.get("a:1")).toMatchObject({ x: 0, w: 77 });
  });

  it("undo a lot, redo back, and the document has not changed", () => {
    const ops: DocOp[][] = [
      [{ op: "create", id: "a:1", shape: shape() }],
      [{ op: "update", id: "a:1", patch: { x: 5, y: 6 } }],
      [{ op: "create", id: "a:2", shape: shape({ kind: "ellipse" }) }],
      [{ op: "delete", id: "a:1" }],
    ];
    let doc: Doc = new Map(), h = emptyHistory();
    for (const step of ops) { const r = transact(doc, step); doc = r.doc; h = record(h, r.inverse); }
    const end = doc;
    for (let i = 0; i < 4; i++) { const r = stepHistory(h, doc, "undo")!; doc = r.doc; h = r.history; }
    expect(doc.size).toBe(0);
    expect(stepHistory(h, doc, "undo")).toBeNull();
    for (let i = 0; i < 4; i++) { const r = stepHistory(h, doc, "redo")!; doc = r.doc; h = r.history; }
    expect([...doc]).toEqual([...end]);
    // a new change drops the redo stack
    const r = transact(doc, [{ op: "update", id: "a:2", patch: { x: 1 } }]);
    expect(record(h, r.inverse).redo).toEqual([]);
  });

  it("folds the parts of one drag into one step", () => {
    let doc: Doc = docOf([["a:1", shape()]]), h = emptyHistory();
    for (const [i, dx] of [10, 20, 5].entries()) {
      const r = transact(doc, [{ op: "update", id: "a:1", patch: { x: (doc.get("a:1") as Shape).x + dx } }]);
      doc = r.doc; h = record(h, r.inverse, i > 0);
    }
    expect((doc.get("a:1") as Shape).x).toBe(35);
    expect(h.undo).toHaveLength(1);
    expect((stepHistory(h, doc, "undo")!.doc.get("a:1") as Shape).x).toBe(0);
  });
});

describe("tree and z-order", () => {
  it("paints by fractional position, frames before what they hold", () => {
    const doc = docOf([
      ["a:1", shape({ parent: { id: "root", pos: "k" } })],
      ["a:2", shape({ kind: "frame", parent: { id: "root", pos: "G" } })],
      ["a:3", shape({ parent: { id: "a:2", pos: "V" } })],
      ["a:4", shape({ parent: { id: "root", pos: "k" } })], // a tie: broken by id
    ]);
    expect(buildTree(doc).order).toEqual(["a:2", "a:3", "a:1", "a:4"]);
  });

  it("reorders a temporarily root-level shape without clearing its missing teammate frame", () => {
    const nested = "child:1" as ShapeId, frame = "peer:1" as ShapeId, neighbour = "other:1" as ShapeId;
    const doc = docOf([
      [nested, shape({ x: 20, y: 30, parent: { id: frame, pos: "V" } })],
      [neighbour, shape({ parent: { id: "root", pos: "W" } })],
    ]);
    const tree = buildTree(doc);
    expect(tree.parents.get(nested)).toBe("root");

    const moved = transact(doc, reorder(doc, tree, [nested], "front")).doc;
    expect(buildTree(moved).children.get("root")).toEqual([neighbour, nested]);
    expect(moved.get(nested)).toMatchObject({ parent: { id: frame }, x: 20, y: 30 });
    expect(moved.get(neighbour)).toEqual(doc.get(neighbour));

    const frameReturns = new Map(moved);
    frameReturns.set(frame, shape({ kind: "frame", x: 100, y: 100 }));
    expect(buildTree(frameReturns).parents.get(nested)).toBe(frame);
  });

  it("bring to front and send to back write only positions, keeping their own order", () => {
    let doc = docOf([["a:1", shape({ parent: { id: "root", pos: "A" } })], ["a:2", shape({ parent: { id: "root", pos: "B" } })], ["a:3", shape({ parent: { id: "root", pos: "C" } })]]);
    const front = reorder(doc, buildTree(doc), ["a:2", "a:1"], "front");
    expect(front.every((o) => o.op === "update" && Object.keys(o.patch).join() === "parent")).toBe(true);
    doc = transact(doc, front).doc;
    expect(buildTree(doc).order).toEqual(["a:3", "a:1", "a:2"]);
    doc = transact(doc, reorder(doc, buildTree(doc), ["a:2"], "back")).doc;
    expect(buildTree(doc).order).toEqual(["a:2", "a:3", "a:1"]);
  });

  it("a loop or a missing parent from concurrent edits draws at the root on every device", () => {
    const doc = docOf([
      ["a:1", shape({ kind: "frame", parent: { id: "b:1", pos: "V" } })],
      ["b:1", shape({ kind: "frame", parent: { id: "a:1", pos: "V" } })],
      ["c:1", shape({ parent: { id: "gone:9", pos: "V" } })],
      ["c:2", shape({ parent: { id: "c:1", pos: "V" } })], // not a frame
    ]);
    const t = buildTree(doc);
    expect([...t.parents.values()].every((p) => p === "root")).toBe(true);
    expect(t.order).toHaveLength(4);
  });

  it("deleting a frame deletes what it holds; dropping into a frame reparents with a new position", () => {
    const doc = docOf([
      ["a:1", shape({ kind: "frame", w: 100, h: 100 })],
      ["a:2", shape({ x: 10, y: 10, parent: { id: "a:1", pos: "V" } })],
      ["a:3", shape({ x: 300, y: 300, parent: { id: "root", pos: "k" } })],
    ]);
    const t = buildTree(doc);
    expect(withContents(t, ["a:1"])).toEqual(["a:1", "a:2"]);
    expect(removeOps(doc, t, ["a:1"]).map((o) => o.id)).toEqual(["a:2", "a:1"]);
    // A drop writes the new parent and the position in its space together.
    const drop = moveOps(new Layout(doc), ["a:3"], -260, -260, true);
    expect(drop).toEqual([{ op: "update", id: "a:3", patch: { parent: { id: "a:1", pos: expect.any(String) }, x: 40, y: 40 } }]);
    const out = moveOps(new Layout(doc), ["a:2"], 490, 0, true);
    expect(out).toEqual([{ op: "update", id: "a:2", patch: { parent: { id: "root", pos: expect.any(String) }, x: 500, y: 10 } }]);
    expect((out[0] as any).patch.parent.pos > "k").toBe(true);
  });
});

describe("coordinates relative to the parent frame", () => {
  // A frame at (100, 100) holding 300 shapes, a frame nested in it, and a shape on the root.
  const board = (): Map<ShapeId, Shape> => {
    const d = new Map<ShapeId, Shape>([
      ["f:1", shape({ kind: "frame", x: 100, y: 100, w: 400, h: 300, parent: { id: "root", pos: "B" } })],
      ["f:2", shape({ kind: "frame", x: 200, y: 150, w: 100, h: 100, parent: { id: "f:1", pos: "z" } })],
      ["n:1", shape({ x: 10, y: 20, w: 30, h: 30, parent: { id: "f:2", pos: "V" } })],
      ["r:1", shape({ x: 900, y: 900, w: 20, h: 20, parent: { id: "root", pos: "C" } })],
    ]);
    for (let i = 0; i < 300; i++) d.set(`c:${i}`, shape({ x: (i % 20) * 9, y: Math.floor(i / 20) * 9, w: 8, h: 8, parent: { id: "f:1", pos: "V" } }));
    return d;
  };
  const origin = (l: Layout, id: ShapeId) => { const b = l.bounds(id)!; return [b.x, b.y]; };

  it("moving a frame of any size writes only the frame, and what it holds moves with it", () => {
    const layout = new Layout(board());
    for (const drop of [false, true]) {
      expect(moveOps(layout, ["f:1"], 1000, -20, drop)).toEqual([{ op: "update", id: "f:1", patch: { x: 1100, y: 80 } }]);
    }
    // Selected along with what it holds, the frame is still the one write.
    expect(moveOps(layout, ["c:7", "f:1", "n:1", "r:1"], 5, 5, false).map((o) => o.id)).toEqual(["f:1", "r:1"]);
    layout.update(transact(layout.doc, moveOps(layout, ["f:1"], 1000, -20, true)).doc);
    expect(origin(layout, "c:0")).toEqual([1100, 80]);
    expect(origin(layout, "c:299")).toEqual([1100 + 19 * 9, 80 + 14 * 9]);
    expect(origin(layout, "n:1")).toEqual([1100 + 200 + 10, 80 + 150 + 20]);
    expect(origin(layout, "r:1")).toEqual([900, 900]);
    // The grid follows: the old place is empty, the new one finds them.
    expect(layout.index.query({ x: 101, y: 101, w: 1, h: 1 }).has("c:0")).toBe(false);
    expect(hitTest(layout, 1101, 81)).toBe("c:0");
  });

  it("nested frames add up their offsets, for drawing, hit tests and moves", () => {
    const layout = new Layout(board());
    expect(origin(layout, "f:2")).toEqual([300, 250]);
    expect(origin(layout, "n:1")).toEqual([310, 270]);
    expect(hitTest(layout, 325, 285)).toBe("n:1");
    expect(hitTest(layout, 395, 345)).toBe("f:2");
    // Moving the inner frame moves only it in the doc, and its shape on the canvas.
    expect(moveOps(layout, ["f:2"], -100, 0, false)).toEqual([{ op: "update", id: "f:2", patch: { x: 100, y: 150 } }]);
    layout.update(transact(layout.doc, moveOps(layout, ["f:2"], -100, 0, false)).doc);
    expect(origin(layout, "n:1")).toEqual([210, 270]);
    expect(origin(layout, "c:0")).toEqual([100, 100]);
  });

  it("a shape dropped into or out of a frame stays where it was dropped, and undo puts it back", () => {
    const layout = new Layout(board());
    // From the root into the nested frame: 900 - 450 = 450 world, minus the inner frame's (300, 250).
    const into = moveOps(layout, ["r:1"], -600, -600, true);
    expect(into).toEqual([{ op: "update", id: "r:1", patch: { parent: { id: "f:2", pos: expect.any(String) }, x: 0, y: 50 } }]);
    const t = transact(layout.doc, into);
    layout.update(t.doc);
    expect(origin(layout, "r:1")).toEqual([300, 300]);
    expect(layout.tree.parents.get("r:1")).toBe("f:2");
    layout.update(transact(layout.doc, t.inverse).doc);
    expect(origin(layout, "r:1")).toEqual([900, 900]);
    // Out of the nested frame to the root, in canvas coordinates.
    const out = moveOps(layout, ["n:1"], 1000, 0, true);
    expect(out).toEqual([{ op: "update", id: "n:1", patch: { parent: { id: "root", pos: expect.any(String) }, x: 1310, y: 270 } }]);
    // Several dropped into one frame land in front of what it holds, in their own order.
    const d = board();
    d.set("r:2", shape({ x: 950, y: 900, w: 20, h: 20, parent: { id: "root", pos: "D" } }));
    const both = new Layout(d);
    both.update(transact(d, moveOps(both, ["r:1", "r:2"], -700, -700, true)).doc);
    expect(both.tree.children.get("f:1")!.slice(-3)).toEqual(["f:2", "r:1", "r:2"]);
    expect([origin(both, "r:1"), origin(both, "r:2")]).toEqual([[200, 200], [250, 200]]);
  });

  it("re-places shapes whose frame changed under them though their own entries did not", () => {
    const layout = new Layout(board());
    // A teammate's delete of the frame raced a shape added into it: the shape is drawn at the root, by its own x, y.
    layout.update(applyOp(layout.doc, { op: "delete", id: "f:2" }));
    expect(layout.tree.parents.get("n:1")).toBe("root");
    expect(origin(layout, "n:1")).toEqual([10, 20]);
    expect(hitTest(layout, 25, 35)).toBe("n:1");
    // A frame that stops being a frame no longer holds anything.
    layout.update(applyOp(layout.doc, { op: "update", id: "f:1", patch: { kind: "rect" } }));
    expect(origin(layout, "c:0")).toEqual([0, 0]);
    // A loop (two people reparenting at once) is drawn at the root.
    const loop = new Layout(board());
    loop.update(applyOp(loop.doc, { op: "update", id: "f:1", patch: { parent: { id: "f:2", pos: "V" } } }));
    expect(origin(loop, "f:1")).toEqual([100, 100]);
    expect(origin(loop, "f:2")).toEqual([200, 150]);
    expect(origin(loop, "n:1")).toEqual([210, 170]);
    // Resizing a frame does not move what it holds; moving its origin does.
    const resized = new Layout(board());
    resized.update(applyOp(resized.doc, { op: "update", id: "f:1", patch: { w: 50 } }));
    expect(origin(resized, "n:1")).toEqual([310, 270]);
    resized.update(applyOp(resized.doc, { op: "update", id: "f:1", patch: { x: 0, y: 0 } }));
    expect(origin(resized, "n:1")).toEqual([210, 170]);
  });
});

describe("a kind this build does not know", () => {
  const ok = { id: "root", pos: "V" };
  it("is accepted on its envelope alone: an id, a non-empty kind and a parent", () => {
    expect(validShape("a:1", { kind: "sparkle", parent: ok })).toBeNull();
    expect(validShape("a:1", { kind: "sparkle", parent: { id: "f:1", pos: "V" }, x: "left", fill: 7, anything: [null] })).toBeNull();
    // A name every object has is a kind like any other, not one of ours.
    for (const kind of ["constructor", "toString", "__proto__", "hasOwnProperty"]) expect(validShape("a:1", { kind, parent: ok })).toBeNull();
  });
  it.each([null, [], "x", {}, { kind: 5, parent: ok }, { kind: "", parent: ok }, { parent: ok }])("still refuses %j as it did", (v) => {
    expect(validShape("a:1", v)).toBe(v && typeof v === "object" && !Array.isArray(v) ? "unknown shape kind" : "a shape is an object");
  });
  it.each([{ kind: "sparkle" }, { kind: "sparkle", parent: null }, { kind: "sparkle", parent: { id: "bad id", pos: "V" } }, { kind: "sparkle", parent: { id: "root", pos: "" } }, { kind: "sparkle", parent: { id: "root" } }])("still refuses %j for its parent", (v) => {
    expect(validShape("a:1", v)).toBe("the parent is {id, pos}");
  });
  it("is refused under an id that is not a shape's", () => {
    expect(validShape("not an id", { kind: "sparkle", parent: ok })).toBe("a shape id is <client>:<counter>");
  });
  it("leaves a known kind every check it had", () => {
    expect(validShape("a:1", shape({ fill: "plaid" as never }))).toBe("unknown fill");
    expect(validShape("a:1", shape({ w: -1 }))).toBe("the geometry is not numbers");
    expect(validShape("a:1", { kind: "connector", parent: ok, from: { x: 0, y: 0 }, to: { x: 9, y: 9 }, route: "straight", fromHead: "none", toHead: "arrow", stroke: "neutral", x: 4 })).toBe("a connector has no x");
  });
});
