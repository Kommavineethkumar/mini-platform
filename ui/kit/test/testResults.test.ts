// The reader of test runs, on what the runners really printed (fixtures/testruns: vitest 3.2.7, jest 29, node 22, pytest 9.1, cargo and
// go, each in a terminal with colours, a project in /w/shop), and the command that runs only the failed ones again.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { quoteWord } from "../src/projectScripts";
import { findTests, goFolder, onlyFailed, passedCount, passWords, scriptSaid, shellWords, testCommand, testName, type TestRunFound, testWords } from "../src/testResults";

const read = (name: string) => readFileSync(new URL(`./fixtures/testruns/${name}.txt`, import.meta.url), "utf8").split("\n");
const at = (command: string | null, cwd = "/w/shop") => ({ command, cwd });
const run = (name: string, command: string, lines = read(name)): TestRunFound => { const r = findTests(lines, at(command)); if (!r) throw new Error(`${name}: not read as a test run`); return r; };
const again = (name: string, command: string, lines = read(name)) => onlyFailed(run(name, command, lines), testCommand(command, "/w/shop", lines), quoteWord);
const rows = (r: TestRunFound) => r.tests.map((t) => `${testName(t)} | ${t.path ?? t.file}${t.line ? `:${t.line}` : ""} | ${t.why}`);
/** Only the tests that have a name, as when the file that did not start is repaired. */
const noFile = (r: TestRunFound): TestRunFound => ({ ...r, files: 0, tests: r.tests.filter((t) => t.kind === "test") });

describe("which tests failed", () => {
  it("vitest", () => {
    const r = run("vitest", "npm test");
    expect(rows(r)).toEqual([
      "src/broken.test.ts | /w/shop/src/broken.test.ts:2 | Error: Cannot find module './missing' imported from '/w/shop/src/broken.test.ts'",
      "cart › adds up the prices | /w/shop/src/cart.test.ts:6 | AssertionError: expected 6 to be 5 // Object.is equality",
      "cart › is zero when it is empty | /w/shop/src/cart.test.ts:9 | AssertionError: expected 1 to be +0 // Object.is equality",
      "cart › with a coupon › takes 10% off (it's $5 & \"more\") | /w/shop/src/cart.test.ts:16 | Error: no coupon: $(id)",
    ]);
    expect(r).toMatchObject({ runner: "vitest", failed: 3, passed: 2, files: 1, missing: false, whole: ["/w/shop/src/cart.test.ts"] });
    expect(testWords(r)).toBe("3 tests failed, 1 file did not run");
  });
  it("jest", () => {
    const r = run("jest", "npm test");
    expect(rows(r)).toEqual(expect.arrayContaining([
      "cart › adds up the prices | /w/shop/cart.test.js:4 | Expected: 5, Received: 6",
      "cart › with a coupon › takes 10% off (it's $5) | /w/shop/cart.test.js:9 | no coupon: $(id)",
      "./broken.test.js | /w/shop/broken.test.js:1 | Cannot find module './missing' from 'broken.test.js'",
    ]));
    expect(r).toMatchObject({ runner: "jest", failed: 2, passed: 2, files: 1, missing: false });
  });
  it("node --test, with the groups around each test", () => {
    const r = run("node", "npm test");
    expect(rows(r)).toEqual([
      "cart › adds up the prices | /w/shop/test/cart.test.js:6 | AssertionError [ERR_ASSERTION]: Expected values to be strictly equal: 3 !== 4",
      "takes 10% off (it's $5) | /w/shop/test/cart.test.js:11 | Error: no coupon: $(id)",
    ]);
    expect(r).toMatchObject({ failed: 2, passed: 2, missing: false });
  });
  it("node --test, a file that did not start, and a folder that is no file of tests", () => {
    const lines = (at: string) => [`✖ ${at} (46.8ms)`, "ℹ tests 1", "ℹ pass 0", "ℹ fail 1", "", "✖ failing tests:", "", `test at ${at}:1:1`, `✖ ${at} (46.8ms)`, "  'test failed'"];
    const r = findTests(lines("test/broken.test.js"), at("node --test"));
    expect(r?.tests).toEqual([{ kind: "file", titles: ["test/broken.test.js"], file: "test/broken.test.js", path: "/w/shop/test/broken.test.js", why: null }]);
    expect(r && testWords(r)).toBe("1 test file did not run");
    expect(findTests(lines("test"), at("node --test test/"))).toBeNull(); // node 22 was given a folder it can't load
  });
  it("pytest", () => {
    const r = run("pytest", "python3 -m pytest");
    expect(rows(r)).toEqual([
      "test_adds_up | /w/shop/tests/test_cart.py:9 | assert 6 == 5",
      "TestCoupon › test_off | /w/shop/tests/test_cart.py:14 | ValueError: no coupon: $(id)",
      "test_names[it's 5] | /w/shop/tests/test_cart.py:22 | assert \"it's 5\" == 'ok'",
    ]);
    expect(r).toMatchObject({ failed: 3, passed: 2, whole: ["/w/shop/tests/test_cart.py"] });
  });
  it("cargo test", () => {
    const r = run("cargo", "cargo test");
    expect(rows(r)).toEqual([
      "tests › coupon | /w/shop/src/lib.rs:12 | no coupon: $(id)",
      "tests › adds_up | /w/shop/src/lib.rs:8 | assertion `left == right` failed",
    ]);
    expect(r).toMatchObject({ failed: 2, passed: 1 });
  });
  it("go test: a file's bare name is not said to be in a folder", () => {
    expect(rows(run("go", "go test ./..."))).toEqual(["TestAddsUp | cart_test.go:7 | total = 6, want 5", "TestCoupon › ten_off_(it's_$5) | cart_test.go:13 | no coupon: $(id)"]);
    // A terminal has spaces where Go printed tabs.
    expect(run("go", "go test ./...", read("go").map((l) => l.replaceAll("\t", "    ")))).toEqual(run("go", "go test ./..."));
    expect(goFolder("go test ./...", "/w/shop")).toBeNull();
    expect(goFolder("go test shop/cart", "/w/shop")).toBeNull();
    expect(goFolder("go test -v ./cart", "/w/shop")).toBe("/w/shop/cart");
    expect(goFolder("go test", "/w/shop")).toBe("/w/shop");
  });
  it("is silent about output that is no test run, and about one that passed", () => {
    expect(findTests(["src/a.ts(3,4): error TS1: no", " FAIL  something of my own"], at("npm run typecheck"))).toBeNull();
    expect(findTests(read("vitest-pass"), at("npm test"))).toBeNull();
    expect(findTests([...read("vitest"), ...read("jest")], at("npm run all"))).toBeNull(); // which of the two would a command name
  });
  it("a file whose folder is not known has no path", () => {
    const lines = read("pytest");
    expect(findTests(lines, at(null))?.tests.every((t) => t.path === null && t.file === "tests/test_cart.py")).toBe(true);
  });
  it("says that some are missing when the beginning is gone", () => {
    const all = read("vitest"), from = all.findIndex((l) => l.includes("is zero when it is empty") && l.includes("FAIL"));
    const r = run("vitest", "npx vitest run", all.slice(from));
    expect(r).toMatchObject({ failed: 3, missing: true, whole: [] });
    expect(r.tests).toHaveLength(2);
    expect(again("vitest", "npx vitest run", all.slice(from))).toEqual({ say: expect.stringContaining("not in the output any more") });
  });
});

describe("only the failed ones again", () => {
  it("through the person's own script, or their own command", () => {
    const lines = read("vitest"), r = noFile(run("vitest", "npm test"));
    const pattern = `'^ ?(cart adds up the prices|cart is zero when it is empty|cart with a coupon takes 10% off \\(it'\\''s \\$5 & "more"\\))$'`;
    expect(onlyFailed(r, testCommand("npm test", "/w/shop", lines), quoteWord)).toEqual({ command: `npm test -- src/cart.test.ts -t ${pattern}` });
    expect(onlyFailed(r, testCommand("npx vitest run --coverage src/old.test.ts -t cart", "/w/shop", lines), quoteWord)).toEqual({ command: `npx vitest run --coverage src/cart.test.ts -t ${pattern}` });
    expect(onlyFailed(r, testCommand("pnpm test", "/w/shop", lines), quoteWord)).toEqual({ command: `pnpm test src/cart.test.ts -t ${pattern}` });
  });
  it("runs the whole files while one of them could not start", () => {
    expect(again("vitest", "npm test")).toEqual({ command: "npm test -- src/broken.test.ts src/cart.test.ts" });
    expect(again("jest", "npm test")).toEqual({ command: "npm test -- --runTestsByPath ./cart.test.js ./broken.test.js" });
  });
  it("node runs its script's own line, because its options come before the files", () => {
    expect(again("node", "npm test")).toEqual({ command: "node --test --test-name-pattern '^(cart adds up the prices|takes 10% off \\(it'\\''s \\$5\\))$' test/cart.test.js" });
    // Not from a folder below: the names in the output are the package's.
    const lines = read("node"), r = run("node", "npm test");
    expect(onlyFailed(r, testCommand("npm test", "/w/shop/src", lines), quoteWord)).toHaveProperty("say");
  });
  it("pytest, cargo and go", () => {
    expect(again("pytest", "python3 -m pytest -x tests")).toEqual({ command: "python3 -m pytest -x tests/test_cart.py::test_adds_up tests/test_cart.py::TestCoupon::test_off 'tests/test_cart.py::test_names[it'\\''s 5]'" });
    expect(again("cargo", "cargo test -p shop cart -- --nocapture")).toEqual({ command: "cargo test -p shop -- --nocapture --exact tests::coupon tests::adds_up" });
    expect(again("go", "go test -v ./...")).toEqual({ command: "go test -v shop -run '^(TestAddsUp|TestCoupon)$'" });
    const r = run("go", "go test ./..."), one = r.tests[1];
    expect(one && onlyFailed({ ...r, failed: 1, tests: [one] }, testCommand("go test ./...", "/w/shop", []), quoteWord)).toEqual({ command: "go test shop -run '^TestCoupon$/^ten_off_\\(it'\\''s_\\$5\\)$'" });
  });
  it("refuses instead of guessing", () => {
    const lines = read("vitest"), r = run("vitest", "npm test"), from = (command: string, l = lines) => onlyFailed(r, testCommand(command, "/w/shop", l), quoteWord);
    expect(from("npm test && npm run lint")).toHaveProperty("say");
    expect(from("npx vitest run --made-up src/a")).toHaveProperty("say"); // is "src/a" the option's own?
    expect(from("npm --prefix web test")).toHaveProperty("say");
    expect(from("npm run check")).toHaveProperty("say"); // that script was not seen to start vitest
    expect(from("npm test", lines.map((l) => l.replace("> vitest run", "> tsc && vitest run")))).toHaveProperty("say");
    const named = noFile(r).tests[0];
    if (!named) throw new Error("no test was read");
    const odd = { ...noFile(r), failed: 1, tests: [{ ...named, titles: ["two\u2028lines"] }] };
    expect(onlyFailed(odd, testCommand("npm test", "/w/shop", lines), quoteWord)).toEqual({ say: expect.stringContaining("typed safely") });
    const long = { ...r, tests: [{ ...named, titles: ["x".repeat(3000)] }], missing: false };
    expect(onlyFailed(long, testCommand("npm test", "/w/shop", lines), quoteWord)).toEqual({ say: expect.stringContaining("too many") });
    expect(onlyFailed(r, null, quoteWord)).toHaveProperty("say");
  });
  it("splits a line as a shell does, and gives up on what only a shell knows", () => {
    expect(shellWords(`a "b c" 'd'\\''e' f=g`)?.map((w) => w.value)).toEqual(["a", "b c", "d'e", "f=g"]);
    for (const l of ["a; b", "a | b", "a $(b)", 'a "$B"', "a > b", "a 'b"]) expect(shellWords(l), l).toBeNull();
    expect(scriptSaid(["$ vitest run"], "test")).toBe("vitest run");
    expect(scriptSaid(["$ a", "$ b"], "test")).toBeNull();
  });
});

it("counts what passed, and says it", () => {
  expect(passedCount(read("vitest-pass"))).toBe(1);
  expect(passedCount(["test result: ok. 2 passed; 0 failed; 0 ignored", "", "test result: ok. 1 passed; 0 failed"])).toBe(3);
  expect(passedCount(["Tests:       3 skipped, 2 passed, 5 total"])).toBe(2);
  expect(passedCount(["ℹ pass 4", "ℹ fail 0"])).toBe(4);
  expect(passedCount(["============= 3 passed, 1 warning in 0.10s ============="])).toBe(3);
  expect(passedCount(["ok  \tshop\t0.002s"])).toBeNull();
  expect([1, 2, 3].map(passWords)).toEqual(["It passes now.", "Both pass now.", "All 3 pass now."]);
});
