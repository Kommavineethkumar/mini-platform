import { describe, expect, it } from "vitest";
import { Edits } from "../src/edits";
import { withCells } from "../src/parts";
import { openBook, book } from "./book";
import { strToU8 } from "./bytes";

const base = await (await openBook(strToU8(book({ One: [["a", "b"], ["1", "2"], ["3", "4"]] })))).sheet(0);
const make = () => new Edits(() => base);
const at = (e: Edits, r: number, c: number) => withCells(base, e.cells(0)).text(r, c);

describe("what the person typed", () => {
  it("is taken back and put again, a step at a time", () => {
    const e = make();
    e.type([{ sheet: 0, row: 0, col: 0, text: "x" }]);
    e.type([{ sheet: 0, row: 0, col: 0, text: "y" }, { sheet: 0, row: 1, col: 1, text: "z" }]);
    expect([at(e, 0, 0), at(e, 1, 1)]).toEqual(["y", "z"]);
    expect(e.undo()).toEqual({ sheet: 0, row: 0, col: 0 });
    expect([at(e, 0, 0), at(e, 1, 1)]).toEqual(["x", "4"]);
    e.undo();
    expect([at(e, 0, 0), e.unsaved(), e.canUndo, e.undo()]).toEqual(["1", [], false, null]);
    e.redo(); e.redo();
    expect([at(e, 0, 0), at(e, 1, 1), e.canRedo]).toEqual(["y", "z", false]);
  });

  it("is no change once a cell reads as the file does again", () => {
    const e = make();
    e.type([{ sheet: 0, row: 0, col: 0, text: "x" }]);
    expect(e.type([{ sheet: 0, row: 0, col: 0, text: "x" }])).toBe(false);
    e.type([{ sheet: 0, row: 0, col: 0, text: "1" }]);
    expect([e.unsaved(), e.changes()]).toEqual([[], []]);
  });

  it("does not write rows added at the end and left empty, and keeps an empty one between others", () => {
    const e = make();
    for (const row of [2, 3, 4]) e.type([{ sheet: 0, row, col: 0, text: "" }]);
    expect([withCells(base, e.cells(0)).rows, e.unsaved(), e.changes()]).toEqual([5, [], []]);
    e.type([{ sheet: 0, row: 3, col: 1, text: "new" }]);
    expect(e.unsaved()).toHaveLength(1);
    expect(e.changes()).toEqual([{ sheet: 0, cells: [{ row: 2, col: 0, text: "" }, { row: 3, col: 0, text: "" }, { row: 3, col: 1, text: "new" }] }]);
  });

  it("can be taken back past a save, and is then unsaved again", () => {
    const e = make();
    e.type([{ sheet: 0, row: 0, col: 0, text: "x" }]);
    const before = e.wasSaved(e.mark());
    expect(e.unsaved()).toEqual([]);
    e.undo();
    expect(e.unsaved()).toEqual([{ sheet: 0, row: 0, col: 0, text: "1" }]);
    e.redo();
    expect(e.unsaved()).toEqual([]);
    e.wasSaved(before);
    expect(e.unsaved()).toEqual([{ sheet: 0, row: 0, col: 0, text: "x" }]);
  });

  it("goes back to what is on disk in one step that can itself be taken back", () => {
    const e = make();
    e.type([{ sheet: 0, row: 0, col: 0, text: "saved" }]);
    e.wasSaved(e.mark());
    e.type([{ sheet: 0, row: 0, col: 0, text: "x" }]);
    e.type([{ sheet: 0, row: 1, col: 0, text: "y" }]);
    expect(e.leave()).toBe(true);
    expect([at(e, 0, 0), at(e, 1, 0), e.unsaved()]).toEqual(["saved", "3", []]);
    e.undo();
    expect([at(e, 0, 0), at(e, 1, 0)]).toEqual(["x", "y"]);
  });
});
