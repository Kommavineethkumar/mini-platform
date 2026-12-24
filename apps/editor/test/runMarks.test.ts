// Run and fix (Labs, `labsRun`): what in a file can run by itself, the command for it, and a run that found no test.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { typescriptLanguage } from "@codemirror/lang-javascript";
import { jsonLanguage } from "@codemirror/lang-json";
import { rustLanguage } from "@codemirror/lang-rust";
import { findTargets, type Target } from "../src/run/find";
import { runKind } from "../src/run/kind";
import { ranNothing } from "../src/run/model";
import { type Look, planFor, within } from "../src/run/plan";
import { ANY, commandLine, hasHidden, patternOf, quotePosix, quoteWindows } from "../src/run/quote";

const parsers = { js: typescriptLanguage.parser, rust: rustLanguage.parser, npm: jsonLanguage.parser };
const find = (path: string, text: string): Target[] => {
  const kind = runKind(path);
  if (!kind) return [];
  return findTargets(path, kind, text, (t) => parsers[kind as keyof typeof parsers].parse(t));
};
const names = (path: string, text: string) => find(path, text).map((t) => `${t.what} ${t.name}`);
const looking = (files: Record<string, string>): Look => ({ read: async (p) => files[p] ?? null, exists: async (p) => p in files });
const plan = async (files: Record<string, string>, path: string, pick: string, windows = false) => {
  const text = files[path] ?? "", kind = runKind(path), t = find(path, text).find((x) => x.name === pick);
  if (!kind || !t) throw new Error(`no ${pick}`);
  const p = await planFor(looking(files), path, kind, text, t, windows);
  return p && `${p.folder}: ${p.command}`;
};

const NASTY = [
  // biome-ignore lint/suspicious/noTemplateCurlyInString: what a shell must not read is the point
  "it's", "a'b'c", "''", "'", "\\", "\\'", "a\\", "\\\\'; id; '", "$(id)", "`id`", "$HOME ${HOME}", "\"q\"", "a;b|c&d", "&& id", "> /tmp/x", "!!", "!id", "a!b", "* ? [a] {a,b}", "~", "~root", "-rf", "--", "#x", "%s %PATH%",
  "=id", "^a^b", "a  b", " a ", "(x)", "é ü 漢字 😀", "'$(id)'", "\\$(id)", "'\\''", "a'\\''b;id", "$'\\n'", "<(id)", "\\!", "x=1", "@a", "",
];

describe("quoting", () => {
  it("reads plainly when nothing needs quotes", () => {
    expect(commandLine(["pnpm", "exec", "vitest", "run", "src/a-b.test.ts"])).toBe("pnpm exec vitest run src/a-b.test.ts");
    expect(commandLine(["cd", "/w/it's here"])).toBe("cd '/w/it'\\''s here'");
  });
  for (const shell of ["/bin/sh", "/bin/bash", "/bin/dash", "/bin/zsh", "/usr/bin/zsh", "/usr/bin/fish"].filter((s) => existsSync(s))) {
    it(`gives every word back as it was: ${shell}`, () => {
      const line = commandLine([process.execPath, "-e", "console.log(JSON.stringify(process.argv.slice(1)))", "--", ...NASTY]);
      const r = spawnSync(shell, ["-c", line ?? ""], { encoding: "utf8", env: { ...process.env, NODE_OPTIONS: "" } });
      expect(JSON.parse(r.stdout)).toEqual(NASTY);
    });
  }
  it.skipIf(!existsSync("/bin/bash"))("the same typed at an interactive bash, where ! means history", () => {
    const line = commandLine([process.execPath, "-e", "console.log('GOT'+JSON.stringify(process.argv.slice(1)))", "--", ...NASTY]);
    const r = spawnSync("/bin/bash", ["--norc", "--noprofile", "-i"], { encoding: "utf8", input: `set -o history -o histexpand\necho first\n${line}\nexit\n`, env: { ...process.env, NODE_OPTIONS: "" } });
    expect(JSON.parse(/^GOT(.*)$/m.exec(r.stdout)?.[1] ?? "null")).toEqual(NASTY);
  });
  it("never puts a backslash or ! inside quotes, where fish and csh read them", () => {
    for (const w of NASTY) for (const m of quotePosix(w).matchAll(/\\.|'([^']*)'/g)) expect(m[1] ?? "").not.toMatch(/[\\!]/);
  });
  it("refuses what can't be seen or would act as a key", () => {
    for (const w of ["a\nid", "a\rid", "a\tb", "\u0003", "\u001b[A", "a\u007f", "a\u0085b", "a\u202eb", "a\u200bb", "a\u2028b", "\ud800", "a\u{e0041}"]) {
      expect(hasHidden(w)).toBe(true);
      expect(commandLine(["echo", w])).toBeNull();
    }
    expect(commandLine(["echo", "x".repeat(9_000)])).toBeNull();
    expect(commandLine([])).toBeNull();
  });
  it("on Windows refuses what cmd, PowerShell and Git Bash read differently", () => {
    expect(quoteWindows("src\\a b.test.ts")).toBe('"src\\a b.test.ts"');
    for (const w of ["%PATH%", "$x", "a\"b", "a&b", "a|b", "a^b", "a'b", "a`b", "a;b", "!x!", "a<b", "a\\"]) expect(quoteWindows(w)).toBeNull();
  });
  it("makes a pattern that matches the name and holds nothing a shell reads", () => {
    for (const n of NASTY) {
      const p = patternOf(n);
      expect(p).not.toMatch(/[\\'"`$!;|&<>(){}~#%?+]/);
      expect(new RegExp(`^${p}$`).test(n)).toBe(true);
      expect(new RegExp(`^${patternOf(n, true)}$`).test(n)).toBe(true);
    }
    expect(new RegExp(`^${patternOf("a\nb")}$`).test("a\nb")).toBe(true);
    expect(patternOf(`case ${ANY} works`)).toBe("case .* works");
  });
});

describe("what can run", () => {
  const TS = [
    // biome-ignore lint/suspicious/noTemplateCurlyInString: code to be read, with a template in it
    'import { describe, it } from "vitest";', 'describe("sum", () => {', "  // it(\"not me\", () => {})", '  it("adds", () => {});', "  it.only(`it\\'s \\u0041 ${x}`, async () => {});", '  it.skip("later", () => {});',
    '  it.todo("some day");', '  it("not written");', "  it(name, () => {});", '  test.each([1])("case %i of $n", (n) => {});', '  describe.each`a`("group $a", () => { it("in", () => {}); });', "});", 'beforeEach(() => {}); test.extend({}); /x/.test("a"); re.test("a", () => {});',
    'test.describe("pw", () => { test("page", async ({ page }) => {}); });',
  ].join("\n");
  it("JavaScript: tests and groups by their names, with what is unknown until they run", () => {
    expect(names("a.test.ts", TS)).toEqual(["group sum", "test adds", "test it's A …", "test case … of …", "group group …", "group pw"]);
    const each = find("a.test.ts", TS).find((t) => t.name.startsWith("case"));
    expect(each?.spec).toEqual({ by: "js", names: ["sum", `case ${ANY} of ${ANY}`], group: false, alone: false });
  });
  it("JavaScript: a test in a group whose name is not known still has its own", () => {
    const [t] = find("a.test.js", 'describe(name, () => {\n  it("x", () => {});\n});');
    expect(t?.spec).toMatchObject({ names: [ANY, "x"] });
  });
  it("only in files that are tests, by their name or what they import", () => {
    expect(names("src/a.ts", 'it("x", () => {});')).toEqual([]);
    expect(names("src/a.ts", 'import { it } from "vitest";\nit("x", () => {});')).toEqual(["test x"]);
    expect(names("src/__tests__/a.js", 'it("x", () => {});')).toEqual(["test x"]);
    expect([runKind("a.d.ts"), runKind("a.md"), runKind("main.go")]).toEqual([null, null, null]);
  });
  it("the same name twice has two ids; unfinished code is no trouble", () => {
    const t = find("a.test.ts", 'it("x", () => {});\nit("x", () => {});\ndescribe("open", () => {\n  it("y", () => {');
    expect(t.map((x) => x.id)).toEqual(["t:x", "t:x#2", "g:open", "t:open\u0001y"]);
  });
  it("Rust: tests by any test attribute, their modules, and main where it is a program's", () => {
    const RS = '#[test]\nfn top() {}\nfn helper() {}\n#[cfg(test)]\nmod tests {\n    #[tokio::test(flavor = "x")]\n    #[ignore]\n    async fn slow() {}\n    /* #[test] fn no() {} */\n    mod deep {\n        #[rstest]\n        fn cases() {}\n    }\n}\nmod empty { fn x() {} }\nfn main() {}\n';
    expect(names("src/lib.rs", RS)).toEqual(["test top", "group tests", "test slow", "group deep", "test cases"]);
    expect(names("c/src/main.rs", "fn main() {}")).toEqual(["program main"]);
    expect([names("build.rs", "fn main() {}"), names("src/x.rs", "fn main() {}"), names("examples/a/main.rs", "fn main() {}")]).toEqual([[], [], ["program main"]]);
  });
  it("Python: functions and classes, not what is in strings, comments or other functions", () => {
    const PY = '"""\ndef test_no(): pass\n"""\n# def test_no2(): pass\ndef test_a(\n    x,\n):\n    def test_inner(): pass\n    assert 1\n\nclass TestBox(Base):\n    x = "class TestNo:"\n    async def test_b(self):\n        pass\n    def helper(self):\n        pass\n    class TestIn:\n        def test_c(self): pass\nclass Case(unittest.TestCase):\n    def test_d(self): pass\nclass Plain:\n    def test_e(self): pass\n\nif __name__ == "__main__":\n    x()\n';
    expect(names("test_a.py", PY)).toEqual(["test test_a", "group TestBox", "test test_b", "group TestIn", "test test_c", "group Case", "test test_d"]);
    expect(names("tool.py", PY)).toEqual([]);
    const box = find("test_a.py", PY)[1];
    expect(PY.slice(box?.from, box?.to).split("\n").pop()?.trim()).toBe("def test_c(self): pass");
  });
  it("Go, package.json, make and just", () => {
    expect(names("a_test.go", "func TestA(t *testing.T) {\n}\n/*\nfunc TestNo(t *testing.T) {}\n*/\nfunc Testify() {}\nfunc TestMain(m *testing.M) {}\nfunc ExampleB() {}\n")).toEqual(["test TestA", "test ExampleB"]);
    expect(names("package.json", '{\n "name": "x",\n "scripts": {\n  "a": "vitest",\n  "b:c": "x",\n  "bad": 1\n },\n "config": { "scripts": { "no": "x" } }\n}')).toEqual(["script a", "script b:c"]);
    expect(names("Makefile", "X := a\nY ::= b\n.PHONY: all\nall: b c\n\techo a: b\n%.o: x\n$(Z): y\nb c: ; @echo\nD = e:f\nlong: a \\\n more: b\n-x:\n")).toEqual(["script all", "script b", "script long"]);
    expect(names("justfile", "set shell := ['x']\nv := 'a'\nbuild:\n  x: y\ntest name='all' *rest:\nneeds what:\n@quiet: build\n")).toEqual(["script build", "script test", "script quiet"]);
  });
});

describe("the command", () => {
  const vt = { "package.json": '{"devDependencies":{"vitest":"3"}}', "pnpm-lock.yaml": "", "apps/a/package.json": '{"scripts":{"test":"vitest run"}}', "apps/a/test/x.test.ts": 'describe("it\'s `id`", () => {\n  it("$(id) 100%", () => {});\n});' };
  it("vitest in the nearest package, with a name that is only a pattern", async () => {
    expect(await plan(vt, "apps/a/test/x.test.ts", "$(id) 100%")).toBe("apps/a: pnpm exec vitest run test/x.test.ts -t '^it.s .id. ..id. 100.$'");
    expect(await plan(vt, "apps/a/test/x.test.ts", "it's `id`")).toBe("apps/a: pnpm exec vitest run test/x.test.ts -t '^it.s .id. '");
    expect(await plan(vt, "apps/a/test/x.test.ts", "$(id) 100%", true)).toBe('apps/a: pnpm exec vitest run test/x.test.ts -t "it.s .id. ..id. 100."');
  });
  it("the runner a file imports wins; a package without one looks further up", async () => {
    const T = 'it("x", () => {});';
    const f = { "package.json": '{"devDependencies":{"jest":"29"}}', "yarn.lock": "", "p/package.json": "{}", "p/a.test.js": T, "p/b.test.js": `import { it } from "node:test";\n${T}`, "p/e.spec.ts": `import { test } from "@playwright/test";\ntest("x", () => {});`, "p/c.test.ts": `import { it } from "bun:test";\n${T}` };
    expect(await plan(f, "p/a.test.js", "x")).toBe(": yarn run jest --runTestsByPath p/a.test.js -t '^x$'");
    expect(await plan(f, "p/b.test.js", "x")).toBe("p: node --test '--test-name-pattern=^x$' b.test.js");
    expect(await plan(f, "p/e.spec.ts", "x")).toBe("p: yarn run playwright test e.spec.ts -g 'e.spec.ts x( @.*)?$'");
    f["p/b.test.js"] = `import { describe, it } from "node:test";\ndescribe("a", () => { ${T} });\ndescribe("b", () => { ${T} });`;
    expect((await plan(f, "p/b.test.js", "a"))).toBe("p: node --test '--test-name-pattern=^a$' b.test.js");
    f["p/b.test.js"] = `import { describe, it } from "node:test";\ndescribe("a", () => {\n ${T}\n});\ndescribe("b", () => {\n ${T}\n});`;
    expect((await plan(f, "p/b.test.js", "x"))).toBe("p: node --test '--test-name-pattern=^a x$' b.test.js");
    expect(await plan(f, "p/c.test.ts", "x")).toBe("p: bun test ./c.test.ts -t '^x$'");
    expect(await plan({ "a.test.js": T }, "a.test.js", "x")).toBeNull();
  });
  it("a path that a second shell could read is refused behind npx and yarn", async () => {
    const f = (lock: string) => ({ "package.json": '{"devDependencies":{"vitest":"3"}}', [lock]: "", "$(id).test.js": 'it("x", () => {});' });
    expect(await plan(f("package-lock.json"), "$(id).test.js", "x")).toBeNull();
    expect(await plan(f("pnpm-lock.yaml"), "$(id).test.js", "x")).toBe(": pnpm exec vitest run '$(id).test.js' -t '^x$'");
  });
  it("a file or folder named like an option, or holding a line break", async () => {
    expect(within("a", "a/-x.py")).toBe("./-x.py");
    expect(await plan({ "a\nb/Makefile": "all:\n" }, "a\nb/Makefile", "all")).toBeNull();
  });
  it("cargo: the package, the program and the module the file is", async () => {
    const T = "#[test]\nfn works() {}\nmod t {\n  #[test]\n  fn x() {}\n}\n";
    const f = { "Cargo.toml": "[workspace]\n", "c/Cargo.toml": '[package]\nname = "my-app"\n[[bin]]\nname = "tool"\npath = "src/tool/main.rs"\n', "c/src/lib.rs": T, "c/src/a/mod.rs": T, "c/src/a/b.rs": T, "c/src/main.rs": `fn main() {}\n${T}`, "c/tests/it.rs": T, "c/examples/ex.rs": "fn main() {}", "c/src/bin/one.rs": "fn main() {}" };
    expect(await plan(f, "c/src/lib.rs", "works")).toBe("c: cargo test --lib works -- --exact");
    expect(await plan(f, "c/src/a/mod.rs", "x")).toBe("c: cargo test --lib a::t::x -- --exact");
    expect(await plan(f, "c/src/a/b.rs", "t")).toBe("c: cargo test --lib a::b::t::");
    expect(await plan(f, "c/src/main.rs", "main")).toBe("c: cargo run --bin my-app");
    expect(await plan(f, "c/src/main.rs", "works")).toBe("c: cargo test --bin my-app works -- --exact");
    expect(await plan(f, "c/tests/it.rs", "works")).toBe("c: cargo test --test it works -- --exact");
    expect(await plan(f, "c/examples/ex.rs", "main")).toBe("c: cargo run --example ex");
    expect(await plan(f, "c/src/bin/one.rs", "main")).toBe("c: cargo run --bin one");
    expect(await plan({ "Cargo.toml": '[package]\nname = "$(id)"\n', "src/main.rs": "fn main() {}" }, "src/main.rs", "main")).toBeNull();
  });
  it("pytest with the project's own Python, go, scripts, make and shell", async () => {
    const T = "class TestA:\n    def test_b(self): pass\n";
    expect(await plan({ "p/pyproject.toml": "", "p/tests/test_x.py": T }, "p/tests/test_x.py", "test_b")).toBe("p: python3 -m pytest tests/test_x.py::TestA::test_b");
    expect(await plan({ ".venv/bin/python": "", "p/pyproject.toml": "", "p/test_x.py": T }, "p/test_x.py", "test_b")).toBe("p: ../.venv/bin/python -m pytest test_x.py::TestA::test_b");
    expect(await plan({ "uv.lock": "", "test_x.py": T }, "test_x.py", "TestA")).toBe(": uv run python -m pytest test_x.py::TestA");
    expect(await plan({ "m/go.mod": "", "m/a/b/x_test.go": "func TestX(t *testing.T) {}" }, "m/a/b/x_test.go", "TestX")).toBe("m: go test -run '^TestX$' ./a/b");
    const pkg = '{"scripts":{\n"it\'s $(id)":"x",\n"-x":"x",\n"ok":"x"}}';
    expect(await plan({ "a/package.json": pkg }, "a/package.json", "it's $(id)")).toBe("a: npm run 'it'\\''s $(id)'");
    expect(await plan({ "a/package.json": pkg }, "a/package.json", "-x")).toBeNull();
    expect(await plan({ "a/Makefile": "all:\n" }, "a/Makefile", "all")).toBe("a: make all");
    expect(await plan({ "a/x.mk": "all:\n" }, "a/x.mk", "all")).toBe("a: make -f x.mk all");
    expect(await plan({ "a/package.json": '{"scripts":{\n"test":"x"}}' }, "a/package.json", "test")).toBe("a: npm test"); // as the list has it
    expect(await plan({ "requirements.txt": "", "venv/bin/python": "", "test_x.py": T }, "test_x.py", "test_b")).toBe(": venv/bin/python -m pytest test_x.py::TestA::test_b");
    expect(await plan({ "justfile": "all:\n" }, "justfile", "all")).toBe(": just all");
  });
});


describe("a run that found no test", () => {
  const cases: [string, string, boolean][] = [
    ["vitest", " Test Files  1 skipped (1)\n      Tests  2 skipped (2)\n", true],
    ["vitest", "      Tests  1 passed | 1 skipped (2)\n", false],
    ["vitest", "\u001b[2m      Tests \u001b[22m \u001b[33m2 skipped\u001b[39m\u001b[90m (2)\u001b[39m\n", true],
    ["jest", "Tests:       2 skipped, 2 total\n", true],
    ["jest", "Tests:       1 skipped, 1 passed, 2 total\n", false],
    ["cargo", "running 0 tests\n\ntest result: ok. 0 passed; 0 failed; 0 ignored; 0 measured; 1 filtered out; finished in 0.00s\n", true],
    ["cargo", "test result: ok. 1 passed; 0 failed; 0 ignored; 0 measured; 1 filtered out; finished in 0.00s\n", false],
    ["go", "ok  \tx\t0.003s [no tests to run]\n", true],
    ["go", "ok  \tx\t0.003s\n", false],
    ["node --test --test-name-pattern=^x$ a.test.js", "✔ a.test.js (135.5ms)\nℹ tests 1\nℹ suites 0\nℹ pass 1\n", true],
    ["node --test --test-name-pattern=^x$ a.test.js", "✔ x (0.5ms)\nℹ tests 1\nℹ suites 0\nℹ pass 1\n", false],
    ["playwright", "Error: No tests found.\nMake sure that arguments are regular expressions matching test files.\n", true],
    ["bun", 'error: regex "^b$" matched 0 tests. Searched 1 file (skipping 1 test) [67.00ms]\n', true],
    ["pytest", "ERROR: not found: /w/test_x.py::TestA::nope\n==== no tests ran in 0.02s ====\n", true],
    ["pytest", "ERROR: file or directory gone\n==== 1 error in 0.02s ====\n", false],
    ["any", "it broke\n", false],
  ];
  it.each(cases)("%s: %j", (command, output, nothing) => { expect(ranNothing(output, command)).toBe(nothing); });
});
