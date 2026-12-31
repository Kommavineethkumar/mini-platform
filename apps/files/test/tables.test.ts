import { expect, it } from "vitest";
import { copyForms, widths, filterRows, haystack, makeTable, MAX_COLUMNS, nextSort, readDate, readNumber, rowsLine, showNumber, sortRows, sumUp, windowOf } from "../src/tables/table";

const n = (s: string) => readNumber(s)?.n ?? null;
const all = (t: { rows: string[][] }) => t.rows.map((_, i) => i);

it("reads numbers people write, and leaves codes and words as text", () => {
  expect(["12", "-3.5", "\u22123", "1,250.40", "1,23,456", "1 234 567", "$12.50", "-$4", "$-4", "12 €", "4.5%", "(30)", ".5", "1e3"].map(n)).toEqual([12, -3.5, -3, 1250.4, 123456, 1234567, 12.5, -4, -4, 12, 4.5, -30, 0.5, 1000]);
  for (const text of ["", "00731", "12,5", "1.2.3", "12 kg", "4111111111111111", "--3", "$", "-", "n/a", "2026-01-02", "1,2", "NaN", "Infinity", "0x10"]) expect(n(text)).toBeNull();
  expect(n("0")).toBe(0);
  expect(n("0.25")).toBe(0.25);
});

it("reads dates, and refuses days that do not exist", () => {
  const day = (s: string, first = true) => { const t = readDate(s, first); return t === null ? null : new Date(t).toISOString().slice(0, 16); };
  expect(day("2026-03-09")).toBe("2026-03-09T00:00");
  expect(day("2026-03-09T14:05:00+05:30")).toBe("2026-03-09T08:35");
  expect(day("09/03/2026")).toBe("2026-03-09T00:00");
  expect(day("09/03/2026", false)).toBe("2026-09-03T00:00");
  expect(day("9.3.2026", false)).toBe("2026-03-09T00:00");
  expect(day("9 March 2026")).toBe("2026-03-09T00:00");
  expect(day("Mar 9, 2026 2:30 pm")).toBe("2026-03-09T14:30");
  for (const bad of ["2026-02-30", "31/31/2026", "Room 12 2026", "soon", "12345678", "2026-13-01"]) expect(day(bad)).toBeNull();
});

const table = makeTable([
  ["Item", "Price", "Due", "Seats"],
  ["pear", "$0.10", "03/04/2026", "10"],
  ["Apple", "$1,200.00", "25/01/2026", "9"],
  ["fig", "", "", "TBC"],
  ["apple 10", "$0.20", "01/12/2025", "100"],
  ["apple 9", "$3.00", "02/02/2026", "-1"],
  ...Array.from({ length: 6 }, (_, i) => [`x${i}`, "$1.00", "05/05/2026", "1"]),
]);

it("works out what each column holds", () => {
  expect(table.columns.map((c) => c.kind)).toEqual(["text", "number", "date", "number"]);
  // A day over 12 settles which comes first, whatever the person's habit.
  expect(new Date(makeTable([["d"], ["25/01/2026"], ["03/04/2026"]], false).columns[0].keys[1] ?? 0).getUTCMonth()).toBe(3);
  expect(makeTable([["Year"], ["2025"], ["2026"]]).columns[0]).toMatchObject({ kind: "number", adds: false });
  expect(makeTable([["orderId"], ["5"]]).columns[0].adds).toBe(false);
  expect(makeTable([["Paid"], ["5"]]).columns[0].adds).toBe(true);
  expect(makeTable([["Cost"], ["$5"], ["€5"]]).columns[0].adds).toBe(false);
  expect(makeTable([["Mixed"], ["5"], ["a"], ["b"]]).columns[0].kind).toBe("text");
});

it("keeps the first row as names unless it is data, drops blank lines, and fills in missing names and cells", () => {
  const plain = makeTable([["1", "2"], ["3"], [""]]);
  expect(plain.columns.map((c) => c.name)).toEqual(["Column 1", "Column 2"]);
  expect(plain.rows).toHaveLength(2);
  expect(makeTable([["\uFEFFa", ""], ["1", "2"]]).columns.map((c) => c.name)).toEqual(["a", "Column 2"]);
  expect(makeTable([["only", "names"]])).toMatchObject({ rows: [], width: 2 });
  expect(makeTable([]).columns).toEqual([]);
  expect(makeTable([Array.from({ length: 140 }, (_, i) => `c${i}`)])).toMatchObject({ width: 140 });
  expect(makeTable([Array.from({ length: 140 }, (_, i) => `c${i}`)]).columns).toHaveLength(MAX_COLUMNS);
});

it("sorts numbers, dates and words, keeps empty cells last both ways, and goes back to the file's order", () => {
  const names = (column: number, down: boolean) => sortRows(table, [0, 1, 2, 3, 4], { column, down }).map((r) => table.rows[r][0]);
  expect(names(1, false)).toEqual(["pear", "apple 10", "apple 9", "Apple", "fig"]);
  expect(names(1, true)).toEqual(["Apple", "apple 9", "apple 10", "pear", "fig"]);
  expect(names(2, false)).toEqual(["apple 10", "Apple", "apple 9", "pear", "fig"]);
  expect(names(0, false)).toEqual(["Apple", "apple 9", "apple 10", "fig", "pear"]);
  expect(names(3, false)).toEqual(["apple 9", "Apple", "pear", "apple 10", "fig"]);
  let sort = nextSort(null, 1);
  expect(sort).toEqual({ column: 1, down: false });
  sort = nextSort(sort, 1);
  expect(sort).toEqual({ column: 1, down: true });
  expect(nextSort(sort, 1)).toBeNull();
  expect(nextSort(sort, 2)).toEqual({ column: 2, down: false });
  expect(sortRows(table, [2, 0], null)).toEqual([2, 0]);
});

it("adds up only the rows kept, without the drift of decimals, and says what it left out", () => {
  const kept = filterRows(haystack(table), "APPLE");
  expect(kept).toEqual([1, 3, 4]);
  expect(filterRows(haystack(table), "1 pear")).toEqual([0]);
  expect(sumUp(table, 1, [0, 3])).toEqual({ of: "numbers", total: 0.3, average: 0.15, lowest: 0.1, highest: 0.2, other: 0 });
  expect(sumUp(table, 3, [0, 1, 2])).toEqual({ of: "numbers", total: 19, average: 9.5, lowest: 9, highest: 10, other: 1 });
  expect(sumUp(table, 0, all(table))).toEqual({ of: "values", different: 11 });
  expect(sumUp(table, 1, [2])).toEqual({ of: "values", different: 0 });
  const share = makeTable([["Share"], ["10%"], ["20%"]]);
  expect(sumUp(share, 0, [0, 1])).toEqual({ of: "numbers", average: 15, lowest: 10, highest: 20, other: 0 });
  expect(showNumber(share.columns[0], 15)).toBe("15%");
  expect(showNumber(table.columns[1], -1200)).toBe("−$1,200.00");
  expect(showNumber(table.columns[3], 9.5, true)).toBe("9.5");
  expect([rowsLine(1, 1), rowsLine(1200, 1200), rowsLine(3, 1200)]).toEqual(["1 row", "1,200 rows", "3 of 1,200 rows"]);
});

it("copies the rows shown in both forms, with nothing that could become HTML", () => {
  const t = makeTable([["a", "b"], ["<b>x</b>", "two\nlines"], ["1\t2", 'say "hi"']]);
  expect(copyForms(t, [1, 0]).text).toBe('a\tb\n"1\t2"\t"say ""hi"""\n<b>x</b>\t"two\nlines"');
  expect(copyForms(t, [0]).html).toBe("<table><thead><tr><th>a</th><th>b</th></tr></thead><tbody><tr><td>&lt;b&gt;x&lt;/b&gt;</td><td>two\nlines</td></tr></tbody></table>");
});

it("copies words that a spreadsheet would run as a formula as words, and numbers as they are", () => {
  const t = makeTable([["Name", "Owed"], ['=HYPERLINK("https://pay.example","Pay")', "-3.50"], ["@bo", "+1 (555) 010-020"]]), { text, html } = copyForms(t, [0, 1]);
  expect(text).toBe(`Name\tOwed\n"'=HYPERLINK(""https://pay.example"",""Pay"")"\t-3.50\n'@bo\t+1 (555) 010-020`);
  expect(html).toContain("<td>'=HYPERLINK(");
  expect(html).toContain("<td>-3.50</td>");
});

it("draws only the rows near the view", () => {
  expect(windowOf(0, 600, 30, 50_000)).toEqual([0, 32]);
  expect(windowOf(30_000, 600, 30, 50_000)).toEqual([988, 1032]);
  expect(windowOf(9_000_000, 600, 30, 10)).toEqual([0, 10]);
});

it("handles a full-size table without a long wait", () => {
  const rows = [["Name", "Amount", "Day"], ...Array.from({ length: 50_000 }, (_, i) => [`Name ${i % 977}`, `${(i * 7919) % 100_003}.5`, "2026-03-09"])];
  const at = performance.now(), big = makeTable(rows), hay = haystack(big), kept = filterRows(hay, "name");
  sortRows(big, kept, { column: 1, down: true });
  big.columns.forEach((_, i) => { sumUp(big, i, kept); });
  expect(performance.now() - at).toBeLessThan(4000);
});

it("sizes a column by most of its cells, not by one long note", () => {
  const t = makeTable([["Note", "n"], ...Array.from({ length: 19 }, () => ["short note", "1"]), ["x".repeat(300), "2"]]);
  expect(widths(t)).toEqual([10, 15]);
});

it("sorts and adds a column that writes its decimals with a comma", () => {
  const cost = (...cells: string[]) => makeTable([["Cost"], ...cells.map((c) => [c])], true, true).columns[0];
  expect(cost("900,50", "1.250,40", "€ 7", "-3,5")).toMatchObject({ kind: "number", decimals: 2, keys: [900.5, 1250.4, 7, -3.5] });
  // A comma before three digits says nothing by itself, and a point before one or two says the other.
  expect(cost("1,250", "2,500").keys).toEqual([1250, 2500]);
  expect(cost("1,250.40", "9.50", "3").keys).toEqual([1250.4, 9.5, 3]);
  expect(cost("900,50", "9.50").kind).toBe("text");
});
