#!/usr/bin/env node
// Unified fast test orchestrator for Mini (JS Vitest + TypeScript typecheck + Rust cargo test).
//
//   node tools/test.mjs [--js-only] [--rust-only] [--typecheck] [--force] [--quiet]
//
// Runs JS and Rust test suites concurrently (each using cross-worktree content-hashed caches,
// bounded CPU/RAM slots, and automatic O(1) cargo-gc pruning).
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { formatDuration } from "./build.mjs";
import { runJsTests } from "./test-js.mjs";
import { runRustTests } from "./test-rust.mjs";
import { runTypecheck } from "./typecheck.mjs";

export async function runAllTests(argv = process.argv.slice(2)) {
  const jsOnly = argv.includes("--js-only");
  const rustOnly = argv.includes("--rust-only");
  const withTypecheck = argv.includes("--typecheck");
  const forward = argv.filter((a) => !["--js-only", "--rust-only", "--typecheck"].includes(a));

  const t0 = performance.now();
  const tasks = [];
  if (!rustOnly) tasks.push(runJsTests(forward));
  if (withTypecheck && !rustOnly) tasks.push(runTypecheck(forward));
  if (!jsOnly) tasks.push(runRustTests(forward));

  const results = await Promise.all(tasks);
  const ok = results.every((r) => r.ok);
  const elapsed = formatDuration(performance.now() - t0);
  if (!ok) {
    console.error(`✗ test suite failed in ${elapsed}`);
    return { ok: false };
  }
  console.log(`✓ test suite passed in ${elapsed}`);
  return { ok: true };
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  runAllTests()
    .then((res) => { if (!res.ok) process.exit(1); })
    .catch((err) => {
      console.error(err instanceof Error ? err.message : String(err));
      process.exit(1);
    });
}
