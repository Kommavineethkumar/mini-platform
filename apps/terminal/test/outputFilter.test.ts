import { describe, expect, it } from "vitest";
import type { Rows } from "../src/cmdLog";
import { filterLines, matches, pattern, placeLine, readNumbered, windowOf, type Around } from "../src/outputFilter";

/** A buffer of `cols` wide rows; a "+" at the start of a row says it only wrapped. */
const buffer = (rows: string[], cols = 10): Rows => ({
  getLine: (i) => {
    const raw = rows[i];
    if (raw === undefined) return undefined;
    const isWrapped = raw.startsWith("+"), text = (isWrapped ? raw.slice(1) : raw).padEnd(cols);
    return { isWrapped, translateToString: (trim, from = 0, to = cols) => { const t = text.slice(from, to); return trim ? t.replace(/\s+$/, "") : t; } };
  },
});
const span = (from: number, to: number, endCol = 0, cut = false) => ({ from, to, endCol, cut });
const run = (lines: string[], query: string, o: { regex?: boolean; hide?: boolean; around?: Around } = {}) => {
  const re = pattern({ query, regex: !!o.regex });
  if (re === undefined) throw new Error("bad");
  return filterLines(lines, re, { hide: !!o.hide, around: o.around ?? 0 });
};
const at = (r: { rows: { i: number }[] }) => r.rows.map((x) => x.i);

describe("readNumbered", () => {
  it("joins wrapped rows, keeps blank lines inside, drops those at the end, and stops where the output stops", () => {
    const b = buffer(["$ cmd", "", "aaaaaaaaaa", "+bbb", "", "c", "last$ ", ""]);
    expect(readNumbered(b, span(1, 6, 4))).toEqual({ lines: ["", "aaaaaaaaaabbb", "", "c", "last"], rows: [1, 2, 4, 5, 6], first: 1, capped: false, cut: false });
    expect(readNumbered(buffer(["a", "", "$ "]), span(0, 2)).lines).toEqual(["a"]);
    expect(readNumbered(buffer([]), span(0, 0)).lines).toEqual([]);
  });
  it("reads the newest rows of a long output, from a whole line, and still numbers them", () => {
    const b = buffer(["1", "+1", "2", "3", "+3", "+3", "4", "$ "]);
    expect(readNumbered(b, span(0, 7), 4)).toEqual({ lines: ["3         3         3", "4"], rows: [3, 6], first: 3, capped: true, cut: false });
  });
  it("copes with 20,000 lines", () => {
    const from = performance.now();
    const out = readNumbered(buffer(Array.from({ length: 30_000 }, (_, i) => `row ${i}`)), span(0, 29_999, Number.POSITIVE_INFINITY, true));
    expect([out.lines.length, out.first, out.capped, out.cut]).toEqual([20_000, 10_001, true, true]);
    const f = filterLines(out.lines, pattern({ query: "9", regex: false }) ?? null, { hide: false, around: 5 });
    expect(f.stopped).toBeNull();
    expect(performance.now() - from).toBeLessThan(1500);
  });
});

describe("pattern and matches", () => {
  it("takes plain text as it is, whatever the letters' case", () => {
    const re = pattern({ query: "a.b(", regex: false });
    expect(matches(re ?? null, "xA.B( aXb( a.b(")).toEqual([[1, 5], [11, 15]]);
    expect(pattern({ query: "", regex: true })).toBeNull();
  });
  it("says when an expression is not one, and does not hang on one that matches nothing", () => {
    expect(pattern({ query: "(", regex: true })).toBeUndefined();
    expect(pattern({ query: "(", regex: false })).toBeInstanceOf(RegExp);
    const empty = pattern({ query: "x*", regex: true }) ?? null;
    expect(matches(empty, "axxb")).toEqual([[1, 3]]);
    expect(run(["a", ""], "x*", { regex: true }).hits).toBe(2);
    expect(matches(pattern({ query: "a", regex: false }) ?? null, "a".repeat(5000))).toHaveLength(200);
  });
});

describe("filterLines", () => {
  const lines = ["a", "b", "ERR 1", "c", "d", "e", "f", "g", "err 2", "err 3", "h"];
  it("shows everything until something is asked", () => { expect(at(filterLines(lines, null, { hide: false, around: 5 }))).toHaveLength(11); });
  it("lists the matching lines, or all the others", () => {
    expect(at(run(lines, "err"))).toEqual([2, 8, 9]);
    expect(at(run(lines, "err", { hide: true, around: 5 }))).toEqual([0, 1, 3, 4, 5, 6, 7, 10]);
    expect(run(lines, "zz")).toEqual({ rows: [], hits: 0, stopped: null });
    expect(at(run(lines, "^err \\d$", { regex: true }))).toEqual([2, 8, 9]);
  });
  it("adds the lines around once each, and says where some were left out", () => {
    const r = run(lines, "err", { around: 2 });
    expect(at(r)).toEqual([0, 1, 2, 3, 4, 6, 7, 8, 9, 10]);
    expect(r.rows.filter((x) => x.gap).map((x) => x.i)).toEqual([6]);
    expect(r.rows.filter((x) => x.hit).map((x) => x.i)).toEqual([2, 8, 9]);
    expect(r.hits).toBe(3);
    expect(at(run(lines, "err", { around: 5 }))).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(run(lines, "err", { around: 5 }).rows.some((x) => x.gap)).toBe(false);
  });
  it("stops a slow expression and says how far it came", () => {
    let t = 0;
    const r = filterLines(Array(1000).fill("x"), /x/gi, { hide: false, around: 0 }, () => (t += 10), 100);
    expect(r.stopped).toBeGreaterThan(0);
    expect(r.stopped).toBeLessThan(1000);
    expect(r.rows).toHaveLength(r.stopped ?? -1);
  });
});

describe("windowOf", () => {
  it("covers what is in sight, never more than there is", () => {
    expect(windowOf(20_000, 2000, 200, 20, 5)).toEqual({ from: 95, to: 115 });
    expect(windowOf(3, 0, 200, 20)).toEqual({ from: 0, to: 3 });
    expect(windowOf(0, 900, 200, 20)).toEqual({ from: 0, to: 0 });
    expect(windowOf(10, 5000, 200, 20, 2).to).toBe(10); // the list became shorter while it was scrolled down
  });
});

describe("placeLine", () => {
  const seen = (line: number, base: number, rows: number, covered: number) => {
    const p = placeLine(line, base, rows, covered), y = line - p.top;
    return { panel: p.panel, inSight: p.top >= 0 && p.top <= base && y >= 0 && y < rows && (p.panel === "hide" || (p.panel === "bottom" ? y < rows - covered : y >= covered)) };
  };
  it("always leaves the line in sight", () => {
    for (const [base, rows, covered] of [[1000, 40, 22], [0, 40, 22], [5, 40, 22], [1000, 8, 5], [1000, 8, 6], [30, 24, 14]] as const) {
      for (let line = 0; line < base + rows; line++) expect(seen(line, base, rows, covered).inSight, `${line} of ${base}+${rows}`).toBe(true);
    }
  });
  it("lies at the bottom, moves up for the newest lines, and goes when both cannot be seen", () => {
    expect(seen(500, 1000, 40, 22).panel).toBe("bottom");
    expect(seen(1035, 1000, 40, 22).panel).toBe("top");
    expect(seen(20, 0, 40, 22).panel).toBe("hide");
    expect(seen(500, 1000, 8, 6).panel).toBe("hide");
  });
});
