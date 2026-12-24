import { describe, expect, it } from "vitest";
import { type Anchor, capture, locate, locateAll, MAX_NEAR, MAX_QUOTE, stillSays } from "../src/comments/anchor";

const FILE = `import { a } from "./a";

export function total(rows) {
  let sum = 0;
  for (const row of rows) {
    sum += row.price;
  }
  return sum;
}

export function count(rows) {
  let n = 0;
  for (const row of rows) {
    n += 1;
  }
  return n;
}
`.split("\n");
const at = (line: number, to = line, lines: readonly string[] = FILE): Anchor => {
  const a = capture(lines, line, to);
  if (!a) throw new Error("nothing captured");
  return a;
};
const edit = (f: (l: string[]) => void): string[] => { const l = [...FILE]; f(l); return l; };

describe("what a comment remembers", () => {
  it("keeps the line and the nearest lines with words, nearest first", () => {
    expect(at(6)).toEqual({ line: 6, to: 6, quote: "    sum += row.price;", above: ["for (const row of rows) {", "let sum = 0;", "export function total(rows) {"], below: ["}", "return sum;", "}"], alone: true });
  });
  it("knows a line that stands in the file more than once", () => {
    expect(at(5).alone).toBe(false);
    expect(at(6).alone).toBe(true);
  });
  it("leaves empty lines at the ends off, and has nothing for empty lines alone", () => {
    expect(at(1, 2)).toMatchObject({ line: 1, to: 1 });
    expect(at(2, 3)).toMatchObject({ line: 3, to: 3 });
    expect(capture(FILE, 2, 2)).toBeNull();
    expect(capture([""], 1, 1)).toBeNull();
    expect(capture([], 1, 1)).toBeNull();
  });
  it("takes the lines in either order and stays inside the file", () => {
    expect(at(7, 5)).toMatchObject({ line: 5, to: 7 });
    expect(at(1, 999)).toMatchObject({ line: 1, to: FILE.length - 1 });
  });
  it("bounds the quote and what is around it", () => {
    const lines = ["x".repeat(500), "y".repeat(5_000), "z".repeat(500)], a = at(2, 2, lines);
    expect(a.quote).toBe("y".repeat(MAX_QUOTE));
    expect(a.cut).toBe(true);
    expect(a.above).toEqual(["x".repeat(MAX_NEAR)]);
    expect(at(1, 3, Array.from({ length: 3 }, (_, i) => `${i}`.repeat(300))).quote.length).toBeLessThanOrEqual(MAX_QUOTE);
  });
  it("never cuts an emoji in half", () => {
    const line = `${"x".repeat(MAX_QUOTE - 1)}😀 and more`;
    expect(at(1, 1, [line]).quote).toBe("x".repeat(MAX_QUOTE - 1));
  });
  it("leaves out a line around it that may hold a password", () => {
    const lines = ["host = one", "password = hunter2", "port = 80"];
    expect(capture(lines, 3, 3, (l) => l.includes("password"))?.above).toEqual(["host = one"]);
  });
});

describe("finding the lines again", () => {
  it("finds every line of an unchanged file where it is", () => {
    for (let n = 1; n <= FILE.length; n++) { const a = capture(FILE, n, n); if (a) expect(locate(FILE, a), `line ${n}`).toEqual({ line: n, to: n }); }
  });
  it("follows a line down and up", () => {
    expect(locate(["// one", "// two", ...FILE], at(6))).toEqual({ line: 8, to: 8 });
    expect(locate(FILE.slice(2), at(6))).toEqual({ line: 4, to: 4 });
  });
  it("follows a line that stood alone to anywhere, with none of its neighbours", () => {
    expect(locate(["one", "two", "    sum += row.price;", "three"], at(6))).toEqual({ line: 3, to: 3 });
  });
  it("tells the same line in two functions apart by what is around it", () => {
    const swapped = [...FILE.slice(0, 2), ...FILE.slice(10, 17), "", ...FILE.slice(2, 9)];
    expect(FILE[4]).toBe(FILE[12]);
    expect(locate(swapped, at(5))).toEqual({ line: 13, to: 13 });
    expect(locate(swapped, at(13))).toEqual({ line: 5, to: 5 });
  });
  it("keeps to the nearest where two places are equally good", () => {
    const block = ["start", "same words", "end"], lines = [...block, ...block, ...block];
    expect(locate(lines, at(5, 5, lines))).toEqual({ line: 5, to: 5 });
    expect(locate(["new", ...lines], at(5, 5, lines))).toEqual({ line: 6, to: 6 });
  });
  it("does not put a comment on the other copy of a line when its own is deleted", () => {
    // `for (const row of rows) {` of the first function is gone; the second one still has it, among other lines.
    const lines = ["alpha one", "alpha two", "do the same", "alpha three", "alpha four", "", "beta one", "beta two", "do the same", "beta three", "beta four"];
    expect(locate(lines.filter((_, i) => i !== 2), at(3, 3, lines))).toBeNull();
  });
  it("does not take a lone new copy for a line it knew to be one of several", () => {
    const lines = ["alpha", "return null;", "beta", "gamma", "return null;", "delta"];
    expect(locate(["quite", "another", "return null;", "file"], at(2, 2, lines))).toBeNull();
  });
  it("finds nothing for a line whose words changed or that is gone", () => {
    expect(locate(edit((l) => { l[5] = "    sum += row.price * row.count;"; }), at(6))).toBeNull();
    expect(locate(edit((l) => { l.splice(5, 1); }), at(6))).toBeNull();
    expect(locate([""], at(6))).toBeNull();
    expect(locate([], at(6))).toBeNull();
  });
  it("still finds a line when lines around it changed", () => {
    expect(locate(edit((l) => { l[3] = "  let sum = 1;"; l[6] = "  } // rows"; }), at(5))).toEqual({ line: 5, to: 5 });
    expect(locate(edit((l) => { l.splice(5, 0, "    // a note"); }), at(5))).toEqual({ line: 5, to: 5 });
  });
  it("finds a line whose indent alone changed", () => {
    expect(locate(FILE.map((l) => (l ? `\t${l.trim()}` : l)), at(6))).toEqual({ line: 6, to: 6 });
  });
  it("prefers the line as it was to the same words with another indent", () => {
    const lines = ["  total += 1;", "a line between", "total += 1;"];
    expect(locate(lines, at(3, 3, ["one", "two", "total += 1;"]))).toEqual({ line: 3, to: 3 });
  });
  it("reads Windows line ends as the same lines", () => {
    const crlf = FILE.map((l) => `${l}\r`);
    expect(locate(crlf, at(6))).toEqual({ line: 6, to: 6 });
    expect(locate(FILE, at(6, 6, crlf))).toEqual({ line: 6, to: 6 });
    expect(at(6, 7, crlf).quote).not.toContain("\r");
  });
  it("puts a lone bracket only where its neighbours are", () => {
    expect(locate(FILE, at(9))).toEqual({ line: 9, to: 9 });
    expect(locate(["function other() {", "  go();", "}"], at(9))).toBeNull();
    // Every line of the file is a bracket: nothing tells them apart but where they stood.
    expect(locate(["{", "}", "{", "}"], at(4, 4, ["{", "}", "{", "}"]))).toEqual({ line: 4, to: 4 });
  });
  it("finds the only line of a file by its words, and a lone bracket in one by its place", () => {
    expect(locate(["hello there"], at(1, 1, ["hello there"]))).toEqual({ line: 1, to: 1 });
    expect(locate(["}"], at(1, 1, ["}"]))).toEqual({ line: 1, to: 1 });
    expect(locate(["", "}"], at(1, 1, ["}"]))).toBeNull();
  });
  it("finds several lines together, and only together", () => {
    const a = at(5, 7);
    expect(locate(["// new", ...FILE], a)).toEqual({ line: 6, to: 8 });
    expect(locate(edit((l) => { l.splice(6, 0, "    log(sum);"); }), a)).toBeNull();
  });
  it("finds a line too long to keep whole by its beginning", () => {
    const long = `const table = ${"x".repeat(900)}`, lines = ["top", long, "bottom"], a = at(2, 2, lines);
    expect(locate(["new", ...lines], a)).toEqual({ line: 3, to: 3 });
    expect(locate(["top", "const table = y", "bottom"], a)).toBeNull();
  });
  it("answers for many comments at once, each by itself", () => {
    expect(locateAll(edit((l) => { l.splice(5, 1); }), [at(3), at(6), at(14)])).toEqual([{ line: 3, to: 3 }, null, { line: 13, to: 13 }]);
    expect(locateAll(FILE, [])).toEqual([]);
  });
  it("makes nothing of a quote with no words, however it arrived", () => {
    expect(locate(["", "a"], { line: 1, to: 1, quote: "", above: [], below: [], alone: true })).toBeNull();
    expect(locate(FILE, { line: 1, to: 1, quote: "\n\n", above: [], below: [], alone: true })).toBeNull();
  });
  // About half a second for the slower of the two; the bound only catches work that grows with the file times its comments.
  it("is quick on a huge file with many comments", () => {
    const big = Array.from({ length: 100_000 }, (_, i) => `  row(${i}, "value ${i % 97}");`);
    const anchors = Array.from({ length: 200 }, (_, i): Anchor => ({ ...at(1, 1, big.slice(i * 450, i * 450 + 5)), line: i * 450 + 1, to: i * 450 + 1 }));
    const t = performance.now();
    expect(locateAll(["new", ...big], anchors).map((p) => p?.line)).toEqual(anchors.map((a) => a.line + 1));
    expect(performance.now() - t).toBeLessThan(2_000);
  });
  it("is quick on a huge file whose lines are all the same", () => {
    const flat = Array.from({ length: 100_000 }, () => "the same words"), one = at(50_000, 50_000, flat);
    const t = performance.now();
    expect(locateAll(flat, Array.from({ length: 200 }, () => one)).every((p) => p?.line === 50_000)).toBe(true);
    expect(performance.now() - t).toBeLessThan(2_000);
  });
});

describe("whether a line still says what was quoted", () => {
  it("looks past the indent and at the first line only", () => {
    expect(stillSays("  a b", { quote: "a b" })).toBe(true);
    expect(stillSays("a c", { quote: "a b" })).toBe(false);
    expect(stillSays(`${"y".repeat(400)}zzz`, { quote: "y".repeat(400), cut: true })).toBe(true);
  });
});
