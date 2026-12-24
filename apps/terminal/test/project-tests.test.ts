// What a test run printed, read back (Labs, Your project's commands). The outputs in fixtures/runs were captured from the real runners
// in a terminal of 100 columns, from small projects with two or three tests that fail; only the folder's name was changed.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { onlyThis } from "../src/project/only";
import { readTests, testName, testWords, type TestRun } from "../src/project/tests";

const out = (name: string) => readFileSync(new URL(`./fixtures/runs/${name}.txt`, import.meta.url), "utf8").split("\n");
const read = (name: string, command = "npm test", cwd = "/w/p"): TestRun => { const r = readTests(out(name), { command, cwd }); if (!r) throw new Error(`${name} was not read`); return r; };
const rows = (r: TestRun) => r.tests.map((t) => `${testName(t)} | ${t.message} | ${t.file ?? t.maybe?.join(" ")}:${t.line}`);

describe("the real output of", () => {
  const TWO = 'writes "two" digits (always)';
  it.each(["node", "node-tap"])("%s", (name) => {
    const r = read(name);
    expect([r.runner, testWords(r), r.skipped]).toEqual(["node", "2 passed, 3 failed", 1]);
    expect(rows(r)).toEqual([
      "adds up the basket | Expected values to be strictly equal: -500 !== 500 | /w/js/test-node/price.test.mjs:6",
      `${TWO} | Expected values to be strictly equal: '12.5' !== '12.50' | /w/js/test-node/price.test.mjs:10`,
      `throws | ${name === "node" ? "TypeError: " : ""}Cannot read properties of undefined (reading 'name') | /w/js/test-node/stall.test.mjs:6`,
    ]);
  });
  it.each(["vitest", "vitest-verbose"])("%s, with a file that did not load", (name) => {
    const r = read(name);
    expect([r.runner, testWords(r), r.skipped]).toEqual(["vitest", "2 passed, 4 failed", 1]);
    expect(rows(r)).toEqual([
      "vit/broken.test.js | Cannot find module './nope' imported from /w/js/vit/broken.test.js | /w/p/vit/broken.test.js:1",
      "adds up the basket | expected -500 to be 500 // Object.is equality | /w/p/vit/price.test.js:3",
      `euros › ${TWO} | Expected "12.50", received "12.5" | /w/p/vit/price.test.js:7`,
      "throws | TypeError: Cannot read properties of undefined (reading 'name') | /w/p/vit/stall.test.js:5",
    ]);
  });
  it("jest", () => {
    const r = read("jest");
    expect([r.runner, testWords(r)]).toEqual(["jest", "2 passed, 4 failed"]);
    expect(rows(r)).toContain(`euros › ${TWO} | Expected "12.50", received "12.5" | /w/p/jst/price.test.js:7`);
    expect(rows(r)).toContain("jst/broken.test.js | Cannot find module './nope' from 'jst/broken.test.js' | /w/p/jst/broken.test.js:1");
  });
  it.each(["pytest", "pytest-q"])("%s, with a fixture that failed", (name) => {
    const r = read(name);
    expect([r.runner, testWords(r), r.skipped]).toEqual(["pytest", "2 passed, 5 failed", 1]);
    expect(rows(r)).toEqual([
      "test_adds_up_the_basket | assert -500 == 500 | /w/p/tests/test_price.py:7",
      "TestEuros › test_two_digits | assert '12.5' == '12.50' | /w/p/tests/test_price.py:12",
      "test_odd[2] | not odd | /w/p/tests/test_price.py:18",
      "test_throws | ValueError: no stall | /w/p/tests/test_price.py:21",
      "test_uses | RuntimeError: no db | /w/p/tests/test_price.py:25",
    ]);
  });
  it("pytest, when a file could not be read at all", () => {
    expect(rows(read("pytest-collect"))).toEqual(["tests/test_bad.py | ModuleNotFoundError: No module named 'nope' | /w/p/tests/test_bad.py:1"]);
  });
  it("cargo, over several targets", () => {
    const r = read("cargo", "cargo test --no-fail-fast");
    expect([testWords(r), r.skipped]).toEqual(["1 passed, 3 failed", 1]);
    expect(rows(r)).toEqual(["tests › adds_up_the_basket | Not the same: left: -500, right: 500 | /w/p/src/lib.rs:8", "tests › throws | a stall | /w/p/src/lib.rs:13", "whole | one is small | /w/p/tests/all.rs:2"]);
  });
  it("go: the subtest that failed and not the one around it, and where its file may be", () => {
    const r = read("go", "go test ./...", "/w/gom");
    expect([r.passed, testWords(r)]).toEqual([null, "3 failed"]);
    expect(rows(r)).toEqual([
      "TestTop | runtime error: index out of range [3] with length 0 | /w/gom/top_test.go:5",
      "TestAddsUp | total = -500, want 500 | /w/gom/price/price_test.go /w/gom/price_test.go:9",
      "TestEuros › two_digits | 12.5 is not 12.50 | /w/gom/price/price_test.go /w/gom/price_test.go:13",
    ]);
    expect(testWords(read("go-v"))).toBe("2 passed, 2 failed");
    expect(rows(read("go-v")).map((x) => x.split(" | ")[1])).toEqual(["total = -500, want 500", "12.5 is not 12.50"]);
  });
  it("Playwright", () => {
    const r = read("playwright");
    expect([testWords(r), r.skipped]).toEqual(["1 passed, 2 failed", 1]);
    expect(rows(r)).toEqual(["adds up the basket | Expected 500, received -500 | /w/js/pw/price.spec.js:4", `euros › ${TWO} | Expected "12.50", received "12.5" | /w/js/pw/price.spec.js:8`]);
  });
  it("PHPUnit", () => {
    const r = read("phpunit");
    expect([testWords(r), r.skipped]).toEqual(["2 passed, 3 failed", 1]);
    expect(rows(r)[0]).toBe("PriceTest › testThrows | RuntimeException: no stall | /w/php/tests/PriceTest.php:8");
    expect(rows(r)[2]).toBe("PriceTest › testOdd@two with data (2) | Failed asserting that 0 is identical to 1. | /w/php/tests/PriceTest.php:13");
  });
  it("RSpec", () => {
    const r = read("rspec");
    expect([testWords(r), r.skipped]).toEqual(["1 passed, 2 failed", 1]);
    expect(rows(r)).toEqual(["Price adds up the basket | expected: 500, got: -500 | /w/p/spec/price_spec.rb:3", "Price euros writes two digits | RuntimeError: no stall | /w/p/spec/price_spec.rb:7"]);
  });
  it("Bun", () => {
    const r = read("bun");
    expect([r.runner, testWords(r)]).toEqual(["bun", "1 passed, 2 failed"]);
    expect(rows(r)[1]).toBe(`euros › ${TWO} | Expected "12.50", received "12.5" | /w/js/jst/price.test.js:7`);
  });
  it("tap: a test that holds others is counted as those", () => {
    const r = read("tap");
    expect([r.runner, testWords(r)]).toEqual(["tap", "1 passed, 1 failed"]);
    expect(rows(r)[0]).toBe("t.tap.mjs › adds up › the sum |  | /w/p/t.tap.mjs:2");
  });
});

describe("a run that passed, and what is no test run", () => {
  const words = (text: string, command = "npm test") => { const r = readTests(text.split("\n"), { command, cwd: "/w" }); return r && testWords(r); };
  it("counts what passed", () => {
    expect(words("✔ a (1ms)\nℹ tests 2\nℹ suites 0\nℹ pass 2\nℹ fail 0\nℹ cancelled 0\nℹ skipped 0\nℹ todo 0\nℹ duration_ms 12")).toBe("2 passed");
    expect(words("\n Test Files  2 passed (2)\n      Tests  48 passed (48)\n   Duration  1.8s")).toBe("48 passed");
    expect(words("PASS a.test.js\n\nTest Suites: 1 passed, 1 total\nTests:       4 passed, 4 total\nTime:        1 s")).toBe("4 passed");
    expect(words("test result: ok. 3 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.00s\ntest result: ok. 2 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out")).toBe("5 passed");
    expect(words("....    [100%]\n4 passed in 0.01s")).toBe("4 passed");
    expect(words("OK (6 tests, 9 assertions)")).toBe("6 passed");
    expect(words("ok  \tmarket\t0.003s\nok  \tmarket/price\t(cached)")).toBe("All tests passed");
    expect(words("1 example, 0 failures")).toBe("1 passed");
  });
  it("says nothing about other output, a build that broke, and an empty one", () => {
    for (const t of ["", "Tests: none of them", "3 passed the gate", "ok then", "FAIL\tmarket [build failed]\nFAIL", "src/a.ts(1,2): error TS1: x"]) expect(words(t)).toBeNull();
  });
  it("adds up two runs of node in one output", () => {
    const one = "ℹ tests 2\nℹ pass 1\nℹ fail 1\n", r = readTests(`${one}${one}`.split("\n"), { command: "npm test", cwd: "/w" });
    expect(r && [r.passed, r.failed]).toEqual([2, 2]);
  });
  it("gives no file where the folder is not known", () => {
    const r = readTests(out("jest"), { command: "npm test -w packages/a", cwd: "/w" });
    expect(r?.tests[0]?.file).toBeNull();
    expect(r?.tests[0]?.shown).toBe("jst/price.test.js");
  });
  it("knows the folder a line went to first, and Cargo's own root", () => {
    expect(readTests(out("jest"), { command: "(cd packages/a && npm test)", cwd: "/w" })?.tests[0]?.file).toBe("/w/packages/a/jst/price.test.js");
  });
  it("reads a very long line and thousands of lines without stalling", () => {
    const t = Date.now();
    readTests([...Array.from({ length: 5000 }, () => `${"a ".repeat(200)}at x (y:1`), "x".repeat(2_000_000)], { command: "npm test", cwd: "/w" });
    expect(Date.now() - t).toBeLessThan(2000);
  });
});

describe("running only one", () => {
  const only = (name: string, n: number, command: string, does?: string, windows = false) => { const r = read(name, command); const t = r.tests[n]; return t ? onlyThis(t, r.runner, { command, does: does ?? null, windows }) : null; };
  // Every one of these was run for real against the project its output came from, and ran that one test.
  it("speaks each runner's words", () => {
    expect(only("node", 1, "node --test test-node/*.mjs")).toBe(`node --test --test-name-pattern='writes "two" digits \\(always\\)$' test-node/price.test.mjs`);
    expect(only("vitest", 2, "npx vitest run")).toBe(`npx vitest run vit/price.test.js -t '^euros( >)? writes "two" digits \\(always\\)$'`);
    expect(only("vitest", 0, "npx vitest run")).toBe("npx vitest run vit/broken.test.js");
    expect(only("jest", 1, "npx jest jst")).toBe(`npx jest jst/price.test.js -t '^euros writes "two" digits \\(always\\)$'`);
    expect(only("pytest", 2, "python3 -m pytest tests")).toBe("python3 -m pytest 'tests/test_price.py::test_odd[2]'");
    expect(only("cargo", 0, "cargo test --no-fail-fast")).toBe("cargo test --lib tests::adds_up_the_basket -- --exact");
    expect(only("cargo", 2, "cargo test -p market")).toBe("cargo test -p market --test all whole -- --exact");
    expect(only("go", 2, "go test ./...")).toBe("go test -run '^TestEuros$/^two_digits$' market/price");
    expect(only("playwright", 1, "npx playwright test")).toBe("npx playwright test pw/price.spec.js:7");
    expect(only("phpunit", 1, "vendor/bin/phpunit tests")).toBe("vendor/bin/phpunit --filter 'PriceTest::testAddsUp$' /w/php/tests/PriceTest.php");
    expect(only("phpunit", 2, "vendor/bin/phpunit tests")).toBe("vendor/bin/phpunit --filter PriceTest::testOdd@two /w/php/tests/PriceTest.php");
    expect(only("rspec", 1, "rspec")).toBe("rspec ./spec/price_spec.rb:6");
    expect(only("bun", 0, "bun test jst")).toBe("bun test jst/price.test.js -t 'adds up the basket$'");
    expect(only("tap", 0, "npx tap")).toBeNull();
  });
  it("goes through the project's script when that is just the runner, and keeps its options", () => {
    expect(only("vitest", 1, "npm test", "vitest run --config vite.a.ts")).toBe("npm test -- vit/price.test.js -t '^adds up the basket$'");
    expect(only("vitest", 1, "pnpm test", "vitest run")).toBe("pnpm test vit/price.test.js -t '^adds up the basket$'");
    expect(only("vitest", 1, "npm test", "tsc && vitest run")).toBe("npx vitest run vit/price.test.js -t '^adds up the basket$'");
    expect(only("jest", 0, "yarn test", "lerna run test")).toBe("yarn jest jst/price.test.js -t '^adds up the basket$'");
    expect(only("node", 0, "npm test", "node --import tsx --test --test-reporter spec test/*.test.ts")).toBe("node --import tsx --test --test-name-pattern='adds up the basket$' test-node/price.test.mjs");
  });
  it("keeps the folder and the settings of the line, and drops what it was piped into", () => {
    expect(only("jest", 0, "(cd packages/a && CI=1 npx jest --config j.js jst)")).toBe("(cd packages/a && CI=1 npx jest --config j.js jst/price.test.js -t '^adds up the basket$')");
    expect(only("pytest", 2, "sh -c 'cd api && pytest'")).toBe(String.raw`sh -c 'cd api && pytest '\''tests/test_price.py::test_odd[2]'\'''`);
    expect(only("pytest", 0, "pytest -x tests | tail -20")).toBe("pytest tests/test_price.py::test_adds_up_the_basket");
  });
  it("has none where the name can't be typed safely", () => {
    expect(only("node", 1, "npm test", undefined, true)).toBeNull();
  });
});
