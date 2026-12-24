// From a file to its tests and back, the tests for what changed, and what the Agent is asked: which files and lines, by folder layout.
import { describe, expect, it } from "vitest";
import { codeNamed, testsNamed } from "../src/neartests/byName";
import { changedTests, countLine, withoutLine } from "../src/neartests/changedTests";
import { runsOf } from "../src/neartests/near";
import { codeOf, testsOf } from "../src/neartests/find";
import { acrossOwn, codeFor, namesAt, testFor } from "../src/neartests/land";
import { makeProject, MAX_READ } from "../src/neartests/uses";
import { homeOf, writeAsk } from "../src/neartests/writeAsk";

type Files = Record<string, string>;
const project = (files: Files, reads?: string[]) => makeProject(Object.keys(files), false, async (p) => { reads?.push(p); return files[p] ?? null; });
const io = (files: Files) => ({
  names: async (dir: string) => [...new Set(Object.keys(files).filter((f) => !dir || f.startsWith(`${dir}/`)).map((f) => f.slice(dir ? dir.length + 1 : 0).split("/")[0] ?? ""))],
  read: async (p: string) => { const t = files[p]; if (t === undefined) throw new Error("not there"); return t; },
});
const NODE = 'import test from "node:test";\n', changed = (...paths: string[]) => paths.map((path) => ({ path, kind: "changed" as const }));

describe("by name", () => {
  it.each([
    ["src/cart.ts", "src/cart.test.ts"], ["src/cart.ts", "src/cart.spec.ts"], ["src/cart.tsx", "src/__tests__/cart.tsx"], ["src/shop/cart.ts", "test/shop/cart.test.ts"],
    ["src/shop/cart.ts", "test/cart.test.ts"], ["src/names/find.ts", "test/names.find.test.ts"], ["src/cart.ts", "test/cart.ui.test.tsx"], ["src/cart/index.ts", "src/cart/cart.test.ts"],
    ["shop/cart.py", "tests/test_cart.py"], ["cart.py", "cart_test.py"], ["cart/cart.go", "cart/cart_test.go"], ["src/cart.rs", "tests/cart.rs"],
    ["src/main/java/shop/Cart.java", "src/test/java/shop/CartTest.java"], ["lib/shop/cart.rb", "spec/shop/cart_spec.rb"],
  ])("%s and %s find each other", (code, test) => {
    const files = [code, test, "README.md", "src/other.ts"];
    expect(testsNamed(code, files)).toEqual([test]);
    expect(codeNamed(test, files)).toEqual([code]);
  });
  it("keeps two projects, and two files of one name, apart", () => {
    const files = ["web/src/cart.js", "web/test/cart.test.js", "api/src/cart.js", "api/test/cart.test.js", "api/src/admin/cart.js", "api/test/admin/cart.test.js"];
    expect(testsNamed("web/src/cart.js", files)).toEqual(["web/test/cart.test.js"]);
    expect(testsNamed("api/src/cart.js", files)).toEqual(["api/test/cart.test.js"]);
    expect(testsNamed("api/src/admin/cart.js", files)).toEqual(["api/test/admin/cart.test.js"]);
    expect(testsNamed("web/src/cart.py", files)).toEqual([]);
  });
});

describe("by what the tests import", () => {
  const files: Files = {
    "package.json": '{"name":"shop"}', "tsconfig.json": '{"compilerOptions":{"paths":{"@/*":["./src/*"]}}}', "src/money.ts": "export const round = 1;\n", "src/tax.ts": "export const tax = 1;\n",
    "test/checkout.test.ts": 'import { round } from "../src/money.js";\n', "test/alias.test.ts": 'import { round } from "@/money";\n', "test/late.test.ts": 'const m = await import("../src/money");\n', "test/none.test.ts": 'import "../src/taxes";\n',
  };
  it("finds them through a path, an alias and a late import, and nothing that only sounds like it", async () => {
    const got = await testsOf("src/money.ts", "", project(files));
    expect(got.places.map((p) => [p.path, p.why])).toEqual([["test/alias.test.ts", "uses"], ["test/checkout.test.ts", "uses"], ["test/late.test.ts", "uses"]]);
    expect((await testsOf("src/tax.ts", "", project(files))).places).toEqual([]);
  });
  it("goes from such a test to what it imports", async () => {
    expect((await codeOf("test/checkout.test.ts", files["test/checkout.test.ts"] ?? "", project(files))).places).toEqual([{ path: "src/money.ts", why: "uses" }]);
  });
  it("reads no test when a name fits", async () => {
    const reads: string[] = [];
    expect((await testsOf("src/tax.ts", "", project({ ...files, "src/tax.test.ts": "" }, reads))).places).toEqual([{ path: "src/tax.test.ts", why: "name" }]);
    expect(reads).toEqual([]);
  });
  it("reads only so many tests of a very big folder, the nearest first, and says so", async () => {
    const many: Files = { "a/money.ts": "", "a/near.test.ts": 'import "./money";' };
    for (let i = 0; i < MAX_READ + 50; i++) many[`far/away/t${i}.test.ts`] = "";
    const reads: string[] = [], got = await testsOf("a/money.ts", "", project(many, reads));
    expect(got).toMatchObject({ cut: true, places: [{ path: "a/near.test.ts" }] });
    expect(reads.filter((r) => r.endsWith(".test.ts"))).toHaveLength(MAX_READ);
  });
  it("Python: a file named in the import, and a package's own name", async () => {
    const py: Files = { "shop/__init__.py": "", "shop/money.py": "", "tests/test_all.py": "from shop import money\n", "tests/test_other.py": "import json\n" };
    expect((await testsOf("shop/money.py", "", project(py))).places).toEqual([{ path: "tests/test_all.py", why: "uses" }]);
  });
  it("Go: any test of the same folder", async () => {
    expect((await testsOf("cart/sum.go", "", project({ "cart/sum.go": "", "cart/all_test.go": "", "other/x_test.go": "" }))).places).toEqual([{ path: "cart/all_test.go", why: "folder" }]);
  });
});

describe("the line it lands on", () => {
  const code = "export function total(a) {\n  return a;\n}\n\nexport function receipt(a) {\n  return total(a);\n}\n";
  const test = `${NODE}test("nothing", () => {});\ntest("total adds up", () => {\n  total([]);\n});\ntest("prints one line for each thing", () => {\n  receipt([]);\n});\n`;
  it("goes from the function the cursor is in to its test, by the name or by what the test calls", () => {
    expect(namesAt("src/cart.ts", code, 2)).toEqual(["total"]);
    expect(testFor("t.test.ts", test, ["total"])).toBe(3);
    expect(testFor("t.test.ts", test, ["receipt"])).toBe(6);
    expect(testFor("t.test.ts", test, ["other"])).toBeNull();
  });
  it("goes from a test to its function", () => {
    const t = { path: "t.test.ts", text: test }, c = { path: "src/cart.ts", text: code };
    expect(codeFor(c, t, 4)).toBe(1);
    expect(codeFor(c, t, 7)).toBe(5);
    expect(codeFor(c, t, 1)).toBeNull();
  });
  it("Python and Go names", () => {
    expect(testFor("test_a.py", "def test_other():\n    pass\n\ndef test_add_tax():\n    pass\n", ["add_tax"])).toBe(4);
    expect(testFor("a_test.go", "package a\n\nfunc TestB(t *testing.T) {\n}\n\nfunc TestAddTax(t *testing.T) {\n}\n", ["AddTax"])).toBe(6);
  });
  it("Rust: inside one file, both ways", () => {
    const rs = "fn one() {}\n\nfn two() {}\n\n#[cfg(test)]\nmod tests {\n    use super::*;\n    #[test]\n    fn one_works() { one(); }\n    #[test]\n    fn b() { two(); }\n}\n";
    expect(acrossOwn("src/a.rs", rs, 3)).toEqual({ to: "tests", line: 11 });
    expect(acrossOwn("src/a.rs", rs, 9)).toEqual({ to: "code", line: 1 });
  });
});

describe("the tests for what changed", () => {
  const files: Files = {
    "package.json": '{"name":"shop","type":"module","scripts":{"test":"node --test"}}', "src/cart.js": "", "src/price.js": "", "src/tax.js": "", "README.md": "",
    "test/cart.test.js": `${NODE}test("a", () => {});`, "test/all.test.js": `${NODE}import "../src/price.js";\nimport "../src/cart.js";\ntest("b", () => {});`, "test/far.test.js": `${NODE}test("c", () => {});`,
  };
  it("is one command with the project's own runner, and says how many and what has no test", async () => {
    const c = await changedTests(changed("src/cart.js", "src/price.js", "src/tax.js", "README.md"), project(files), io(files));
    expect(c.sets).toEqual([{ folder: "", command: "node --test test/all.test.js test/cart.test.js", tests: ["test/all.test.js", "test/cart.test.js"] }]);
    expect(countLine(c)).toBe("2 test files for 3 changed files");
    expect(withoutLine(c)).toBe("No test found for tax.js.");
  });
  it("runs a changed test itself, and leaves out what was deleted", async () => {
    const c = await changedTests([...changed("test/far.test.js"), { path: "src/cart.js", kind: "deleted" }], project(files), io(files));
    expect(c.sets.map((s) => s.command)).toEqual(["node --test test/far.test.js"]);
    expect(countLine(c)).toBe("1 changed test file");
  });
  it("two projects in one folder: each its own runner, from its own folder", async () => {
    const two: Files = {
      "web/package.json": '{"devDependencies":{"vitest":"3"}}', "web/pnpm-lock.yaml": "", "web/src/a.ts": "", "web/src/a.test.ts": 'import { it } from "vitest";\nit("a", () => {});', "web/src/b.ts": "", "web/src/b.test.ts": 'import { it } from "vitest";\nit("b", () => {});',
      "web/src/c.ts": "", "api/pyproject.toml": "[tool.pytest.ini_options]\n", "api/shop/tax.py": "", "api/tests/test_tax.py": "def test_tax():\n    pass\n",
    };
    const c = await changedTests(changed("web/src/a.ts", "web/src/b.ts", "web/src/c.ts", "api/shop/tax.py"), project(two), io(two));
    expect(c.sets.map((s) => [s.folder, s.command])).toEqual([["web", "pnpm exec vitest run src/a.test.ts src/b.test.ts"], ["api", expect.stringMatching(/python3? -m pytest tests\/test_tax\.py$/)]]);
    expect(runsOf(c).map((r) => [r.folder, r.count, r.does])).toEqual([["web", "2 test files for 3 changed files", "No test found for c.ts."], ["api", "1 test file for 1 changed file", undefined]]);
  });
  it("Go by folder, Rust by crate, jest by path", async () => {
    const GO = "package cart\n\nfunc TestA(t *testing.T) {\n}\n";
    const go: Files = { "go.mod": "module shop", "cart/a.go": "", "cart/b.go": "", "cart/a_test.go": GO, "tax/t.go": "", "tax/t_test.go": GO };
    expect((await changedTests(changed("cart/b.go", "cart/a.go", "tax/t.go"), project(go), io(go))).sets[0]?.command).toBe("go test ./cart ./tax");
    const RS = "fn a() {}\n#[cfg(test)]\nmod tests {\n    #[test]\n    fn a() {}\n}\n", rust: Files = { "Cargo.toml": '[workspace]\nmembers = ["a", "b"]\n', "a/Cargo.toml": '[package]\nname = "a"\n', "a/src/lib.rs": RS, "b/Cargo.toml": '[package]\nname = "b"\n', "b/src/lib.rs": RS };
    expect((await changedTests(changed("a/src/lib.rs", "b/src/lib.rs"), project(rust), io(rust))).sets[0]?.command).toBe("cargo test -p a -p b");
    const jest: Files = { "package.json": '{"devDependencies":{"jest":"29"}}', "a.js": "", "a.test.js": 'test("a", () => {});', "b.js": "", "b.test.js": 'test("b", () => {});' };
    expect((await changedTests(changed("a.js", "b.js"), project(jest), io(jest))).sets[0]?.command).toBe("npx jest --runTestsByPath a.test.js b.test.js");
  });
  it("Maven and RSpec", async () => {
    const java: Files = { "pom.xml": "", "src/main/java/A.java": "", "src/test/java/ATest.java": "", "src/main/java/B.java": "", "src/test/java/BTest.java": "" };
    expect((await changedTests(changed("src/main/java/A.java", "src/main/java/B.java"), project(java), io(java))).sets[0]?.command).toBe("mvn test -Dtest=ATest,BTest");
    const rb: Files = { Gemfile: "", "lib/a.rb": "", "spec/a_spec.rb": "" };
    expect((await changedTests(changed("lib/a.rb"), project(rb), io(rb))).sets[0]?.command).toBe("bundle exec rspec spec/a_spec.rb");
  });
  it("too many to name: all of the project's tests, and it says so", async () => {
    const many: Files = { "package.json": '{"scripts":{"test":"node --test"}}' };
    for (let i = 0; i < 120; i++) { many[`src/some-long-name-${i}.js`] = ""; many[`test/some-long-name-${i}.test.js`] = `${NODE}test("a", () => {});`; }
    const c = await changedTests(changed(...Object.keys(many).filter((f) => f.startsWith("src/"))), project(many), io(many));
    expect(c.sets).toMatchObject([{ command: "node --test", every: true }]);
  });
  it("says so when it can't tell how a test runs", async () => {
    const f: Files = { "src/a.ts": "", "src/a.test.ts": 'test("a", () => {});', "package.json": "{}" };
    expect(await changedTests(changed("src/a.ts"), project(f), io(f))).toMatchObject({ sets: [], unsure: ["src/a.test.ts"] });
  });
});

describe("asking for tests", () => {
  it.each([
    ["src/tax.ts", ["src/cart.ts", "src/cart.test.ts"], "src/tax.test.ts"], ["src/shop/tax.ts", ["src/shop/cart.ts", "src/shop/__tests__/cart.ts"], "src/shop/__tests__/tax.ts"],
    ["src/shop/tax.ts", ["src/user/cart.ts", "test/user/cart.spec.ts"], "test/shop/tax.spec.ts"], ["src/Tax.tsx", ["src/cart.ts", "test/cart.test.ts"], "test/Tax.test.tsx"],
    ["shop/tax.py", ["shop/cart.py", "tests/test_cart.py"], "tests/test_tax.py"], ["a/tax.go", [], "a/tax_test.go"], ["src/tax.ts", [], "src/tax.test.ts"], ["src/shop/tax.py", [], "tests/test_tax.py"],
    ["src/main/java/shop/Tax.java", ["src/main/java/shop/Cart.java", "src/test/java/shop/CartTest.java"], "src/test/java/shop/TaxTest.java"],
  ])("%s goes where its neighbours' tests are", (code, files, want) => { expect(homeOf(code, [code, ...files]).path).toBe(want); });
  it("names the file, the place, one like it and the runner, and holds the code", async () => {
    const files: Files = { "web/package.json": '{"scripts":{"test":"node --test"}}', "web/src/cart.js": "", "web/test/cart.test.js": `${NODE}test("a", () => {});`, "web/src/tax.js": "export const tax = 2;\n" };
    const a = await writeAsk(["web/src/tax.js"], project(files), io(files));
    expect(a?.intent).toBe("ask.agent");
    expect(a?.data.prompt).toContain("Write tests for `web/src/tax.js`. Put them in `web/test/tax.test.js`, written like `web/test/cart.test.js`. They run with `node --test test/tax.test.js` in `web`.");
    expect(a?.data.attachments).toEqual([{ kind: "file", title: "web/src/tax.js", text: "```js\nexport const tax = 2;\n```" }]);
  });
  it("says when the place is only the usual one, and when the runner is not known", async () => {
    const files: Files = { "src/tax.ts": "export const tax = 2;\n", "package.json": "{}" }, a = await writeAsk(["src/tax.ts"], project(files), io(files));
    expect(a?.data.prompt).toContain("This project has no tests of this kind yet, so put them in `src/tax.test.ts` unless you find a better place. Look up which test runner this project uses first.");
  });
});
