import { describe, expect, it } from "vitest";
import { alignOps, distributeOps, tidyTargets, type AlignEdge } from "../src/align";
import { boxOf, transact, type DocOp, type BoxShape, type ShapeId } from "../src/model";
import { Layout } from "../src/spatial";

const shape = (o: Partial<BoxShape> = {}): BoxShape => ({ kind: "rect", parent: { id: "root", pos: "V" }, x: 0, y: 0, w: 100, h: 100, rot: 0, fill: "accent", stroke: "accent", ...o });
const board = (shapes: Record<string, Partial<BoxShape>>) => new Layout(new Map(Object.entries(shapes).map(([id, s]) => [id as ShapeId, shape(s)])));
const applied = (l: Layout, ops: DocOp[]) => new Layout(transact(l.doc, ops).doc);
const box = (l: Layout, id: ShapeId) => { const b = l.bounds(id); if (!b) throw new Error(`no ${id}`); return b; };
const near = (a: number, b: number) => expect(Math.abs(a - b)).toBeLessThanOrEqual(0.5); // positions are whole numbers

const three = () => board({ "a:1": { x: 10, y: 20, w: 40, h: 30 }, "a:2": { x: 100, y: 0, w: 60, h: 80 }, "a:3": { x: 300, y: 150, w: 20, h: 50 } });
const ids: ShapeId[] = ["a:1", "a:2", "a:3"];

describe("align", () => {
  const want: Record<AlignEdge, (b: { x: number; y: number; w: number; h: number }) => number> = {
    left: (b) => b.x, hcenter: (b) => b.x + b.w / 2, right: (b) => b.x + b.w,
    top: (b) => b.y, vcenter: (b) => b.y + b.h / 2, bottom: (b) => b.y + b.h,
  };
  const target: Record<AlignEdge, number> = { left: 10, hcenter: 165, right: 320, top: 0, vcenter: 100, bottom: 200 };

  for (const edge of Object.keys(want) as AlignEdge[]) {
    it(`${edge}: every shape lands on the selection's ${edge}, and the other axis is untouched`, () => {
      const l = three(), done = applied(l, alignOps(l, ids, edge));
      const across = edge === "left" || edge === "hcenter" || edge === "right";
      for (const id of ids) {
        near(want[edge](box(done, id)), target[edge]);
        if (across) expect(box(done, id).y).toBe(box(l, id).y); else expect(box(done, id).x).toBe(box(l, id).x);
      }
    });
  }

  it("writes only the shapes that move, as updates of one transaction that its inverse undoes", () => {
    const l = three(), ops = alignOps(l, ids, "left");
    expect(ops).toEqual([{ op: "update", id: "a:2", patch: { x: 10 } }, { op: "update", id: "a:3", patch: { x: 10 } }]);
    const t = transact(l.doc, ops);
    expect([...transact(t.doc, t.inverse).doc]).toEqual([...l.doc]);
    expect(alignOps(applied(l, ops), ids, "left")).toEqual([]);
  });

  it("needs two shapes", () => {
    const l = three();
    expect(alignOps(l, ["a:1"], "left")).toEqual([]);
    expect(alignOps(l, [], "top")).toEqual([]);
    expect(alignOps(l, ["a:1", "gone:1"], "left")).toEqual([]);
  });

  it("lines rotated shapes up by what is drawn: their bounding boxes", () => {
    // 100×40 turned a quarter covers x 30..70 from its own x of 0.
    const l = board({ "a:1": { x: 0, y: 0, h: 40, rot: Math.PI / 2 }, "a:2": { x: 200, y: 200 } });
    const done = applied(l, alignOps(l, ["a:1", "a:2"], "left"));
    near(box(done, "a:1").x, 30); near(box(done, "a:2").x, 30);
    const right = applied(l, alignOps(l, ["a:1", "a:2"], "right"));
    near(box(right, "a:1").x + box(right, "a:1").w, 300);
    expect(boxOf(right.doc, "a:1")?.x).toBe(230);
  });

  it("lines shapes in different frames up on the canvas, writing each in its own frame's space", () => {
    const l = board({
      "f:1": { kind: "frame", x: 500, y: 300, w: 400, h: 300 },
      "c:1": { x: 40, y: 60, w: 50, h: 50, parent: { id: "f:1", pos: "V" } },
      "a:1": { x: 20, y: 10, w: 50, h: 50, parent: { id: "root", pos: "W" } },
    });
    const done = applied(l, alignOps(l, ["c:1", "a:1"], "left"));
    expect(done.doc.get("c:1")).toMatchObject({ x: -480, y: 60, parent: { id: "f:1" } });
    expect(box(done, "c:1").x).toBe(20);
    const top = applied(l, alignOps(l, ["c:1", "a:1"], "bottom"));
    expect(boxOf(top.doc, "a:1")?.y).toBe(360); // c:1's bottom is 300 + 60 + 50 on the canvas
  });

  it("in a rotated frame, moves a shape along the canvas axis asked for", () => {
    // The frame is turned a quarter about its centre: a move left on the canvas is a move up the frame's y axis.
    const l = board({
      "f:1": { kind: "frame", x: 400, y: 0, w: 200, h: 200, rot: Math.PI / 2 },
      "c:1": { x: 20, y: 30, w: 40, h: 60, parent: { id: "f:1", pos: "V" } },
      "a:1": { x: 0, y: 500, w: 50, h: 50, parent: { id: "root", pos: "W" } },
    });
    const was = box(l, "c:1"), done = applied(l, alignOps(l, ["c:1", "a:1"], "left"));
    near(box(done, "c:1").x, 0);
    near(box(done, "c:1").y, was.y);
    expect(boxOf(done.doc, "c:1")?.x).toBe(20);
    expect(done.doc.get("a:1")).toEqual(l.doc.get("a:1"));
  });

  it("a frame selected with what it holds counts once, and carries its contents", () => {
    const l = board({
      "f:1": { kind: "frame", x: 500, y: 300, w: 400, h: 300 },
      "c:1": { x: 40, y: 60, w: 50, h: 50, parent: { id: "f:1", pos: "V" } },
      "a:1": { x: 20, y: 10, w: 50, h: 50, parent: { id: "root", pos: "W" } },
    });
    expect(tidyTargets(l, ["f:1", "c:1"])).toEqual(["f:1"]);
    expect(alignOps(l, ["f:1", "c:1"], "left")).toEqual([]);
    expect(alignOps(l, ["f:1", "c:1", "a:1"], "left")).toEqual([{ op: "update", id: "f:1", patch: { x: 20 } }]);
  });
});

describe("distribute", () => {
  it("evens the gaps along the axis, leaving the first and last where they are", () => {
    const l = board({ "a:1": { x: 0, y: 5, w: 10 }, "a:2": { x: 15, y: 50, w: 20 }, "a:3": { x: 100, y: 9, w: 10 } });
    // 110 wide, 40 of it shapes: two gaps of 35.
    expect(distributeOps(l, ["a:3", "a:1", "a:2"], "horizontal")).toEqual([{ op: "update", id: "a:2", patch: { x: 45 } }]);
    const v = board({ "a:1": { y: 0, h: 10 }, "a:2": { y: 12, h: 10 }, "a:3": { y: 30, h: 20 }, "a:4": { y: 200, h: 10 } });
    const done = applied(v, distributeOps(v, ["a:1", "a:2", "a:3", "a:4"], "vertical"));
    expect(["a:1", "a:2", "a:3", "a:4"].map((id) => boxOf(done.doc, id as ShapeId)?.y)).toEqual([0, 63, 127, 200]); // 210 tall, 50 of it shapes: gaps of 53⅓, rounded
    expect(["a:1", "a:2", "a:3", "a:4"].map((id) => boxOf(done.doc, id as ShapeId)?.x)).toEqual([0, 0, 0, 0]);
  });

  it("distributes the same tied shapes the same way regardless of teammates' selection order", () => {
    const l = board({ "a:1": { x: 0, y: 0, w: 10 }, "a:2": { x: 0, y: 80, w: 10 }, "a:3": { x: 100, y: 0, w: 10 } });
    const first = distributeOps(l, ["a:1", "a:2", "a:3"], "horizontal");
    const second = distributeOps(l, ["a:3", "a:2", "a:1"], "horizontal");
    expect(first).toEqual([{ op: "update", id: "a:2", patch: { x: 50 } }]);
    expect(second).toEqual(first);
  });

  it("needs three shapes, and writes nothing when the gaps are already even", () => {
    const l = three();
    expect(distributeOps(l, ["a:1", "a:2"], "horizontal")).toEqual([]);
    const even = board({ "a:1": { x: 0, w: 10 }, "a:2": { x: 20, w: 10 }, "a:3": { x: 40, w: 10 } });
    expect(distributeOps(even, ["a:1", "a:2", "a:3"], "horizontal")).toEqual([]);
  });

  it("is one transaction that its inverse undoes", () => {
    const l = board({ "a:1": { x: 0, w: 10 }, "a:2": { x: 15, w: 20 }, "a:3": { x: 30, w: 20 }, "a:4": { x: 100, w: 10 } });
    const t = transact(l.doc, distributeOps(l, ["a:1", "a:2", "a:3", "a:4"], "horizontal"));
    expect(t.applied).toHaveLength(2);
    expect([...transact(t.doc, t.inverse).doc]).toEqual([...l.doc]);
  });

  it("spaces rotated shapes and shapes in frames by their boxes on the canvas", () => {
    const l = board({
      "f:1": { kind: "frame", x: 1000, y: 0, w: 400, h: 300 },
      "a:1": { x: 0, y: 0, w: 10, h: 10, parent: { id: "root", pos: "W" } },
      "a:2": { x: 100, y: 0, w: 100, h: 40, rot: Math.PI / 2, parent: { id: "root", pos: "X" } }, // covers x 130..170
      "c:1": { x: 90, y: 0, w: 10, h: 10, parent: { id: "f:1", pos: "V" } }, // canvas x 1090..1100
    });
    const done = applied(l, distributeOps(l, ["a:1", "a:2", "c:1"], "horizontal"));
    near(box(done, "a:2").x, 530); // 1100 wide, 60 of it shapes: gaps of 520
    expect(done.doc.get("c:1")).toEqual(l.doc.get("c:1"));
  });
});
