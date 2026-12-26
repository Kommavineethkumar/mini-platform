// Regression guards and unit tests for build/test performance infrastructure:
// - Prevents Rust integration test binary explosion (crates/*/tests/*.rs ceiling).
// - Verifies cross-worktree slot coordination, dead-PID reaping, and memory-bounded concurrency.
// - Verifies deterministic transitive workspace hashing and invalidation.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { JS_CHECK_STEPS } from "./ci-js-checks.mjs";
import { WORKSPACE_TEST_DEPS } from "./test-rust.mjs";
import { discoverNodeToolTests } from "./test-tools.mjs";
import { discoverJsWorkspacePackages } from "./workspace-hash.mjs";
import { acquireWorktreeSlot, computeConcurrency } from "./worktree-pool.mjs";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

test("Rust integration test binary budget: each crate keeps <= 8 top-level tests/*.rs binaries", () => {
  const cratesDir = join(REPO_ROOT, "crates");
  const offenders = [];
  for (const crate of readdirSync(cratesDir).sort()) {
    const testsDir = join(cratesDir, crate, "tests");
    if (!existsSync(testsDir)) continue;
    const topLevelRs = readdirSync(testsDir).filter((f) => f.endsWith(".rs"));
    if (topLevelRs.length > 8) {
      offenders.push(`${crate}: ${topLevelRs.length} standalone test binaries (${topLevelRs.slice(0, 5).join(", ")}...)`);
    }
  }
  assert.deepEqual(
    offenders,
    [],
    `Put new integration tests in crates/<crate>/tests/integration/ (single-binary harness) unless process isolation is required:\n${offenders.join("\n")}`,
  );
});

test("WORKSPACE_TEST_DEPS covers every workspace crate dependency and dev-dependency in crates/*/Cargo.toml", () => {
  const cratesDir = join(REPO_ROOT, "crates");
  const known = new Set(readdirSync(cratesDir).filter((c) => existsSync(join(cratesDir, c, "Cargo.toml"))));
  const missing = [];
  for (const crate of [...known].sort()) {
    const text = readFileSync(join(cratesDir, crate, "Cargo.toml"), "utf8");
    const declared = new Set(WORKSPACE_TEST_DEPS[crate] ?? []);
    for (const m of text.matchAll(/^\s*(mini(?:-[a-z]+)?)\s*=/gm)) {
      const dep = m[1];
      if (dep !== crate && known.has(dep) && !declared.has(dep)) {
        missing.push(`${crate} -> ${dep}`);
      }
    }
  }
  assert.deepEqual(missing, [], `Missing workspace crate test edges in WORKSPACE_TEST_DEPS:\n${missing.join("\n")}`);
});

test("parallel tool runner and CI check runner include all required checks", () => {
  const nodeTests = discoverNodeToolTests(REPO_ROOT);
  assert.ok(nodeTests.length >= 50, `expected >=50 tool test files, got ${nodeTests.length}`);
  assert.ok(nodeTests.includes("tools/test-graph.test.mjs"));
  assert.ok(nodeTests.includes("tools/test-js.test.mjs"));
  assert.ok(nodeTests.includes("tools/test-perf-guards.test.mjs"));
  const stepNames = new Set(JS_CHECK_STEPS.map((s) => s.name));
  for (const required of ["typecheck", "test:tools", "lint:biome", "look-adoption", "lint:style", "check:case", "check:chromium"]) {
    assert.ok(stepNames.has(required), `ci-js-checks missing ${required}`);
  }
});

test("worktree-pool acquires, counts, reaps dead slots, and releases cleanly", () => {
  const dir = mkdtempSync(join(tmpdir(), "mini-wt-pool-"));
  try {
    const slotsDir = join(dir, "active-slots");
    mkdirSync(slotsDir, { recursive: true });
    // Seed a stale slot for a guaranteed-dead PID.
    const deadSlot = join(slotsDir, "build-99999999-1.slot");
    writeFileSync(deadSlot, "99999999\nbuild\n");

    const s1 = acquireWorktreeSlot(dir, "test");
    assert.equal(existsSync(deadSlot), false, "dead PID slot must be reaped");
    assert.equal(s1.activeSlots, 1);

    const s2 = acquireWorktreeSlot(dir, "test");
    assert.equal(s2.activeSlots, 2);

    const c1 = computeConcurrency({ activeSlots: 1, memPerWorkerMb: 512, maxCap: 8 });
    const c4 = computeConcurrency({ activeSlots: 4, memPerWorkerMb: 512, maxCap: 8 });
    assert.ok(c1 >= c4 && c4 >= 1, `concurrency should scale down under contention (${c1} vs ${c4})`);

    s2.release();
    s1.release();
    assert.equal(readdirSync(slotsDir).filter((f) => f.endsWith(".slot")).length, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("workspace-hash detects edits and propagates invalidation to dependent packages", () => {
  const dir = mkdtempSync(join(tmpdir(), "mini-ws-hash-"));
  try {
    mkdirSync(join(dir, "sdk/types"), { recursive: true });
    mkdirSync(join(dir, "apps/demo/src"), { recursive: true });
    writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "root" }));
    writeFileSync(join(dir, "sdk/types/package.json"), JSON.stringify({ name: "@mini/types" }));
    writeFileSync(join(dir, "sdk/types/index.ts"), "export type Foo = number;\n");
    writeFileSync(
      join(dir, "apps/demo/package.json"),
      JSON.stringify({ name: "@mini/demo", dependencies: { "@mini/types": "workspace:*" } }),
    );
    writeFileSync(join(dir, "apps/demo/src/app.ts"), "export const x = 1;\n");

    const before = discoverJsWorkspacePackages(dir, { extraGlobalTag: "test-v1" });
    const demoBefore = before.find((p) => p.relDir === "apps/demo").inputHash;
    const typesBefore = before.find((p) => p.relDir === "sdk/types").inputHash;

    // Modify upstream dependency @mini/types -> must invalidate downstream apps/demo too.
    writeFileSync(join(dir, "sdk/types/index.ts"), "export type Foo = string;\n");
    const after = discoverJsWorkspacePackages(dir, { extraGlobalTag: "test-v1" });
    const demoAfter = after.find((p) => p.relDir === "apps/demo").inputHash;
    const typesAfter = after.find((p) => p.relDir === "sdk/types").inputHash;

    assert.notEqual(typesBefore, typesAfter);
    assert.notEqual(demoBefore, demoAfter);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
