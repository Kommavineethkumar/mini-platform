// "Run" on a test: which tests a file holds, and the exact line that runs one of them with the project's own runner.
import { describe, expect, it } from "vitest";
import type { ProjectReader } from "../../terminal/src/projectCommands";
import { mayHoldTests } from "../src/scripts/testFiles";
import { placeInCrate, testRunsFor } from "../src/scripts/testRuns";
import { goTests, jsTests, pythonTests, rustTests } from "../src/scripts/testsIn";

const project = (files: Record<string, string>): ProjectReader => ({
  names: async (folder) => {
    const at = folder ? `${folder}/` : "", out = new Set<string>();
    for (const p of Object.keys(files)) if (p.startsWith(at) && p !== at) out.add(p.slice(at.length).split("/")[0] ?? "");
    return [...out];
  },
  read: async (path) => files[path] ?? null,
});
const find = async (files: Record<string, string>, path: string, o = {}) => (await testRunsFor(path, project(files), o))?.(files[path] ?? "") ?? [];
const lines = async (files: Record<string, string>, path: string, o = {}) => (await find(files, path, o)).map((r) => `${r.line} ${r.folder ? `${r.folder}: ` : ""}${r.command}`);
const pkg = (...deps: string[]) => JSON.stringify({ devDependencies: Object.fromEntries(deps.map((d) => [d, "1"])) });
const JS_WORDS = ["test", "it", "describe"];
const names = (text: string, words = JS_WORDS) => jsTests(text, words).map((t) => `${t.line} ${[...t.path, t.name].join(" > ")}${t.kind === "group" ? " (group)" : ""}`);

const CART = `import { describe, it } from "vitest";
describe("cart", () => {
  it("adds up (2 + 2)", () => {});
  describe('odd "names"', () => {
    it('it\\'s $5', async () => {});
  });
});
it.only("alone", () => {});
`;

describe("the tests in a JavaScript or TypeScript file", () => {
  it("finds tests and groups, with the groups around them", () => {
    expect(names(CART)).toEqual(["2 cart (group)", "3 cart > adds up (2 + 2)", '4 cart > odd "names" (group)', `5 cart > odd "names" > it's $5`, "8 alone"]);
  });
  it("leaves out a name only the program knows, and everything in a group named that way", () => {
    // biome-ignore lint/suspicious/noTemplateCurlyInString: the text of a file, not a template
    expect(names("it(`total ${n}`, f);\nit(name, f);\nit('a' + b, f);\ndescribe(Cart, () => {\n it('x', f);\n});\nit('last', f);")).toEqual(["7 last"]);
    expect(names("describe.each([1, 2])('n %s', (n) => {\n it('x', () => {});\n});\nit.each`a\n1`('y', f);\nit('last', f);")).toEqual(["6 last"]);
    expect(names("it.skip('a', f);\nit.todo('b');\ndescribe.skip('c', () => { it('d', f); });\nxit('e', f);")).toEqual([]);
    expect(names("function shared() {\n it('x', f);\n}\nconst more = () => {\n it('y', f);\n};\ndescribe('a', shared);\ndescribe('b', function () {\n it('z', f);\n});")).toEqual(["7 a (group)", "8 b (group)", "9 b > z"]);
  });
  it("is not taken in by strings, remarks, patterns, templates and tags", () => {
    // biome-ignore lint/suspicious/noTemplateCurlyInString: the text of a file, not a template
    expect(names("// it('a', f)\n/* it('b', f) */\nconst s = \"it('c', f)\", t = `it('d', ${it2('e')}) ( {`;\nconst r = /['\"({]/.test(x);\nregex.test('q', 1);\nit('real', f);")).toEqual(["6 real"]);
    expect(names("it('shows', () => {\n  render(<p>Don't</p>);\n  render(<b>{x}</b>);\n});\nit('next', f);")).toEqual(["1 shows", "5 next"]);
  });
  it("stops where the brackets stop making sense", () => {
    expect(names("it('a', f);\nfoo(});\nit('b', f);")).toEqual(["1 a"]);
  });
});

describe("the line for one test", () => {
  it("Vitest: by its whole name, from its package, with the project's package manager", async () => {
    const files = { "pnpm-lock.yaml": "", "package.json": pkg("typescript"), "packages/shop/package.json": pkg("vitest"), "packages/shop/src/cart.test.ts": CART };
    expect(await lines(files, "packages/shop/src/cart.test.ts")).toEqual([
      "2 packages/shop: pnpm exec vitest run src/cart.test.ts -t '^ ?cart '",
      "3 packages/shop: pnpm exec vitest run src/cart.test.ts -t '^ ?cart adds up \\(2 \\+ 2\\)$'",
      `4 packages/shop: pnpm exec vitest run src/cart.test.ts -t '^ ?cart odd "names" '`,
      `5 packages/shop: pnpm exec vitest run src/cart.test.ts -t '^ ?cart odd "names" it'\\''s \\$5$'`,
      "8 packages/shop: pnpm exec vitest run src/cart.test.ts -t '^ ?alone$'",
      "1 packages/shop: pnpm exec vitest run src/cart.test.ts",
    ]);
  });
  it("Jest, Mocha and Node's own runner", async () => {
    const text = "\ndescribe('a', () => {\n it('b', f);\n});";
    expect(await lines({ "package.json": pkg("jest"), "src/[id].test.js": text }, "src/[id].test.js")).toEqual(["2 npx jest --runTestsByPath 'src/[id].test.js' -t '^a '", "3 npx jest --runTestsByPath 'src/[id].test.js' -t '^a b$'", "1 npx jest --runTestsByPath 'src/[id].test.js'"]);
    expect(await lines({ "yarn.lock": "", "package.json": pkg("mocha"), "test/a.js": text }, "test/a.js")).toEqual(["2 yarn mocha test/a.js -g '^a '", "3 yarn mocha test/a.js -g '^a b$'", "1 yarn mocha test/a.js"]);
    const own = `import { describe, it } from "node:test";${text}`;
    expect(await lines({ "a.test.mjs": own }, "a.test.mjs")).toEqual(["2 node --test --test-name-pattern '^a$' a.test.mjs", "3 node --test --test-name-pattern '^a b$' a.test.mjs", "1 node --test a.test.mjs"]);
    expect((await lines({ "package.json": pkg("tsx"), "a.test.ts": own }, "a.test.ts"))[1]).toBe("3 npx tsx --test --test-name-pattern '^a b$' a.test.ts");
  });
  it("Playwright: by the line", async () => {
    const text = 'import { test } from "@playwright/test";\ntest.describe("cart", () => {\n  test("pays", async () => {});\n});';
    expect(await lines({ "package.json": pkg("@playwright/test", "vitest"), "e2e/cart.spec.ts": text }, "e2e/cart.spec.ts")).toEqual(["2 npx playwright test e2e/cart.spec.ts:2", "3 npx playwright test e2e/cart.spec.ts:3", "1 npx playwright test e2e/cart.spec.ts"]);
    // The project's own fixtures hand the word on.
    expect((await lines({ "package.json": pkg("@playwright/test"), "e2e/a.spec.ts": 'import { test } from "./fixtures";\ntest("pays", f);' }, "e2e/a.spec.ts"))[0]).toBe("2 npx playwright test e2e/a.spec.ts:2");
  });
  it("offers nothing when two runners could be meant, or none is there", async () => {
    const text = "\nit('a', f);";
    expect(await lines({ "package.json": pkg("jest", "vitest"), "a.test.js": text }, "a.test.js")).toEqual([]);
    expect(await lines({ "package.json": pkg("vitest", "@playwright/test"), "a.spec.ts": "import { test } from './fixtures';\ntest('a', f);" }, "a.spec.ts")).toEqual([]);
    expect(await lines({ "package.json": pkg("react-scripts"), "a.test.js": text }, "a.test.js")).toEqual([]);
    expect(await lines({ "package.json": pkg("vitest"), "a.test.js": "import { it } from 'bun:test';\nit('a', f);" }, "a.test.js")).toEqual([]);
    expect(await lines({ "package.json": pkg("vitest"), "a.test.js": "// nothing yet\n" }, "a.test.js")).toEqual([]);
  });
  it("offers only what the shell can take", async () => {
    const plain = (w: string) => (/^[\w./:-]+$/.test(w) ? w : null);
    expect(await lines({ "package.json": pkg("vitest"), "a.test.js": "\nit('a', f);" }, "a.test.js", { quote: plain })).toEqual(["1 npx vitest run a.test.js"]);
  });
});

describe("Python", () => {
  const TEXT = `"""def test_no(): pass"""
import pytest

def helper():
    def test_inner(): pass

def test_total():
    pass

class TestCart:
    @pytest.mark.slow
    async def test_adds(self):
        pass

class TestBuilt:
    def __init__(self): pass
    def test_no(self): pass
`;
  it("pytest, by the test's own address", async () => {
    expect(await lines({ "pyproject.toml": "", "uv.lock": "", "tests/test_cart.py": TEXT }, "tests/test_cart.py")).toEqual([
      "7 uv run python -m pytest tests/test_cart.py::test_total", "10 uv run python -m pytest tests/test_cart.py::TestCart", "12 uv run python -m pytest tests/test_cart.py::TestCart::test_adds", "1 uv run python -m pytest tests/test_cart.py",
    ]);
  });
  it("unittest, when nothing says pytest", async () => {
    const text = "import unittest\n\nclass CartTest(unittest.TestCase):\n    def test_adds(self):\n        pass\n    def helper(self): pass\n";
    expect(await lines({ "setup.py": "", "tests/test_cart.py": text }, "tests/test_cart.py")).toEqual(["3 python3 -m unittest tests.test_cart.CartTest", "4 python3 -m unittest tests.test_cart.CartTest.test_adds", "1 python3 -m unittest tests.test_cart"]);
    expect(await lines({ "test/test_cart.py": text }, "test/test_cart.py")).toEqual([]);
    expect(await lines({ "requirements.txt": "pytest\n", "tests/test_cart.py": text }, "tests/test_cart.py")).toContain("4 python3 -m pytest tests/test_cart.py::CartTest::test_adds");
    expect(await lines({ "test_a.py": "def test_a(): pass\n" }, "test_a.py")).toEqual([]);
  });
  it("reads classes and strings", () => {
    expect(pythonTests("class A(\n    Base\n):\n    def test_x(self): pass\nif x:\n    def test_y(): pass\n", () => true)).toEqual([]);
  });
});

describe("Rust", () => {
  const TEXT = `fn helper<'a>(s: &'a str) -> char { '{' }
#[cfg(test)]
mod tests {
    use super::*;
    // #[test] fn no() {}
    #[test]
    fn adds() { assert_eq!("}", r#"}"#); }
    #[tokio::test(flavor = "multi_thread")]
    #[should_panic]
    async fn waits() {}
    #[test]
    #[ignore]
    fn slow() {}
    #[cfg(unix)]
    #[test]
    fn some_systems() {}
    fn plain() {}
}
`;
  it("by its module path, from the workspace's folder", async () => {
    const files = { "Cargo.toml": '[workspace]\nmembers = ["crates/*"]', "crates/core/Cargo.toml": '[package]\nversion = "1"\nname = "mini-core"\n[dependencies]\n', "crates/core/src/cart/sum.rs": TEXT };
    expect(await lines(files, "crates/core/src/cart/sum.rs")).toEqual(["3 cargo test -p mini-core cart::sum::tests::", "7 cargo test -p mini-core cart::sum::tests::adds -- --exact", "10 cargo test -p mini-core cart::sum::tests::waits -- --exact"]);
  });
  it("a crate alone, a program of its own, and a file of tests", async () => {
    const files = (path: string, more = "") => ({ "Cargo.toml": `[package]\nname = "x"\n${more}`, [path]: "#[test]\nfn a() {}\n" });
    expect(await lines(files("src/lib.rs"), "src/lib.rs")).toEqual(["2 cargo test a -- --exact"]);
    expect(await lines(files("src/bin/tool.rs"), "src/bin/tool.rs")).toEqual(["2 cargo test --bin tool a -- --exact"]);
    expect(await lines(files("tests/pay.rs"), "tests/pay.rs")).toEqual(["2 cargo test --test pay a -- --exact", "1 cargo test --test pay"]);
    expect(await lines(files("src/lib.rs", '[lib]\npath = "src/other.rs"\n'), "src/lib.rs")).toEqual([]);
    for (const p of ["benches/a.rs", "tests/common/mod.rs", "build.rs"]) expect(placeInCrate(p)).toBeNull();
  });
  it("leaves what a macro writes", () => { expect(rustTests("macro_rules! t { () => { #[test] fn a() {} } }\n#[test_case(1)]\nfn b() {}")).toEqual([]); });
});

describe("Go", () => {
  it("by name, in its folder", async () => {
    const files = { "go.mod": "module x", "cart/cart_test.go": 'package cart\n\nfunc TestMain(m *testing.M) {}\nfunc TestAdds(t *testing.T) {}\nfunc Testing(t *testing.T) {}\nfunc FuzzSum(f *testing.F) {}\nvar s = `\nfunc TestNo(t *testing.T) {}`\n' };
    expect(await lines(files, "cart/cart_test.go")).toEqual(["4 go test ./cart -run '^TestAdds$'", "6 go test ./cart -run '^FuzzSum$'", "1 go test ./cart -run '^(TestAdds|FuzzSum)$'"]);
    expect(goTests("//go:build slow\n\npackage a\nfunc TestA(t *testing.T) {}")).toEqual([]);
  });
});

it("knows where each one ends, so the caret anywhere in it counts", () => {
  const ends = (list: { name: string; line: number; end: number }[]) => list.map((t) => `${t.name} ${t.line}-${t.end}`);
  expect(ends(jsTests(CART, JS_WORDS))).toEqual(["cart 2-7", "adds up (2 + 2) 3-3", 'odd "names" 4-6', "it's $5 5-5", "alone 8-8"]);
  expect(ends(pythonTests("class TestA:\n    def test_a(self):\n        x = 1\n\n        y = 2\n\n    def test_b(self): pass\n\ndef test_c():\n    pass\n", () => true))).toEqual(["TestA 1-7", "test_a 2-5", "test_b 7-7", "test_c 9-10"]);
  expect(ends(rustTests("mod tests {\n#[test]\nfn a() {\n if x { }\n}\n}\n"))).toEqual(["tests 1-6", "a 3-5"]);
  expect(ends(goTests("func TestA(t *testing.T) {\n\tif x {\n\t}\n}\nfunc TestB(t *testing.T) {}\n"))).toEqual(["TestA 1-4", "TestB 5-5"]);
});

it("knows by a file's name whether it is worth a look", () => {
  expect(["a.test.tsx", "src/__tests__/a.js", "test/a.mjs", "test_a.py", "a_test.py", "a_test.go", "src/a.rs"].filter((p) => !mayHoldTests(p))).toEqual([]);
  expect(["a.ts", "test/a.d.ts", "conftest.py", "a.go", "test/data.json", "tests.py"].filter(mayHoldTests)).toEqual([]);
});
