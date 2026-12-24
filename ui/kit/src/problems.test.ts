import { describe, expect, it } from "vitest";
import { countWords, findProblems, flat, PROBLEM_LIMIT, shownPath, stripAnsi, workFolder, worthReading } from "./problems";

const read = (text: string, command: string | null = "npm test", cwd = "/w") => findProblems(text.split("\n"), { command, cwd });
/** "error /w/a.ts:3:5 message" for each problem, in the order listed. */
const says = (text: string, command?: string | null, cwd?: string) => flat(read(text, command, cwd)).map(({ file, problem: p }) => `${p.kind} ${file.path}:${p.line}${p.col ? `:${p.col}` : ""} ${p.message}`);

describe("formats", () => {
  it("TypeScript, plain and pretty, with odd paths", () => {
    expect(says("src/a.ts(3,5): error TS2322: Type 'x' is not assignable.\napp/(shop)/[id]/my page.tsx(10,1): error TS1005: ';' expected.")).toEqual([
      "error /w/src/a.ts:3:5 Type 'x' is not assignable. (TS2322)", "error /w/app/(shop)/[id]/my page.tsx:10:1 ';' expected. (TS1005)"]);
    expect(says("\u001b[96msrc/a.ts\u001b[0m:\u001b[93m3\u001b[0m:\u001b[93m5\u001b[0m - \u001b[91merror\u001b[0m\u001b[90m TS2322: \u001b[0mNo.\n\n3 let x\n\nFound 1 error in src/a.ts:3")).toEqual(["error /w/src/a.ts:3:5 No. (TS2322)"]);
    expect(says("Program.cs(3,5): error CS0103: The name 'x' does not exist [/w/App.csproj]", "dotnet build")).toEqual(["error /w/Program.cs:3:5 The name 'x' does not exist (CS0103)"]);
  });

  it("eslint: rows under a file, and no rows without one", () => {
    const out = "\n/w/src/a.js\n  12:4   error    'x' is not defined   no-undef\n  2:1   warning  Unexpected console statement   no-console\n\n/w/src/b.js\n  1:1  error  Parsing error: Unexpected token\n\n✖ 3 problems (2 errors, 1 warning)\n";
    expect(says(out, "npx eslint .")).toEqual([
      "error /w/src/a.js:12:4 'x' is not defined (no-undef)", "warning /w/src/a.js:2:1 Unexpected console statement (no-console)", "error /w/src/b.js:1:1 Parsing error: Unexpected token"]);
    expect(says("some words\n  12:4  error  lost  rule")).toEqual([]);
  });

  it("Rust: the place under the message, not the places of its notes; panics; the workspace's root", () => {
    const out = "warning: unused variable: `x`\n --> src/lib.rs:2:9\n  |\n2 |     let x = 1;\n\nerror[E0308]: mismatched types\n   --> crates/x/src/a.rs:3:5\n    |\nnote: defined here\n   --> crates/x/src/b.rs:9:1\n\nerror: could not compile `x` (lib) due to 1 previous error";
    expect(says(out, "cargo build", "/w/crates/x")).toEqual(["error /w/crates/x/src/a.rs:3:5 mismatched types", "warning /w/crates/x/src/lib.rs:2:9 unused variable: `x`"]);
    expect(says("thread 'tests::a' panicked at src/lib.rs:10:5:\nassertion `left == right` failed\n  left: 1", "cargo test")).toEqual(["error /w/src/lib.rs:10:5 assertion `left == right` failed"]);
    expect(says("thread 'main' panicked at /rustc/abc/library/core/src/option.rs:10:5:\nx", "cargo run")).toEqual([]);
  });

  it("C, make's folders, mypy and Python linters", () => {
    expect(says("make[1]: Entering directory '/w/lib'\na.c:3:5: error: expected ';'\na.c:9: warning: old gcc\nmake[1]: *** [Makefile:4: a.o] Error 1\nmake[1]: Leaving directory '/w/lib'\nb.h:1:1: fatal error: nope.h: No such file\nMakefile:12: *** missing separator.  Stop.", "make")).toEqual([
      "error /w/lib/a.c:3:5 expected ';'", "warning /w/lib/a.c:9 old gcc", "error /w/b.h:1:1 nope.h: No such file", "error /w/Makefile:12 missing separator.  Stop."]);
    expect(says("app/a.py:3: error: Name \"x\" is not defined  [name-defined]\napp/a.py:4:1: F401 'os' imported but unused", "mypy app")).toEqual([
      "error /w/app/a.py:3 Name \"x\" is not defined  [name-defined]", "error /w/app/a.py:4:1 F401 'os' imported but unused"]);
  });

  it("Go", () => {
    expect(says("# example.com/x\n./a.go:3:5: undefined: foo\nvet: cmd/b.go:7:2: declared and not used: y", "go build ./...")).toEqual(["error /w/a.go:3:5 undefined: foo", "error /w/cmd/b.go:7:2 declared and not used: y"]);
    expect(says("--- FAIL: TestX (0.00s)\n    x_test.go:12: want 1", "go test ./...")).toEqual([]); // it does not say which package's folder
  });

  it("Python: the person's last frame and the exception, a syntax error, and pytest", () => {
    const trace = "Traceback (most recent call last):\n  File \"main.py\", line 3, in <module>\n    run()\n  File \"/w/app/run.py\", line 8, in run\n    json.loads(x)\n  File \"/usr/lib/python3.12/json/__init__.py\", line 346, in loads\n    return x\njson.decoder.JSONDecodeError: Expecting value: line 1 column 1 (char 0)";
    expect(says(trace, "python main.py")).toEqual(["error /w/app/run.py:8 json.decoder.JSONDecodeError: Expecting value: line 1 column 1 (char 0)"]);
    expect(says("  File \"a.py\", line 3\n    x = = 1\n        ^\nSyntaxError: invalid syntax", "python a.py")).toEqual(["error /w/a.py:3 SyntaxError: invalid syntax"]);
    expect(says("Traceback (most recent call last):\n  File \"a.py\", line 3, in <module>\n    sleep()\nKeyboardInterrupt", "python a.py")).toEqual([]);
    expect(says("    def test_a():\n>       assert add(1, 1) == 3\nE       assert 2 == 3\nE        +  where 2 = add(1, 1)\n\ntests/test_a.py:12: AssertionError\n=== short test summary ===\nFAILED tests/test_a.py::test_a - assert 2 == 3", "pytest")).toEqual(["error /w/tests/test_a.py:12 assert 2 == 3"]);
  });

  it("node: a syntax error's place is above it, and an assertion says its values", () => {
    expect(says("file:///w/src/a.mjs:3\n  const x = ;\n            ^\n\nSyntaxError: Unexpected token ';'\n    at compileSourceTextModule (node:internal/modules/esm/utils:346:16)\n\nNode.js v22", "node src/a.mjs")).toEqual(["error /w/src/a.mjs:3:13 SyntaxError: Unexpected token ';'"]);
    expect(says("/w/a.js:9\nfoo()\n^\n\nReferenceError: foo is not defined\n    at Object.<anonymous> (/w/a.js:9:1)", "node a.js")).toEqual(["error /w/a.js:9:1 ReferenceError: foo is not defined"]);
    const tested = (more: string) => `✖ adds (1.5ms)\n  AssertionError [ERR_ASSERTION]: Expected values to be strictly ${more}\n\n      at TestContext.<anonymous> (file:///w/test/a.test.js:6:10)\n      at Test.run (node:internal/test_runner/test:1047:25)`;
    expect(says(tested("equal:\n\n  -3 !== 3"))).toEqual(["error /w/test/a.test.js:6:10 AssertionError: Expected values to be strictly equal: -3 !== 3"]);
    expect(says("✖ adds (1.5ms)\n  AssertionError [ERR_ASSERTION]: The input did not match the regular expression /free/. Input:\n\n  'x'\n\n      at TestContext.<anonymous> (file:///w/test/a.test.js:6:10)\n")).toEqual(["error /w/test/a.test.js:6:10 AssertionError: The input did not match the regular expression /free/"]);
    expect(says(tested("deep-equal:\n+ actual - expected\n\n+ [1]\n- [2]"))).toEqual(["error /w/test/a.test.js:6:10 AssertionError: Expected values to be strictly deep-equal"]);
  });

  it("vitest, jest and node: the first line of the stack that is the person's own", () => {
    expect(says(" FAIL  test/a.test.ts > adds\nAssertionError: expected 2 to be 3 // Object.is equality\n\n- Expected\n+ Received\n\n ❯ test/a.test.ts:5:15\n      3| it\n ❯ helper src/h.ts:1:1\n\n ❯ test/b.test.ts (3 tests | 1 failed)")).toEqual(["error /w/test/a.test.ts:5:15 AssertionError: expected 2 to be 3 // Object.is equality"]);
    expect(says("  ● math › adds\n\n    expect(received).toBe(expected) // Object.is equality\n\n    Expected: 3\n\n      at Object.toBe (src/a.test.ts:12:5)\n      at new Promise (<anonymous>)\n\n  ● math › throws\n\n    TypeError: x is not a function\n\n      at node_modules/lib/index.js:3:1\n      at Object.<anonymous> (src/b.test.ts:4:9)")).toEqual([
      "error /w/src/a.test.ts:12:5 expect(received).toBe(expected) // Object.is equality", "error /w/src/b.test.ts:4:9 TypeError: x is not a function"]);
    expect(says("/w/a.js:3\n  throw new Error('no')\n\nError: no\n    at run (/w/a.js:3:9)\n    at node:internal/main:1:1\n\nTypeError [ERR_X]: bad\n    at file:///w/b.mjs:7:3", "node a.js")).toEqual(["error /w/a.js:3:9 Error: no", "error /w/b.mjs:7:3 TypeError: bad"]);
  });

  it("esbuild", () => {
    expect(says("✘ [ERROR] Could not resolve \"./x\"\n\n    src/main.ts:1:18:\n      1 │ import", "vite build")).toEqual(["error /w/src/main.ts:1:18 Could not resolve \"./x\""]);
  });
});

describe("what is not a problem", () => {
  it("leaves plain mentions, addresses, times and logs alone", () => {
    expect(says([
      "Listening on http://localhost:3000/a.ts:3:5", "10:33:12 GET /index.html:1:1", "see src/a.ts:3:5 for details", "at 12:30: error: clock", "GET https://x.dev/a.js:10:2: error: no",
      "src/a.ts:3:5", "Copied a.ts(3,5): done", "    at Object.log (src/a.js:3:9)", "web:build: src/a.ts(3,5): error TS1: x", "web-1  | src/a.ts(3,5): error TS1: x", " --> src/a.rs:1:1", "warning: something",
      "<stdin>:3:5: error: x", "a.ts(0,5): error TS1: line zero", "",
    ].join("\n"))).toEqual([]);
  });

  it("leaves out code the person did not write", () => {
    expect(says("node_modules/x/a.ts(3,5): error TS1: x\n/usr/include/stdio.h:3:5: error: x\n/w/.venv/lib/python3.12/site-packages/x.py:3: error: x")).toEqual([]);
  });

  it("does not read commands that only show text, that run elsewhere, or that the person stopped", () => {
    for (const c of ["grep -rn error: src", "rg foo", "git grep x", "git diff --exit-code", "ssh box make", "docker build .", "FOO=1 sudo cat log", "bash", "zsh -l", "/usr/bin/less x", "claude"]) expect(worthReading(c, 1), c).toBe(false);
    for (const c of ["npm test", "git commit -m x", "FOO=1 make", "bash build.sh", "sh -c 'tsc'", null]) expect(worthReading(c, 2), String(c)).toBe(true);
    for (const exit of [0, 130, 143, null]) expect(worthReading("npm test", exit)).toBe(false);
  });
});

describe("folders", () => {
  it("follows cd at the start of the line and gives up on what it cannot know", () => {
    expect(workFolder("npm test", "/w")).toBe("/w");
    expect(workFolder("cd web && cd \"my app\"; npx tsc", "/w")).toBe("/w/web/my app");
    expect(workFolder("(cd ../x && make)", "/w")).toBe("/x");
    expect(workFolder("npm --prefix web run build", "/w")).toBe("/w/web");
    for (const c of ["cd ~/x && make", "cd - && make", "cd $DIR && make", "pushd web && make", "yarn workspace web build", "pnpm --filter web test", "pnpm -r test", "npm run build -w web"]) expect(workFolder(c, "/w"), c).toBeNull();
    expect(workFolder("make", "")).toBeNull();
  });
  it("uses only absolute paths when the folder is not known", () => {
    expect(says("src/a.ts(3,5): error TS1: x\n/w/web/src/b.ts(3,5): error TS1: y", "yarn workspace web build")).toEqual(["error /w/web/src/b.ts:3:5 y (TS1)"]);
  });
  it("uses only absolute paths when it was not told what ran", () => {
    expect(workFolder(null, "/w")).toBeNull();
    expect(says("src/a.ts(3,5): error TS1: x\n/w/src/b.ts(3,5): error TS1: y", null)).toEqual(["error /w/src/b.ts:3:5 y (TS1)"]);
  });
  it("takes the folder pnpm prints, for one package and across packages", () => {
    expect(says("\n> @x/web@1.0.0 typecheck /w/apps/web\n> tsc --noEmit\n\nsrc/a.ts(3,5): error TS1: x", "pnpm --filter web typecheck")).toEqual(["error /w/apps/web/src/a.ts:3:5 x (TS1)"]);
    expect(says("Scope: 2 of 3 workspace projects\napps/web typecheck$ tsc\napps/web typecheck: src/a.ts(3,5): error TS1: x\nweb typecheck: src/a.ts(3,5): error TS1: x", "pnpm -r typecheck")).toEqual(["error /w/apps/web/src/a.ts:3:5 x (TS1)"]);
  });
  it("shows a path from the command's folder", () => {
    expect(shownPath("/w/src/a.ts", "/w")).toBe("src/a.ts");
    expect(shownPath("/web/a.ts", "/w")).toBe("/web/a.ts");
  });
});

describe("the list", () => {
  it("drops repeats, puts files with errors first and errors before warnings, and stops at 100", () => {
    const out = "b.c:9:1: warning: w\na.c:7:1: warning: w\na.c:3:1: error: e\na.c:3:1: error: e\na.c:1:1: error: first";
    expect(says(out, "make")).toEqual(["error /w/a.c:1:1 first", "error /w/a.c:3:1 e", "warning /w/a.c:7:1 w", "warning /w/b.c:9:1 w"]);
    expect(read(out, "make")).toMatchObject({ errors: 2, warnings: 2, total: 4, more: false });
    const many = read(Array.from({ length: 150 }, (_, i) => `a.c:${i + 1}:1: error: e`).join("\n"), "make");
    expect(many).toMatchObject({ total: PROBLEM_LIMIT, more: true });
    expect(countWords(many)).toBe("100+ errors");
  });
  it("counts in words", () => {
    expect(countWords({ errors: 1, warnings: 4, more: false })).toBe("1 error");
    expect(countWords({ errors: 0, warnings: 2, more: false })).toBe("2 warnings");
  });
  it("takes colour and links out of the text", () => {
    expect(stripAnsi("\u001b[1;31ma\u001b[0m \u001b]8;;file:///x\u001b\\b\u001b]8;;\u0007c")).toBe("a bc");
  });
  it("stays quick on a very long line of spaces", () => {
    const t = Date.now();
    read(`a${" ".repeat(400_000)}b\n12:4 error ${"  ".repeat(200_000)}b`);
    expect(Date.now() - t).toBeLessThan(1000);
  });
  it("stays quick on long lines without spaces or places", () => {
    const t = Date.now();
    read(Array.from({ length: 200 }, () => "a/".repeat(3000)).concat("x.".repeat(8000), "  File ".repeat(2000)).join("\n"));
    expect(Date.now() - t).toBeLessThan(2000);
  });
});

describe("npm's scripts, by the folder npm says it ran them in", () => {
  const ran = (name: string, dir: string | null) => [`> @shop/${name}@0.1.0 typecheck`, "> tsc --noEmit", "", "src/cart.ts(3,5): error TS1: x", "", ...(dir ? ["npm error Lifecycle script `typecheck` failed with error:", "npm error code 2", `npm error path ${dir}`, `npm error workspace @shop/${name}@0.1.0`, `npm error location ${dir}`] : [])].join("\n");
  it("takes each package's own, for a package named on the line and across all of them", () => {
    expect(says(ran("cart", "/w/packages/cart"), "npm run typecheck -w @shop/cart")).toEqual(["error /w/packages/cart/src/cart.ts:3:5 x (TS1)"]);
    expect(says(`${ran("cart", "/w/packages/cart")}\n\n${ran("web", "/w/packages/web")}`, "npm run typecheck -ws")).toEqual(["error /w/packages/cart/src/cart.ts:3:5 x (TS1)", "error /w/packages/web/src/cart.ts:3:5 x (TS1)"]);
  });
  it("from a folder further down, where npm goes up to the package", () => {
    expect(says(ran("cart", "/w/packages/cart"), "npm run typecheck", "/w/packages/cart/src")).toEqual(["error /w/packages/cart/src/cart.ts:3:5 x (TS1)"]);
  });
  it("never gives one package's folder to another that did not say", () => {
    expect(says(`${ran("cart", null)}\n${ran("web", "/w/packages/web")}`, "npm run typecheck -ws")).toEqual(["error /w/packages/web/src/cart.ts:3:5 x (TS1)"]);
    expect(says(ran("cart", "/w/packages/cart"), null)).toEqual([]);
  });
});
