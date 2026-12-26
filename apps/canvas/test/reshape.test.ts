// Changing what a shape is (reshape.ts): its words, place and size stay, the outline follows the kind, and what cannot change is left alone.
import { describe, expect, it } from "vitest";
import { canReshape, kindOf, RESHAPE_KINDS, reshapeOps } from "../src/reshape";
import { transact, validShape, type BoxShape, type Doc, type Shape, type ShapeId } from "../src/model";
import { connector, rect } from "./fixtures/boards";

const A = "a:1" as ShapeId, S = "a:2" as ShapeId, T = "a:3" as ShapeId, F = "a:4" as ShapeId, L = "a:5" as ShapeId;
const doc: Doc = new Map<ShapeId, Shape>([
  [A, rect({ text: "Go?", x: 30, w: 140, fill: "ok", stroke: "ok" })],
  [S, rect({ kind: "sticky", text: "Idea", fill: "danger", stroke: "none" })],
  [T, rect({ kind: "text", text: "Words", fill: "none", stroke: "none" })],
  [F, rect({ kind: "frame" })],
  [L, connector({ from: { shape: A, side: "auto" }, to: { shape: S, side: "auto" } })],
]);
const all = [A, S, T, F, L];
const applied = (kind: Parameters<typeof reshapeOps>[2], from: Doc = doc) => transact(from, reshapeOps(from, all, kind)).doc;

describe("changing a shape's kind", () => {
  it("changes the kind and nothing else of a shape with an outline", () => {
    expect(applied("diamond").get(A)).toEqual({ ...doc.get(A), kind: "diamond" });
  });

  it("gives a sticky the outline it never had, in its own colour, and takes the outline off a new sticky", () => {
    expect(applied("rect").get(S)).toMatchObject({ kind: "rect", text: "Idea", fill: "danger", stroke: "danger" });
    expect(applied("sticky").get(A)).toMatchObject({ kind: "sticky", text: "Go?", fill: "ok", stroke: "none" });
    const hollow: Doc = new Map([[A, rect({ fill: "none", stroke: "private" })]]);
    expect(applied("sticky", hollow).get(A)).toMatchObject({ fill: "private", stroke: "none" });
  });

  it("leaves text, frames and lines as they are, and every result is a shape the board takes", () => {
    for (const kind of RESHAPE_KINDS) {
      const now = applied(kind);
      for (const id of [T, F, L]) expect(now.get(id)).toBe(doc.get(id));
      for (const [id, s] of now) expect(validShape(id, s)).toBeNull();
    }
  });

  it("knows what the selection is now, and when a kind would change nothing", () => {
    expect(kindOf(doc, [A])).toBe("rect");
    expect(kindOf(doc, [A, T])).toBe("rect");
    expect(kindOf(doc, [A, S])).toBeNull();
    expect(kindOf(doc, [T, F, L])).toBeNull();
    expect(canReshape(doc, [A], "rect")).toBe(false);
    expect(canReshape(doc, [A, S], "rect")).toBe(true);
    expect(canReshape(doc, [T], "rect")).toBe(false);
    expect(reshapeOps(doc, [A], "rect")).toEqual([]);
  });

  it("comes back whole with Undo", () => {
    const step = transact(doc, reshapeOps(doc, all, "pill"));
    const back = transact(step.doc, step.inverse).doc as Map<ShapeId, BoxShape>;
    expect([...back]).toEqual([...doc]);
  });

  it("leaves a locked shape what it is, and offers nothing for locked ones alone", () => {
    const held: Doc = new Map([[A, rect({ locked: true })], [S, rect()]]);
    expect(reshapeOps(held, [A, S], "pill").map((o) => o.id)).toEqual([S]);
    expect(canReshape(held, [A], "pill")).toBe(false);
  });
});
