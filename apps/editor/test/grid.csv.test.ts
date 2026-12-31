import { describe, expect, it } from "vitest";
import { type Change, MAX_ROWS, type Table, applyChanges, cellAt, cellStart, cellValue, colLetter, deleteCols, deleteRows, detectDelim, encodeCell, fromClipboard, insertCol, insertRow, isNumericCol, movedCols, parseTable, rowLen, setCells, stats, toClipboard, toNumber, usesDecimalComma, viewAfterDelete, viewAfterInsert, viewRows } from "../src/grid/csv";
import { isGridPath, keepLineEndings } from "../src/grid/eol";

const table = (text: string, delim = ","): Table => { const p = parseTable(text, delim); if (!p.ok) throw new Error(p.reason); return p.table; };
const cells = (t: Table): string[][] => Array.from({ length: t.rows }, (_, r) => Array.from({ length: rowLen(t, r) }, (_, c) => cellValue(t, r, c)));
const edited = (text: string, make: (t: Table) => Change[], delim = ","): string => applyChanges(text, make(table(text, delim)));

describe("reading", () => {
  it("reads quotes, doubled quotes, quoted breaks and uneven rows", () => {
    expect(cells(table('a,b,c\n"x, y","say ""hi""","two\nlines"\n1\n,,,4\n'))).toEqual([["a", "b", "c"], ["x, y", 'say "hi"', "two\nlines"], ["1"], ["", "", "", "4"]]);
  });
  it("reads CRLF, a byte order mark, one column, blank lines and empty files", () => {
    expect(cells(table("\ufeffname,n\r\nAna,1\r\n"))).toEqual([["name", "n"], ["Ana", "1"]]);
    expect(cells(table("one\ntwo\n\nfour"))).toEqual([["one"], ["two"], [""], ["four"]]);
    expect(table("").rows).toBe(0);
    expect(table("\ufeff").rows).toBe(0);
    expect(cells(table("a,\n"))).toEqual([["a", ""]]);
  });
  it("takes a quote inside plain text as it stands", () => { expect(cells(table('pipe 5",2\n'))).toEqual([['pipe 5"', "2"]]); });
  it("says why a file is not a table", () => {
    expect(parseTable('a,b\n1,"open\n2,3\n', ",")).toEqual({ ok: false, reason: "This file opens as text because the quotation mark on line 2 is never closed." });
    expect(parseTable('a,b\n1,2\n"x"y,3\n', ",")).toEqual({ ok: false, reason: "This file opens as text because there is text after a closing quotation mark on line 3." });
    expect(parseTable("1\n".repeat(MAX_ROWS + 1), ",").ok).toBe(true);
    const big = parseTable("1\n".repeat(MAX_ROWS + 2), ",");
    expect(big.ok ? "" : big.reason).toContain("more than 50,000 rows");
  });
  it("finds the separator", () => {
    expect(detectDelim("a;b;c\n1,5;2,5;3\n")).toBe(";");
    expect(detectDelim('name,note\nAna,"a; b; c"\nBo,"d; e"\n')).toBe(",");
    expect(detectDelim("a\tb\n1\t2\n", "x.csv")).toBe("\t");
    expect(detectDelim("a,b", "x.tsv")).toBe("\t");
    expect(detectDelim("only\none\n")).toBe(",");
    expect(["a.csv", "B.TSV", "c.csv.txt", "csv"].map(isGridPath)).toEqual([true, true, false, false]);
  });
});

describe("editing", () => {
  it("changes only the cell, and quotes only when it must", () => {
    const text = 'id,name,note\n1,"Ana",ok\n2,Bo,"x, y"\n';
    expect(edited(text, (t) => setCells(t, [{ row: 2, col: 1, value: "Bob" }]))).toBe('id,name,note\n1,"Ana",ok\n2,Bob,"x, y"\n');
    expect(edited(text, (t) => setCells(t, [{ row: 1, col: 2, value: "a, b" }]))).toBe('id,name,note\n1,"Ana","a, b"\n2,Bo,"x, y"\n');
    expect(edited(text, (t) => setCells(t, [{ row: 1, col: 1, value: "Eve" }]))).toBe('id,name,note\n1,"Eve",ok\n2,Bo,"x, y"\n');
    expect(setCells(table(text), [{ row: 1, col: 1, value: "Ana" }])).toEqual([]);
    expect(setCells(table(text), [{ row: 2, col: 1, value: "Bob" }])).toEqual([{ from: 26, to: 28, insert: "Bob" }]);
    expect(encodeCell('a "b"', ",")).toBe('"a ""b"""');
    expect(encodeCell("a;b", ",")).toBe("a;b");
  });
  it("makes the cells a short row lacks, and rows past the end", () => {
    expect(edited("a,b,c\n1\n", (t) => setCells(t, [{ row: 1, col: 2, value: "z" }, { row: 1, col: 0, value: "9" }]))).toBe("a,b,c\n9,,z\n");
    expect(edited("a,b\n1,2", (t) => setCells(t, [{ row: 3, col: 1, value: "x" }]))).toBe("a,b\n1,2\n,\n,x");
    expect(edited("a,b\n1,2\n", (t) => setCells(t, [{ row: 2, col: 0, value: "3" }, { row: 2, col: 1, value: "4" }]))).toBe("a,b\n1,2\n3,4\n");
    expect(edited("", (t) => setCells(t, [{ row: 0, col: 0, value: "Name" }, { row: 0, col: 1, value: "Due" }, { row: 1, col: 0, value: "Ana" }]))).toBe("Name,Due\nAna,\n");
  });
  it("keeps a row whose only cell is emptied", () => { expect(edited("n\n1\n2", (t) => setCells(t, [{ row: 2, col: 0, value: "" }]))).toBe('n\n1\n""'); });
  it("adds and deletes rows", () => {
    expect(edited("a,b\n1,2\n", (t) => insertRow(t, 1))).toBe("a,b\n,\n1,2\n");
    expect(edited("a,b\n1,2", (t) => insertRow(t, 2))).toBe("a,b\n1,2\n,");
    expect(edited("a\n1\n", (t) => insertRow(t, 2))).toBe('a\n1\n""\n');
    expect(edited("a\n1\n2\n3", (t) => deleteRows(t, [3, 1]))).toBe("a\n2");
    expect(edited("a\n1\n2\n3\n", (t) => deleteRows(t, [2, 1]))).toBe("a\n3\n");
    expect(edited("\ufeffa", (t) => deleteRows(t, [0]))).toBe("\ufeff");
  });
  it("adds and deletes columns", () => {
    expect(edited('a,b\n"1",2\n\n3\n', (t) => insertCol(t, 1))).toBe('a,,b\n"1",,2\n\n3,\n');
    expect(edited("a,b\n1,2\n", (t) => insertCol(t, 2))).toBe("a,b,\n1,2,\n");
    expect(edited('a,b,c\n1,"2,2",3\n4\n', (t) => deleteCols(t, 1, 1))).toBe("a,c\n1,3\n4\n");
    expect(edited("a,b,c\n1,2,3\n", (t) => deleteCols(t, 1, 2))).toBe("a\n1\n");
    expect(edited("a,b,c\n1,2,3\n", (t) => deleteCols(t, 0, 0))).toBe("b,c\n2,3\n");
    expect(edited("a,b\n1,\n,2", (t) => deleteCols(t, 0, 0))).toBe('b\n""\n2');
    expect(deleteCols(table("a\n1\n"), 0, 0)).toEqual([]);
  });
  it("every change of cells reads back as those cells", () => {
    const odd = ['x', '"', ",", "\n", 'a"b', " s ", "", "é", "=1+1", "1,5"];
    let seed = 7;
    const next = (n: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
    let text = 'h1,h2,h3\n"a, b",2,\n"line\nbreak",,"q""q"\n1\n';
    for (let i = 0; i < 300; i++) {
      const t = table(text), row = next(t.rows + 1), col = next(4), value = odd[next(odd.length)] ?? "";
      const before = cells(t);
      text = applyChanges(text, setCells(t, [{ row, col, value }]));
      const now = cells(table(text));
      expect(now[row]?.[col] ?? "").toBe(value);
      before.forEach((line, r) => { line.forEach((v, c) => { if (r !== row || c !== col) expect(now[r]?.[c]).toBe(v); }); });
    }
  });
});

it("knows which cell a position is in, and where a cell starts", () => {
  const t = table('a,b\n"x",yy\n');
  expect([0, 2, 4, 5, 8, 10].map((p) => cellAt(t, p))).toEqual([{ row: 0, col: 0 }, { row: 0, col: 1 }, { row: 1, col: 0 }, { row: 1, col: 0 }, { row: 1, col: 1 }, { row: 1, col: 1 }]);
  expect(cellStart(t, 1, 0)).toBe(5);
  expect(cellStart(t, 1, 1)).toBe(8);
  expect(cellStart(t, 1, 5)).toBe(10);
});

describe("numbers", () => {
  it("reads money, thousands and percents, and leaves codes alone", () => {
    expect(["1,234.50", "$12", "-3", "(4.5)", "12%", "1,00,000", "00123", "2026-01-02", "1.2.3", "+91 98", ""].map((v) => toNumber(v))).toEqual([1234.5, 12, -3, -4.5, 12, 100000, null, null, null, null, null]);
    expect(["1.234,50", "3,5", "7", "0,25"].map((v) => toNumber(v, true))).toEqual([1234.5, 3.5, 7, 0.25]);
    expect(usesDecimalComma(table("a;b\n1,5;2\n", ";"))).toBe(true);
    expect(usesDecimalComma(table("a;b\n1.5;2\n", ";"))).toBe(false);
  });
  it("sums what is a number and counts what is filled", () => {
    expect(stats(["10", "x", "", "2.5"])).toMatchObject({ count: 3, numbers: 2, sum: 12.5, average: 6.25, percent: false });
    expect(stats(["10%", "20%"]).percent).toBe(true);
  });
  it("a column of numbers is one with a few words in it too", () => {
    const t = table("n,w\n1,a\n2,b\n3,3\n4,c\nn/a,d\n");
    expect([isNumericCol(t, 0, true), isNumericCol(t, 1, true)]).toEqual([true, false]);
  });
});

describe("the view", () => {
  const t = table("name,n\nCy,10\nana,9\n,2\nBo,\n");
  it("sorts by value, empty cells last both ways, and filters any cell", () => {
    expect(viewRows(t, true, null, "")).toBeNull();
    expect(viewRows(t, true, { col: 0, dir: 1 }, "")).toEqual([2, 4, 1, 3]);
    expect(viewRows(t, true, { col: 0, dir: -1 }, "")).toEqual([1, 4, 2, 3]);
    expect(viewRows(t, true, { col: 1, dir: 1 }, "")).toEqual([3, 2, 1, 4]);
    expect(viewRows(t, true, null, " AN ")).toEqual([2]);
    expect(viewRows(t, false, null, "n")).toEqual([0, 2]);
  });
  it("keeps the shown order through added and deleted rows", () => {
    expect(viewAfterInsert([3, 1, 2], 2, 1)).toEqual([4, 1, 2, 3]);
    expect(viewAfterDelete([3, 1, 4, 2], [1, 3])).toEqual([2, 1]);
  });
});

it("copies a block the way a spreadsheet reads it, and back", () => {
  const block = [["a", "two\nlines"], ['q"q', "tab\there"], ["", "x,y"]];
  expect(toClipboard(block)).toBe('a\t"two\nlines"\n"q""q"\t"tab\there"\n\tx,y');
  expect(fromClipboard(toClipboard(block))).toEqual(block);
  expect(fromClipboard("1\t2\r\n3\t4\r\n")).toEqual([["1", "2"], ["3", "4"]]);
  expect(fromClipboard('5" pipe\t"broken\n')).toEqual([['5" pipe', '"broken']]);
});

it("names columns as a spreadsheet does", () => { expect([0, 25, 26, 701, 702].map(colLetter)).toEqual(["A", "Z", "AA", "ZZ", "AAA"]); });

describe("line endings at a save", () => {
  it("keeps CRLF, with new rows too", () => {
    expect(keepLineEndings("a,b\r\n1,2\r\n", "a,b\n1,9\n3,4\n")).toBe("a,b\r\n1,9\r\n3,4\r\n");
    expect(keepLineEndings("a\n1\n", "a\n2\n")).toBe("a\n2\n");
  });
  it("keeps a plain break inside a quoted cell of a CRLF file, and mixed endings where nothing changed", () => {
    const disk = 'a,b\r\n1,"x\ny"\r\n2,"p\nq"\r\n';
    expect(keepLineEndings(disk, 'a,b\n1,"x\nz"\n3,"p\nr"\n')).toBe('a,b\r\n1,"x\nz"\r\n3,"p\nr"\r\n');
    expect(keepLineEndings("a\r\nb\nc\r\nd\n", "a\nb\nX\nd\n")).toBe("a\r\nb\nX\r\nd\n");
  });
  it("gives back the same bytes for the same text", () => {
    for (const disk of ["a\r\nb\r\n", "a\r\nb\nc", "\r\n\r\n", "x\r\n"]) expect(keepLineEndings(disk, disk.replace(/\r\n?/g, "\n"))).toBe(disk);
  });
});

it("says where columns came in or went, from the first row", () => {
  const moved = (was: string, now: string) => { const a = parseTable(was, ","), b = parseTable(now, ","); return a.ok && b.ok ? movedCols(a.table, b.table) : undefined; };
  expect(moved("a,b,c\n1,2,3\n", "b,c\n2,3\n")).toEqual({ at: 0, by: -1 });
  expect(moved("a,d\n1,2\n", "a,b,c,d\n1,,,2\n")).toEqual({ at: 1, by: 2 });
  expect(moved("a,b\n", "a,b,c\n")).toEqual({ at: 2, by: 1 });
  expect(moved("a,b\n1,2\n", "x,b\n1,3\n")).toBeNull();
  expect(moved("a\n1,2,3\n", "a\n1,2,3,4\n")).toEqual({ at: 3, by: 1 }); // a short first row says nothing of it
  expect(moved("", "a,b\n")).toEqual({ at: 0, by: 2 });
});

it("a column copied with an empty last cell is pasted with it, so what stood there goes", () => {
  for (const block of [["a", ""], ["", ""], ["a", "", ""], ["a", "b"]].map((l) => l.map((v) => [v]))) expect(fromClipboard(toClipboard(block))).toEqual(block);
  expect(toClipboard([["a"], ["b"]])).toBe("a\nb");
});
