// A table as text: right in a spreadsheet, and harmless wherever it lands.
import { describe, expect, it } from "vitest";
import type { PageTable } from "./pageTables";
import { csvFileName, pickColumns, safeCell, toCsv, toHtml, toMarkdown, toTsv } from "./tableExport";

const table = (rows: string[][], columns = ["Name", "Sum"], header = true): PageTable => ({ name: "T", columns, header, rows, numeric: columns.map((_, i) => i === 1), cut: { rows: false, cols: false, cells: false }, seen: 0 });
const all = (t: PageTable) => pickColumns(t, []);

it("writes only the ticked columns", () => {
  const p = pickColumns(table([["a", "1", "x"], ["b", "2", "y"]], ["A", "B", "C"]), [true, false, true]);
  expect(toTsv(p)).toBe("A\tC\na\tx\nb\ty");
  expect(p.numeric).toEqual([false, false]);
});

it("quotes a CSV as spreadsheets expect, with a mark for UTF-8 at the start", () => {
  const csv = toCsv(all(table([['Tea, "green"', "3.50"], ["Two\nlines", ""], ["Žluťoučký", "7"]])));
  expect(csv).toBe('\ufeffName,Sum\r\n"Tea, ""green""",3.50\r\n"Two\nlines",\r\nŽluťoučký,7\r\n');
});

it("writes no made-up header for a table without column names", () => {
  const p = all(table([["a", "1"]], ["Column 1", "Column 2"], false));
  expect(toCsv(p)).toBe("\ufeffa,1\r\n");
  expect(toTsv(p)).toBe("a\t1");
  expect(toHtml(p)).not.toContain("thead");
  expect(toMarkdown(p)).toBe("|  |  |\n| --- | ---: |\n| a | 1 |\n");
});

describe("formulas", () => {
  it("marks a cell that would run, and leaves plain numbers and dashes alone", () => {
    for (const s of ['=HYPERLINK("http://x")', "+1-2", "-1+cmd|' /C calc'!A0", "@SUM(A1)", "\uff1d1", "-A1"]) expect(safeCell(s)).toBe(`'${s}`);
    for (const s of ["-5", "-1,234.50", "+3.2%", "-$5", "-", "--", "5-3", "a=b", ""]) expect(safeCell(s)).toBe(s);
  });
  it("does so in every spreadsheet copy, headers too", () => {
    const p = all(table([["=1+1", "-5"]], ["@A", "B"]));
    expect(toCsv(p)).toBe("\ufeff'@A,B\r\n'=1+1,-5\r\n");
    expect(toTsv(p)).toBe("'@A\tB\n'=1+1\t-5");
    expect(toHtml(p)).toContain("<td>&#39;=1+1</td><td>-5</td>");
  });
});

it("keeps one row on one line when copied, and a leading quote as a quote", () => {
  expect(toTsv(all(table([["a\nb\tc", '"q" z']])))).toBe('Name\tSum\na b c\t"""q"" z"');
});

it("builds HTML from escaped text, and keeps the digits of codes", () => {
  const h = toHtml(all(table([['<img src=x onerror="x()">&', "a\nb"], ["007", "12"]])));
  expect(h).toContain("&lt;img src=x onerror=&quot;x()&quot;&gt;&amp;");
  expect(h).not.toContain("<img");
  expect(h).toContain(`a<br style="mso-data-placement:same-cell">b`);
  expect(h).toContain(`<td style="mso-number-format:'\\@'">007</td><td>12</td>`);
});

it("writes Markdown that stays a table and carries no link, picture or markup", () => {
  expect(toMarkdown(all(table([["a|b", "1"], ["![x](http://t.example/p.png) <b>", "two\nlines"]])))).toBe(
    "| Name | Sum |\n| --- | ---: |\n| a\\|b | 1 |\n| !\\[x\\](http://t.example/p.png) \\<b\\> | two<br>lines |\n");
});

it("names the file after the table, safely", () => {
  expect(csvFileName("Prices: 2024/25")).toBe("Prices 2024 25.csv");
  expect(csvFileName("../../etc\u202e")).toBe("etc.csv");
  for (const s of ["", "...", "con", "???"]) expect(csvFileName(s)).toBe("Table.csv");
});
