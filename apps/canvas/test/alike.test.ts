// Picking everything like the selection (alike.ts): by kind, by colour, and only when there is more to pick.
import { describe, expect, it } from "vitest";
import { alike, alikeLabel, moreAlike } from "../src/alike";
import type { Doc, Shape, ShapeId } from "../src/model";
import { connector, rect } from "./fixtures/boards";

const id = (n: number) => `a:${n}` as ShapeId;
const doc: Doc = new Map<ShapeId, Shape>([
  [id(1), rect({ kind: "sticky", fill: "ok", stroke: "none" })],
  [id(2), rect({ kind: "sticky", fill: "danger", stroke: "none" })],
  [id(3), rect({ fill: "danger", stroke: "danger" })],
  [id(4), rect({ kind: "text", fill: "none", stroke: "none" })],
  [id(5), connector({ stroke: "ok" })],
]);
const order = [...doc.keys()];

describe("picking what is alike", () => {
  it("takes every shape of the picked kinds, in the board's order", () => {
    expect(alike(doc, order, [id(2)], "kind")).toEqual([id(1), id(2)]);
    expect(alike(doc, order, [id(5), id(2)], "kind")).toEqual([id(1), id(2), id(5)]);
  });

  it("takes every shape in the picked colour, whatever its kind, and never text, which has none", () => {
    expect(alike(doc, order, [id(1)], "colour")).toEqual([id(1), id(5)]);
    expect(alike(doc, order, [id(2)], "colour")).toEqual([id(2), id(3)]);
    expect(alike(doc, order, [id(4)], "colour")).toEqual([]);
  });

  it("knows when there is nothing more to pick", () => {
    expect(moreAlike(doc, order, [id(1)], "kind")).toBe(true);
    expect(moreAlike(doc, order, [id(1), id(2)], "kind")).toBe(false);
    expect(moreAlike(doc, order, [id(4)], "colour")).toBe(false);
    expect(moreAlike(doc, order, [], "kind")).toBe(false);
  });

  it("names the kind when there is one", () => {
    expect(alikeLabel(doc, [id(1), id(2)])).toBe("Select all sticky notes");
    expect(alikeLabel(doc, [id(4)])).toBe("Select all text boxes");
    expect(alikeLabel(doc, [id(1), id(3)])).toBe("Select all of these kinds");
  });
});
