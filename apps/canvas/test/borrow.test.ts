// Borrow a look (Labs): a box lends its colours, a connector its colour and drawing, only the colour crosses kinds, a
// sticky keeps no outline, nothing is written for a shape that already wears the look, and the preview matches the write.
import { describe, expect, it } from "vitest";
import { borrowLab, borrowOps, borrowPreview, lender, lookOf, resized } from "../src/borrow";
import { transact, type Shape, type ShapeId } from "../src/model";
import { connector, rect } from "./fixtures/boards";

const id = (s: string) => s as ShapeId;
const need = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("expected a value"); return v; };
const doc = (shapes: Record<string, Shape>) => new Map(Object.entries(shapes).map(([k, s]) => [id(k), s]));

describe("borrow a look", () => {
  it("is on only for an explicit true", () => {
    expect(borrowLab({ labsBorrow: true })).toBe(true);
    expect(borrowLab({ labsBorrow: "true" })).toBe(false);
    expect(borrowLab(undefined)).toBe(false);
  });

  it("gives boxes a box's fill and outline, one undo step, and leaves a box that already has it", () => {
    const d = doc({ "a:1": rect({ fill: "ok", stroke: "danger" }), "a:2": rect({ fill: "accent" }), "a:3": rect({ fill: "ok", stroke: "danger" }) });
    const ops = borrowOps(d, [id("a:2"), id("a:3")], need(lookOf(d.get(id("a:1")))));
    expect(ops).toEqual([{ op: "update", id: "a:2", patch: { fill: "ok", stroke: "danger" } }]);
  });

  it("carries the size of the words to shapes of its kind that have words, and the preview shows it", () => {
    const d = doc({ "a:1": rect({ text: "Big", textSize: "large" }), "a:2": rect({ text: "Two" }), "a:3": rect(), "a:4": rect({ text: "Mine", locked: true }), "l:1": connector({ text: "yes" }), "l:2": connector({ text: "no", textSize: "small" }) });
    const all = [id("a:2"), id("a:3"), id("a:4"), id("l:1")], look = need(lookOf(d.get(id("a:1"))));
    expect(look.size).toBe("large");
    expect(resized(d, all, look)).toEqual(["a:2"]);
    expect(resized(d, [id("l:1")], need(lookOf(d.get(id("l:2")))))).toEqual(["l:1"]);
    expect(borrowPreview(d, all, look).get(id("a:2"))).toMatchObject({ textSize: "large" });
    // A shape without words has no size to lend, and a Normal one puts the words back to Normal.
    expect(resized(d, [id("a:1")], need(lookOf(d.get(id("a:3")))))).toEqual([]);
    const plain = borrowPreview(d, [id("a:1")], need(lookOf(d.get(id("a:2"))))).get(id("a:1"));
    expect(plain && "textSize" in plain).toBe(false);
  });

  it("gives connectors a connector's colour, route, heads and line style, including a plain line", () => {
    const d = doc({ "l:1": connector({ stroke: "accent", route: "elbow", toHead: "none", fromHead: "arrow" }), "l:2": connector({ line: "dashed" }) });
    const ops = borrowOps(d, [id("l:2")], need(lookOf(d.get(id("l:1")))));
    const next = transact(d, ops).doc.get(id("l:2"));
    expect(next).toMatchObject({ stroke: "accent", route: "elbow", toHead: "none", fromHead: "arrow" });
    expect(next && "line" in next).toBe(false);
  });

  it("carries only the colour between a box and a connector, and a sticky keeps no outline", () => {
    const d = doc({
      "a:1": rect({ fill: "progress", stroke: "progress" }), "l:1": connector({ stroke: "danger", line: "thick" }),
      "s:1": rect({ kind: "sticky", fill: "neutral", stroke: "none" }),
    });
    expect(borrowOps(d, [id("l:1")], need(lookOf(d.get(id("a:1")))))).toEqual([{ op: "update", id: "l:1", patch: { stroke: "progress" } }]);
    expect(borrowOps(d, [id("s:1")], need(lookOf(d.get(id("l:1")))))).toEqual([{ op: "update", id: "s:1", patch: { fill: "danger" } }]);
  });

  it("previews exactly what the click writes", () => {
    const d = doc({ "a:1": rect({ fill: "ok" }), "a:2": rect({ fill: "danger" }) });
    const look = need(lookOf(d.get(id("a:1"))));
    expect(borrowPreview(d, [id("a:2")], look).get(id("a:2"))).toEqual(transact(d, borrowOps(d, [id("a:2")], look)).doc.get(id("a:2")));
  });

  it("lends only from a shape outside the selection", () => {
    const d = doc({ "a:1": rect(), "a:2": rect() });
    expect(lender(d, [id("a:1")], id("a:2"))).toBe("a:2");
    expect(lender(d, [id("a:1")], id("a:1"))).toBeNull();
    expect(lender(d, [], id("a:2"))).toBeNull();
    expect(lender(d, [id("a:1")], null)).toBeNull();
  });

  it("leaves a locked shape its look, in the preview too", () => {
    const d = doc({ "a:1": rect({ fill: "ok", stroke: "ok" }), "a:2": rect({ locked: true }), "a:3": rect() });
    const look = need(lookOf(d.get(id("a:1"))));
    expect(borrowOps(d, [id("a:2"), id("a:3")], look).map((o) => o.id)).toEqual(["a:3"]);
    expect([...borrowPreview(d, [id("a:2"), id("a:3")], look).keys()]).toEqual(["a:3"]);
  });
});
