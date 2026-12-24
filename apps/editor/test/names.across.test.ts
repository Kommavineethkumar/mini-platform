// A new name across files: the parts that only work on text. What real language programs answer is in code/names.real.test.ts.
import { describe, expect, it } from "vitest";
import type { Diagnostic, Place } from "../src/code/types";
import { elsewhere, rowsOf } from "../src/names/across";
import { askRenamed, askUses, MAX_ROWS } from "../src/names/askPlaces";
import type { Exact } from "../src/code/engine";
import { PAGE, usesBy, within } from "../src/names/exact";
import { outsideWords } from "../src/names/outside";
import { notAName } from "../src/names/rename";
import { movedTo, newOnes } from "../src/names/trial";
import { applyEdits, plainBreaks } from "../src/replace/model";

it("says where a library's definition is, in words", () => {
  for (const [path, whose, file] of [
    ["/root/.rustup/toolchains/1.99.1-x86_64/lib/rustlib/src/rust/library/core/src/str/mod.rs", "Rust’s standard library", "core/src/str/mod.rs"],
    ["/root/.cargo/registry/src/index.crates.io-1949cf8c6b5b557f/serde_json-1.0.140/src/de.rs", "the package serde_json 1.0.140", "src/de.rs"],
    ["/opt/lib/node_modules/typescript/lib/lib.dom.d.ts", "the browser, as TypeScript describes it", "lib.dom.d.ts"],
    ["/opt/lib/node_modules/typescript/lib/lib.es5.d.ts", "JavaScript itself, as TypeScript describes it", "lib.es5.d.ts"],
    ["/x/dist/typeshed-fallback/stdlib/builtins.pyi", "Python’s standard library", "builtins.pyi"],
    ["/usr/lib/python3.13/json/decoder.py", "Python’s standard library", "json/decoder.py"],
    ["/v/lib/python3.13/site-packages/requests/api.py", "the package requests", "api.py"],
    ["/up/node_modules/.pnpm/preact@10/node_modules/preact/src/index.d.ts", "the package preact", "src/index.d.ts"],
    ["/up/node_modules/@types/node/fs.d.ts", "Node.js itself", "fs.d.ts"],
    ["/up/node_modules/@codemirror/view/dist/index.d.ts", "the package @codemirror/view", "dist/index.d.ts"],
    ["/root/go/pkg/mod/golang.org/x/text@v0.3.0/width/kind.go", "the package golang.org/x/text v0.3.0", "width/kind.go"],
    ["/usr/local/go/src/fmt/print.go", "Go’s standard library", "fmt/print.go"],
    ["C:\\work\\other\\lib.ts", "", "other/lib.ts"],
  ] as const) expect(outsideWords(path)).toEqual({ whose, file });
});

it("a name is checked by the rules of its own language", () => {
  expect(notAName("", "js")).toEqual({ words: "", stop: true });
  expect(notAName("a b", "py")?.stop).toBe(true);
  expect(notAName("$el", "js")).toBeNull();
  expect(notAName("$el", "rust")?.stop).toBe(true);
  expect(notAName("map", "js")).toBeNull();
  expect(notAName("map", "go")?.words).toBe("“map” is a word of the language.");
  expect(notAName("größe", "py")).toBeNull();
});

describe("changes as rows", () => {
  it("each with its own words, put into a file that keeps its line endings", () => {
    const disk = "a total\r\nconst o = { total, total };\r\n", text = plainBreaks(disk), rows = rowsOf("x.ts", text, [{ from: 27, to: 32, insert: "sum" }, { from: 20, to: 25, insert: "total: sum" }, { from: 2, to: 7, insert: "sum" }]);
    expect(rows?.matches.map((m) => [m.line, m.old, m.next])).toEqual([[1, "total", "sum"], [2, "total", "total: sum"], [2, "total", "sum"]]);
    expect(applyEdits(disk, rows?.matches ?? [], "sum")).toBe("a sum\r\nconst o = { total: sum, sum };\r\n");
    expect(rowsOf("x.ts", text, [{ from: 2, to: 12, insert: "sum" }])).toBeNull();
  });
  it("what else has the word is under headings of its own and not ticked, and code that is understood is left out", () => {
    const found = [{ path: "a.ts", text: "x // x", places: [{ from: 0, said: false }, { from: 5, said: true }] }, { path: "b.ts", text: "x", places: [{ from: 0, said: false }] }];
    expect(elsewhere(found, "x", "y", new Set(["a.ts"]), true).map((g) => [g.title, g.off, g.files.map((f) => f.path)])).toEqual([["Also written in 1 comment or text", true, ["a.ts"]], ["The same word in 1 other file. It may mean something else there", true, ["b.ts"]]]);
    expect(elsewhere(found, "x", "y", new Set(["a.ts"]), false).map((g) => g.title)).toEqual(["In 1 other file, found by name", "Also written in 1 comment or text"]);
  });
});

describe("trying a name out", () => {
  const place = (line: number, from: number, to: number): Place => ({ path: "x", abs: "", range: { from: { line, col: from }, to: { line, col: to } } });
  it("knows where each place is afterwards", () => {
    const rows = rowsOf("x", "a a { a } b a", [{ from: 0, to: 1, insert: "long" }, { from: 2, to: 3, insert: "long" }, { from: 6, to: 6, insert: "long: " }, { from: 12, to: 13, insert: "long" }])?.matches ?? [];
    expect([[0, 1], [2, 3], [6, 7], [10, 11], [12, 13]].map(([f = 0, t = 0]) => movedTo(place(0, f, t), rows, "long").col)).toEqual([0, 5, 12, 22, 24]);
    // Put in after it, as Rust's `Shelf { name: label }`.
    expect(movedTo(place(0, 2, 6), rowsOf("x", "{ name }", [{ from: 6, to: 6, insert: ": label" }])?.matches ?? [], "label").col).toBe(8);
  });
  it("counts only mistakes that were not there, whichever name they say", () => {
    const d = (message: string, line = 0, severity: Diagnostic["severity"] = "error"): Diagnostic => ({ message, severity, code: "1", range: { from: { line, col: 0 }, to: { line, col: 1 } } });
    expect(newOnes([d("'total' is odd"), d("same")], [d("'sum' is odd", 3), d("same"), d("same", 2), d("only a warning", 1, "warning")], "total", "sum")).toEqual([d("same", 2)]);
  });
});

it("hands the Agent the exact list, cut when it is very long", () => {
  const lines = (n: number) => Array.from({ length: n }, (_, i) => ({ line: i + 1, col: 1, text: `use(${i})`, ranges: [] }));
  const a = askUses({ name: "use", defs: [{ path: "a.ts", line: 9, col: 1, text: "" }], files: [{ path: "a.ts", lines: lines(MAX_ROWS + 5) }], progress: null, scope: "folder", note: null, by: { program: "gopls" } });
  expect(a.intent.data.prompt).toContain("(405 lines in 1 file, exact, from gopls)");
  expect(a.intent.data.attachments[0]?.text).toContain("(and 5 more)");
  const r = askRenamed("a", "b", [{ path: "x.ts", matches: rowsOf("x.ts", "a + a", [{ from: 0, to: 1, insert: "b" }, { from: 4, to: 5, insert: "b" }])?.matches ?? [] }], []);
  expect(r.prompt).toContain("in 2 places in 1 file");
  expect(r.intent.data.attachments.map((x) => x.text)).toEqual(["```\nx.ts:1: b + b\n```"]);
});

it("lists a page of the uses, nearest files first and tests last, and the rest when asked", async () => {
  const at = (path: string | null, line: number): Place => ({ path, abs: path ?? "/lib/x.ts", range: { from: { line, col: 0 }, to: { line, col: 3 } } });
  const all = [...Array.from({ length: 150 }, (_, i) => at("far/b.ts", i)), ...Array.from({ length: 150 }, (_, i) => at("a.test.ts", i)), at("a.ts", 1), ...Array.from({ length: 120 }, (_, i) => at("c.ts", i)), at(null, 3)];
  const client = { references: async () => all, definition: async () => [at("a.ts", 1)], writes: async () => [at("c.ts", 0), at("c.ts", 1)] }, texts: Record<string, string> = { "c.ts": `use = 1;\n${"use;\n".repeat(200)}` };
  const u = await usesBy({ client, path: "a.ts", program: "p" } as unknown as Exact, { line: 1, col: 0 }, "use", async (p) => texts[p] ?? "use;\n".repeat(200));
  const one = await u?.first();
  expect([u?.total, one?.files.map((f) => f.path), one?.left, one?.note]).toEqual([421, ["a.ts", "c.ts", "far/b.ts"], 150, "Also used in 1 file outside this folder."]);
  expect(one?.files[1]?.lines.filter((l) => l.set).map((l) => l.line)).toEqual([1]); // `use;` alone is no assignment, whatever is said of it
  const two = await u?.more();
  expect([two?.files.length, two?.left, PAGE]).toEqual([4, undefined, 200]);
});
it("an answer that takes too long is handed over when it comes", async () => {
  let late = 0;
  expect(await within(new Promise<number>((ok) => { setTimeout(() => ok(3), 40); }), 5, (v) => { late = v; })).toBeNull();
  await expect.poll(() => late).toBe(3);
  expect(await within(Promise.reject(new Error("x")), 5)).toBeNull();
});
