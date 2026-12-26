#!/usr/bin/env node
// Runs Mini's independent JS static checks and tool test suite concurrently with bounded CPU usage.
//
//   node tools/ci-js-checks.mjs [--quiet]
//
// Replaces 7 sequential CI steps (check-case, chromium-pack, check-look-adoption --structure,
// typecheck, lint:style, lint:biome, test:tools) with a single parallel wave while preserving
// every check, exit code, and full diagnostic output on failure.
import { spawn } from "node:child_process";
import { availableParallelism, cpus } from "node:os";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { formatDuration } from "./build.mjs";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

export const JS_CHECK_STEPS = [
  { name: "test:tools", cmd: process.execPath, args: ["tools/test-tools.mjs"], wave: 1 },
  { name: "lint:biome", cmd: process.execPath, args: ["tools/lint-ratchet.mjs", "--biome-only"], wave: 1 },
  { name: "look-adoption", cmd: process.execPath, args: ["tools/check-look-adoption.mjs", "--structure"], wave: 1 },
  { name: "lint:style", cmd: process.execPath, args: ["tools/lint-style.mjs"], wave: 1 },
  { name: "check:case", cmd: process.execPath, args: ["tools/check-case.mjs"], wave: 1 },
  { name: "check:chromium", cmd: process.execPath, args: ["tools/chromium-pack.mjs", "check"], wave: 1 },
  // typecheck already spawns up to 4 concurrent tsc processes (~10 GB peak RSS cold), so give it its own wave.
  { name: "typecheck", cmd: process.execPath, args: ["tools/typecheck.mjs"], wave: 2 },
];

const activeChildren = new Set();

function killGroup(child, sig = "SIGTERM") {
  if (!child?.pid) return;
  try {
    if (process.platform !== "win32") process.kill(-child.pid, sig);
    else child.kill(sig);
  } catch {}
}

function runStep(step, root) {
  const t0 = performance.now();
  return new Promise((resolvePromise) => {
    const child = spawn(step.cmd, step.args, {
      cwd: root,
      env: process.env,
      detached: process.platform !== "win32",
      stdio: ["ignore", "pipe", "pipe"],
    });
    activeChildren.add(child);
    const out = [];
    const err = [];
    child.stdout?.on("data", (d) => out.push(d));
    child.stderr?.on("data", (d) => err.push(d));
    child.on("error", (e) => {
      activeChildren.delete(child);
      resolvePromise({ name: step.name, ok: false, ms: performance.now() - t0, stdout: "", stderr: String(e) });
    });
    child.on("close", (code) => {
      activeChildren.delete(child);
      resolvePromise({
        name: step.name,
        ok: code === 0,
        ms: performance.now() - t0,
        stdout: Buffer.concat(out).toString("utf8"),
        stderr: Buffer.concat(err).toString("utf8"),
      });
    });
  });
}

export async function runCiJsChecks(argv = process.argv.slice(2), root = REPO_ROOT) {
  const quiet = argv.includes("--quiet") || argv.includes("-q");
  const t0 = performance.now();
  const cores = typeof availableParallelism === "function" ? availableParallelism() : cpus().length;
  const limit = Math.max(2, Math.min(cores, 4));
  const results = [];

  const runWave = async (steps) => {
    const queue = [...steps];
    const workers = Array.from({ length: Math.min(limit, queue.length) }, async () => {
      while (queue.length > 0) {
        const step = queue.shift();
        if (!step) break;
        const res = await runStep(step, root);
        results.push(res);
        if (!res.ok) {
          console.error(`  FAIL  ${res.name.padEnd(20)} ${formatDuration(res.ms).padStart(7)}`);
          const combined = [res.stdout.trim(), res.stderr.trim()].filter(Boolean).join("\n");
          if (combined) console.error(combined.replace(/^/gm, "    | "));
        } else if (!quiet) {
          console.log(`  ok    ${res.name.padEnd(20)} ${formatDuration(res.ms).padStart(7)}`);
        }
      }
    });
    await Promise.all(workers);
  };

  const onSignal = () => {
    for (const child of activeChildren) {
      killGroup(child, "SIGTERM");
      setTimeout(() => killGroup(child, "SIGKILL"), 500).unref();
    }
    process.exit(130);
  };
  process.on("SIGINT", onSignal);
  process.on("SIGTERM", onSignal);
  try {
    await runWave(JS_CHECK_STEPS.filter((s) => s.wave === 1));
    await runWave(JS_CHECK_STEPS.filter((s) => s.wave === 2));
  } finally {
    process.off("SIGINT", onSignal);
    process.off("SIGTERM", onSignal);
  }

  const failed = results.filter((r) => !r.ok);
  const totalMs = performance.now() - t0;
  if (failed.length > 0) {
    console.error(`✗ ci-js-checks: ${failed.length}/${results.length} failed in ${formatDuration(totalMs)}`);
    return { ok: false, results, totalMs };
  }
  if (!quiet) {
    console.log(`✓ ci-js-checks: ${results.length}/${results.length} passed (concurrency=${limit}) in ${formatDuration(totalMs)}`);
  }
  return { ok: true, results, totalMs };
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  runCiJsChecks()
    .then((res) => { if (!res.ok) process.exit(1); })
    .catch((err) => {
      console.error(err instanceof Error ? err.message : String(err));
      process.exit(1);
    });
}
