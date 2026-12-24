import { Text } from "@codemirror/state";
import { describe, expect, it } from "vitest";
import { fold, fromWords, movedLines, pauseFor, placed, restFor, sameProblem, toolOfRun, unitsIn } from "../../src/checks/model";
import type { Finding } from "../../src/checks/read";
import { allFixes } from "../../src/problems/list";

const doc = (...lines: string[]) => Text.of(lines);
const f = (more: Partial<Finding> = {}): Finding => ({ tool: "tsc", path: "a.ts", at: { line: 1, col: 1, endLine: 0, endCol: 0 }, unit: "utf16", words: "x", warning: false, ...more });
const put = (finding: Finding, was: Text, now: Text, live = false) => { const p = placed(finding, was, now, movedLines(was, () => was.toJSON(), now, () => now.toJSON()), live); return p && { on: now.sliceString(p.from, p.to), ...p }; };

describe("where a finding stands in the text", () => {
  it("counts letters and bytes the way the tool did", () => {
    expect([unitsIn('s = "😀"; b', 9, "letters"), unitsIn('s = "😀"; b', 9, "utf16"), unitsIn('"é", x', 7, "bytes")]).toEqual([9, 8, 5]);
    expect(put(f({ tool: "ruff", unit: "letters", at: { line: 1, col: 10, endLine: 1, endCol: 11 } }), doc('s = "😀"; b'), doc('s = "😀"; b'))?.on).toBe("b");
  });
  it("marks the word when no end is said, and one line of several", () => {
    const d = doc("const total: number = 1;", "}");
    expect(put(f({ at: { line: 1, col: 7, endLine: 0, endCol: 0 } }), d, d)?.on).toBe("total");
    expect(put(f({ at: { line: 1, col: 7, endLine: 2, endCol: 2 } }), d, d)?.on).toBe("total: number = 1;");
    expect(put(f({ at: { line: 1, col: 25, endLine: 1, endCol: 25 } }), d, d)?.on).toBe(";");
  });
  it("a place after the last line is the end of the text; an empty text does not fail", () => {
    const d = doc("a {"), empty = doc("");
    expect(put(f({ at: { line: 2, col: 1, endLine: 2, endCol: 2 } }), d, d)?.on).toBe("{");
    expect(put(f({ at: { line: 1, col: 1, endLine: 1, endCol: 1 } }), empty, empty)).toMatchObject({ from: 0, to: 0 });
  });
  it("moves along with its line, and is gone when that line was written since", () => {
    const was = doc("let a = 1;", "let b = c;"), at = { line: 2, col: 9, endLine: 2, endCol: 10 };
    expect(put(f({ at }), was, doc("// new", "let a = 1;", "let b = c;"))?.on).toBe("c");
    expect(put(f({ at }), was, doc("let a = 1;", "let b = d;"))).toBeNull();
  });
  it("a repair moves along too, and is not offered once a line it touches changed", () => {
    const was = doc("import os", "import sys", "x = 1"), cut = f({ at: { line: 1, col: 8, endLine: 1, endCol: 10 }, fix: { patches: [{ line: 1, col: 1, endLine: 2, endCol: 1, insert: "" }] } });
    const now = doc("# top", "import os", "import sys", "x = 1");
    const p = put(cut, was, now);
    expect(p?.fix?.changes).toEqual([{ from: 6, to: 16, insert: "" }]);
    const other = put(cut, was, doc("import os", "import sys, re", "x = 1"));
    expect(other?.on).toBe("os"); expect(other?.fix).toBeUndefined();
  });
  it("a repair up to the end of the file", () => {
    const d = doc("a", "b");
    expect(put(f({ fix: { patches: [{ line: 2, col: 2, endLine: 3, endCol: 1, insert: "\r\nc" }] } }), d, d)?.fix?.changes).toEqual([{ from: 3, to: 3, insert: "\nc" }]);
  });
});

describe("the same thing said twice", () => {
  const same = (a: string, b: string, la = 1, lb = 1) => sameProblem({ words: a, line: la }, { words: b, line: lb });
  it("knows its own words again, with the rule behind them or not", () => {
    expect(same("Type 'string' is not assignable to type 'number'. (TS2322)", "Type 'string' is not assignable to type 'number'.")).toBe(true);
    expect(same("Type 'string' is not assignable to type 'number'.", "Type 'string' is not assignable to type 'number'.", 1, 2)).toBe(false);
  });
  it("knows a name nobody knows, and one nobody uses, from different tools", () => {
    expect(same("Cannot find name 'total'.", "'total' is not defined.")).toBe(true);
    expect(same("'os' imported but unused", 'Import "os" is not accessed')).toBe(true);
    expect(same("Cannot find name 'total'.", "'sum' is not defined.")).toBe(false);
  });
  it("does not take two things wrong with one name for one", () => {
    expect(same("'a' is declared but its value is never read.", "'a' is never reassigned. Use 'const' instead.")).toBe(false);
  });
  it("a text that breaks off is said once, a line apart too", () => {
    expect(sameProblem({ words: "';' expected.", line: 4, syntax: true }, { words: "Unexpected token", line: 5, syntax: true })).toBe(true);
  });
  it("keeps the compiler's, unless another one can repair it; one tool's two stay two", () => {
    const at = (x: Finding, line = 1) => ({ f: x, line, value: x.tool });
    const ts = f({ words: "Cannot find name 'q'." }), lint = f({ tool: "eslint", words: "'q' is not defined." });
    expect(fold([at(lint), at(ts)]).map((x) => x.value)).toEqual(["tsc"]);
    expect(fold([at({ ...lint, fix: { patches: [] } }), at(ts)]).map((x) => x.value)).toEqual(["eslint"]);
    expect(fold([at(ts), at(ts)])).toHaveLength(2);
  });
});
it("which checker a run's error is from", () => {
  expect([toolOfRun("npm run check", "Cannot find name 'x'. (TS2304)"), toolOfRun("npx eslint .", "x"), toolOfRun("cargo test", "x"), toolOfRun(null, "x")]).toEqual(["tsc", "eslint", null, null]);
});
it("says where it comes from", () => { expect([fromWords({ tool: "tsc", code: "TS2322" }), fromWords({ tool: "eslint", code: "no-unused-vars" }), fromWords({ tool: "go" })]).toEqual(["TypeScript", "ESLint: no-unused-vars", "Go vet"]); });
it("one that is slow is asked less often", () => { expect([pauseFor(100), pauseFor(2_000), pauseFor(60_000), restFor(400), restFor(20_000), restFor(200_000)]).toEqual([800, 2_400, 5_000, 0, 20_000, 60_000]); });
it("all repairs at once leave out one that would touch another", () => {
  const p = (from: number, to: number, insert: string) => ({ from, to, words: "", fix: { label: "", changes: [{ from, to, insert }] } });
  expect(allFixes([p(4, 8, "b"), p(0, 5, "a"), p(8, 9, "c")])).toEqual([{ from: 0, to: 5, insert: "a" }, { from: 8, to: 9, insert: "c" }]);
});
