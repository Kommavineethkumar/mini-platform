#!/usr/bin/env node
// Parallel runner for Mini's tool test suite (Node test files + Python + Bash scripts).
//
//   node tools/test-tools.mjs [--quiet]
//
// Runs the Node test files, Python release-catalog tests, and 4 Bash script tests concurrently
// so the serial 18s+ tail of the Python/Bash scripts overlaps completely with `node --test`.
import { spawn } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { availableParallelism, cpus } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

const NODE_TEST_DIRS = [
  "tools",
  "tools/site-web/scripts",
  "tools/dev-host",
  "tools/app-icons",
  "tools/shots",
  "tools/builder-eval",
];

const EXTRA_NODE_TESTS = ["tools/e2e/collab-load.test.mjs"];

const SCRIPT_SUITES = [
  { name: "release-catalog.test.py", cmd: "python3", args: ["tools/release-catalog.test.py"] },
  { name: "gate.test.sh", cmd: "bash", args: ["tools/gate.test.sh"] },
  { name: "macos-signing-preflight.test.sh", cmd: "bash", args: ["scripts/macos-signing-preflight.test.sh"] },
  { name: "windows-signing-preflight.test.sh", cmd: "bash", args: ["scripts/windows-signing-preflight.test.sh"] },
  { name: "package-common.test.sh", cmd: "bash", args: ["scripts/package-common.test.sh"] },
];

export function discoverNodeToolTests(root = REPO_ROOT) {
  const files = [];
  for (const relDir of NODE_TEST_DIRS) {
    const absDir = join(root, relDir);
    if (!existsSync(absDir)) continue;
    for (const e of readdirSync(absDir, { withFileTypes: true })) {
      if (e.isFile() && e.name.endsWith(".test.mjs")) {
        files.push(`${relDir}/${e.name}`);
      }
    }
  }
  for (const rel of EXTRA_NODE_TESTS) {
    if (existsSync(join(root, rel))) files.push(rel);
  }
  files.sort();
  return files;
}

function runSubprocess(cmd, args, { cwd, env }) {
  return new Promise((resolvePromise) => {
    const t0 = performance.now();
    const child = spawn(cmd, args, {
      cwd,
      env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    const out = [];
    const err = [];
    child.stdout?.on("data", (d) => out.push(d));
    child.stderr?.on("data", (d) => err.push(d));
    child.on("error", (e) => {
      resolvePromise({ ok: false, code: 1, ms: performance.now() - t0, stdout: "", stderr: String(e) });
    });
    child.on("close", (code) => {
      resolvePromise({
        ok: code === 0,
        code: code ?? 1,
        ms: performance.now() - t0,
        stdout: Buffer.concat(out).toString("utf8"),
        stderr: Buffer.concat(err).toString("utf8"),
      });
    });
  });
}

function formatMs(ms) {
  return ms >= 1000 ? `${(ms / 1000).toFixed(2)}s` : `${Math.round(ms)}ms`;
}

export async function runToolTests(argv = process.argv.slice(2), root = REPO_ROOT) {
  const quiet = argv.includes("--quiet") || argv.includes("-q");
  const t0 = performance.now();
  const nodeFiles = discoverNodeToolTests(root);
  const coreCount = typeof availableParallelism === "function" ? availableParallelism() : cpus().length;
  const nodeConcurrency = Math.max(2, Math.min(coreCount, 8));

  const tasks = [
    {
      name: `node --test (${nodeFiles.length} files)`,
      promise: runSubprocess(
        process.execPath,
        ["--test", `--test-concurrency=${nodeConcurrency}`, ...nodeFiles],
        { cwd: root, env: process.env },
      ),
    },
    ...SCRIPT_SUITES.map((s) => ({
      name: s.name,
      promise: runSubprocess(s.cmd, s.args, { cwd: root, env: process.env }),
    })),
  ];

  const results = await Promise.all(
    tasks.map(async (t) => ({ name: t.name, ...(await t.promise) })),
  );

  const failed = results.filter((r) => !r.ok);
  for (const r of results) {
    if (!r.ok) {
      console.error(`  FAIL  ${r.name.padEnd(36)} ${formatMs(r.ms).padStart(7)}`);
      const combined = [r.stdout.trim(), r.stderr.trim()].filter(Boolean).join("\n");
      if (combined) console.error(combined.replace(/^/gm, "    | "));
    } else if (!quiet) {
      console.log(`  ok    ${r.name.padEnd(36)} ${formatMs(r.ms).padStart(7)}`);
    }
  }

  const totalMs = performance.now() - t0;
  if (failed.length > 0) {
    console.error(`✗ test:tools: ${failed.length}/${results.length} suite(s) failed in ${formatMs(totalMs)}`);
    return { ok: false, results, totalMs };
  }
  if (!quiet) {
    console.log(`✓ test:tools: ${results.length} suites passed (${nodeFiles.length} node files + ${SCRIPT_SUITES.length} script suites) in ${formatMs(totalMs)}`);
  }
  return { ok: true, results, totalMs };
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  runToolTests()
    .then((res) => { if (!res.ok) process.exit(1); })
    .catch((err) => {
      console.error(err instanceof Error ? err.message : String(err));
      process.exit(1);
    });
}
