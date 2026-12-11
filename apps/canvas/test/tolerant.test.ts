// A shape whose kind this build does not know is opaque: kept whole, drawn as a placeholder when it
// has a box, hidden when it does not. No such shape can be stored yet, so these docs are hand-built.
import { describe, expect, it } from "vitest";
import { duplicateOps } from "../src/connectorOps";
import { colorOfBox } from "../src/graphBoard";
import {
  buildTree, drawnOrder, isBox, isDrawn, isKnown, isOpaque, isPlaceholderBox, moveOps, shifted, textOf,
  type Doc, type Shape, type ShapeId,
} from "../src/model";
import { Layout } from "../src/spatial";
import { connector, rect } from "./fixtures/boards";

const OP = (o: Record<string, unknown> = {}) => ({ kind: "sparkle", parent: { id: "root", pos: "V" }, ...o }) as unknown as Shape;
const id = (s: string) => s as ShapeId;

describe("opaque shapes", () => {
  it("isBox is true for the nine kinds only", () => {
    expect(isBox(rect())).toBe(true);
    expect(isBox(OP({ x: 0, y: 0, w: 10, h: 10 }))).toBe(false);
    expect(isBox(connector())).toBe(false);
    expect(isBox(undefined)).toBe(false);
  });

  it("tells known from opaque, and a prototype name is not a kind", () => {
    expect(isKnown(rect())).toBe(true); expect(isKnown(connector())).toBe(true); expect(isKnown(OP())).toBe(false);
    expect(isOpaque(OP())).toBe(true); expect(isOpaque(rect())).toBe(false); expect(isOpaque(undefined)).toBe(false);
    expect(isOpaque(OP({ kind: "constructor" }))).toBe(true);
    expect(isBox(OP({ kind: "toString", x: 0, y: 0, w: 1, h: 1 }))).toBe(false);
  });

  it("classifies placeholder box vs hidden", () => {
    expect(isPlaceholderBox(OP({ x: 1, y: 2, w: 3, h: 4 }))).toBe(true);
    expect(isPlaceholderBox(OP({ x: 1, y: 2, w: 0, h: 0, rot: 0.5 }))).toBe(true);
    for (const bad of [{ x: 1, y: 2, w: 3 }, { x: Number.NaN, y: 2, w: 3, h: 4 }, { x: 1, y: 2, w: -3, h: 4 }, { x: 1, y: 2, w: 3, h: 4, rot: Number.POSITIVE_INFINITY }, { x: "1", y: 2, w: 3, h: 4 }, { x: 1, y: 2, w: 3, h: 4, rot: "0" }])
      expect(isPlaceholderBox(OP(bad))).toBe(false);
    expect(isPlaceholderBox(rect())).toBe(false);
    expect(isDrawn(OP())).toBe(false);
    expect(isDrawn(OP({ x: 1, y: 2, w: 3, h: 4 }))).toBe(true);
    expect(isDrawn(rect())).toBe(true);
    expect(isDrawn(undefined)).toBe(false);
  });

  it("drawnOrder leaves hidden elements out and keeps them in the doc", () => {
    const doc: Doc = new Map([
      [id("a:1"), rect({ parent: { id: "root", pos: "a" } })],
      [id("b:1"), OP({ parent: { id: "root", pos: "b" } })],
      [id("c:1"), OP({ x: 1, y: 2, w: 3, h: 4, parent: { id: "root", pos: "c" } })],
    ]);
    expect(drawnOrder(doc, buildTree(doc))).toEqual(["a:1", "c:1"]);
    expect(doc.has(id("b:1"))).toBe(true);
  });

  it("textOf reads a known shape's text and never an opaque one's", () => {
    expect(textOf(rect({ text: "hi" }))).toBe("hi");
    expect(textOf(rect())).toBeUndefined();
    expect(textOf(OP({ text: { rich: true } }))).toBeUndefined();
    expect(textOf(undefined)).toBeUndefined();
  });

  it("shifted moves a placeholder and leaves a hidden element alone", () => {
    const ph = OP({ x: 10, y: 20, w: 30, h: 40, extra: { a: [1] } });
    expect(shifted(ph, { x: 5, y: 6 })).toEqual({ ...(ph as object), x: 15, y: 26 });
    const hidden = OP({ extra: 1 });
    expect(shifted(hidden, { x: 5, y: 6 })).toBe(hidden);
  });

  it("moveOps moves a placeholder with only x and y in the patch, and writes nothing for a hidden element", () => {
    const layout = new Layout(new Map([[id("c:1"), OP({ x: 10, y: 20, w: 30, h: 40, extra: 1 })], [id("b:1"), OP({ extra: 2 })]]));
    expect(moveOps(layout, [id("c:1"), id("b:1")], 24, 24, false)).toEqual([{ op: "update", id: "c:1", patch: { x: 34, y: 44 } }]);
  });

  it("duplicateOps copies an opaque element whole", () => {
    const ph = OP({ x: 10, y: 20, w: 30, h: 40, extra: { a: [1] }, from: "not an end" });
    const layout = new Layout(new Map([[id("c:1"), ph]]));
    const { ops, ids } = duplicateOps(layout, [id("c:1")], () => id("n:1"));
    expect(ids).toEqual(["n:1"]);
    expect(ops).toEqual([{ op: "create", id: "n:1", shape: { ...(ph as object), x: 34, y: 44, parent: { id: "root", pos: expect.any(String) } } }]);
  });

  it("colorOfBox no longer throws for an unknown kind", () => {
    expect(() => colorOfBox({ kind: "sparkle", fill: "accent" } as never)).not.toThrow();
    expect(colorOfBox({ kind: "sparkle", fill: "accent" } as never)).toBeUndefined();
  });

  it("a child of an unknown container, or of a missing frame, is top level", () => {
    const doc = new Map([[id("u:1"), OP({ x: 0, y: 0, w: 50, h: 50 })], [id("k:1"), rect({ parent: { id: id("u:1"), pos: "V" } })], [id("k:2"), rect({ parent: { id: id("gone:1"), pos: "W" } })]]) as Doc;
    expect(buildTree(doc).parents.get(id("k:1"))).toBe("root");
    expect(buildTree(doc).parents.get(id("k:2"))).toBe("root");
  });
});
