import { describe, expect, it } from "vitest";
import { rowIds, type RowIds } from "../src/ui/editedRows";

const none: RowIds = { rows: [], ids: [], next: 0 };

describe("the ids of rows edited in place", () => {
  const a = { name: "a" }, b = { name: "b" }, c = { name: "c" };
  it("keeps each row's id when one before it is taken out", () => {
    const three = rowIds(none, [a, b, c]);
    expect(three.ids).toEqual(["r0", "r1", "r2"]);
    expect(rowIds(three, [b, c]).ids).toEqual(["r1", "r2"]);
  });
  it("keeps the id of a row that was edited, which is a new object in the same place", () => {
    const two = rowIds(none, [a, b]);
    expect(rowIds(two, [a, { name: "b2" }]).ids).toEqual(["r0", "r1"]);
  });
  it("never gives an id twice: a row added after a removal is new", () => {
    const left = rowIds(rowIds(none, [a, b]), [a]);
    expect(rowIds(left, [a, c]).ids).toEqual(["r0", "r2"]);
  });
});
