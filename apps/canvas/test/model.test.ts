import { describe, expect, it } from "vitest";
import { between, validPos } from "../src/fractional";
import {
  applyOp, buildTree, dropOps, emptyHistory, record, removeOps, reorder, stepHistory, transact, validShape, withContents,
  type Doc, type DocOp, type Shape, type ShapeId,
} from "../src/model";

const shape = (o: Partial<Shape> = {}): Shape => ({ kind: "rect", parent: { id: "root", pos: "V" }, x: 0, y: 0, w: 10, h: 10, rot: 0, fill: "accent", stroke: "accent", ...o });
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
    expect(d2.get("a:1")!.x).toBe(5);
    expect(d1.get("a:1")!.x).toBe(0); // pure
    expect(applyOp(d2, { op: "update", id: "a:2", patch: { x: 5 } })).toBe(d2);
    const d3 = applyOp(d2, { op: "delete", id: "a:1" });
    expect(d3.has("a:1")).toBe(false);
    expect(applyOp(d3, { op: "delete", id: "a:1" })).toBe(d3);
    expect(applyOp(d3, { op: "update", id: "a:1", patch: { x: 1 } })).toBe(d3); // a late edit does not bring it back
  });

  it("refuses malformed shapes from the room", () => {
    expect(validShape("a:1", shape())).toBeNull();
    expect(validShape("nope", shape())).toMatch(/id/);
    expect(validShape("a:1", { ...shape(), kind: "star" })).toMatch(/kind/);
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
      const r = transact(doc, [{ op: "update", id: "a:1", patch: { x: doc.get("a:1")!.x + dx } }]);
      doc = r.doc; h = record(h, r.inverse, i > 0);
    }
    expect(doc.get("a:1")!.x).toBe(35);
    expect(h.undo).toHaveLength(1);
    expect(stepHistory(h, doc, "undo")!.doc.get("a:1")!.x).toBe(0);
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
    expect(removeOps(t, ["a:1"]).map((o) => o.id)).toEqual(["a:2", "a:1"]);
    const moved = applyOp(doc, { op: "update", id: "a:3", patch: { x: 40, y: 40 } });
    const drop = dropOps(moved, ["a:3"]);
    expect(drop).toEqual([{ op: "update", id: "a:3", patch: { parent: { id: "a:1", pos: expect.any(String) } } }]);
    const out = dropOps(applyOp(doc, { op: "update", id: "a:2", patch: { x: 500 } }), ["a:2"]);
    expect(out).toEqual([{ op: "update", id: "a:2", patch: { parent: { id: "root", pos: expect.any(String) } } }]);
    expect((out[0] as any).patch.parent.pos > "k").toBe(true);
  });
});
