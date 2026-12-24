// Rows and columns taken out, put in and renamed: what the sheet then reads as, and what a CSV becomes. The rest of the file stays
// as it was, byte for byte.
import { describe, expect, it } from "vitest";
import { cellsOf, cut, newTable, openTable, put, rowsIn, runsOf, withChanges, within } from "../src/file/index";
import type { FileSheet, RowRun, SheetChanges } from "../src/types";
import { bytesOf, textOf } from "./fileKit";

const open = (content: string) => openTable(bytesOf(content), "a.csv", { dayFirst: true });
const grid = (s: FileSheet): string[][] => [s.columns.map((c) => c.name), ...Array.from({ length: s.rows }, (_, r) => s.columns.map((_c, c) => s.text(r, c)))];
type Change = Omit<SheetChanges, "sheet" | "cells"> & { cells?: SheetChanges["cells"] };
const full = (c: Change): SheetChanges => ({ sheet: 0, cells: [], ...c });
const save = async (content: string, c: Change): Promise<string> => textOf(await (await open(content)).save([full(c)]));
const shown = async (content: string, c: Change): Promise<FileSheet> => withChanges(await (await open(content)).sheet(0), { ...c, cells: cellsOf(full(c)) });
const FILE = 'Item,Cost,Shop\r\n"pear",10,Corner\r\nfig,9,"Mar,ket"\r\n\r\napple,100,Corner\r\n';
const cols = (...list: [number, string][]) => list.map(([col, name]) => ({ col, name }));

describe("rows as stretches", () => {
  it("are cut and put in by their place from the top, and hold together again", () => {
    const all: RowRun[] = [[0, 10]], less = cut(all, [0, 4, 5, 9]);
    expect(less).toEqual([[1, 3], [6, 3]]);
    expect([...rowsIn(put(less, 3, 10))]).toEqual([1, 2, 3, 10, 6, 7, 8]);
    expect(put(cut(all, [4]), 4, 4)).toEqual(all);
    expect(put([], 0, 7)).toEqual([[7, 1]]);
    expect(runsOf([3, 4, 5, 9])).toEqual([[3, 3], [9, 1]]);
    expect([0, 3, 5, 6, 9, 10, 20].filter(within([[20, 1], [3, 3], [9, 1]]))).toEqual([3, 5, 9, 20]);
  });
});

describe("a CSV with rows and columns changed", () => {
  it("loses only the lines of the rows taken out, and keeps its line breaks", async () => {
    expect(await save(FILE, { rows: [[0, 1], [2, 1]] })).toBe('Item,Cost,Shop\r\n"pear",10,Corner\r\n\r\napple,100,Corner\r\n');
    expect(await save(FILE, { rows: [] })).toBe("Item,Cost,Shop\r\n");
    expect(await save("a,b\n1,2\n3,4", { rows: [[0, 1]] })).toBe("a,b\n1,2");
    expect(await save("a,b\r\n1,2\r\n3,4", { rows: [] })).toBe("a,b");
    expect(await save("a,b\n1,2\n3,4", { rows: [[1, 1]] })).toBe("a,b\n3,4");
  });

  it("takes a new row in where it was put, and none that is empty", async () => {
    const cells = [{ row: 3, col: 0, text: "kiwi" }, { row: 3, col: 1, text: "3" }, { row: 4, col: 2, text: "" }];
    expect(await save(FILE, { cells, rows: [[0, 1], [3, 1], [1, 2], [4, 1]] })).toBe('Item,Cost,Shop\r\n"pear",10,Corner\r\nkiwi,3,\r\nfig,9,"Mar,ket"\r\n\r\napple,100,Corner\r\n');
    expect(await save(FILE, { cells, rows: [[3, 1], [0, 3]] })).toMatch(/^Item,Cost,Shop\r\nkiwi,3,\r\n"pear"/);
    expect(await save("a,b\n1,2", { cells: [{ row: 1, col: 1, text: "x" }], rows: [[1, 1]] })).toBe("a,b\n,x");
  });

  it("gives a column another name, and one of a file without names a line for them", async () => {
    expect(await save(FILE, { columns: cols([0, "Fruit"], [1, 'Cost, "net"'], [2, "Shop"]) })).toBe(FILE.replace("Item,Cost", 'Fruit,"Cost, ""net"""'));
    expect(await save("Lin,Tea,12\nSam,Cake,7\n", { columns: cols([0, "Who"], [1, "Column 2"], [2, "Cost"]) })).toBe("Who,Column 2,Cost\nLin,Tea,12\nSam,Cake,7\n");
  });

  it("gets a column at its end and loses one, with every other cell as it was written", async () => {
    expect(await save(FILE, { cells: [{ row: 1, col: 3, text: "yes" }], columns: cols([0, "Item"], [1, "Cost"], [2, "Shop"], [3, "Paid"]) }))
      .toBe('Item,Cost,Shop,Paid\r\n"pear",10,Corner,\r\nfig,9,"Mar,ket",yes\r\n\r\napple,100,Corner,\r\n');
    expect(await save(FILE, { columns: cols([0, "Item"], [2, "Shop"]) })).toBe('Item,Shop\r\n"pear",Corner\r\nfig,"Mar,ket"\r\n\r\napple,Corner\r\n');
    expect(await save("a,b,c\n1\n2,3\n", { columns: cols([0, "a"], [2, "c"]) })).toBe("a,c\n1\n2\n");
  });

  it("says why when only a part of the file is open, or nothing would be left of it", async () => {
    const wide = await open(`${Array.from({ length: 201 }, (_, i) => `c${i}`).join(",")}\n${Array.from({ length: 201 }, (_, i) => i).join(",")}\n`);
    expect(await wide.refuses?.(full({ rows: [] }))).toMatch(/first 200 columns/);
    await expect(wide.save([full({ rows: [] })])).rejects.toMatchObject({ code: "cannot-save" });
    expect(await (await open("1,2\n3,4\n")).refuses?.(full({ rows: [] }))).toMatch(/at least one row/);
    expect(await (await open(FILE)).refuses?.(full({ rows: [[1, 1]] }))).toBeNull();
  });

  it("reads after a save as it read before it, whatever was done", async () => {
    let seed = 7;
    const any = (n: number): number => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return (seed >> 8) % n; };
    for (let round = 0; round < 150; round++) {
      const eol = any(2) ? "\n" : "\r\n", n = 1 + any(6), words = ["x", '"q,1"', "", "7", "2026-01-02", '"two\nlines"'];
      const body = Array.from({ length: n }, (_, r) => [`r${r}`, words[any(6)], words[any(6)]].slice(0, 1 + any(3)).join(","));
      const content = `Name,B,C${eol}${body.join(eol + (any(4) ? "" : eol))}${any(2) ? eol : ""}`;
      let rows: RowRun[] = [[0, n]], next = n;
      const cells: { row: number; col: number; text: string }[] = [], columns = cols([0, "Name"], [1, "B"], [2, "C"]);
      for (let i = 0; i < 1 + any(5); i++) {
        const count = [...rowsIn(rows)].length, what = any(5);
        if (what === 0 && count > 1) rows = cut(rows, [any(count)]);
        else if (what === 1) { rows = put(rows, any(count + 1), next); cells.push({ row: next, col: 0, text: `n${next++}` }); }
        else if (what === 2) cells.push({ row: rowsIn(rows)[any(count)], col: any(3), text: ["typed", "a,b", ""][any(3)] });
        else if (what === 3) { if (columns.length > 2 && any(2)) columns.splice(1, 1); else if (!columns.some((c) => c.col === 3)) columns.push({ col: 3, name: "New" }); }
        else columns[0] = { col: 0, name: `Name${i}` };
      }
      const change = { rows, cells: cells.filter((c) => c.col > 0 || c.text), columns }, now = await shown(content, change), saved = await save(content, change);
      const again = await (await open(saved)).sheet(0), filled = grid(now).filter((r, i) => i === 0 || r.some((t) => t));
      // A column with nothing in it but its name is still a column.
      expect(grid(again), JSON.stringify({ content, change, saved })).toEqual(filled);
    }
  });
});

describe("a sheet with rows and columns changed", () => {
  it("counts and reads only what is there now", async () => {
    const s = await shown("Day,Cost\n2026-01-02,5\n2026-01-03,oops\n2026-01-04,7\n", { rows: [[0, 1], [2, 1], [3, 1]], cells: [{ row: 3, col: 1, text: "8" }, { row: 1, col: 1, text: "gone" }], columns: cols([1, "Price"], [0, "Day"]) });
    expect(grid(s)).toEqual([["Price", "Day"], ["5", "2026-01-02"], ["7", "2026-01-04"], ["8", ""]]);
    expect(s.columns.map((c) => c.kind)).toEqual(["number", "date"]);
    expect([s.key(1, 0), s.key(2, 0), s.key(1, 1)]).toEqual([7, 8, Date.UTC(2026, 0, 4)]);
  });

  it("lets the kind of a new column follow what is typed in it", async () => {
    const t = await newTable({ columns: ["", "", ""], rows: [["", "", ""], ["", "", ""]] }), base = await t.sheet(0);
    expect(base.columns.map((c) => [c.name, c.unnamed])).toEqual([["Column 1", true], ["Column 2", true], ["Column 3", true]]);
    const change = full({ cells: [{ row: 0, col: 0, text: "Tea" }, { row: 0, col: 1, text: "$4.50" }, { row: 1, col: 3, text: "2026-02-03" }], columns: cols([0, "What"], [1, ""], [2, ""], [3, "When"]) });
    const s = withChanges(base, { ...change, cells: cellsOf(change) });
    expect(s.columns.map((c) => [c.name, c.kind, !!c.unnamed])).toEqual([["What", "text", false], ["Column 2", "number", true], ["Column 3", "text", true], ["When", "date", false]]);
    // The third column was never named or filled, so it is not written.
    expect(textOf(await t.save([change]))).toBe("What,Column 2,When\r\nTea,$4.50,\r\n,,2026-02-03\r\n");
  });
});
