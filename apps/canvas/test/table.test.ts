// @vitest-environment happy-dom
// A table's cells (table.ts): the stored form, its size, each change, two people's changes together, and words in and out.
import { describe, expect, it } from "vitest";
import { validShape, type BoxShape, type DocOp, type Shape, type ShapeId } from "../src/model";
import {
  cellAt, cellFill, cellKey, cellText, fitWidth, inserted, layoutOf, makeTable, mergeTables, moved, parseTable, pasted, pulledTo, rangeOf, readCells, readsAsHead, readsAsTable, removed, sizedTable, stretchedOps,
  TABLE_MAX, tableHtml, tableMarkdown, tableOf, tableRows, tableText, tooLarge, withAlign, withCells, withFill, withHeading, withSize, wordsIn, type StoredTable, type Table,
} from "../src/table";
import { cellsFrom, htmlCells, tableFrom } from "../src/tablePaste";
import { tableParts } from "../src/tableDraw";
import { exportSvg } from "../src/exportSvg";
import { slideDeck } from "../src/exportSlides";
import { boardText } from "../src/copyText";
import { boardWords } from "../src/boardWords";
import { findMatches } from "../src/find";
import { heard } from "../src/collab";
import { Layout } from "../src/spatial";
import type { Palette } from "../src/render";

const read = (t: StoredTable): Table => { const r = parseTable(t); if (!r) throw new Error("not a table"); return r; };
const of = (rows: string[][], head = true): Table => read(makeTable(rows, { head }));
const shape = (table: unknown, o: Partial<BoxShape> = {}): BoxShape => ({ kind: "table", parent: { id: "root", pos: "V" }, x: 0, y: 0, w: 1, h: 1, rot: 0, fill: "neutral", stroke: "neutral", table, ...o });
const PEOPLE = [["Owner", "Budget"], ["Priya", "1,200"], ["Dev", "900"]];

describe("the stored form", () => {
  it("reads back what was made, leaves out what does not read, and keeps the rest", () => {
    const t = of(PEOPLE);
    expect(tableRows(t)).toEqual(PEOPLE);
    expect(t.cols.map((c) => c.align)).toEqual(["left", "right"]);
    const broken = { ...t.raw, cols: { ...t.raw.cols, bad: null, worse: { p: 3, w: 9 }, "NOT OK": { p: "V", w: 9 } }, cells: { ...t.raw.cells, [cellKey(t.rows[1]!.id, t.cols[0]!.id)]: 7 }, later: { x: 1 } };
    const r = read(broken as unknown as StoredTable);
    expect(tableRows(r)).toEqual([["Owner", "Budget"], ["", "1,200"], ["Dev", "900"]]);
    // A field a newer build adds goes through every change.
    expect((withCells(r, []) as unknown as { later: unknown }).later).toEqual({ x: 1 });
    for (const v of [null, 1, [], {}, { v: 2, cols: {}, rows: {} }, { v: 1, cols: {}, rows: {} }]) expect(parseTable(v)).toBeNull();
    // One that does not read still leaves the shape standing.
    expect(validShape("a:1", shape({ v: 9 }))).toBeNull();
  });
  it("has a size that follows from its rows and columns, the same for everyone", () => {
    const t = of(PEOPLE), s = sizedTable(shape(t.raw)), l = layoutOf(s, t);
    expect([s.w, s.h]).toEqual([280, 3 * 38]);
    expect(sizedTable(s)).toBe(s);
    const long = withCells(t, [[cellKey(t.rows[1]!.id, t.cols[0]!.id), "Everything that has to be ready before the launch in spring"]]);
    expect(sizedTable(shape(long)).h).toBeGreaterThan(s.h);
    expect(sizedTable(shape(t.raw, { text: "Launch" })).h).toBe(s.h + 40);
    expect(cellAt(l, 150, 50)).toEqual({ r: 1, c: 1 });
    expect(cellAt(l, 9999, 9999)).toEqual({ r: 2, c: 1 });
  });
});

describe("a column of numbers", () => {
  it.each(["Rs. 500", "INR 4,000", "₹1,20,000", "1.234,56 €", "−5", "(₩900)", "१२३", "٤٥٦", "1’234", "20%", "5 km"])("stands to the right, and is no heading: %s", (n) => {
    expect(of([["Item", "Price"], ["Tea", n]]).cols[1]?.align).toBe("right");
    expect(readsAsHead([["Tea", n], ["Milk", n]])).toBe(false);
  });
  it.each(["Q3", "Day 1", "Rs. many", "2024 plan", "12 people", "€", "−"])("is not made of words that hold a digit or a sign: %s", (words) => {
    expect(of([["Item", "Note"], ["Tea", words]]).cols[1]?.align).toBe("left");
  });
});

describe("rows and columns", () => {
  const t = of([["A", "B", "C"], ["1", "2", "3"], ["4", "5", "6"]], false);
  it("are added, moved and taken off, and what they hold goes along", () => {
    expect(tableRows(read(inserted(t, "rows", 1, 2).table))).toEqual([["A", "B", "C"], ["", "", ""], ["", "", ""], ["1", "2", "3"], ["4", "5", "6"]]);
    expect(tableRows(read(inserted(t, "cols", 0).table))[0]).toEqual(["", "A", "B", "C"]);
    expect(tableRows(read(moved(t, "rows", 2, 2, 0)!))).toEqual([["4", "5", "6"], ["A", "B", "C"], ["1", "2", "3"]]);
    expect(tableRows(read(moved(t, "cols", 0, 1, 3)!))[0]).toEqual(["C", "A", "B"]);
    expect(moved(t, "rows", 1, 1, 1)).toBeNull();
    expect(moved(t, "rows", 1, 1, 2)).toBeNull();
    const less = removed(t, "cols", 1, 1)!;
    expect(tableRows(read(less))).toEqual([["A", "C"], ["1", "3"], ["4", "6"]]);
    expect(Object.keys(less.cells)).toHaveLength(6);
    expect(removed(t, "rows", 0, 2)).toBeNull();
  });
  it("can be put between two that two people added at the same place", () => {
    const a = inserted(t, "rows", 1), b = inserted(t, "rows", 1), both = read(mergeTables(t.raw, a.table, b.table) as StoredTable);
    expect(both.rows).toHaveLength(5);
    expect(both.raw.rows[a.ids[0]!]!.p).toBe(both.raw.rows[b.ids[0]!]!.p);
    expect(read(inserted(both, "rows", 2).table).rows).toHaveLength(6);
  });
  it("take a size, a colour, an alignment and headings", () => {
    const g = rangeOf({ r: 1, c: 1 }, { r: 0, c: 0 }), row = t.rows[0]!.id, col = t.cols[0]!.id;
    expect(cellFill(read(withFill(t, g, "ok")), row, col)).toBe("ok");
    expect(withFill(read(withFill(t, g, "ok")), g, null).fills).toEqual({});
    expect(read(withAlign(t, g, "center")).cols.map((c) => c.align)).toEqual(["center", "center", "left"]);
    expect(withAlign(read(withAlign(t, g, "center")), g, "left").cols[col]).toEqual(t.raw.cols[col]);
    expect(read(withSize(t, "cols", [col], 1)).cols[0]!.w).toBe(48);
    expect("head" in withHeading(read(withHeading(t, "head", true)), "head", false)).toBe(false);
    expect(fitWidth(of([["A much longer heading here"]]), 0, 14)).toBeGreaterThan(180);
  });
  it("are drawn while a hand still pulls, just as they are kept once it lets go", () => {
    const s = sizedTable(shape(t.raw, { x: 100, y: 100 })), wide = pulledTo(s, { x: 100, y: 100, w: s.w * 2, h: s.h + 60 }), l = layoutOf(wide, tableOf(wide)!);
    expect([wide.w, wide.h]).toEqual([s.w * 2, s.h + 60]);
    expect([l.w, l.h]).toEqual([wide.w, wide.h]);
    expect(pulledTo(shape(undefined, { kind: "rect", w: 50, h: 50 }), { w: 80, h: 70 })).toMatchObject({ kind: "rect", w: 80, h: 70 });
  });
  it("reach the ring round a table and what joins it when the room says it grew, though the room keeps the size it was made at", () => {
    const s = sizedTable(shape(t.raw)), id = "a:1" as ShapeId, layout = new Layout(new Map<ShapeId, Shape>([[id, s]])), taller = inserted(t, "rows", t.rows.length, 2).table;
    layout.update(heard(layout.doc, { entries: [{ id, value: { ...s, table: taller } }], removed: [] }));
    expect(layout.bounds(id)?.h).toBe(layoutOf(s, read(taller)).h);
    expect(layout.bounds(id)?.h).toBeGreaterThan(s.h);
    expect(heard(layout.doc, { entries: [], removed: [id] }).size).toBe(0);
  });
  it("share the size a table is resized to, and it keeps its far side when its words need more", () => {
    const s = sizedTable(shape(t.raw, { x: 100, y: 100 })), id = "a:1" as ShapeId, doc = new Map<ShapeId, Shape>([[id, s]]);
    const go = (patch: Partial<BoxShape>) => { const [op] = stretchedOps(doc, [{ op: "update", id, patch }]) as [Extract<DocOp, { op: "update" }>]; expect("w" in op.patch || "h" in op.patch).toBe(false); return sizedTable({ ...s, ...op.patch } as BoxShape); };
    expect(go({ w: 600, h: 300 })).toMatchObject({ w: 600, h: 300 });
    // Pulled in from the left past what the columns can be: the right side stays at 520.
    const small = go({ x: 510, w: 10 });
    expect(small.x + small.w).toBe(s.x + s.w);
    const other = shape(t.raw, { kind: "rect" });
    const ops: DocOp[] = [{ op: "update", id, patch: { w: 5 } }];
    expect(stretchedOps(new Map([[id, other]]), ops)).toBe(ops);
  });
});

describe("two people in one table", () => {
  const t = of(PEOPLE), key = (r: number, c: number) => cellKey(t.rows[r]!.id, t.cols[c]!.id);
  it("keep both cells, and a row one adds while the other types", () => {
    const mine = withCells(t, [[key(1, 0), "Asha"]]), theirs = withCells(read(inserted(t, "rows", 3).table), [[key(2, 1), "950"]]);
    expect(tableRows(read(mergeTables(t.raw, mine, theirs) as StoredTable))).toEqual([["Owner", "Budget"], ["Asha", "1,200"], ["Dev", "950"], ["", ""]]);
  });
  it("clash only over the same cell", () => {
    expect(mergeTables(t.raw, withCells(t, [[key(1, 0), "Asha"]]), withCells(t, [[key(1, 0), "Ravi"]]))).toBeNull();
    expect(mergeTables(t.raw, withCells(t, [[key(1, 0), ""]]), withCells(t, [[key(1, 0), "Ravi"]]))).toBeNull();
  });
});

describe("words in and out", () => {
  it("goes to a spreadsheet and comes back the same", () => {
    const rows = [["Name", "Note"], ["Priya", 'Says "hi"\nand waves'], ["Dev", ""]], t = of(rows);
    expect(readCells(tableText(t))).toEqual(rows);
    expect(htmlCells(tableHtml(t))).toEqual(rows);
    expect(readsAsTable(tableMarkdown(of(PEOPLE)))).toEqual(PEOPLE);
    expect(wordsIn(shape(t.raw, { text: "People" }))).toContain("Priya");
  });
  it("tells a table from an outline, code and prose", () => {
    expect(readsAsTable("a\tb\nc\td\n")).toEqual([["a", "b"], ["c", "d"]]);
    for (const x of ["", "one\ntwo", "Plan\n\tFirst\n\t\tDeeper", "\tif (x)\n\treturn", "a | b", "one\tline"]) expect(readsAsTable(x)).toBeNull();
    expect(readsAsHead(PEOPLE)).toBe(true);
    expect(readsAsHead([["1", "2"], ["3", "4"]])).toBe(false);
  });
  it("reads the one table of a page, its spans and line breaks, and leaves a page of words alone", () => {
    expect(htmlCells("<table><tr><th colspan=2>Team</th></tr><tr><td rowspan=2>A<br>b</td><td>1</td></tr><tr><td>2</td></tr></table>")).toEqual([["Team", ""], ["A\nb", "1"], ["", "2"]]);
    expect(htmlCells(`<p>${"words ".repeat(40)}</p><table><tr><td>a</td><td>b</td></tr></table>`)).toBeNull();
    const data = (o: Record<string, string>) => ({ getData: (k: string) => o[k] ?? "" });
    expect(cellsFrom(data({ "text/plain": "a\tb\nc\td" }))).toEqual([["a", "b"], ["c", "d"]]);
    expect(tableFrom([["only"]])).toBeNull();
    expect(tableFrom(Array.from({ length: 300 }, () => ["a", "b"]))).toBe("large");
  });
  it("pastes over cells, grows to hold them, fills a range with one, and refuses more than a table holds", () => {
    const t = of(PEOPLE), at = { r0: 2, c0: 1, r1: 2, c1: 1 }, done = pasted(t, at, [["1", "2"], ["3", "4"]])!;
    expect(tableRows(read(done.table))).toEqual([["Owner", "Budget", ""], ["Priya", "1,200", ""], ["Dev", "1", "2"], ["", "3", "4"]]);
    expect(tableRows(read(pasted(t, { r0: 1, c0: 0, r1: 2, c1: 1 }, [["x"]])!.table)).slice(1)).toEqual([["x", "x"], ["x", "x"]]);
    expect(pasted(t, at, Array.from({ length: TABLE_MAX.rows }, () => ["a"]))).toBeNull();
    expect(tooLarge(withCells(t, t.rows.flatMap((r) => t.cols.map((c) => [cellKey(r.id, c.id), "x".repeat(6000)] as const))))).toBe(false);
  });
});

it("is drawn once for the board, a file and a slide: headings, colours and words in their cells", () => {
  const t = of(PEOPLE), s = sizedTable(shape(withFill(t, rangeOf({ r: 1, c: 0 }, { r: 1, c: 0 }), "ok"), { text: "Launch" })), p = tableParts(s)!;
  expect(p.fills.map((f) => f.fill)).toEqual(["neutral", "ok"]);
  expect(p.words.map((w) => w.text)).toEqual(expect.arrayContaining(["Launch", "Owner", "1,200"]));
  expect(p.words.find((w) => w.text === "1,200")).toMatchObject({ align: "right", x: 268, bold: false });
  expect(tableParts(shape({}))).toBeNull();
  expect(tableOf(s)!.rows).toHaveLength(3);
  expect(cellText(t, t.rows[1]!.id, t.cols[0]!.id)).toBe("Priya");
});

it("is found, copied, exported, put on a slide and joined by a line, like the rest of the board", () => {
  const t = of(PEOPLE), own = (x: Partial<Shape>) => x as Shape;
  const doc = new Map<ShapeId, Shape>([
    ["a:1", { ...shape(null), kind: "frame", w: 900, h: 600, table: undefined, text: "Plan" } as Shape],
    ["a:2", sizedTable(shape(withFill(t, rangeOf({ r: 1, c: 0 }, { r: 1, c: 0 }), "ok"), { parent: { id: "a:1", pos: "V" }, x: 40, y: 60, text: "Costs" }))],
    ["a:3", { ...shape(null), kind: "rect", table: undefined, parent: { id: "a:1", pos: "W" }, x: 600, y: 60, w: 100, h: 60, text: "Pay" } as Shape],
    ["a:4", own({ kind: "connector", parent: { id: "a:1", pos: "X" }, from: { shape: "a:2", side: "auto" }, to: { shape: "a:3", side: "auto" }, route: "straight", fromHead: "none", toHead: "arrow", stroke: "neutral" })],
  ]);
  const layout = new Layout(doc);
  expect(findMatches(layout, "priya").map((m) => m.id)).toEqual(["a:2"]);
  expect(boardText(doc, layout.tree, ["a:2"])).toContain("Priya");
  expect(boardWords({ doc, tree: layout.tree, bounds: (id: ShapeId) => layout.bounds(id), sourceOf: () => null } as never, ["a:1"], { max: 30_000 })?.markdown).toContain("| Priya | 1,200 |");
  const pair = { fill: "#eeeeee", stroke: "#999999" }, ok = { fill: "#00ff0020", stroke: "#00aa00" };
  const palette = { ground: "#fafafa", ink: "#111111", muted: "#777777", accent: "#0000ff", sel: "#ccccff", font: "sans-serif", peers: [], fills: { neutral: pair, accent: pair, ok, progress: pair, danger: pair, private: pair, none: { fill: "transparent", stroke: "transparent" } } } as Palette;
  const text = { width: (w: string, px: number) => w.length * px * 0.5, ascent: 0.8, descent: 0.25 };
  const svg = exportSvg(doc, { kind: "board" }, { palette, text, background: true, pad: 16 } as never) ?? "";
  for (const w of ["Costs", "Owner", "Priya", "1,200"]) expect(svg).toContain(`>${w}<`);
  expect(svg).toContain("#00ff00");
  // The line starts at the table's right side: 40 + 280 on the board.
  expect(svg).toContain('points="320,137 600,90"');
  const words = JSON.stringify(slideDeck(doc, ["a:1"], "Board", { palette, text }));
  for (const w of ["Costs", "Priya", "1,200"]) expect(words).toContain(w);
});
