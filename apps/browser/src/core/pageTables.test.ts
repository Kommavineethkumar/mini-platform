// Laying out what the page script answered, and refusing what is not an answer.
import { describe, expect, it } from "vitest";
import { TABLE_LIMITS, cellText, cutLine, isNumber, readTables, sizeLine, tableInSight, type PageTable } from "./pageTables";

type C = [string, number?, number?, number?, number?];
const cells = (...c: (string | C)[]) => c.map((x) => (typeof x === "string" ? [x, 1, 1, 0, 0] : [x[0], x[1] ?? 1, x[2] ?? 1, x[3] ?? 0, x[4] ?? 0]));
const th = (t: string, cols = 1, rows = 1): C => [t, cols, rows, 1];
const table = (rows: { c: unknown[]; h?: number; s?: number }[], more: Record<string, unknown> = {}) =>
  readTables({ url: "https://a.example/", tables: [{ rows: rows.map((r) => ({ s: 0, h: 0, ...r })), ...more }], more: 0 })?.tables[0];

describe("the grid", () => {
  it("names columns from two header rows, and repeats a cell in each row it spans", () => {
    const t = table([
      { h: 1, c: cells(th("Team", 1, 2), th("Home", 2), th("Away", 2)) },
      { h: 1, c: cells(th("Won"), th("Lost"), th("Won"), th("Lost")) },
      { c: cells(["Reds", 1, 2], "1", "2", "3", "4") },
      { c: cells("5", ["postponed", 2], "8") },
    ]);
    expect(t?.columns).toEqual(["Team", "Home Won", "Home Lost", "Away Won", "Away Lost"]);
    expect(t?.rows).toEqual([["Reds", "1", "2", "3", "4"], ["Reds", "5", "postponed", "", "8"]]);
  });

  it("ends a span at the end of its part of the table, and lets 0 reach it", () => {
    const t = table([
      { c: cells(th("Day"), th("What")) },
      { s: 1, c: cells(["Mon", 1, 0], "a") }, { s: 1, c: cells("b") },
      { s: 2, c: cells(["Tue", 1, 9], "c") },
      { s: 3, c: cells("Wed", "d") },
    ]);
    expect(t?.rows).toEqual([["Mon", "a"], ["Mon", "b"], ["Tue", "c"], ["Wed", "d"]]);
  });

  it("takes a title across the top as the name, not as a name for every column", () => {
    const rows = [{ h: 1, c: cells(th("Prices 2024", 2)) }, { h: 1, c: cells(th("Item"), th("Cost")) }, { c: cells("Tea", "3") }];
    expect(table(rows)).toMatchObject({ name: "Prices 2024", columns: ["Item", "Cost"], rows: [["Tea", "3"]] });
    expect(table(rows, { name: "Menu", own: 1 })?.name).toBe("Menu");
  });

  it("keeps a table without column names as it is", () => {
    expect(table([{ c: cells("Open", "9:00") }, { c: cells("Close", "17:00") }])).toMatchObject({ header: false, columns: ["Column 1", "Column 2"], rows: [["Open", "9:00"], ["Close", "17:00"]] });
  });

  it("drops empty rows and columns, hidden columns, and header rows said again", () => {
    const head = { c: cells(th("A"), th(""), th("B"), th("C")) };
    const t = table([head, { c: cells("1", "", "x", "2") }, { c: cells("", "", "", "") }, { ...head }, { c: cells("3", "", "y", "4") }], { gone: [2] });
    expect(t).toMatchObject({ columns: ["A", "C"], rows: [["1", "2"], ["3", "4"]] });
  });

  it("is not a table with one row, or with one column that has no name", () => {
    expect(table([{ c: cells("a", "b") }])).toBeUndefined();
    expect(table([{ c: cells("a") }, { c: cells("b") }])).toBeUndefined();
    expect(table([{ c: cells(th("A"), th("B")) }])).toBeUndefined();
  });

  it("cuts columns past the limit and says so", () => {
    const wide = (p: string) => cells(...Array.from({ length: TABLE_LIMITS.cols + 1 }, (_, i) => `${p}${i}`));
    const t = table([{ c: wide("a") }, { c: wide("b") }]);
    expect(t?.columns).toHaveLength(TABLE_LIMITS.cols);
    expect(t && cutLine(t)).toContain("first 60 columns");
  });
});

describe("page text is data", () => {
  it("refuses what is not an answer, and drops what is not a cell", () => {
    for (const raw of [null, undefined, "x", 3, [], {}, { url: "https://a.example/" }, { url: 1, tables: [] }, { failed: true, url: "https://a.example/" }]) expect(readTables(raw)).toBeNull();
    const t = table([{ c: [["A", 1, 1, 1, 0], ["B", "9", -4, 1, 0]] }, { c: [["1", 1e9, 1.5, 0, 0], { text: "x" }, [5], ["2"]] }]);
    expect(t?.rows).toEqual([["1", "2"]]);
  });

  it("does not hang on huge spans", () => {
    const t = table([{ c: cells(["a", 65534, 65534], "b") }, { c: cells("c", ["d", 65534, 65534]) }]);
    expect(t?.columns.length ?? 0).toBeLessThanOrEqual(TABLE_LIMITS.cols);
  });

  it("removes what cannot be seen and keeps what can", () => {
    expect(cellText("a\u202eb\u200bc\u0000 \u00a0d\ud800")).toBe("abc d");
    expect(cellText("1\u00a0234,50\u00a0kr")).toBe("1\u00a0234,50 kr");
    expect(cellText("\u{1f469}\u200d\u{1f4bb}  x \n\n y")).toBe("\u{1f469}\u200d\u{1f4bb} x\ny");
  });
});

it("knows a number from a code or a date", () => {
  for (const s of ["5", "-5", "\u22125", "+3.2%", "1,234.50", "$1,200", "-$5", "$-5", "12 \u20ac", "(300)", "1\u202f000"]) expect(isNumber(s), s).toBe(true);
  for (const s of ["", "-", "A1", "=1", "2024-01-02", "+1-2", "3 pts", "-1+cmd", "5 5a"]) expect(isNumber(s), s).toBe(false);
});

it("opens on the table that fills most of the view, and says what is missing", () => {
  const t = (seen: number, more: Partial<PageTable> = {}): PageTable => ({ name: "x", columns: ["a"], header: true, rows: [["1"]], numeric: [true], cut: { rows: false, cols: false, cells: false }, seen, ...more });
  expect(tableInSight([t(0), t(10), t(5)])).toBe(1);
  expect(tableInSight([t(0), t(0)])).toBe(0);
  expect(cutLine(t(0))).toBe("");
  expect(cutLine(t(0, { total: 5000 }))).toBe("The page has loaded 1 row of about 5,000. Scroll the page to load others, then open this again.");
  expect(cutLine(t(0, { cut: { rows: true, cols: false, cells: true } }))).toBe("This table is long, so it stops after 1 row. Some very long cells were shortened.");
  expect(sizeLine(1, 1200)).toBe("1 row, 1,200 columns");
});
