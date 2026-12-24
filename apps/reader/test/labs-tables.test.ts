// Copy a table as cells (Labs): which words on a page are a table and which only look like one, and how cells leave.
import { describe, expect, it } from "vitest";
import { readTables } from "../src/labs/tableReader";
import { safeCell, tableLike, tablesOnPage, toCsv, toHtml, toText, turnBox, valueLike, type Piece } from "../src/labs/tables";
import { csvName, tableSize } from "../src/labs/TableDialog";
import { docOf, laid, must } from "./labs-kit";
import { openFixture } from "./pdf-node";

const PAGE = { width: 600, height: 800 };
const find = (...p: Piece[][]) => tablesOnPage(p.flat(), PAGE);
const PRICES = [["Item", "Qty", "Price"], ["Alpha module", "16", "$1,315.00"], ["Beta", "2", "$49.50"], ["Gamma part", "140", "$0.07"]];
const XS = [60, 300, 420];
const LINE = "the supplier shall deliver the services under this agreement on time";
const lines = (x: number, n: number, top = 100, text = LINE) => laid({ rows: Array.from({ length: n }, () => [text]), xs: [x], top, step: 12 });

describe("tables found by where the words stand", () => {
  it("reads rows and columns, right-aligned numbers and all, and what the first row is", () => {
    const [t, ...more] = find(laid({ rows: PRICES, xs: XS, right: [1, 2] }));
    expect(more).toEqual([]);
    expect(t).toMatchObject({ rows: PRICES, header: true, unsure: false });
    expect(must(t).box.x).toBeCloseTo(60 / 600);
    expect(must(t).box.y).toBeCloseTo(90 / 800);
    expect(find(laid({ rows: PRICES.slice(1), xs: XS, right: [1, 2] }))[0]).toMatchObject({ rows: PRICES.slice(1), header: false });
  });

  it("keeps the text round it out, and two tables apart", () => {
    const second = [["Limit", "Value"], ["Storage", "40 GB"], ["Users", "25"], ["Seats", "12"]];
    const found = find(lines(60, 3, 50), laid({ rows: PRICES, xs: XS, right: [1, 2], top: 110 }), lines(60, 1, 178, "Second table of limits"), laid({ rows: second, xs: [200, 330], top: 196 }), lines(60, 3, 270));
    expect(found.map((t) => t.rows)).toEqual([PRICES, second]);
  });

  it("puts a wrapped cell back together, wherever in its row the short cells stand", () => {
    const xs = [60, 140, 400], text = ["answers within an hour on", "every day of the week and", "sends a person when needed"];
    for (const at of [0, 2]) {
      const rows = ["Gold", "Silver", "Basic"].flatMap((name, i) => laid({ rows: text.map((t, k) => (k === at ? [name, t, `$${i + 1},200`] : ["", t, ""])), xs, top: 130 + i * 50, step: 12 }));
      expect(find(laid({ rows: [["Plan", "What it covers", "Fee"]], xs, top: 105 }), rows)[0]?.rows).toEqual([["Plan", "What it covers", "Fee"], ...["Gold", "Silver", "Basic"].map((n, i) => [n, text.join(" "), `$${i + 1},200`])]);
    }
  });

  it("keeps empty cells and named groups in place, and joins a currency sign to its number", () => {
    const rows = [["", "", "2024", "", "2023"], ["Revenue", "$", "1,204,500", "$", "998,120"], ["Cost", "", "(402,113)", "", "(377,001)"], ["Operating", "", "", "", ""], ["Research", "", "201,000", "", "-"], ["Net income", "$", "502,267", "$", "352,709"]];
    expect(find(laid({ rows, xs: [60, 260, 340, 380, 460], right: [2, 4] }))[0]).toMatchObject({
      rows: [["", "2024", "2023"], ["Revenue", "$1,204,500", "$998,120"], ["Cost", "(402,113)", "(377,001)"], ["Operating", "", ""], ["Research", "201,000", "-"], ["Net income", "$502,267", "$352,709"]], header: true });
  });

  it("never runs a note mark into its number", () => {
    const rows = [["Rent", "1,234"], ["Heat", "99"], ["Water", "12,000"]];
    const mark: Piece = { x0: 300.5, x1: 303, y: 96, h: 6, text: "1" };
    expect(find(laid({ rows, xs: [60, 300], right: [1] }), [mark])[0]?.rows[0]).toEqual(["Rent", "1,234 1"]);
  });

  it("says when the columns are a guess: names over several columns, close columns, words only", () => {
    const wide = laid({ rows: [["Region", "In the year 2024 so far"]], xs: [60, 200], top: 84 });
    const under = [["North", "46", "9,676"], ["South", "27", "5,716"], ["East", "10", "6,678"]];
    expect(find(wide, laid({ rows: under, xs: [60, 200, 290] }))[0]).toMatchObject({ unsure: true, header: true, rows: [["Region", "In the year 2024 so far", ""], ...under] });
    expect(find(laid({ rows: PRICES.map((r) => [r[1] as string, r[2] as string, "yes"]), xs: [60, 90, 144] }))[0]?.unsure).toBe(true);
    const people = [["Lead", "Ana Ruiz", "Core"], ["Dev", "Bo Lind", "Apps"], ["Dev", "Chen Wu", "Apps"], ["Ops", "Dee Fox", "Infra"], ["PM", "Eli Roth", "Core"]];
    expect(find(laid({ rows: people, xs: [60, 200, 350] }))[0]).toMatchObject({ unsure: true, header: false });
    expect(find(laid({ rows: [["Role", "Name", "Team"], ...people], xs: [60, 200, 350], bold: true }))[0]).toMatchObject({ unsure: false, header: true });
  });

  it("finds a table in one column of a page set in two, and leaves the text beside it alone", () => {
    const right = lines(320, 30, 100, "and pays the fees within thirty days of the invoice"), left = lines(40, 12, 100, "and pays the fees within thirty days of the invoice");
    const rows = [["Model", "Score", "Size"], ["Base", "71.2", "120"], ["Large", "78.9", "770"], ["Huge", "80.1", "3,000"]];
    const found = find(left, right, laid({ rows, xs: [40, 130, 210], top: 260, bold: true }), lines(40, 5, 340, "and pays the fees within thirty days of the invoice"));
    expect(found.map((t) => t.rows)).toEqual([rows]);
  });

  it("reads a table set from the right with its first column first", () => {
    const rows = [["כמות", "מחיר", "שם"], ["3", "12", "תפוח"], ["10", "8", "בננה"], ["7", "5", "לימון"]];
    expect(find(laid({ rows, xs: [60, 200, 350] }).map((p) => (/\d/.test(p.text) ? p : { ...p, rtl: true })))[0]?.rows).toEqual(rows.map((r) => [...r].reverse()));
  });

  it("refuses what only looks like a table", () => {
    const words = "supplier fees term notice liability law scope payment support security".split(" ");
    const no: Record<string, Piece[]> = {
      "text in two columns": [...lines(40, 20), ...lines(400, 20)].map((p) => ({ ...p, x1: p.x0 + 240 })),
      "a contents page": laid({ rows: words.map((w, i) => [w, String(3 + i * 4)]), xs: [60, 500], right: [1] }),
      "a numbered contents page": laid({ rows: words.map((w, i) => [`${i + 1}.`, w, String(3 + i * 4)]), xs: [40, 60, 500], right: [2] }),
      "dot leaders": laid({ rows: words.map((w) => [`${w} ${".".repeat(30)}`, "x4"]), xs: [60, 500] }),
      "numbered clauses": laid({ rows: words.map((w, i) => [`${i + 1}.${i}`, `(${"abcdefghij"[i]})`, `${w} means what it says in 2024`]), xs: [40, 70, 110] }),
      "a list of short points": laid({ rows: words.map((w) => ["•", w]), xs: [60, 80] }),
      "a form": laid({ rows: [["Name:", "Ana Ruiz"], ["Born:", "4 May 1990"], ["Phone:", "555 0100"], ["City:", "Lima"]], xs: [60, 200] }),
      "addresses side by side": laid({ rows: [["Acme Ltd", "Beta LLC"], ["12 High Street", "5 Low Road"], ["London", "Paris"], ["England", "France"]], xs: [60, 350] }),
      "an address and an invoice's details": laid({ rows: [["Acme Ltd", "Invoice 1042"], ["12 High Street", "4 May 2024"], ["London", "Due 3 June 2024"], ["VAT 123456", "PO 77"]], xs: [60, 350] }),
      "numbered equations": laid({ rows: ["1", "2", "3", "4"].map((n) => ["x = a + b", `(${n})`]), xs: [200, 500] }),
      "an index": laid({ rows: words.map((w, i) => [`${w}, ${i + 9}`, `${w} fee, ${i + 40}`, `${w} law, ${i + 80}`]), xs: [60, 240, 420] }),
      "two rows": laid({ rows: PRICES.slice(0, 2), xs: XS }),
      "a chart's scales": [...laid({ rows: ["100", "80", "60", "40"].map((n) => [n]), xs: [60], step: 40 }), ...laid({ rows: [["2015", "2016", "2017", "2018"]], xs: [90, 140, 190, 240], top: 235 })],
      "nothing": [],
    };
    for (const [what, pieces] of Object.entries(no)) expect(tablesOnPage(pieces, PAGE), what).toEqual([]);
    expect(tablesOnPage(laid({ rows: PRICES, xs: XS }), { width: 0, height: 0 })).toEqual([]);
    expect(tablesOnPage([{ x0: Number.NaN, x1: 1, y: 1, h: 1, text: "a" }], PAGE)).toEqual([]);
  });

  it("stays quick on a page crowded with words", () => {
    const rows = Array.from({ length: 400 }, (_, i) => Array.from({ length: 12 }, (_c, k) => (k % 3 === i % 5 ? "word here" : String(i * k))));
    const t = performance.now();
    tablesOnPage(laid({ rows, xs: rows[0]?.map((_, k) => 20 + k * 48) ?? [], step: 11 }), { width: 600, height: 4600 });
    expect(performance.now() - t).toBeLessThan(4000);
  });

  it("never joins two columns because of the names over them, and leaves out no name", () => {
    const xs = [40, 135, 230, 325, 420], names: Piece[] = [{ x0: 40, x1: 200, y: 84, h: 10, text: "Results" }, { x0: 262, x1: 300, y: 84, h: 10, text: "restated" }];
    const rows = Array.from({ length: 5 }, (_, i) => xs.map((_x, k) => String(100 + i * 5 + k)));
    expect(find(names, laid({ rows, xs }))[0]).toMatchObject({ unsure: true, rows: [["Results", "", "restated", "", ""], ...rows] });
  });

  it("says the columns are a guess when a long cell near the top may have joined two of them", () => {
    const xs = [60, 160, 260, 360], rows = Array.from({ length: 6 }, (_, i) => xs.map((_x, k) => String(100 + i * 4 + k)));
    const over: Piece = { x0: 60, x1: 230, y: 116, h: 10, text: "All of the north and south" }, end: Piece = { x0: 360, x1: 380, y: 116, h: 10, text: "77" };
    const [t] = find(laid({ rows: rows.slice(0, 1), xs }), [over, end], laid({ rows: rows.slice(1), xs, top: 132 }));
    expect(must(t).rows.flat().join(" ")).toContain("All of the north and south");
    expect(must(t).unsure).toBe(true);
    expect(find(laid({ rows, xs }))[0]?.unsure).toBe(false);
  });

  it("gives up on a page of tens of thousands of words rather than stop the window", () => {
    const crowd = (n: number, cols: number): Piece[] => Array.from({ length: n }, (_, i) => ({ x0: (i % cols) * 24, x1: (i % cols) * 24 + 8 + (i % 7), y: Math.floor(i / cols) * 5, h: 4, text: i % 9 ? "7" : "word" }));
    const t = performance.now();
    tablesOnPage(crowd(30_000, 25), { width: 600, height: 6000 });
    expect(tablesOnPage(crowd(200_000, 200_000), PAGE)).toEqual([]);
    expect(performance.now() - t).toBeLessThan(6000);
    const long = `a ${"1 ".repeat(20_000)}x`, now = performance.now();
    find(laid({ rows: Array.from({ length: 6 }, (_, i) => [String(i * 7), "5%", long]), xs: [20, 60, 100] }));
    expect(performance.now() - now).toBeLessThan(1500);
  });

  it("knows a value when it sees one", () => {
    for (const v of ["1,204.50", "$12", "(402)", "12.5%", "3 May 2024", "-", "n/a", "Yes"]) expect(valueLike(v), v).toBe(true);
    for (const v of ["Total", "Section 4 of the agreement", "", "Annex B2 as amended"]) expect(valueLike(v), v).toBe(false);
  });
});

describe("a table on its page", () => {
  it("is read once from a real PDF, in the page's own turn", async () => {
    const doc = await openFixture("structured-fixture.pdf");
    const [t] = await readTables(doc, 1);
    expect(t).toMatchObject({ id: "1:1", page: 1, nth: 1, header: true, unsure: false, rows: [["Feature", "Status", "Notes"], ["Code", "Ready", "Monospace"], ["Tables", "Ready", "Aligned cells"], ["Lists", "Ready", "Wrapped item"]] });
    expect(await readTables(doc, 1)).toBe(await readTables(doc, 1));
    await doc.destroy();
  });
  it("asks again for a page that could not be read, and not for one that could", async () => {
    const { doc, reads } = docOf(laid({ rows: PRICES, xs: XS, right: [1, 2] }));
    await readTables(doc, 1); await readTables(doc, 1);
    expect(reads).toEqual([1]);
    let calls = 0;
    const bad = { numPages: 1, getPage: async () => { calls++; throw new Error("no"); } } as never;
    await expect(readTables(bad, 1)).rejects.toThrow("no");
    const after = calls;
    await expect(readTables(bad, 1)).rejects.toThrow("no");
    expect(calls).toBeGreaterThan(after);
  });
  it("turns with the page", () => {
    const box = { x: 0.1, y: 0.2, w: 0.3, h: 0.4 };
    const near = (got: typeof box, want: typeof box) => { for (const k of ["x", "y", "w", "h"] as const) expect(got[k]).toBeCloseTo(want[k]); };
    near(turnBox(box, 0), box);
    near(turnBox(box, 90), { x: 0.4, y: 0.1, w: 0.4, h: 0.3 });
    near(turnBox(turnBox(box, 90), 270), box);
    near(turnBox(turnBox(box, 180), 180), box);
  });
  it("is matched to the reading view's by its words, or not at all", () => {
    const a = { rows: PRICES }, b = { rows: [["Limit", "Value"], ["Users", "25"]] };
    expect(tableLike(PRICES.slice(1), [b, a])).toBe(a);
    expect(tableLike([["Something", "else"]], [a, b])).toBeNull();
  });
});

describe("cells taken elsewhere", () => {
  it("keeps numbers as written and stops formulas", () => {
    for (const v of ["-12.50", "+3%", "(402,113)", "1,234.00", "-$5", "00123", "-", "- 7", "1e-5"]) expect(safeCell(v), v).toBe(v);
    for (const v of ["=1+1", "@SUM(A1)", "+1+cmd|' /C calc'!A0", "-2+3+cmd|'x'!A0", "+cmd", "＝1"]) expect(safeCell(v), v).toBe(`'${v}`);
    expect(safeCell(" a\tb\nc ")).toBe("a b c");
  });
  it("writes tab-separated text, CSV and an HTML table", () => {
    const rows = [["Name", "Say"], ["A, B", 'x "y" <b>'], ["=A1", ""]];
    expect(toText(rows)).toBe("Name\tSay\nA, B\tx \"y\" <b>\n'=A1\t");
    expect(toCsv(rows)).toBe("\uFEFFName,Say\r\n\"A, B\",\"x \"\"y\"\" <b>\"\r\n'=A1,\r\n");
    expect(toHtml(rows, true)).toBe("<table><thead><tr><th>Name</th><th>Say</th></tr></thead><tbody><tr><td>A, B</td><td>x &quot;y&quot; &lt;b&gt;</td></tr><tr><td>'=A1</td><td></td></tr></tbody></table>");
    expect(toHtml(rows, false)).toContain("<tbody><tr><td>Name</td>");
  });
  it("names the file for the PDF and the place in it", () => {
    expect(csvName("Deal: v2.pdf", { page: 3, nth: 1 })).toBe("Deal v2, page 3, table 1.csv");
    expect(csvName("x".repeat(400), { page: 3, nth: 1 }).length).toBeLessThan(200);
    expect(tableSize([["a"]])).toBe("1 row, 1 column");
  });
});
