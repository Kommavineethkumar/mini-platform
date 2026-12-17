// Copy as text: the board's words as an outline, frames as headings, read top to bottom then left to right.
import { describe, expect, it } from "vitest";
import { boardText } from "../src/copyText";
import { buildTree, type Doc, type Shape, type ShapeId } from "../src/model";
import { rect } from "./fixtures/boards";

const F = "a:1" as ShapeId, S1 = "a:2" as ShapeId, S2 = "a:3" as ShapeId, T = "a:4" as ShapeId, E = "a:5" as ShapeId;

describe("boardText", () => {
  const doc = new Map<ShapeId, Shape>([
    [F, rect({ kind: "frame", text: "Ideas", x: 0, y: 0, w: 400, h: 400 })],
    [S1, rect({ kind: "sticky", text: "Second", x: 10, y: 200, parent: { id: F, pos: "a" } })],
    [S2, rect({ kind: "sticky", text: "First\nidea", x: 10, y: 20, parent: { id: F, pos: "b" } })],
    [T, rect({ kind: "text", text: "Loose note", x: 0, y: 900 })],
    [E, rect({ x: 600, y: 0 })],
  ]) as Doc;
  const tree = buildTree(doc);

  it("lists frames as headings with their shapes under them, in reading order", () => {
    expect(boardText(doc, tree, tree.order)).toBe("Ideas\n  - First idea\n  - Second\n- Loose note");
  });

  it("reads a selection inside a frame as if at the top, and says nothing for shapes with no words", () => {
    expect(boardText(doc, tree, [S1])).toBe("- Second");
    expect(boardText(doc, tree, [E])).toBe("");
  });
});
