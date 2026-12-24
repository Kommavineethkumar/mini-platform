import { describe, expect, it } from "vitest";
import { can, drawTable, editFor, spotAt, step, type Spot, type TableAct } from "../src/tables/model";

/** `^` marks the caret. */
const at = (marked: string) => { const pos = marked.indexOf("^"); return { text: marked.replace("^", ""), pos }; };
const spot = (marked: string): Spot | null => { const { text, pos } = at(marked); return spotAt(text, pos); };
/** The text after `act`, with `[` and `]` round what is selected (or `^` for a caret). */
const doing = (act: TableAct, marked: string): string | null => {
  const { text, pos } = at(marked), s = spotAt(text, pos);
  if (!s) throw new Error("not in a table");
  const e = editFor(act, text, pos, s);
  if (!e) return null;
  expect(e.insert.length).toBeGreaterThan(0);
  const next = text.slice(0, e.from) + e.insert + text.slice(e.to);
  return e.selFrom === e.selTo ? `${next.slice(0, e.selFrom)}^${next.slice(e.selFrom)}` : `${next.slice(0, e.selFrom)}[${next.slice(e.selFrom, e.selTo)}]${next.slice(e.selTo)}`;
};
const must = <T,>(x: T | null | undefined): T => { if (x == null) throw new Error("missing"); return x; };
const T = (a: string, b = "") => `Costs\n\n| Item | Who |\n| --- | --- |\n| ${a} | ${b} |\n\nAfter`;

describe("finding the table and the cell", () => {
  it("a note that starts with an empty line is read to its start, and no further", () => { expect(spot("\na | b^ | c")).toBeNull(); expect(spot("\n| a | b^ |\n| --- | --- |")?.col).toBe(1); });
  it("knows the row and the column, the ruled line, and the words", () => {
    expect(spot(T("Br^ead", "Theo"))).toMatchObject({ row: 1, col: 0, onRule: false });
    expect(spot(T("Bread", "Theo^"))).toMatchObject({ row: 1, col: 1, table: { rows: [["Item", "Who"], ["Bread", "Theo"]] } });
    expect(spot("| a | b |\n| -^- | --- |")).toMatchObject({ row: 0, onRule: true });
    expect(spot("a | b^\n--- | :-:\nc | d")).toMatchObject({ row: 0, col: 1, table: { aligns: [null, "center"] } });
    expect(spot("^| a | b |\n| --- | --- |")).toMatchObject({ row: 0, col: 0 });
    expect(spot("| a | b |^\n| --- | --- |")).toMatchObject({ row: 0, col: 1 });
  });
  it("keeps an escaped line inside its cell, and empty cells apart", () => {
    expect(spot("| a \\| b | c^ |\n|---|---|\n||x|")).toMatchObject({ col: 1, table: { rows: [["a \\| b", "c"], ["", "x"]] } });
  });
  it("is nowhere else: other text, a line with | above, code, a heading and a rule that do not match", () => {
    expect(spot(T("a").replace("Costs", "Cos^ts"))).toBeNull();
    expect(spot("either | or^\n| a | b |\n| --- | --- |")).toBeNull();
    expect(spot("either | or\n| a^ | b |\n| --- | --- |")).toMatchObject({ row: 0, col: 0 });
    expect(spot("```\n| a^ | b |\n| --- | --- |\n```")).toBeNull();
    expect(spot("| a^ | b |\n| --- |")).toBeNull();
    expect(spot("| a^ | b |")).toBeNull();
  });
});

describe("rows and columns", () => {
  it("adds a row under the caret's, also from the heading", () => {
    expect(doing("add-row", T("Bre^ad", "Theo"))).toBe("Costs\n\n| Item | Who |\n| --- | --- |\n| Bread | Theo |\n| ^ |  |\n\nAfter");
    expect(doing("add-row", "| a^ |\n| --- |\n| b |")).toBe("| a |\n| --- |\n| ^ |\n| b |");
  });
  it("adds a column after the caret's, its name chosen for typing over", () => {
    expect(doing("add-column", T("Bre^ad", "Theo"))).toBe("Costs\n\n| Item | [Column 3] | Who |\n| --- | --- | --- |\n| Bread |  | Theo |\n\nAfter");
  });
  it("deletes the row or the column, never the heading or the last column", () => {
    expect(doing("delete-row", "| a | b |\n| --- | --- |\n| c | d^ |\n| e | f |")).toBe("| a | b |\n| --- | --- |\n| e | f^ |");
    expect(doing("delete-column", "| a | b |\n| :-- | --: |\n| c | d^ |")).toBe("| a |\n| :--- |\n| c^ |");
    expect(can("delete-row", must(spot("| a^ | b |\n| --- | --- |")))).toBe(false);
    expect(doing("delete-column", "| a^ |\n| --- |")).toBeNull();
  });
  it("loses no words of a row longer than the heading, and fills a shorter one", () => {
    expect(doing("add-row", "| a | b |\n| --- | --- |\n| c^ | d | extra |\n| e |")).toBe("| a | b |\n| --- | --- |\n| c | d | extra |\n| ^ |  |\n| e |  |");
  });
});

describe("lining up", () => {
  const ragged = "| Item | Cost |\n| :-- | --: |\n| Bread and coffee | 1^40 |\n| Maps | 60 |";
  const lined = "| Item             | Cost |\n| :--------------- | ---: |\n| Bread and coffee |  1^40 |\n| Maps             |   60 |";
  it("puts the lines under each other, keeping sides and the caret's place; a second time changes nothing", () => {
    expect(doing("line-up", ragged)).toBe(lined);
    expect(doing("line-up", lined)).toBeNull();
  });
  it("a lined-up table stays so when a row is added", () => {
    expect(doing("add-row", lined)).toContain("| ^                 |      |\n| Maps             |   60 |");
  });
  it("lines up as drawn when letters differ in width", () => {
    const w = (s: string) => [...s].reduce((n, c) => n + (c === "i" ? 3 : c === "W" ? 14 : c === " " ? 4 : c === "-" ? 6 : c === "|" ? 4 : 8), 0);
    const { text } = drawTable({ rows: [["iiii", "W"], ["WWWW", "ii"], ["", "abc"]], aligns: [null, "right"], indent: "" }, true, w);
    const edges = text.split("\n").map((l) => w(l));
    expect(Math.max(...edges) - Math.min(...edges)).toBeLessThanOrEqual(6);
    expect(spotAt(text, 3)?.table.rows).toEqual([["iiii", "W"], ["WWWW", "ii"], ["", "abc"]]);
  });
});

describe("Tab", () => {
  const words = (marked: string, back = false) => { const { text } = at(marked), to = step(must(spot(marked)), back); return typeof to === "object" && to ? text.slice(to.at.from, to.at.to) : to; };
  it("goes on and back, past the ruled line, and ends at the last cell and the first", () => {
    expect(words(T("a", "b").replace("Item", "It^em"))).toBe("Who");
    expect(words(T("a", "b").replace("Who", "Wh^o"))).toBe("a");
    expect(words(T("a^", "b"), true)).toBe("Who");
    expect(words(T("a", "b^"))).toBe("add");
    expect(words(T("a", "b").replace("Item", "^Item"), true)).toBeNull();
    expect(words("| a |\n| -^-- |\n| c |")).toBe("c");
    expect(words("| a | b |\n| --- | --- |\n| c^ |\n| d | e |")).toBe("d");
  });
});

it("stays quick in a long note with a long table", () => {
  const text = `${"Some words here.\n".repeat(8000)}\n| a | b |\n| --- | --- |\n${"| one | two |\n".repeat(1500)}`;
  const t = performance.now();
  const s = must(spotAt(text, text.length - 3));
  editFor("line-up", text, text.length - 3, s);
  expect(performance.now() - t).toBeLessThan(300);
});
