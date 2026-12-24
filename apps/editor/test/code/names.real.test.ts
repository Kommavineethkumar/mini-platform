// Exact answers for names (src/names over src/code) from the real programs: a new name across files, what is written out so each
// half keeps its meaning, and trying it out in the program's own copies, which get their own texts back.
import { describe, expect, it } from "vitest";
import { definitionBy, usesBy } from "../../src/names/exact";
import { across, made, realProgram, spots, tried } from "./exact";
import { programAt } from "./program";

const TSCONFIG = JSON.stringify({ compilerOptions: { strict: true, target: "es2022", module: "esnext", moduleResolution: "bundler" } });
const ts = programAt("typescript-language-server");
describe.skipIf(!ts)("TypeScript", () => {
  const files = {
    "tsconfig.json": TSCONFIG,
    "src/prices.ts": "/** The total. */\r\nexport function total(n: number) { return n; }\r\nexport const all = { total };\r\nexport interface Item { price: number }\r\nexport const make = (price: number): Item => ({ price });\r\nexport const both = (price: number): Item[] => [{ price }, { price }];\r\n",
    "src/orders.ts": "import { total, make, type Item } from './prices';\nexport { total as again } from './prices';\nconst sum = 1;\nexport const x = total(sum) + make(2).price;\nconst { price } = make(3);\nconst item: Item = { price };\nconsole.log(price, { total }, item);\nlet count = 0;\ncount = total(count);\n",
    "src/more.ts": "import * as P from './prices';\nexport const f = (sum: number) => P.total(sum) + P.all.total(2);\n",
    "test/prices.test.ts": "import { total } from '../src/prices';\ntotal(3);\n",
  };
  it("changes every file, keeps the other half of a shorthand, and finds nothing wrong with it", async () => {
    const r = await realProgram("typescript", "typescript-language-server", ts ?? "", files, "src/orders.ts");
    try {
      const a = await across(r, "total(sum", "total", "addUp"), out = made(r, a, "addUp");
      expect(a.files.map((f) => f.path)).toEqual(["src/orders.ts", "src/more.ts", "src/prices.ts", "test/prices.test.ts"]);
      expect(out["src/prices.ts"]).toBe(files["src/prices.ts"].replace("function total", "function addUp").replace("{ total }", "{ total: addUp }"));
      expect(out["src/orders.ts"]).toContain("import { addUp, make, type Item }");
      expect(out["src/orders.ts"]).toContain("console.log(price, { total: addUp }, item);");
      expect(out["src/more.ts"]).toContain("P.addUp(sum) + P.all.total(2)");
      expect(await tried(r, a, "total", "addUp")).toEqual({ errors: [], mixed: [], part: false });
      // The program has its own texts back: the old name is there for it, in the open file and in the ones on disk.
      expect((await r.x.client.references("src/orders.ts", r.at("total(sum"))).length).toBeGreaterThan(5);
      expect(r.x.client.isOpen("src/prices.ts")).toBe(false);
    } finally { await r.end(); }
  }, 60_000);
  it("a property: a value beside it keeps its name, and one that is taken out by the same name follows", async () => {
    const r = await realProgram("typescript", "typescript-language-server", ts ?? "", files, "src/orders.ts");
    try {
      const a = await across(r, "price;", "price", "cost"), out = made(r, a, "cost");
      expect(out["src/prices.ts"]).toContain("interface Item { cost: number }\r\nexport const make = (price: number): Item => ({ cost: price });\r\nexport const both = (price: number): Item[] => [{ cost: price }, { cost: price }];");
      expect(out["src/orders.ts"]).toContain("const { cost } = make(3);\nconst item: Item = { cost };\nconsole.log(cost, { total }, item);");
      expect(await tried(r, a, "price", "cost")).toEqual({ errors: [], mixed: [], part: false });
    } finally { await r.end(); }
  }, 60_000);
  it("says what a taken name, or a place left out, would break", async () => {
    const r = await realProgram("typescript", "typescript-language-server", ts ?? "", files, "src/orders.ts");
    try {
      const a = await across(r, "total(sum", "total", "sum"), report = await tried(r, a, "total", "sum");
      expect(report?.errors.length).toBeGreaterThan(0);
      expect(spots(report?.errors ?? [])).toContain("src/orders.ts:1");
      const b = await across(r, "total(sum", "total", "addUp"), left = await tried(r, b, "total", "addUp", (p, line) => p === "test/prices.test.ts" && line === 2);
      expect(left?.errors).toEqual([{ path: "test/prices.test.ts", line: 2, col: 1, words: expect.stringContaining("total") }]);
      expect(left?.mixed).toEqual([]);
    } finally { await r.end(); }
  }, 60_000);
  it("uses with their files, tests last, and which give a value; a definition outside is named with what is known", async () => {
    const r = await realProgram("typescript", "typescript-language-server", ts ?? "", files, "src/orders.ts");
    try {
      const u = await (await usesBy(r.x, r.at("total(sum"), "total", r.read))?.first();
      expect(u?.files.map((f) => f.path)).toEqual(["src/orders.ts", "src/more.ts", "src/prices.ts", "test/prices.test.ts"]);
      expect(u?.defs).toMatchObject([{ path: "src/prices.ts", line: 2 }]);
      const c = await (await usesBy(r.x, r.at("count = 0"), "count", r.read))?.first();
      expect(c?.files[0]?.lines.map((l) => [l.line, !!l.set])).toEqual([[8, false], [9, true]]);
      expect(await definitionBy(r.x, r.at("total(sum"), r.read)).toMatchObject({ kind: "at", place: { path: "src/prices.ts", line: 2 } });
      expect(await definitionBy(r.x, r.at("count = 0"), r.read)).toMatchObject({ kind: "here" });
      expect(await definitionBy(r.x, r.at("log("), r.read)).toMatchObject({ kind: "outside", at: { abs: expect.stringContaining("lib.dom.d.ts"), hover: { parts: [{ kind: "code" }, ...[expect.anything()]] } } });
    } finally { await r.end(); }
  }, 60_000);
});

const rust = programAt("rust-analyzer");
describe.skipIf(!rust)("Rust", () => {
  const files = {
    "Cargo.toml": "[package]\nname = \"zz\"\nversion = \"0.1.0\"\nedition = \"2021\"\n",
    "src/main.rs": "mod util;\nuse util::total;\nstruct Shelf { name: String }\nfn main() {\n    let sum = 1;\n    let name = String::new();\n    let s = Shelf { name };\n    println!(\"{} {sum} {}\", total(sum), s.name.trim());\n    let mut n = 1;\n    n = total(n);\n}\nfn other() -> i32 { 3 }\n",
    "src/util.rs": "/// The total.\npub fn total(n: i32) -> i32 {\n    n\n}\n",
  };
  it("changes every file, finds a name that is taken without a mistake to show for it, and gives the texts back", async () => {
    const r = await realProgram("rust", "rust-analyzer", rust ?? "", files, "src/main.rs");
    try {
      await expect.poll(async () => (await r.x.client.definition("src/main.rs", r.at("total(sum"))).length, { timeout: 30_000 }).toBeGreaterThan(0);
      const a = await across(r, "total(sum", "total", "add_up"), out = made(r, a, "add_up");
      expect(out["src/util.rs"]).toContain("pub fn add_up(");
      expect(await tried(r, a, "total", "add_up")).toEqual({ errors: [], mixed: [], part: false });
      const field = await across(r, "name: S", "name", "label");
      expect(made(r, field, "label")["src/main.rs"]).toContain("Shelf { label: name }");
      expect(await tried(r, field, "name", "label")).toEqual({ errors: [], mixed: [], part: false });
      const local = await across(r, "name = S", "name", "label");
      expect(made(r, local, "label")["src/main.rs"]).toContain("Shelf { name: label }");
      expect(await tried(r, local, "name", "label")).toEqual({ errors: [], mixed: [], part: false });
      const taken = await tried(r, await across(r, "total(sum", "total", "sum"), "total", "sum");
      expect(spots([...(taken?.errors ?? []), ...(taken?.mixed ?? [])])).toContain("src/main.rs:8");
      const twice = await tried(r, await across(r, "total(sum", "total", "other"), "total", "other");
      expect((twice?.errors.length ?? 0) + (twice?.mixed.length ?? 0)).toBeGreaterThan(0);
      expect((await r.x.client.references("src/main.rs", r.at("total(sum"))).length).toBe(4);
      const n = await (await usesBy(r.x, r.at("n = 1"), "n", r.read))?.first();
      expect(n?.files[0]?.lines.map((l) => [l.line, !!l.set])).toEqual([[9, false], [10, true]]);
      expect(await definitionBy(r.x, r.at("trim("), r.read)).toMatchObject({ kind: "outside" });
      await expect(across(r, "util;", "util", "tools")).rejects.toThrow();
    } finally { await r.end(); }
  }, 120_000);
});

const py = programAt("pyright-langserver");
describe.skipIf(!py)("Python", () => {
  const files = { "a.py": "def total(n: int) -> int:\n    return n\n", "b.py": "from a import total\n\n\ndef f(summed: int):\n    return total(summed) + summed\n", "c.py": "import a\n\na.total(2)  # total\n" };
  it("changes every file, and says what a taken name would break", async () => {
    const r = await realProgram("python", "pyright-langserver", py ?? "", files, "b.py");
    try {
      await expect.poll(async () => (await r.x.client.references("b.py", r.at("total(s"))).length, { timeout: 20_000 }).toBe(4);
      const a = await across(r, "total(s", "total", "add_up");
      expect(made(r, a, "add_up")).toEqual({ "a.py": files["a.py"].replace("total", "add_up"), "b.py": files["b.py"].replaceAll("total", "add_up"), "c.py": "import a\n\na.add_up(2)  # total\n" });
      expect(await tried(r, a, "total", "add_up")).toEqual({ errors: [], mixed: [], part: false });
      const taken = await tried(r, await across(r, "total(s", "total", "summed"), "total", "summed");
      expect(spots(taken?.errors ?? [])).toEqual(["b.py:5"]);
      expect(await definitionBy(r.x, { line: 3, col: 14 }, r.read)).toMatchObject({ kind: "outside", at: { abs: expect.stringContaining("builtins.pyi") } });
    } finally { await r.end(); }
  }, 90_000);
});
