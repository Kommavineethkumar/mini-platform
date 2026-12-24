// Work with a table on the page (Labs): where a column stands and which cell a point is in, on a turned page too; the name a file
// gets; and what is remembered of the tables that were saved.
import { describe, expect, it } from "vitest";
import { turnBox } from "../src/labs/tables";
import { numberColumns } from "../src/tablemath/columns";
import { fileName, nextName } from "../src/tablemath/names";
import { placeColumn, rowAt, runs, sheetStyle, straighten, within } from "../src/tablemath/place";
import { keepMade, madeKey, madeOf, MAX_MADE, readMade, signature } from "../src/tablemath/store";
import { tablesOnPage } from "../src/labs/tables";
import { laid, must } from "./labs-kit";

const ROWS = [["Item", "Amount"], ["Rent", "1,200.00"], ["Heat", "64.50"], ["Water", "10.00"], ["Total", "1,274.50"]];
const table = (rows = ROWS) => must(tablesOnPage(laid({ rows, xs: [60, 300], right: [1], top: 200, step: 20 }), { width: 600, height: 800 })[0]);
const place = (rows = ROWS) => { const t = table(rows), c = must(numberColumns({ ...t, page: 1, nth: 1 })[0]); return { c, p: must(placeColumn(c, t.spots)) }; };

describe("where a column stands", () => {
  it("keeps the place of every cell, wrapped rows and signs in columns of their own included", () => {
    const t = table();
    expect(t.spots.map((r) => r.length)).toEqual(t.rows.map((r) => r.length));
    expect(t.spots[1]?.[1]).toMatchObject({ x: expect.closeTo(260 / 600), y: expect.closeTo(210 / 800), w: expect.closeTo(40 / 600), h: expect.closeTo(13 / 800) });
    const signs = tablesOnPage(laid({ rows: [["Year", "", "2024"], ["Revenue", "$", "1,204"], ["Cost", "", "(402)"], ["Rent", "", "(20)"], ["Net", "$", "782"]], xs: [60, 260, 340], right: [2] }), { width: 600, height: 800 })[0];
    expect(must(signs).rows[1]).toEqual(["Revenue", "$1,204"]);
    expect(must(signs).spots[1]?.[1]).toMatchObject({ x: expect.closeTo(260 / 600), w: expect.closeTo(80 / 600) });
  });
  it("finds the cell a point is in, and the nearest one past the ends", () => {
    const { p, c } = place(), mid = (p.x0 + p.x1) / 2;
    expect([c.first, c.last]).toEqual([1, 4]);
    expect(p.bands.map((b) => b.row)).toEqual([1, 2, 3, 4]);
    for (const [y, row] of [[200, 1], [218, 1], [233, 2], [258, 3], [276, 4], [700, 4]] as const) expect(rowAt(p, y / 800), String(y)).toBe(row);
    expect(within(p, mid, 230 / 800, 0)).toBe(true);
    expect(within(p, mid, 195 / 800, 0)).toBe(false);
    expect(within(p, p.x0 - 0.02, 230 / 800, 0.01)).toBe(false);
    expect(within(p, p.x0 - 0.005, 230 / 800, 0.01)).toBe(true);
    expect(p.under).toBeCloseTo(283 / 800);
  });
  it("shades cells next to each other as one, and parts them at a gap", () => {
    const { p } = place();
    expect(runs(p, new Set([1, 2, 3]))).toHaveLength(1);
    expect(runs(p, new Set([1, 3, 4]))).toHaveLength(2);
    expect(runs(p, new Set())).toEqual([]);
  });
  it("turns with the page and back", () => {
    for (const turn of [0, 90, 180, 270, 360, -90]) {
      const spot = turnBox({ x: 0.2, y: 0.3, w: 0, h: 0 }, turn), back = straighten(spot.x, spot.y, turn);
      expect(back.x, String(turn)).toBeCloseTo(0.2);
      expect(back.y, String(turn)).toBeCloseTo(0.3);
    }
    expect(sheetStyle(800, 600, 90)).toEqual({ width: "600px", height: "800px", transform: "rotate(90deg) translateY(-100%)" });
    expect(sheetStyle(600, 800, 0)).toEqual({ width: "600px", height: "800px" });
  });
});

describe("the file's name", () => {
  it("is the PDF's title and the page, with a number where that is taken", () => {
    expect(fileName("Deal", "3", [])).toBe("Deal, p 3.csv");
    expect(fileName("Deal.pdf", "iv", ["Deal, p iv.csv"])).toBe("Deal, p iv (2).csv");
    expect(fileName("Deal", "3", ["DEAL, P 3.CSV", "Deal, p 3 (2).csv", "other.csv"])).toBe("Deal, p 3 (3).csv");
    expect(fileName("Cafe\u0301", "1", ["Café, p 1.csv"])).toBe("Café, p 1 (2).csv".normalize("NFD"));
    expect(nextName("Deal, p 3.csv", [])).toBe("Deal, p 3 (2).csv");
    expect(nextName("Deal, p 3 (2).csv", ["Deal, p 3 (3).csv"])).toBe("Deal, p 3 (4).csv");
  });
  it("cannot leave the folder, hide, or hold what a disk refuses", () => {
    for (const t of ["../../etc/passwd", "a/b\\c", "..", ".env", "CON", "a:b*c?\"<>|", "x\u0000y\u202e", " .. ", "", "=1+1", "名".repeat(300), "a".repeat(400)]) {
      const n = fileName(t, "1", []);
      expect(n, t).toMatch(/^[^/\\:*?"<>|\p{Cc}]+, p 1\.csv$/u);
      expect(n.startsWith("."), t).toBe(false);
      expect(new TextEncoder().encode(n).length).toBeLessThan(256);
    }
    expect(fileName("Deal", "../9", [])).not.toMatch(/[/\\]/);
  });
});

describe("what is remembered", () => {
  const DOC = "ab".repeat(16), line = { page: 3, nth: 1, sig: signature(ROWS), path: "Tables from PDFs/Deal, p 3.csv", at: 5 };
  const store = (first?: unknown) => { const m = new Map<string, unknown>(first === undefined ? [] : [[madeKey("w1"), first]]); return { m, kv: { get: async (k: string) => m.get(k), set: async (k: string, v: unknown) => { m.set(k, v); } } }; };
  it("is kept per workspace and PDF, one line a table, the newest ones", async () => {
    const { m, kv } = store();
    await keepMade(kv, "w1", DOC, line);
    await keepMade(kv, "w1", DOC, { ...line, path: "Tables from PDFs/Deal, p 3 (2).csv", at: 6 });
    await keepMade(kv, "w1", DOC, { ...line, nth: 2, at: 7 });
    expect((await madeOf(kv, "w1", DOC)).map((x) => [x.nth, x.at])).toEqual([[2, 7], [1, 6]]);
    expect(await madeOf(kv, "w1", "cd".repeat(16))).toEqual([]);
    expect(await madeOf(kv, "w2", DOC)).toEqual([]);
    expect(JSON.stringify([...m])).not.toMatch(/deal\.pdf|Rent|1,200/);
    for (let i = 1; i < MAX_MADE + 10; i++) await keepMade(kv, "w1", DOC, { ...line, page: i, at: 100 + i });
    expect(m.get(madeKey("w1"))).toHaveLength(MAX_MADE);
  });
  it("reads back only lines it could have written", () => {
    const good = { ...line, doc: DOC };
    expect(readMade([good])).toEqual([good]);
    for (const bad of [null, "x", { ...good, path: "Tables from PDFs/../secret.csv" }, { ...good, path: "/etc/x.csv" }, { ...good, path: "Tables from PDFs/a.txt" }, { ...good, path: "Tables from PDFs/a\u0000.csv" }, { ...good, page: 0 }, { ...good, nth: "1" }, { ...good, sig: "x" }, { ...good, doc: "../x" }, { ...good, at: Number.NaN }]) expect(readMade([bad])).toEqual([]);
    expect(readMade({ a: 1 })).toEqual([]);
  });
  it("writes on top of what another pane wrote meanwhile", async () => {
    const { m, kv } = store([]);
    let once = true;
    const swap = { ...kv, compareExchange: async (k: string, was: unknown, next: unknown) => {
      if (once) { once = false; m.set(k, [{ ...line, doc: DOC, nth: 9 }]); return false; }
      if (JSON.stringify(m.get(k)) !== JSON.stringify(was)) return false;
      m.set(k, next); return true;
    } };
    await keepMade(swap, "w1", DOC, line);
    expect((await madeOf(kv, "w1", DOC)).map((x) => x.nth).sort()).toEqual([1, 9]);
  });
  it("tells a table whose cells changed from the one that was saved", () => {
    expect(signature(ROWS)).toBe(signature(ROWS.map((r) => [...r])));
    expect(signature(ROWS)).not.toBe(signature(ROWS.map((r) => r.map((c) => c.replace("64.50", "64.51")))));
    expect(signature([["a", "b"]])).not.toBe(signature([["a"], ["b"]]));
  });
});
