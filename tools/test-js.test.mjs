// The fast test runner shares one global scope between a package's test files; what fails there counts only once it also fails alone.
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { countTestFiles, coverageArgs, failedTests, packageTimeoutMs, runPackageTests } from "./test-js.mjs";

/** A stand-in for vitest: every file fails without isolation, and only the ones in BAD fail with it. BADBUNDLED fail only with the pre-bundles. */
function fixture(files, bad = [], { hangs = false, badBundled = [] } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "mini-test-js-"));
  mkdirSync(join(dir, "test"));
  const paths = Array.from({ length: files }, (_, i) => join(dir, "test", `f${i}.test.ts`));
  for (const p of paths) writeFileSync(p, "");
  const bin = join(dir, "vitest");
  writeFileSync(bin, `#!/usr/bin/env node
const fs = require("node:fs"), args = process.argv.slice(2), files = ${JSON.stringify(paths)}, bad = ${JSON.stringify(bad.map((i) => paths[i]))};
if (process.env.MINI_TEST_PREBUNDLE_DIR) bad.push(...${JSON.stringify(badBundled.map((i) => paths[i]))});
fs.appendFileSync(${JSON.stringify(join(dir, "runs"))}, (args.includes("--no-isolate") ? "shared" : (args.includes("--pool=forks") ? "" : "in a thread, ") + "alone " + args.filter((a) => files.includes(a)).length) + "\\n");
if (args.includes("--no-isolate") && ${hangs}) setInterval(() => {}, 1000);
else if (args.includes("--no-isolate")) {
  fs.writeFileSync(args.find((a) => a.startsWith("--outputFile.json=")).slice(18), JSON.stringify({ testResults: files.map((name) => ({ name, status: "failed" })) }));
  process.exit(1);
}
else process.exit(args.some((a) => bad.includes(a)) ? 1 : 0);
`);
  chmodSync(bin, 0o755);
  return { bin, paths, pkg: { dir, slug: "fixture", relDir: "apps/fixture" }, runs: () => readFileSync(join(dir, "runs"), "utf8").trim().split("\n"), done: () => rmSync(dir, { recursive: true, force: true }) };
}

const posix = { skip: process.platform === "win32" && "the stand-in is a shell script" };

test("hundreds of failures from a shared scope are run again alone, and pass when they are fine alone", posix, async () => {
  const f = fixture(120);
  try {
    const r = await runPackageTests(f.bin, f.pkg, { maxWorkers: 2 });
    assert.equal(r.ok, true);
    assert.equal(r.retriedIsolated, 120);
    assert.deepEqual(f.runs(), ["shared", "alone 120"]);
  } finally { f.done(); }
});

test("a file that fails alone still fails the package", posix, async () => {
  const f = fixture(40, [7]);
  try { assert.equal((await runPackageTests(f.bin, f.pkg, { maxWorkers: 2 })).ok, false); } finally { f.done(); }
});

test("a file that fails only with the pre-bundles passes from the sources, and one that fails there too still fails", posix, async () => {
  for (const [bad, ok] of [[[], true], [[5], false]]) {
    const f = fixture(40, bad, { badBundled: [3] });
    try { assert.equal((await runPackageTests(f.bin, f.pkg, { maxWorkers: 2, prebundleDir: "/bundles" })).ok, ok); } finally { f.done(); }
  }
});

test("files that run alone in forks are run again from the sources when the pre-bundles were in", posix, async () => {
  const records = (f) => f.paths.map((abs) => ({ abs, relToPkg: abs, isTz: true, isMock: false, env: "node" }));
  for (const [bad, ok] of [[[], true], [[1], false]]) {
    const f = fixture(2, bad, { badBundled: [0] });
    try {
      assert.equal((await runPackageTests(f.bin, f.pkg, { maxWorkers: 2, prebundleDir: "/bundles", testRecords: records(f) })).ok, ok);
      assert.deepEqual(f.runs(), ["alone 2", "alone 2"]);
    } finally { f.done(); }
    const plain = fixture(2, [1]);
    try {
      assert.equal((await runPackageTests(plain.bin, plain.pkg, { maxWorkers: 2, testRecords: records(plain) })).ok, false);
      assert.deepEqual(plain.runs(), ["alone 2"]); // it ran from the sources already
    } finally { plain.done(); }
  }
});

test("a shared run that falls silent is stopped, and every file runs alone", posix, async () => {
  const f = fixture(5, [], { hangs: true });
  try {
    const r = await runPackageTests(f.bin, f.pkg, { maxWorkers: 2, quietMs: 300 });
    assert.equal(r.ok, true);
    assert.deepEqual(f.runs(), ["shared", "alone 0"]); // no names: vitest runs the whole package
  } finally { f.done(); }
});

test("a package whose files fill the memory of a shared worker runs each alone from the start", posix, async () => {
  const f = fixture(5);
  try {
    const r = await runPackageTests(f.bin, { ...f.pkg, relDir: "apps/builder" }, { maxWorkers: 2 });
    assert.equal(r.ok, true);
    assert.deepEqual(f.runs(), ["alone 0"]); // no names: vitest runs the whole package
  } finally { f.done(); }
});

test("a large package gets more time, a small one keeps five minutes", () => {
  const f = fixture(3);
  try { assert.equal(countTestFiles(f.pkg.dir), 3); } finally { f.done(); }
  assert.equal(packageTimeoutMs(3), 300_000);
  assert.equal(packageTimeoutMs(1444), 1_444_000);
});

test("the failed tests are named, each once, without colour codes", () => {
  const out = "\x1b[31m FAIL \x1b[39m a.test.ts > one\nAssertionError: x\n FAIL  b.test.ts > two\n FAIL  a.test.ts > one\n Tests 2 failed";
  assert.deepEqual(failedTests(out), ["a.test.ts > one", "b.test.ts > two"]);
});

test("coverageArgs adds v8 json-summary flags only when a directory is given", () => {
  assert.deepEqual(coverageArgs(""), []);
  assert.deepEqual(coverageArgs("/tmp/cov"), [
    "--coverage",
    "--coverage.provider=v8",
    "--coverage.reporter=json-summary",
    "--coverage.reporter=text-summary",
    "--coverage.reportsDirectory=/tmp/cov",
  ]);
});
