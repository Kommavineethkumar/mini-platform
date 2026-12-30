// Opening and saving CSV files: what is read, and that a save changes only the cells that were typed in.
import { describe, expect, it } from "vitest";
import { csvBytes, newTable, openTable, withCells } from "../src/file/index";
import type { FileSheet, SheetChanges, TableError } from "../src/types";
import { bytesOf, textOf } from "./fileKit";

const open = (content: string | Uint8Array, name = "a.csv", dayFirst = true) => openTable(typeof content === "string" ? bytesOf(content) : content, name, { dayFirst });
const sheetOf = async (content: string | Uint8Array, name?: string): Promise<FileSheet> => (await open(content, name)).sheet(0);
const grid = (s: FileSheet): string[][] => Array.from({ length: s.rows }, (_, r) => s.columns.map((_c, c) => s.text(r, c)));
const kinds = (s: FileSheet): string[] => s.columns.map((c) => c.kind);
type Typed = [row: number, col: number, text: string][];
const changes = (cells: Typed): SheetChanges[] => [{ sheet: 0, cells: cells.map(([row, col, text]) => ({ row, col, text })) }];
const save = async (content: string | Uint8Array, cells: Typed): Promise<Uint8Array> => (await open(content)).save(changes(cells));
const refusal = async (p: Promise<unknown>): Promise<TableError> => p.then(() => { throw new Error("it was not refused"); }, (e: TableError) => e);

describe("reading a CSV", () => {
  it("finds the separator, also under a title and with commas inside the figures", async () => {
    expect(grid(await sheetOf("Item;Price\nTea;1,5\nCake;2,25\n"))).toEqual([["Tea", "1,5"], ["Cake", "2,25"]]);
    expect((await sheetOf("a\tb\n1\t2\n")).columns.map((c) => c.name)).toEqual(["a", "b"]);
    expect((await sheetOf("Name|Age\nLin|3\n")).columns).toHaveLength(2);
    const s = await sheetOf("Bank report\nAccount, all\n\nDay;Text;Amount\n01.02.2026;Rent;-700,00\n02.02.2026;Pay;1.900,50\n03.02.2026;Food;-12,30\n");
    expect(s.columns.map((c) => c.name)).toEqual(["Day", "Text", "Amount"]);
    expect(s.key(1, 2)).toBe(1900.5);
    expect(s.notes).toEqual(["The 2 lines above the table are not shown."]);
    expect(s.whole).toBe(true);
    expect((await sheetOf("sep=;\r\na,b;c\r\nd;e\r\n")).columns.map((c) => c.name)).toEqual(["a,b", "c"]);
  });

  it("reads quotes, line breaks inside a cell, short rows and empty lines", async () => {
    const s = await sheetOf('Name,Note\n"Lin ""L""","one\ntwo, three"\n\nSam\n,\n5" pipe,"x"y\n');
    expect(grid(s)).toEqual([['Lin "L"', "one\ntwo, three"], ["Sam", ""], ['5" pipe', '"x"y']]);
  });

  it("takes a quote that never closes as a character, so the rows after it are kept", async () => {
    expect(grid(await sheetOf('Name,Size\npipe,"5\nbolt,3\n'))).toEqual([["pipe", '"5'], ["bolt", "3"]]);
  });

  it("reads UTF-8 with a byte order mark, UTF-16, and the older Western format", async () => {
    const words = "Name;City\nZoë;Köln\n", wide = (little: boolean) => Uint8Array.from([...`\ufeff${words}`].flatMap((c) => { const n = c.charCodeAt(0); return little ? [n & 255, n >> 8] : [n >> 8, n & 255]; }));
    for (const b of [bytesOf(`\ufeff${words}`), wide(true), wide(false), Uint8Array.from([...words].map((c) => c.charCodeAt(0)))]) {
      const s = await sheetOf(b);
      expect(s.columns[0].name).toBe("Name");
      expect(grid(s)).toEqual([["Zoë", "Köln"]]);
    }
  });

  it("tells names from data in a file that has no names", async () => {
    expect((await sheetOf("Lin,Tea,12\nSam,Cake,7\nLin,Tea,3\n")).columns.map((c) => c.name)).toEqual(["Column 1", "Column 2", "Column 3"]);
    expect((await sheetOf("1,2\n3,4\n")).rows).toBe(2);
    expect((await sheetOf("Shop,2024,2025\nNorth,120,130\nSouth,99,80\n")).columns.map((c) => c.name)).toEqual(["Shop", "2024", "2025"]);
    expect((await sheetOf("Name,City\nLin,Oslo\nSam,Rome\n")).rows).toBe(2);
    expect((await sheetOf(",value\n0,5\n1,7\n")).columns.map((c) => c.name)).toEqual(["Column 1", "value"]);
    expect((await sheetOf("Name,Age\n")).rows).toBe(0);
  });

  it("works out what each column holds and how it writes it", async () => {
    const s = await sheetOf([
      "Order id,Price,Share,Weight,Paid,Day,Code,Year,Mixed,Gap", "7,$1.50,12%,3 kg,yes,03/04/2026,00731,2024,$5,-", "9,\"$1,200\",8.5%,4 kg,No,25/12/2026,00012,2025,€5,4", "12,($3),1%,2 kg,YES,01/01/2026,00500,2026,$7,n/a",
    ].join("\n"));
    expect(kinds(s)).toEqual(["number", "number", "number", "number", "yesno", "date", "text", "number", "number", "number"]);
    expect(s.columns.map((c) => c.adds)).toEqual([false, true, true, true, false, false, false, false, false, true]);
    expect(s.columns[1].look).toEqual({ prefix: "$", suffix: "", decimals: 2, percent: false });
    expect(s.columns[2].look).toEqual({ prefix: "", suffix: "%", decimals: 1, percent: true });
    expect(s.columns[3].look.suffix).toBe(" kg");
    expect([s.key(2, 1), s.key(1, 2), s.key(1, 4), s.key(2, 6), s.key(0, 9)]).toEqual([-3, 8.5, 0, null, null]);
    // 25/12 can only be a day first, which settles 03/04 whatever the habit.
    expect(s.key(0, 5)).toBe(Date.UTC(2026, 3, 3));
  });

  it("applies no zone to a time, and says when a column carries one", async () => {
    const s = await sheetOf("When\n2026-03-01T23:30:00+05:30\n2026-03-02 08:00\n");
    expect(s.key(0, 0)).toBe(Date.UTC(2026, 2, 1, 23, 30));
    expect(s.columns[0].timed).toBe(true);
  });

  it("knows a column that only numbers the rows", async () => {
    const s = await sheetOf(`Ticket,Qty\n${Array.from({ length: 12 }, (_, i) => `${500 + i},${(i * 7) % 5}`).join("\n")}\n`);
    expect(s.columns.map((c) => c.adds)).toEqual([false, true]);
  });

  it("knows invoice numbers in a short list and in any order, and leaves amounts and counts under the same name", async () => {
    const adds = async (name: string, cells: readonly (number | string)[]): Promise<boolean> => (await sheetOf(`${name},Client\n${cells.map((c) => `${c},Acme`).join("\n")}\n`)).columns[0].adds;
    for (const cells of [[301, 302, 303], [306, 305, 304, 302, 301], [1042, 1007, 1019, 1033]]) expect(await adds("Invoice", cells)).toBe(false);
    expect(await adds("Purchase order", [5001, 5004, 5002])).toBe(false);
    // Money, the same number twice, a few tickets each, numbers far apart, and another name.
    for (const [name, cells] of [["Invoice", ["$301", "$302", "$303"]], ["Invoice", [301, 301, 302]], ["Ticket", [2, 3, 4, 1]], ["Invoice", [120, 950, 2300]], ["Total", [301, 302, 303]]] as const) expect(await adds(name, cells)).toBe(true);
  });

  it("opens the first 200,000 rows and 200 columns and says so", async () => {
    const s = await sheetOf(`a,b\n${"x,1\n".repeat(200_003)}`);
    expect([s.rows, s.whole]).toEqual([200_000, false]);
    expect(s.notes).toEqual(["Only the first 200,000 rows are open."]);
    const wide = await sheetOf(`${Array.from({ length: 230 }, (_, i) => `h${i}`).join(",")}\n${"1,".repeat(229)}1\n`);
    expect([wide.columns.length, wide.whole, wide.text(0, 199)]).toEqual([200, false, "1"]);
  });

  it("refuses what is no table, in a sentence", async () => {
    expect((await refusal(open(""))).message).toBe("This file is empty.");
    for (const [content, name] of [["%PDF-1.7", "a.csv"], ["a\0b", "a.csv"], ["<html><table></table>", "report.xls"]]) expect((await refusal(open(content, name))).code).toBe("not-a-table");
    expect((await refusal(open(new Uint8Array(61 * 1024 * 1024), "a.csv"))).code).toBe("too-big");
  });

  it("lets the window breathe, tells how far it is, and stops when asked", async () => {
    const big = bytesOf(`a,b,c\n${"some words,12.5,2026-01-01\n".repeat(60_000)}`), told: number[] = [];
    let turns = 0, on = true;
    const beat = (): void => { turns++; if (on) setTimeout(beat, 0); };
    beat();
    await openTable(big, "a.csv", { onProgress: (n) => told.push(n) });
    on = false;
    expect(turns).toBeGreaterThan(3);
    expect(told.at(-1)).toBe(1);
    expect([...told].sort((a, b) => a - b)).toEqual(told);
    const stop = new AbortController();
    const wait = openTable(big, "a.csv", { signal: stop.signal, onProgress: () => stop.abort() });
    expect((await refusal(wait)).code).toBe("stopped");
  });
});

describe("saving a CSV", () => {
  it("gives the same bytes back when nothing was typed, or what was there", async () => {
    const odd = bytesOf('\ufeff"a";b\r\n 1 ;"2"\r\n\r\nx;"y ""z"""');
    expect(await save(odd, [])).toEqual(odd);
    expect(await save(odd, [[0, 1, "2"], [1, 1, 'y "z"']])).toEqual(odd);
  });

  it("changes only the cell, and keeps its quotes, the line ends and the mark", async () => {
    expect(textOf(await save('\ufeffa;b;c\r\n"1";2;3\r\n4;5;6', [[0, 0, "9"], [1, 2, "x;y"]]))).toBe('\ufeffa;b;c\r\n"9";2;3\r\n4;5;"x;y"');
    expect(textOf(await save("a,b\nx,1\n", [[0, 1, "=SUM(1,2)"]]))).toBe('a,b\nx,"=SUM(1,2)"\n');
    expect(textOf(await save("a,b\nx,1\n", [[0, 1, "=1+1"]]))).toBe("a,b\nx,=1+1\n");
    expect(textOf(await save("a,b,c\nx\n", [[0, 2, "z"]]))).toBe("a,b,c\nx,,z\n");
    expect(textOf(await save("a\nx\ny\n", [[0, 0, ""]]))).toBe('a\n""\ny\n');
  });

  it("puts new rows after the last one, written as the file writes them", async () => {
    expect(textOf(await save("a,b\r\n1,2\r\n", [[1, 0, "3"], [1, 1, "4"], [2, 1, "5"]]))).toBe("a,b\r\n1,2\r\n3,4\r\n,5\r\n");
    expect(textOf(await save("a,b\n1,2", [[1, 0, "3"]]))).toBe("a,b\n1,2\n3,");
    expect(textOf(await save('"a","b"\n"x","1"\n', [[1, 0, "y"]]))).toBe('"a","b"\n"x","1"\n"y",""\n');
    expect(textOf(await save("a,b\n1,2\n\n\n", [[1, 0, "3"]]))).toBe("a,b\n1,2\n3,\n\n\n");
    expect(textOf(await save("a,b\n1,2\n", [[1, 0, " "], [2, 0, "3"]]))).toBe("a,b\n1,2\n3,\n");
  });

  it("opens again as it was: one list, whatever mark or character is typed into it", async () => {
    const again = async (content: string, change: Partial<SheetChanges>): Promise<string[][]> => {
      const saved = await (await open(content)).save([{ sheet: 0, cells: [], ...change }]), s = await (await openTable(saved, "a.csv")).sheet(0);
      return [s.columns.map((c) => c.name), ...Array.from({ length: s.rows }, (_, r) => s.columns.map((_c, c) => s.text(r, c)))];
    };
    expect(await again("Shopping\nmilk\nbread\n", { cells: [{ row: 0, col: 0, text: "tea; green" }, { row: 1, col: 0, text: "eggs | 12" }] })).toEqual([["Shopping"], ["tea; green"], ["eggs | 12"]]);
    expect(await again("Item,Cost\ntea; green,2\ncoffee; dark,3\n", { columns: [{ col: 0, name: "Item" }] })).toEqual([["Item"], ["tea; green"], ["coffee; dark"]]);
    // So does a list made here, whatever its cells hold.
    const made = await newTable({ columns: ["Page"], rows: [["News | Mini"], ["Help | Mini"]] });
    expect(await again(textOf(csvBytes(await made.sheet(0))), {})).toEqual([["Page"], ["News | Mini"], ["Help | Mini"]]);
    expect(await again("a,b\n1,2\n", { cells: [{ row: 0, col: 1, text: "x\0y" }] })).toEqual([["a", "b"], ["1", "xy"]]);
    // Where the file says which mark is its own, the cell is written as it was typed.
    expect(textOf(await (await open("a,b\n1,2\n")).save([{ sheet: 0, cells: [{ row: 0, col: 1, text: "x; y" }] }]))).toBe("a,b\n1,x; y\n");
  });

  it("writes in the file's own encoding, and says so when that cannot hold a character", async () => {
    const western = Uint8Array.from([..."Name\nZo\u00eb\nSam\n"].map((c) => c.charCodeAt(0)));
    expect([...await save(western, [[1, 0, "é€"]])]).toEqual([...western.slice(0, 9), 0xe9, 0x80, 0x0a]);
    const e = await refusal(save(western, [[1, 0, "₹5"]]));
    expect(e.code).toBe("cannot-save");
    expect(e.message).toContain("₹");
    const wide = Uint8Array.from([..."\ufeffa\nb\n"].flatMap((c) => [c.charCodeAt(0) & 255, c.charCodeAt(0) >> 8]));
    expect([...await save(wide, [[0, 0, "₹"]])]).toEqual([...wide.slice(0, 6), 0xb9, 0x20, 0x0a, 0]);
  });
});

describe("what was typed, laid over the sheet", () => {
  it("reads as the file will read once saved", async () => {
    const f = await open("Item,Qty,Day\nTea,1,2026-01-02\nCake,2,2026-01-03\n"), s = await f.sheet(0), typed: Typed = [[0, 1, "$4.50"], [2, 0, "Juice"], [2, 1, "7"], [2, 2, "4 Jan 2026"]];
    const over = withCells(s, new Map(typed.map(([r, c, t]) => [`${r}:${c}`, t]))), back = await sheetOf(await f.save(changes(typed)));
    expect(over.rows).toBe(3);
    expect(grid(over)).toEqual(grid(back));
    expect(over.columns).toEqual(back.columns);
    expect([over.key(0, 1), over.key(1, 1), over.key(2, 1), over.key(2, 2)]).toEqual([4.5, 2, 7, Date.UTC(2026, 0, 4)]);
    expect(s.text(0, 1)).toBe("1");
  });

  it("follows a column that stops being numbers, and one that starts", async () => {
    const s = await sheetOf("a,b\n1,x\n2,y\n");
    const over = withCells(s, new Map([["0:0", "one"], ["0:1", "5"], ["1:1", "6"]]));
    expect(kinds(over)).toEqual(["text", "number"]);
    expect([over.key(1, 0), over.key(1, 1)]).toEqual([null, 6]);
    expect(kinds(withCells(over, new Map([["0:0", "1"]])))).toEqual(["number", "number"]);
  });

  it("holds a row that is still empty, and costs little however long the sheet is", async () => {
    const s = await sheetOf(`a,b\n${"x,1\n".repeat(100_000)}`);
    expect(withCells(s, new Map([["100000:0", ""]])).rows).toBe(100_001);
    const start = performance.now();
    for (let i = 0; i < 100; i++) withCells(s, new Map([[`${i}:1`, String(i)]]));
    expect(performance.now() - start).toBeLessThan(1000);
  });
});
