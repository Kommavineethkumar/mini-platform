// A reading table as text (src/readtable/model.ts): what is written, read back and taken out again, and what is refused.
import { describe, expect, it } from "vitest";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";
import { sourceKey } from "@mini/sdk/source";
import { parseTableStart } from "@mini/sdk/readingTable";
import { authorsAndYear } from "@mini/sdk/cite";
import { takeOut, type Reading } from "../src/beside/model";
import { citesOf } from "../src/sources/parse";
import { TABLES_KEY, rowsNow, tableFor, tablesOf, withTable } from "../src/readtable/index";
import { addColumn, addRows, answerFrom, columnsOf, countCells, fillCell, nameRow, newTableText, partsOf, readingTableIn, rowSource, sheetRows, sourceCell } from "../src/readtable/model";

const PDF: Reading = { key: "document:papers/attention.pdf", title: "Attention", path: "papers/attention.pdf", page: 2 };
const PAGE: Reading = { key: "page:example.org/rings(1)", title: "Rings | buffers", url: "https://example.org/rings(1)" };
const pdfCell = sourceCell({ kind: "document", path: "papers/attention.pdf", title: "attention" }, { title: "Attention is all you need", authors: ["Vaswani, Ashish", "Noam Shazeer", "Niki Parmar"], year: "2017" }, false);
const pageCell = sourceCell({ kind: "page", url: PAGE.url ?? "", title: "Rings | buffers [new]" }, undefined, false);
const text = newTableText("Papers compared", ["Method", "Limits"], [pdfCell, pageCell]);
const fill = (now: string, o: Partial<Parameters<typeof fillCell>[1]> = {}) => fillCell(now, { key: PDF.key, column: "Method", answer: "Attention only", words: "We propose a new simple\nnetwork [12] architecture", reading: PDF, shared: false, ...o });

describe("a new table", () => {
  it("names each row by title, authors and year, and reads each place back", () => {
    expect(text).toBe(`Papers compared

| Source | Method | Limits |
| --- | --- | --- |
| Attention is all you need · Vaswani et al., 2017 · papers/attention.pdf |  |  |
| [Rings \\| buffers (new)](https://example.org/rings%281%29) |  |  |
`);
    const t = readingTableIn(text);
    expect(t?.columns).toEqual(["Method", "Limits"]);
    expect(t?.rows.map((r) => r.key)).toEqual([PDF.key, PAGE.key]);
    expect(t?.rows[0]?.source).toMatchObject({ title: "Attention is all you need", by: "Vaswani et al., 2017" });
    expect(t && countCells(t)).toEqual({ filled: 0, all: 4 });
  });
  it("leaves a table of the person's own alone, also one with a column called Source, and one in code", () => {
    expect(readingTableIn("Costs\n\n| Source | Cost |\n| --- | --- |\n| Roof | 20 |\n")).toBeNull();
    expect(readingTableIn("```\n| Source | Cost |\n| --- | --- |\n| a/b.pdf | 20 |\n```\n")).toBeNull();
  });
  it("says a PDF's path nowhere in a note other people read", () => {
    const cell = sourceCell({ kind: "document", path: "private/plans/a.pdf", title: "Plans" }, undefined, true);
    expect(cell).toBe("Plans · PDF");
    expect(rowSource(cell)).toMatchObject({ title: "Plans", place: null, pdf: true });
    const t = newTableText("T", ["Method"], [cell]), key = "document:private/plans/a.pdf";
    const out = fill(t, { key, named: cell, reading: { key, title: "Plans", path: "private/plans/a.pdf", page: 4 }, shared: true });
    expect(out?.text).toContain("Attention only [1]");
    expect(out?.text).toContain("Plans, page 4");
    expect(out?.text).not.toContain("private");
    // Without what this device remembers of the row, it cannot be told whose it is.
    expect(() => fill(t, { key, shared: true })).toThrow("no row");
  });
  it("takes columns once each, without the first one's name, and starts with only pages and PDFs", () => {
    expect(columnsOf([" Method ", "method", "source", "", "Limits"])).toEqual(["Method", "Limits"]);
    expect(parseTableStart({ sources: [{ kind: "page", url: "javascript:1" }, { kind: "note", id: "n" }] })).toBeNull();
    expect(parseTableStart({ sources: [{ kind: "document", path: "../x.pdf" }, { kind: "document", path: "a.pdf", page: 3, quote: "q" }, { kind: "document", path: "a.pdf" }], pick: true })).toEqual({ pick: true, sources: [{ kind: "document", path: "a.pdf" }] });
    expect(authorsAndYear({ authors: ["Andrew Ng", "Lee, Kai"], year: "2020" })).toBe("Ng and Lee, 2020");
    expect(authorsAndYear({})).toBe("");
  });
});

describe("an answer", () => {
  it("goes in its cell with a number, over the page's own words and their source, and comes out again", () => {
    const out = fill(text);
    expect(out?.text).toContain("| Attention only [1] |  |");
    const p = readingTableIn(out?.text ?? "")?.passages.get(1);
    expect(p?.text).toContain("network [12] architecture");
    expect(p?.place).toMatchObject({ kind: "document", path: "papers/attention.pdf", page: 2 });
    // The quote other parts of Notes read is the page's words alone.
    expect(citesOf(out?.text ?? "")[0]?.quotes[0]?.text.startsWith("We propose")).toBe(true);
    expect(out && takeOut(out.text, out.landed)).toBe(text);
  });
  it("joins what the cell has, points to words that are there already, and adds the same nowhere twice", () => {
    const one = fill(text)?.text ?? "", two = fill(one, { words: "It is faster to train", answer: "Faster | cheaper" })?.text ?? "";
    expect(two).toContain("Attention only [1]; Faster \\| cheaper [2]");
    expect(readingTableIn(two)?.passages.size).toBe(2);
    const three = fill(two, { column: "Limits" })?.text ?? "";
    expect(readingTableIn(three)?.passages.size).toBe(2);
    expect(readingTableIn(three)?.rows[0]?.cells[1]).toBe("Attention only [1]");
    expect(fill(two)).toBeNull();
    const page = fill(three, { key: PAGE.key, reading: PAGE, words: "Rings wrap", answer: "" })?.text ?? "";
    expect(readingTableIn(page)?.passages.get(3)?.place).toMatchObject({ kind: "page" });
    expect(readingTableIn(page)?.rows[1]?.cells[0]).toBe("Rings wrap [3]");
  });
  it("keeps the person's own words and spacing, and stands before a source list that closes the note", () => {
    const own = text.replace("|  |  |\n| [Rings", "| old |  |\n| [Rings").replace("Papers compared\n", "Papers compared\n\nMy thoughts").concat("\n## Sources\n\n1. [Rings](https://example.org/rings) · example.org\n");
    const out = fill(own)?.text ?? "";
    expect(out).toContain("old; Attention only [1]");
    expect(out.indexOf("## Passages")).toBeLessThan(out.indexOf("## Sources"));
    expect(out).toContain("My thoughts");
  });
  it("refuses a column or a row that is gone, and no words", () => {
    expect(() => fill(text, { column: "Price" })).toThrow("not in this table");
    expect(() => fill(text, { key: "document:other.pdf" })).toThrow("no row");
    expect(() => fill("Only words")).toThrow("not in this note");
    expect(() => fill(text, { words: " ", answer: "x" })).toThrow("Select some words");
  });
  it("does not take a paper's own numbers for passages", () => {
    expect(answerFrom("As shown [3, 4], it\nworks [12].")).toBe("As shown, it works.");
    expect(partsOf("As in [9]; fast [1]", (n) => n === 1)).toEqual([{ text: "As in [9]; fast", passage: 1 }]);
  });
});

describe("rows, columns and the list on this device", () => {
  it("adds rows once and a column with empty cells", () => {
    const more = addRows(text, [{ key: PDF.key, cell: pdfCell }, { key: "document:b.pdf", cell: "B · b.pdf" }]) ?? "";
    expect(readingTableIn(more)?.rows).toHaveLength(3);
    expect(addRows(more, [{ key: "document:b.pdf", cell: "B · b.pdf" }])).toBeNull();
    expect(readingTableIn(addColumn(text, "Price") ?? "")?.rows[0]?.cells).toEqual(["", "", ""]);
    expect(addColumn(text, "method")).toBeNull();
  });
  it("names a row that has only its file's name, and leaves a name the person wrote", () => {
    const d = { title: "Bee | flight", authors: ["Ada Byron"], year: "1843" }, key = "document:x/b.pdf", bare = newTableText("T", ["Method"], [sourceCell({ kind: "document", path: "x/b.pdf" }, undefined, false)]);
    expect(bare).toContain("| b · x/b.pdf |");
    expect(nameRow(bare, key, d)).toContain("| Bee \\| flight · Byron, 1843 · x/b.pdf |  |");
    expect(nameRow(bare.replace("| b ·", "| Mine ·"), key, d)).toContain("| Mine · x/b.pdf |");
    expect(nameRow(bare, "document:other.pdf", d)).toBe(bare);
  });
  it("offers the table used last, and follows the note", () => {
    const t = readingTableIn(text);
    if (!t) throw new Error("no table");
    const rows = rowsNow(t, [{ key: "document:gone.pdf" }]);
    expect(rows.map((r) => r.key)).toEqual([PDF.key, PAGE.key]);
    const all = withTable([{ noteId: "a", title: "A", at: 1, rows }], { noteId: "b", title: "B", at: 5, rows: [{ key: PDF.key }] });
    expect(tableFor(all, PDF.key)?.noteId).toBe("b");
    expect(tableFor(all, sourceKey({ kind: "page", url: PAGE.url ?? "" }))?.noteId).toBe("a");
    expect(tablesOf([{ noteId: "" }, null, { noteId: "x", rows: "no" }])).toEqual([]);
  });
  it("gives a spreadsheet the answers as words", () => {
    const t = readingTableIn(fill(text)?.text ?? "");
    expect(t && sheetRows(t)[1]).toEqual(["Attention is all you need", "Vaswani et al., 2017", "Attention only", "", "papers/attention.pdf"]);
  });
});

describe("who hears which table has a row", () => {
  const as = (h: ReturnType<typeof fakeCtx>, appId: string, more: object = {}) => ({ ...h.ctx, actor: { kind: "app", appId }, ...more }) as typeof h.ctx;
  const start = async (settings: Record<string, unknown>) => {
    const h = fakeCtx(settings), { id } = await worker["notes.create.v1"]({ text }, h.ctx);
    h.store.set(TABLES_KEY, [{ noteId: id, title: "Old name", at: 1, rows: [{ key: PDF.key }, { key: PAGE.key }, { key: "document:gone.pdf" }] }, { noteId: "t1", title: "Ours", at: 0, room: true, team: "Design", rows: [{ key: "page:team.org" }] }]);
    return { h, id };
  };
  it("nobody while the switch is off", async () => {
    const { h } = await start({});
    expect(await worker["notes.beside.find.v1"]({ key: PDF.key }, as(h, "dev.mini.reader"))).toEqual({ keys: [] });
  });
  it("the Reader of PDFs and the Browser of pages, by the note as it is now; never an agent's run", async () => {
    const { h, id } = await start({ labsReadingTable: true }), find = (key: string | undefined, app: string, more = {}) => worker["notes.beside.find.v1"](key ? { key } : {}, as(h, app, more));
    expect(await find(PDF.key, "dev.mini.reader")).toEqual({ keys: [], tables: [PDF.key, "document:gone.pdf"], table: { id, title: "Papers compared" } });
    expect(await find(PDF.key, "dev.mini.browser")).toEqual({ keys: [], tables: [PAGE.key, "page:team.org"] });
    expect((await find("page:team.org", "dev.mini.browser")).table).toEqual({ id: "t1", title: "Ours", team: "Design" });
    // Its row was taken out of the note.
    expect((await find("document:gone.pdf", "dev.mini.reader")).table).toBeUndefined();
    expect(await find(PDF.key, "dev.mini.reader", { task: "run1" })).toEqual({ keys: [] });
    expect(await find(PDF.key, "dev.mini.agent")).toEqual({ keys: [] });
    await worker["notes.delete.v1"]({ id }, h.ctx);
    expect((await find(PDF.key, "dev.mini.reader")).table).toBeUndefined();
  });
});
