// Unit tests for tools/test-graph.mjs: transitive invalidation, cycle handling, sound dynamic fallback,
// static tier classification, and atomic compact TSV pass ledger merging.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { analyzePackageTests, loadFilePassLedger, mergeFilePassLedger } from "./test-graph.mjs";
import { partitionTestTiers } from "./test-js.mjs";
import { discoverJsWorkspacePackages } from "./workspace-hash.mjs";

function makeFixture(t) {
  const dir = mkdtempSync(join(tmpdir(), "mini-test-graph-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, "sdk/types"), { recursive: true });
  mkdirSync(join(dir, "apps/demo/src"), { recursive: true });
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "root" }));
  writeFileSync(
    join(dir, "sdk/types/package.json"),
    JSON.stringify({ name: "@mini/types", exports: { ".": "./index.ts", "./*": { default: "./*.ts" } } }),
  );
  writeFileSync(join(dir, "sdk/types/index.ts"), "export const BASE = 1;\n");
  writeFileSync(join(dir, "sdk/types/sub.ts"), "export const SUB = 2;\n");
  writeFileSync(
    join(dir, "apps/demo/package.json"),
    JSON.stringify({ name: "@mini/demo", scripts: { test: "vitest run" }, dependencies: { "@mini/types": "workspace:*" } }),
  );
  return dir;
}

test("per-file transitive hashing invalidates only reachable tests and handles cycles + comments", (t) => {
  const dir = makeFixture(t);
  // Two mutually recursive modules (cycle) + a comment mentioning import.meta.glob (must NOT trigger false dynamic fallback).
  writeFileSync(join(dir, "apps/demo/src/a.ts"), '// not using import.meta.glob\nimport { b } from "./b";\nexport const a = () => b;\n');
  writeFileSync(join(dir, "apps/demo/src/b.ts"), 'import { a } from "./a";\nimport { SUB } from "@mini/types/sub";\nexport const b = () => a && SUB;\n');
  writeFileSync(join(dir, "apps/demo/src/unrelated.ts"), "export const u = 42;\n");
  writeFileSync(join(dir, "apps/demo/src/a.test.ts"), 'import { a } from "./a";\nexport const t = a;\n');
  writeFileSync(join(dir, "apps/demo/src/u.test.ts"), 'import { u } from "./unrelated";\nexport const t = u;\n');

  const runAnalyze = () => {
    const allPkgs = discoverJsWorkspacePackages(dir, { extraGlobalTag: "g-test" });
    const demo = allPkgs.filter((p) => p.relDir === "apps/demo");
    return new Map(analyzePackageTests(dir, allPkgs, demo, { extraGlobalTag: "g-test" }).get("apps/demo").map((r) => [r.relToPkg, r]));
  };

  const before = runAnalyze();
  assert.equal(before.get("src/a.test.ts").isDynamic, false);
  assert.equal(before.get("src/u.test.ts").isDynamic, false);

  // Editing @mini/types/sub.ts (2 hops across cycle + wildcard workspace export) invalidates a.test.ts ONLY.
  writeFileSync(join(dir, "sdk/types/sub.ts"), "export const SUB = 99;\n");
  const afterSub = runAnalyze();
  assert.notEqual(before.get("src/a.test.ts").hash, afterSub.get("src/a.test.ts").hash);
  assert.equal(before.get("src/u.test.ts").hash, afterSub.get("src/u.test.ts").hash);
});

test("dynamic fs/subprocess escapes fall back conservatively to package hash", (t) => {
  const dir = makeFixture(t);
  writeFileSync(join(dir, "apps/demo/src/loader.ts"), 'import { readdirSync } from "node:fs";\nexport const list = (d: string) => readdirSync(d);\n');
  writeFileSync(join(dir, "apps/demo/src/dyn.test.ts"), 'import { list } from "./loader";\nexport const t = list;\n');
  writeFileSync(join(dir, "apps/demo/src/extra.txt"), "v1\n");

  const runAnalyze = () => {
    const allPkgs = discoverJsWorkspacePackages(dir, { extraGlobalTag: "g-test" });
    const demo = allPkgs.filter((p) => p.relDir === "apps/demo");
    return analyzePackageTests(dir, allPkgs, demo, { extraGlobalTag: "g-test" }).get("apps/demo")[0];
  };

  const r1 = runAnalyze();
  assert.equal(r1.isDynamic, true);
  // Changing an unimported sibling file in the package MUST invalidate dynamic test.
  writeFileSync(join(dir, "apps/demo/src/extra.txt"), "v2\n");
  const r2 = runAnalyze();
  assert.notEqual(r1.hash, r2.hash);
});

test("static tier classification separates node, happy-dom, mocked, and TZ files", (t) => {
  const dir = makeFixture(t);
  writeFileSync(join(dir, "apps/demo/src/tzHelper.ts"), 'export const setTz = () => { process.env.TZ = "UTC"; };\n');
  writeFileSync(join(dir, "apps/demo/src/plain.test.ts"), "export const x = 1;\n");
  writeFileSync(join(dir, "apps/demo/src/dom.test.tsx"), "// @vitest-environment happy-dom\nexport const x = 2;\n");
  writeFileSync(join(dir, "apps/demo/src/mock.test.tsx"), '// @vitest-environment happy-dom\nvi.mock("./x", () => ({}));\n');
  writeFileSync(join(dir, "apps/demo/src/tz.test.ts"), 'import { setTz } from "./tzHelper";\nsetTz();\n');

  const allPkgs = discoverJsWorkspacePackages(dir, { extraGlobalTag: "g-test" });
  const demo = allPkgs.filter((p) => p.relDir === "apps/demo");
  const recs = analyzePackageTests(dir, allPkgs, demo, { extraGlobalTag: "g-test" }).get("apps/demo");
  const tiers = partitionTestTiers(recs);

  assert.deepEqual(tiers.sharedNode.map((r) => r.relToPkg), ["src/plain.test.ts"]);
  assert.deepEqual(tiers.sharedDom.map((r) => r.relToPkg), ["src/dom.test.tsx"]);
  assert.deepEqual(tiers.mocked.map((r) => r.relToPkg), ["src/mock.test.tsx"]);
  assert.deepEqual(tiers.tz.map((r) => r.relToPkg), ["src/tz.test.ts"]);
});

test("compact TSV pass ledger merges atomically and preserves sorted keys", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "mini-ledger-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const p = join(dir, "test-js-files.tsv");

  mergeFilePassLedger(p, new Map([["ui/shell/b.test.ts", "hash-b"], ["apps/a/a.test.ts", "hash-a"]]));
  mergeFilePassLedger(p, new Map([["ui/shell/b.test.ts", "hash-b2"], ["sdk/js/c.test.ts", "hash-c"]]));

  const loaded = loadFilePassLedger(p);
  assert.equal(loaded.get("apps/a/a.test.ts"), "hash-a");
  assert.equal(loaded.get("ui/shell/b.test.ts"), "hash-b2");
  assert.equal(loaded.get("sdk/js/c.test.ts"), "hash-c");
  assert.equal(
    readFileSync(p, "utf8"),
    "apps/a/a.test.ts\thash-a\nsdk/js/c.test.ts\thash-c\nui/shell/b.test.ts\thash-b2\n",
  );
});
