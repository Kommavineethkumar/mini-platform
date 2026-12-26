import { describe, expect, it } from "vitest";
import { Edits } from "../src/edits";
import { withChanges } from "../src/parts";
import { openBook, book } from "./book";
import { strToU8 } from "./bytes";

const base = await (await openBook(strToU8(book({ One: [["a", "b"], ["1", "2"], ["3", "4"]] })))).sheet(0);
const make = () => new Edits(() => base);
const at = (e: Edits, r: number, c: number) => withChanges(base, e.changed(0)).text(r, c);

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
    expect([withChanges(base, e.changed(0)).rows, e.unsaved(), e.changes()]).toEqual([5, [], []]);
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

describe("rows and columns", () => {
  const grid = (e: Edits): string[] => { const s = withChanges(base, e.changed(0)); return [s.columns.map((c) => c.name).join(), ...Array.from({ length: s.rows }, (_, r) => s.columns.map((_c, c) => s.text(r, c)).join())]; };
  const insert = (e: Edits, place: number, below: boolean, words: string) => { const made = e.with(0, { row: e.rowAt(0, place), below }); e.reshape(0, { rows: made.rows }, { row: made.row, col: 0 }); e.typeAt(0, [{ row: e.placeOf(0, made.row), col: 0, text: words }]); return made.row; };

  it("come and go in steps, and a new row never gets the cells of one that was taken out", () => {
    const e = make();
    const first = insert(e, 0, false, "x");
    expect(grid(e)).toEqual(["a,b", "x,", "1,2", "3,4"]);
    e.reshape(0, { rows: e.without(0, new Set([first, 0])) }, { row: 0, col: 0 });
    expect([grid(e), e.count()]).toEqual([["a,b", "3,4"], 1]);
    const again = e.with(0, null);
    expect(again.row).not.toBe(first);
    e.reshape(0, { rows: again.rows }, { row: again.row, col: 0 });
    expect(grid(e)).toEqual(["a,b", "3,4", ","]);
    e.undo(); e.undo(); e.undo(); e.undo();
    expect([grid(e), e.count(), e.changes()]).toEqual([["a,b", "1,2", "3,4"], 0, []]);
    e.redo(); e.redo();
    expect(grid(e)[1]).toBe("x,");
  });

  it("are told to the file by the numbers it knows, without new rows that stayed empty", () => {
    const e = make(), row = e.with(0, { row: 0, below: true });
    e.reshape(0, { rows: row.rows }, { row: row.row, col: 0 });
    expect([e.changes(), e.count()]).toEqual([[], 0]);
    e.reshape(0, { columns: [{ col: 1, name: "B" }, { col: e.newColumn(0), name: "New" }] }, { row: 0, col: 1 });
    expect(e.changes()).toEqual([{ sheet: 0, cells: [], columns: [{ col: 1, name: "B" }, { col: 2, name: "New" }] }]);
    expect(e.count()).toBe(3);
  });

  it("are kept in the numbers of the file as it was last saved", () => {
    const e = make();
    e.reshape(0, { rows: e.without(0, new Set([0])) }, { row: 0, col: 0 });
    insert(e, 0, true, "new");
    e.wasSaved(e.mark()); // on disk now: 3,4 and new,
    e.typeAt(0, [{ row: 1, col: 1, text: "typed" }]);
    expect(e.draft()).toEqual({ cells: [{ sheet: 0, row: 1, col: 1, text: "typed" }], rows: { 0: 2 }, shapes: {} });
    e.reshape(0, { rows: e.without(0, new Set([1])) }, { row: 1, col: 0 });
    expect(e.draft()).toEqual({ cells: [{ sheet: 0, row: 1, col: 1, text: "typed" }], rows: { 0: 2 }, shapes: { 0: { rows: [[1, 1]] } } });
    // Back past the save: the row that is no longer in the file comes with all it says.
    e.undo(); e.undo(); e.undo(); e.undo(); e.undo();
    expect(e.draft().cells).toEqual([{ sheet: 0, row: 2, col: 0, text: "1" }, { sheet: 0, row: 2, col: 1, text: "2" }]);
    expect(e.leave()).toBe(true);
    expect([grid(e), e.count()]).toEqual([["a,b", "3,4", "new,"], 0]);
  });
});

it("taking back a row put in the middle stays where it was, and does not go to the end", async () => {
  const sheet = await (await openBook(strToU8(book({ One: [["a"], ...Array.from({ length: 9 }, (_, i) => [String(i)])] })))).sheet(0), e = new Edits(() => sheet);
  const made = e.with(0, { row: 3, below: true });
  e.reshape(0, { rows: made.rows }, { row: made.row, col: 0 });
  expect(e.placeOf(0, made.row)).toBe(4);
  expect(e.undo()).toEqual({ sheet: 0, row: 4, col: 0 });
  expect(e.redo()).toEqual({ sheet: 0, row: 4, col: 0 });
  // One taken out at the very end: the last there is.
  e.reshape(0, { rows: e.without(0, new Set([8])) }, { row: 8, col: 0 });
  e.undo();
  expect(e.redo()?.row).toBe(8);
});

describe("a press that changes very much", () => {
  it("is counted, kept and saved without going through every row for every cell", async () => {
    const n = 60_000, big = await (await openBook(strToU8(book({ One: [["a", "b"], ...Array.from({ length: n }, (_, i) => [String(i), "x"])] })))).sheet(0), e = new Edits(() => big);
    const from = performance.now();
    expect(e.typeAt(0, Array.from({ length: n }, (_, row) => ({ row, col: 1, text: "y" })))).toBe(true);
    // Every second row goes, which leaves 30,000 stretches of one.
    e.reshape(0, { rows: Array.from({ length: n / 2 }, (_, i) => [i * 2, 1] as const) }, { row: 1, col: 0 });
    expect([e.count(), e.draft().cells.length]).toEqual([n, n / 2]);
    e.undo(); e.undo();
    expect([e.count(), e.changes()]).toEqual([0, []]);
    expect(performance.now() - from).toBeLessThan(8000);
  });
});
