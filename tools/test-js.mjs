#!/usr/bin/env node
// Fast, incremental, cross-worktree content-hashed Vitest runner for Mini's JS/TS packages.
//
//   node tools/test-js.mjs [--force] [--quiet] [--isolate] [--coverage] [--coverage-dir <dir>] [--filter <pkg>]
//
// Why this is dramatically faster and lighter than `pnpm -r --workspace-concurrency=1 test`:
// 1. Cross-worktree content-hashed pass cache: unchanged packages skip in <1ms (0 CPU, 0 RAM).
// 2. Runs Vitest directly via `node_modules/.bin/vitest` (no 30x pnpm startup overhead).
// 3. Uses `--no-isolate --pool=threads` with memory/slot-bounded `--maxWorkers` so 3,427 test
//    files don't rebuild the Vite module graph 3,427 times or leak 3.8 GB/worker.
// 4. Exactness guarantee: if any test file fails under `--no-isolate`, ONLY those failing files
//    are automatically retried with `--isolate`, each in a process of its own (`--pool=forks`): a
//    worker thread cannot change the time zone, and 17 files set `process.env.TZ`. Real failures
//    still fail; state-sensitive files pass without slowing down the other 98%+ of files. A shared
//    run that says nothing for three minutes has hung, and goes to the retry at once.
// 5. Process-group cleanup: kills the entire child process group on timeout/signal so no zombie
//    Vitest workers can ever linger and consume RAM.
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { formatDuration } from "./build.mjs";
import { discoverJsWorkspacePackages } from "./workspace-hash.mjs";
import { acquireWorktreeSlot, computeConcurrency, getSharedCacheRoot } from "./worktree-pool.mjs";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const CACHE_SCHEMA = "vitest-v1";

function findVitestBin(root) {
  const local = join(root, "node_modules", ".bin", process.platform === "win32" ? "vitest.cmd" : "vitest");
  return existsSync(local) ? local : "vitest";
}

function killGroup(child, sig = "SIGTERM") {
  if (!child?.pid) return;
  try {
    if (process.platform !== "win32") process.kill(-child.pid, sig);
    else child.kill(sig);
  } catch {}
}

/** The tests vitest named as failed, each once: the output's last lines, shown below them, hold only the last of many. */
export function failedTests(output) {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: the colour codes vitest writes
  const plain = output.replace(/\x1b\[[0-9;]*m/g, "");
  return [...new Set([...plain.matchAll(/^\s*FAIL\s+(\S.*)$/gm)].map((m) => m[1].trim()))];
}

/** How many test files a package has, to size its time limit. */
export function countTestFiles(dir) {
  let n = 0;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.name === "node_modules" || e.name === "dist") continue;
    if (e.isDirectory()) n += countTestFiles(join(dir, e.name));
    else if (/\.(test|spec)\.[cm]?[jt]sx?$/.test(e.name)) n++;
  }
  return n;
}

/** Five minutes, or a second a file for a large package: the shell alone has over 1,400 files, more than five minutes on a slow machine. */
export const packageTimeoutMs = (files) => Math.max(300_000, files * 1000);

function runVitest(vitestBin, pkgDir, extraArgs, { timeoutMs = 300_000, quietMs = 0 } = {}) {
  return new Promise((resolvePromise) => {
    const t0 = performance.now();
    const child = spawn(vitestBin, ["run", "--passWithNoTests", ...extraArgs], {
      cwd: pkgDir,
      env: { ...process.env, CI: process.env.CI || "1" },
      detached: process.platform !== "win32",
      shell: process.platform === "win32",
      stdio: ["ignore", "pipe", "pipe"],
    });
    const chunks = [];
    let timedOut = false;
    const stop = () => {
      timedOut = true;
      killGroup(child, "SIGTERM");
      setTimeout(() => killGroup(child, "SIGKILL"), 2000).unref();
    };
    const timer = setTimeout(stop, timeoutMs);
    timer.unref();
    // The reporter writes a line for every file, so a long silence is a run that hangs.
    let quiet = quietMs ? setTimeout(stop, quietMs) : undefined;
    const heard = (d) => {
      chunks.push(d);
      if (quiet) { clearTimeout(quiet); quiet = setTimeout(stop, quietMs); }
    };
    child.stdout?.on("data", heard);
    child.stderr?.on("data", heard);

    const onSignal = () => {
      killGroup(child, "SIGTERM");
      setTimeout(() => killGroup(child, "SIGKILL"), 500).unref();
    };
    process.once("SIGINT", onSignal);
    process.once("SIGTERM", onSignal);

    child.on("error", (err) => {
      clearTimeout(timer);
      clearTimeout(quiet);
      process.off("SIGINT", onSignal);
      process.off("SIGTERM", onSignal);
      resolvePromise({ ok: false, code: 1, timedOut, ms: performance.now() - t0, output: String(err) });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      clearTimeout(quiet);
      process.off("SIGINT", onSignal);
      process.off("SIGTERM", onSignal);
      resolvePromise({
        ok: !timedOut && code === 0,
        code: code ?? 1,
        timedOut,
        ms: performance.now() - t0,
        output: Buffer.concat(chunks).toString("utf8"),
      });
    });
  });
}

export function coverageArgs(coverageDir) {
  if (!coverageDir) return [];
  return [
    "--coverage",
    "--coverage.provider=v8",
    "--coverage.reporter=json-summary",
    "--coverage.reporter=text-summary",
    `--coverage.reportsDirectory=${coverageDir}`,
  ];
}

export async function runPackageTests(vitestBin, pkg, { maxWorkers, forceIsolate = false, quietMs = 180_000, coverageDir = "" }) {
  const covArgs = coverageArgs(coverageDir);
  const baseArgs = ["--pool=threads", `--maxWorkers=${maxWorkers}`];
  if (forceIsolate) {
    return runVitest(vitestBin, pkg.dir, ["--pool=forks", `--maxWorkers=${maxWorkers}`, ...covArgs], { timeoutMs: packageTimeoutMs(countTestFiles(pkg.dir)) });
  }

  const reportFile = join(tmpdir(), `mini-vitest-${pkg.slug}-${process.pid}-${Date.now()}.json`);
  try {
    const fast = await runVitest(vitestBin, pkg.dir, [
      "--no-isolate",
      ...baseArgs,
      ...covArgs,
      "--reporter=basic",
      "--reporter=json",
      `--outputFile.json=${reportFile}`,
    ], { timeoutMs: packageTimeoutMs(countTestFiles(pkg.dir)), quietMs });
    if (fast.ok) return { ...fast, retriedIsolated: 0 };

    // Identify ONLY the specific test files that failed under --no-isolate and re-run them isolated.
    let failedFiles = [];
    try {
      if (existsSync(reportFile)) {
        const report = JSON.parse(readFileSync(reportFile, "utf8"));
        failedFiles = (report.testResults ?? [])
          .filter((r) => r.status === "failed" && typeof r.name === "string")
          .map((r) => r.name);
      }
    } catch {}

    // Files share one global scope under --no-isolate, so one that leaves it dirty can fail hundreds after it. However many
    // failed, only their isolated run says which are real. With no report (a timeout), the whole package runs isolated.

    const retry = await runVitest(vitestBin, pkg.dir, [
      "--isolate",
      "--pool=forks",
      `--maxWorkers=${failedFiles.length ? Math.min(maxWorkers, failedFiles.length) : maxWorkers}`,
      "--reporter=basic",
      ...failedFiles,
    ], { timeoutMs: packageTimeoutMs(failedFiles.length || countTestFiles(pkg.dir)) });
    return {
      ok: retry.ok,
      code: retry.code,
      timedOut: retry.timedOut,
      ms: fast.ms + retry.ms,
      output: retry.ok ? fast.output : retry.output,
      retriedIsolated: failedFiles.length || countTestFiles(pkg.dir),
    };
  } finally {
    try { rmSync(reportFile, { force: true }); } catch {}
  }
}

export async function runJsTests(argv = process.argv.slice(2), root = REPO_ROOT) {
  const coverage = argv.includes("--coverage");
  const force = coverage || argv.includes("--force") || argv.includes("--no-cache") || process.env.MINI_NO_CACHE === "1";
  const quiet = argv.includes("--quiet") || argv.includes("-q");
  const forceIsolate = argv.includes("--isolate");
  let coverageRoot = join(root, "coverage");
  const filters = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--filter" && argv[i + 1]) {
      filters.push(argv[++i]);
    } else if (argv[i] === "--coverage-dir" && argv[i + 1]) {
      coverageRoot = resolve(root, argv[++i]);
    }
  }

  const t0 = performance.now();
  const cacheRoot = getSharedCacheRoot(root);
  const passCacheDir = join(cacheRoot, "test-js-pass");
  const statCachePath = join(root, "node_modules", ".cache", "mini-js-stats.json");
  mkdirSync(passCacheDir, { recursive: true });

  const allPkgs = discoverJsWorkspacePackages(root, { extraGlobalTag: CACHE_SCHEMA, statCachePath });
  let targets = allPkgs.filter((p) => Boolean(p.scripts.test));
  if (filters.length) {
    targets = targets.filter((p) => filters.some((f) => p.name === f || p.relDir === f || p.relDir.endsWith(`/${f}`)));
  }

  const cached = [];
  const toRun = [];
  for (const pkg of targets) {
    const marker = join(passCacheDir, `${pkg.slug}-${pkg.inputHash}.ok`);
    if (!force && existsSync(marker)) {
      cached.push(pkg);
    } else {
      toRun.push({ pkg, marker });
    }
  }

  if (toRun.length === 0) {
    if (!quiet) {
      console.log(`✓ js-test: ${cached.length}/${targets.length} cached in ${formatDuration(performance.now() - t0)}`);
    }
    return { ok: true, total: targets.length, cached: cached.length, ran: 0, failed: 0 };
  }

  const slot = acquireWorktreeSlot(cacheRoot, "test-js");
  try {
    const vitestBin = findVitestBin(root);
    // Bound Vitest worker threads so we stay fast without exceeding RAM when multiple worktrees run.
    const maxWorkers = computeConcurrency({ activeSlots: slot.activeSlots, memPerWorkerMb: 900, maxCap: 4 });
    const failures = [];

    for (const item of toRun) {
      const coverageDir = coverage ? join(coverageRoot, item.pkg.slug) : "";
      const res = await runPackageTests(vitestBin, item.pkg, { maxWorkers, forceIsolate, coverageDir });
      if (res.ok) {
        if (!coverage) {
          try { writeFileSync(item.marker, `${Date.now()}\n`); } catch {}
        }
        if (!quiet) {
          const retryNote = res.retriedIsolated ? ` (+${res.retriedIsolated} isolated)` : "";
          let covNote = "";
          if (coverageDir) {
            try {
              const summary = JSON.parse(readFileSync(join(coverageDir, "coverage-summary.json"), "utf8")).total;
              if (summary?.lines) covNote = `  lines=${summary.lines.pct}% branches=${summary.branches?.pct ?? 0}%`;
            } catch {}
          }
          console.log(`  ok    ${item.pkg.relDir.padEnd(24)} ${formatDuration(res.ms).padStart(7)}${retryNote}${covNote}`);
        }
      } else {
        failures.push({ pkg: item.pkg, res });
        console.error(`  FAIL  ${item.pkg.relDir.padEnd(24)} ${formatDuration(res.ms).padStart(7)}${res.timedOut ? " (timeout)" : ""}`);
        const names = failedTests(res.output);
        if (names.length) console.error(names.map((n) => `    × ${n}`).join("\n"));
        const tail = res.output.trim().split("\n").slice(-25).join("\n");
        if (tail) console.error(tail.replace(/^/gm, "    | "));
      }
    }

    const elapsed = formatDuration(performance.now() - t0);
    if (failures.length > 0) {
      console.error(`✗ js-test: ${failures.length} failed, ${toRun.length - failures.length} passed, ${cached.length} cached in ${elapsed}`);
      return { ok: false, total: targets.length, cached: cached.length, ran: toRun.length, failed: failures.length };
    }

    if (!quiet) {
      console.log(`✓ js-test: ${toRun.length} passed, ${cached.length} cached (workers=${maxWorkers}) in ${elapsed}`);
    }
    return { ok: true, total: targets.length, cached: cached.length, ran: toRun.length, failed: 0 };
  } finally {
    slot.release();
  }
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  runJsTests()
    .then((res) => { if (!res.ok) process.exit(1); })
    .catch((err) => {
      console.error(err instanceof Error ? err.message : String(err));
      process.exit(1);
    });
}
