// One step forward or backward among the shapes drawn over each other (stacking.ts).
import { describe, expect, it } from "vitest";
import { orderedOut, orderWords } from "../src/boardSay";
import { transact, type Doc, type Shape, type ShapeId } from "../src/model";
import { Layout } from "../src/spatial";
import { orderOps, type OrderSide } from "../src/stacking";
import { rect } from "./fixtures/boards";

const [A, B, C, D, F] = ["a:1", "a:2", "a:3", "a:4", "a:5"] as [ShapeId, ShapeId, ShapeId, ShapeId, ShapeId];
const at = (pos: string, x: number, parent: ShapeId | "root" = "root"): Shape => rect({ parent: { id: parent, pos }, x });
/** A, B, C, D from back to front; A lies under C, B and D are off on their own. */
const board = (): Doc => new Map<ShapeId, Shape>([[A, at("A", 0)], [B, at("B", 1000)], [C, at("C", 50)], [D, at("D", 2000)]]);
const moved = (doc: Doc, ids: ShapeId[], side: OrderSide): Doc => transact(doc, orderOps(new Layout(doc), ids, side)).doc;
const order = (doc: Doc): string => new Layout(doc).tree.order.map((id) => "?ABCDF"[Number(id.slice(2))]).join("");

describe("one step", () => {
  it("goes past the next shape it lies over, so the press shows, and writes nothing else", () => {
    const doc = board(), ops = orderOps(new Layout(doc), [A], "forward");
    expect(ops).toHaveLength(1);
    expect(order(transact(doc, ops).doc)).toBe("BCAD");
    expect(order(moved(doc, [C], "backward"))).toBe("CABD");
  });

  it("goes one place when it lies over nothing, and stops at the ends", () => {
    expect(order(moved(board(), [B], "forward"))).toBe("ACBD");
    expect(order(moved(board(), [B], "backward"))).toBe("BACD");
    expect(orderOps(new Layout(board()), [D], "forward")).toEqual([]);
    expect(orderOps(new Layout(board()), [A], "backward")).toEqual([]);
  });

  it("takes several along in their own order", () => {
    expect(order(moved(board(), [A, B], "forward"))).toBe("CABD");
    expect(order(moved(board(), [C, D], "backward"))).toBe("CADB");
    // Both are at the front already: neither passes the other.
    expect(orderOps(new Layout(board()), [C, D], "forward")).toEqual([]);
  });

  it("forward and then backward comes back, inside a frame too", () => {
    const doc: Doc = new Map<ShapeId, Shape>([[F, rect({ kind: "frame", w: 500, h: 500 })], [A, at("A", 0, F)], [B, at("B", 10, F)], [C, at("Z", 0)]]);
    const up = moved(doc, [A], "forward");
    expect(order(up)).toBe("FBAC");
    expect(up.get(A)?.parent.id).toBe(F);
    expect(order(moved(up, [A], "backward"))).toBe("FABC");
  });

  it("goes past two shapes that share a place, and leaves them as they are", () => {
    const doc: Doc = new Map<ShapeId, Shape>([[A, at("A", 0)], [B, at("M", 0)], [C, at("M", 0)], [D, at("Z", 0)]]);
    expect(order(moved(doc, [A], "forward"))).toBe("BCAD");
    expect(order(moved(doc, [D], "backward"))).toBe("ADBC");
  });

  it("is told by name", () => {
    expect(orderWords(["Rectangle: Plan"], "forward")).toBe("Rectangle: Plan brought forward.");
    expect(orderedOut(["Rectangle: Plan"], "backward")).toBe("Rectangle: Plan is already at the back.");
  });
});
