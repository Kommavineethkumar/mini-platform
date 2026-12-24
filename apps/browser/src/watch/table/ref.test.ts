// Which table of a page is the one: found again among others, not taken for one that is like it, and only believed of a page's text
// when it holds what the person saw.
import { describe, expect, it } from "vitest";
import type { PageTable } from "../../core/pageTables";
import { asSeen, findTable, readsOtherwise, readTableRef, refOf, sameTable, tableLines } from "./ref";

const table = (name: string, columns: string[], rows: string[][], more: Partial<PageTable> = {}): PageTable => ({ name, columns, rows, header: true, numeric: columns.map(() => false), cut: { rows: false, cols: false, cells: false }, seen: 0, ...more });
const GROUP = ["Team", "Won", "Points"];
const A = table("Group A", GROUP, [["Ajax", "3", "9"], ["Porto", "2", "6"], ["Celtic", "0", "0"]]), B = table("Group B", GROUP, [["Inter", "3", "9"], ["Lyon", "1", "3"], ["Genk", "0", "0"]]), MENU = table("Menu", ["Item", "Price"], [["Tea", "3"], ["Cake", "4"]]);

describe("finding it again", () => {
  it("takes the one with its columns and its name, wherever it stands", () => {
    expect(findTable([MENU, A, B], refOf(B, 1))?.at).toBe(2);
    expect(findTable([B, A], refOf(A, 0))?.table.name).toBe("Group A");
  });
  it("tells two alike ones apart by their rows when they have no name of their own", () => {
    const a = { ...A, name: "Table 1" }, b = { ...B, name: "Table 2" };
    // A table that came in above moves both down, and their made-up names with them.
    expect(findTable([MENU, { ...a, name: "Table 2" }, { ...b, name: "Table 3" }], refOf(b, 1))?.table.rows[0]?.[0]).toBe("Inter");
  });
  it("still knows it when a column got another name, and says that it is gone when nothing is like it", () => {
    expect(findTable([{ ...A, columns: ["Club", "W", "Pts"] }], refOf(A, 0))?.at).toBe(0);
    expect(findTable([MENU], refOf(A, 0))).toBeNull();
    expect(findTable([], refOf(A, 0))).toBeNull();
    // The name alone is not enough: "Group A" of another year is for Tables to judge by its rows, another list under the name is not it.
    expect(findTable([{ ...MENU, name: "Group A" }], refOf(A, 0))).toBeNull();
  });
});

describe("a page's text", () => {
  it("is believed while it says what the person saw, also when figures moved on", () => {
    expect(asSeen({ ...A, rows: [["Ajax", "4", "12"], ["Porto", "2", "6"], ["Celtic", "0", "0"]] }, refOf(A, 0))).toBe(true);
    expect(asSeen({ ...A, columns: ["Points", "Team", "Won"], rows: A.rows.map(([a = "", b = "", c = ""]) => [c, a, b]) }, refOf(A, 0))).toBe(true);
  });
  it("is not when the page's script still has to fill it in", () => {
    expect(asSeen({ ...A, rows: [["Ajax", "–", "–"], ["Porto", "–", "–"], ["Celtic", "–", "–"]] }, refOf(A, 0))).toBe(false);
    expect(asSeen({ ...A, rows: A.rows.slice(0, 1) }, refOf(A, 0))).toBe(false);
    expect(asSeen(B, refOf(A, 0))).toBe(false);
  });
  it("reads otherwise when the site shows the person something of their own", () => {
    expect(readsOtherwise(A, refOf(A, 0))).toBe(false);
    expect(readsOtherwise({ ...A, rows: [["Ajax", "1", "1"], ["Porto", "1", "1"], ["Celtic", "1", "1"]] }, refOf(A, 0))).toBe(true);
  });
});

it("is kept as plain, short data, and refused when it is not a table", () => {
  const ref = refOf(A, 1);
  expect(readTableRef(JSON.parse(JSON.stringify(ref)))).toEqual(ref);
  expect(readTableRef({ ...ref, says: [["x".repeat(500), 7]], name: "a\nb\u202e" })).toMatchObject({ name: "a b", says: [["x".repeat(80), ""]] });
  for (const bad of [null, "x", {}, { ...ref, columns: [] }, { ...ref, at: -1 }, { ...ref, rows: 1e9 }, { ...ref, says: 1 }]) expect(readTableRef(bad)).toBeNull();
  expect([sameTable(ref, refOf(A, 1)), sameTable(ref, refOf(B, 1)), sameTable(undefined, undefined), sameTable(ref, undefined)]).toEqual([true, false, true, false]);
});
it("is lines for the watcher, no more than it remembers", () => {
  expect(tableLines(A)).toEqual(["Ajax · 3 · 9", "Porto · 2 · 6", "Celtic · 0 · 0"]);
  expect(tableLines(table("x", ["a"], Array.from({ length: 2000 }, () => ["y".repeat(1000)]))).join("\n").length).toBeLessThanOrEqual(120_000);
});
