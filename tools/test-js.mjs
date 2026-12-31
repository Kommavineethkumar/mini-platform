#!/usr/bin/env node
// Fast, incremental, cross-worktree content-hashed Vitest runner for Mini's JS/TS packages.
//
//   node tools/test-js.mjs [--force] [--quiet] [--isolate] [--coverage] [--coverage-dir <dir>] [--filter <pkg>]
//
// Why this is dramatically faster and lighter than `pnpm -r --workspace-concurrency=1 test`:
// 1. Two-level content-hashed pass cache:
//    - Package-level `.ok` fast-path skips unchanged packages in <1ms (0 CPU, 0 RAM).
//    - Per-file transitive dependency hashing (`tools/test-graph.mjs`) stored in ONE compact TSV ledger
//      (`test-js-files.tsv`) re-runs ONLY the test files reachable from edited files when a package changes,
//      falling back conservatively to the package hash on any dynamic fs/subprocess/unresolved import.
// 2. Native Node ESM pre-bundles (`tools/test-prebundle.mjs`) for `@mini/types`, `@mini/sdk`, and `@mini/kit`
//    cut Vite transform & module-collection overhead by ~50% across downstream apps and `ui/shell`.
// 3. Static 4-tier execution prevents `happy-dom` <-> `node` flip-flopping, `vi.mock` `--no-isolate` memory leaks,
//    and `process.env.TZ` thread-pool failures:
//    - Tier 1a (`shared-node`): pure Node non-mock files in `--no-isolate --pool=threads`
//    - Tier 1b (`shared-dom`): non-mock `happy-dom` files in chunked `--no-isolate --pool=threads` (`MINI_VITEST_SHARED=1`)
//    - Tier 2 (`mocked`): `vi.mock`/`vi.doMock`/`vi.resetModules` files in `--isolate --pool=threads`
//    - Tier 3 (`tz`): `process.env.TZ` files in `--isolate --pool=forks`
// 4. Exactness guarantee: any file failing under `--no-isolate` or threaded isolation is automatically retried
//    isolated in `--pool=forks` from the packages' own sources, as plain `vitest run` does. Real failures still fail;
//    state-sensitive files pass without slowing down the rest. The pre-bundles stay out of the retry: a file that also imports
//    a part of the kit by its path (`@mini/kit/src/foldedRows`) has that part twice with them, and `===` between the two is false.
// 5. Parallel LPT scheduling runs multiple small packages concurrently while capping total RAM/CPU slots, and
//    cleans up all child process groups immediately on timeout or SIGINT/SIGTERM.
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { formatDuration } from "./build.mjs";
import { analyzePackageTests, loadFilePassLedger, mergeFilePassLedger } from "./test-graph.mjs";
import { ensureTestPrebundles, isCorePrebundledPackage } from "./test-prebundle.mjs";
import { discoverJsWorkspacePackages } from "./workspace-hash.mjs";
import { acquireWorktreeSlot, computeConcurrency, getSharedCacheRoot } from "./worktree-pool.mjs";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const CACHE_SCHEMA = "vitest-v2";
const SHARED_DOM_CHUNK_SIZE = 250;

const activeChildren = new Set();
let aborted = false;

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

function abortAllChildren() {
  aborted = true;
  for (const child of activeChildren) {
    killGroup(child, "SIGTERM");
    setTimeout(() => killGroup(child, "SIGKILL"), 500).unref();
  }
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

/**
 * Packages whose files never share a scope. Builder's tests start whole made apps, which stay in the memory of a worker that goes on
 * to the next file: it grew past 6 GB, was killed, and the files ran again alone after minutes. Alone from the start they take a
 * fraction of that. They get four seconds a file, for each starts its own process.
 */
export const OWN_SCOPE = new Set(["apps/builder"]);

function runVitest(vitestBin, pkgDir, extraArgs, { timeoutMs = 300_000, quietMs = 0, extraEnv = null } = {}) {
  if (aborted) {
    return Promise.resolve({ ok: false, code: 130, timedOut: false, ms: 0, output: "Aborted by signal" });
  }
  return new Promise((resolvePromise) => {
    const t0 = performance.now();
    const env = { ...process.env, CI: process.env.CI || "1", ...(extraEnv ?? {}) };
    const child = spawn(vitestBin, ["run", "--passWithNoTests", ...extraArgs], {
      cwd: pkgDir,
      env,
      detached: process.platform !== "win32",
      shell: process.platform === "win32",
      stdio: ["ignore", "pipe", "pipe"],
    });
    activeChildren.add(child);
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

    const cleanup = () => {
      activeChildren.delete(child);
      clearTimeout(timer);
      clearTimeout(quiet);
    };
    child.on("error", (err) => {
      cleanup();
      resolvePromise({ ok: false, code: 1, timedOut, ms: performance.now() - t0, output: String(err) });
    });
    child.on("close", (code) => {
      cleanup();
      resolvePromise({
        ok: !timedOut && !aborted && code === 0,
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

function readJsonReport(reportFile) {
  try {
    if (!existsSync(reportFile)) return null;
    const report = JSON.parse(readFileSync(reportFile, "utf8"));
    const results = Array.isArray(report.testResults) ? report.testResults : [];
    const passed = [];
    const failed = [];
    for (const r of results) {
      if (typeof r?.name !== "string") continue;
      if (r.status === "failed") failed.push(r.name);
      else if (r.status === "passed") passed.push(r.name);
    }
    return { passed, failed };
  } catch {
    return null;
  }
}

function chunkArray(arr, size) {
  if (arr.length <= size) return [arr];
  const chunks = [];
  for (let i = 0; i < arr.length; i += size) chunks.push(arr.slice(i, i + size));
  return chunks;
}

/** Partition test records into optimal execution tiers (pure node, shared happy-dom, mocked threads, tz forks). */
export function partitionTestTiers(records) {
  const sharedNode = [];
  const sharedDom = [];
  const mocked = [];
  const tz = [];
  for (const rec of records) {
    if (rec.isTz) tz.push(rec);
    else if (rec.isMock) mocked.push(rec);
    else if (rec.env === "happy-dom" || rec.env === "jsdom") sharedDom.push(rec);
    else sharedNode.push(rec);
  }
  return { sharedNode, sharedDom, mocked, tz };
}

/**
 * Run a batch of files (or the whole package if `files` is null) in one Vitest invocation,
 * retrying any failing files in `--isolate --pool=forks`, without the pre-bundles, for exactness.
 */
async function runBatchWithForkFallback(
  vitestBin,
  pkg,
  { files, pool, isolate, maxWorkers, quietMs, covArgs, extraEnv, timeoutCount, onPassedAbs },
) {
  const reportFile = join(tmpdir(), `mini-vitest-${pkg.slug}-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.json`);
  const fileArgs = files ? files.map((f) => f.relToPkg) : [];
  const workers = files ? Math.max(1, Math.min(maxWorkers, files.length)) : maxWorkers;
  try {
    const fast = await runVitest(
      vitestBin,
      pkg.dir,
      [
        isolate ? "--isolate" : "--no-isolate",
        `--pool=${pool}`,
        `--maxWorkers=${workers}`,
        ...covArgs,
        "--reporter=basic",
        "--reporter=json",
        `--outputFile.json=${reportFile}`,
        ...fileArgs,
      ],
      { timeoutMs: packageTimeoutMs(timeoutCount), quietMs: isolate ? 0 : quietMs, extraEnv },
    );

    if (fast.ok) {
      if (onPassedAbs && files) {
        for (const f of files) onPassedAbs(f.abs);
      }
      return { ...fast, retriedIsolated: 0 };
    }
    if (aborted) return { ...fast, retriedIsolated: 0 };

    const parsed = readJsonReport(reportFile);
    if (onPassedAbs && parsed?.passed?.length) {
      for (const p of parsed.passed) onPassedAbs(p);
    }

    // If this batch ALREADY ran isolated in forks from the sources, failures are real: don't retry again.
    const { MINI_TEST_PREBUNDLE_DIR: prebundled, ...plainEnv } = extraEnv;
    if (isolate && pool === "forks" && !prebundled) {
      return { ...fast, retriedIsolated: 0 };
    }

    const failedFiles = parsed?.failed ?? [];
    // If no report (timeout/crash) and we know the explicit file list for this batch, retry just this batch.
    const retryTargets = failedFiles.length > 0 ? failedFiles : fileArgs;
    const retryCount = failedFiles.length || (files ? files.length : countTestFiles(pkg.dir));

    const retryReport = join(tmpdir(), `mini-vitest-retry-${pkg.slug}-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.json`);
    try {
      const retry = await runVitest(
        vitestBin,
        pkg.dir,
        [
          "--isolate",
          "--pool=forks",
          `--maxWorkers=${Math.max(1, Math.min(maxWorkers, retryCount))}`,
          "--reporter=basic",
          ...(onPassedAbs ? ["--reporter=json", `--outputFile.json=${retryReport}`] : []),
          ...retryTargets,
        ],
        { timeoutMs: packageTimeoutMs(retryCount), extraEnv: plainEnv },
      );
      if (onPassedAbs) {
        if (retry.ok) {
          if (failedFiles.length) for (const p of failedFiles) onPassedAbs(p);
          else if (files) for (const f of files) onPassedAbs(f.abs);
        } else {
          const rp = readJsonReport(retryReport);
          if (rp?.passed?.length) for (const p of rp.passed) onPassedAbs(p);
        }
      }
      return {
        ok: retry.ok,
        code: retry.code,
        timedOut: retry.timedOut,
        ms: fast.ms + retry.ms,
        output: retry.ok ? fast.output : retry.output,
        retriedIsolated: retryCount,
      };
    } finally {
      try { rmSync(retryReport, { force: true }); } catch {}
    }
  } finally {
    try { rmSync(reportFile, { force: true }); } catch {}
  }
}

export async function runPackageTests(
  vitestBin,
  pkg,
  { maxWorkers, forceIsolate = false, quietMs = 180_000, coverageDir = "", testRecords = null, prebundleDir = "", onPassedAbs = null },
) {
  const covArgs = coverageArgs(coverageDir);
  const preEnv = prebundleDir && !coverageDir && !isCorePrebundledPackage(pkg.relDir)
    ? { MINI_TEST_PREBUNDLE_DIR: prebundleDir }
    : {};

  const ownScope = OWN_SCOPE.has(pkg.relDir);
  if (forceIsolate || ownScope) {
    const fileArgs = testRecords ? testRecords.map((r) => r.relToPkg) : [];
    const total = testRecords ? testRecords.length : countTestFiles(pkg.dir);
    const res = await runVitest(
      vitestBin,
      pkg.dir,
      ["--pool=forks", `--maxWorkers=${Math.max(1, Math.min(maxWorkers, total || 1))}`, ...covArgs, ...fileArgs],
      { timeoutMs: packageTimeoutMs(total * (ownScope ? 4 : 1)) }, // the exact way: no pre-bundles
    );
    if (res.ok && onPassedAbs && testRecords) {
      for (const r of testRecords) onPassedAbs(r.abs);
    }
    return { ...res, retriedIsolated: 0 };
  }

  // Legacy / coverage / no-records path: single shared run with targeted isolated fork retry.
  // Also used when a small package has no mocks/TZ and <=15 files so we pay only one Vite startup.
  if (!testRecords || coverageDir) {
    return runBatchWithForkFallback(vitestBin, pkg, {
      files: null,
      pool: "threads",
      isolate: false,
      maxWorkers,
      quietMs,
      covArgs,
      extraEnv: { ...preEnv, MINI_VITEST_SHARED: "1" },
      timeoutCount: countTestFiles(pkg.dir),
      onPassedAbs,
    });
  }

  if (testRecords.length === 0) {
    return { ok: true, code: 0, timedOut: false, ms: 0, output: "", retriedIsolated: 0 };
  }

  const { sharedNode, sharedDom, mocked, tz } = partitionTestTiers(testRecords);

  // Small non-mock, non-TZ package: one Vitest startup is faster than splitting node + happy-dom.
  if (mocked.length === 0 && tz.length === 0 && sharedNode.length + sharedDom.length <= 15) {
    return runBatchWithForkFallback(vitestBin, pkg, {
      files: testRecords,
      pool: "threads",
      isolate: false,
      maxWorkers,
      quietMs,
      covArgs: [],
      extraEnv: { ...preEnv, MINI_VITEST_SHARED: "1" },
      timeoutCount: testRecords.length,
      onPassedAbs,
    });
  }

  const batches = [];
  if (sharedNode.length) {
    batches.push({ files: sharedNode, pool: "threads", isolate: false, extraEnv: preEnv });
  }
  if (sharedDom.length) {
    for (const chunk of chunkArray(sharedDom, SHARED_DOM_CHUNK_SIZE)) {
      batches.push({ files: chunk, pool: "threads", isolate: false, extraEnv: { ...preEnv, MINI_VITEST_SHARED: "1" } });
    }
  }
  if (mocked.length) {
    batches.push({ files: mocked, pool: "threads", isolate: true, extraEnv: preEnv });
  }
  if (tz.length) {
    batches.push({ files: tz, pool: "forks", isolate: true, extraEnv: preEnv });
  }

  let totalMs = 0;
  let totalRetried = 0;
  let ok = true;
  let code = 0;
  let timedOut = false;
  const outputs = [];

  for (const batch of batches) {
    if (aborted) { ok = false; code = 130; break; }
    const res = await runBatchWithForkFallback(vitestBin, pkg, {
      files: batch.files,
      pool: batch.pool,
      isolate: batch.isolate,
      maxWorkers,
      quietMs,
      covArgs: [],
      extraEnv: batch.extraEnv,
      timeoutCount: batch.files.length,
      onPassedAbs,
    });
    totalMs += res.ms;
    totalRetried += res.retriedIsolated;
    if (!res.ok) {
      ok = false;
      code = res.code || 1;
      if (res.timedOut) timedOut = true;
      outputs.push(res.output);
    }
  }

  return {
    ok,
    code,
    timedOut,
    ms: totalMs,
    output: outputs.join("\n"),
    retriedIsolated: totalRetried,
  };
}

export async function runJsTests(argv = process.argv.slice(2), root = REPO_ROOT) {
  aborted = false;
  const coverage = argv.includes("--coverage");
  const force = coverage || argv.includes("--force") || argv.includes("--no-cache") || process.env.MINI_NO_CACHE === "1";
  const quiet = argv.includes("--quiet") || argv.includes("-q");
  const forceIsolate = argv.includes("--isolate");
  const noPrebundle = argv.includes("--no-prebundle") || process.env.MINI_NO_PREBUNDLE === "1";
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
  const fileLedgerPath = join(cacheRoot, "test-js-files.tsv");
  const statCachePath = join(root, "node_modules", ".cache", "mini-js-stats.json");
  const graphCachePath = join(root, "node_modules", ".cache", "mini-test-graph.json");
  mkdirSync(passCacheDir, { recursive: true });

  const allPkgs = discoverJsWorkspacePackages(root, { extraGlobalTag: CACHE_SCHEMA, statCachePath });
  let targets = allPkgs.filter((p) => Boolean(p.scripts.test));
  if (filters.length) {
    targets = targets.filter((p) => filters.some((f) => p.name === f || p.relDir === f || p.relDir.endsWith(`/${f}`)));
  }

  const cached = [];
  const pkgMisses = [];
  for (const pkg of targets) {
    const marker = join(passCacheDir, `${pkg.slug}-${pkg.inputHash}.ok`);
    if (!force && existsSync(marker)) {
      cached.push(pkg);
    } else {
      pkgMisses.push({ pkg, marker });
    }
  }

  if (pkgMisses.length === 0) {
    if (!quiet) {
      console.log(`✓ js-test: ${cached.length}/${targets.length} cached in ${formatDuration(performance.now() - t0)}`);
    }
    return { ok: true, total: targets.length, cached: cached.length, ran: 0, failed: 0 };
  }

  // Per-file transitive dependency graph + compact pass ledger: skip unaffected test files inside modified packages!
  const fileLedger = force ? new Map() : loadFilePassLedger(fileLedgerPath);
  const analyzedMap = analyzePackageTests(
    root,
    allPkgs,
    pkgMisses.map((x) => x.pkg),
    { graphCachePath, extraGlobalTag: CACHE_SCHEMA },
  );

  const toRun = [];
  let skippedFiles = 0;
  for (const item of pkgMisses) {
    const allRecords = analyzedMap.get(item.pkg.relDir) ?? [];
    const dirtyRecords = force
      ? allRecords
      : allRecords.filter((rec) => fileLedger.get(rec.relToRepo) !== rec.hash);
    skippedFiles += allRecords.length - dirtyRecords.length;
    if (!force && allRecords.length > 0 && dirtyRecords.length === 0) {
      // Every individual test file in this package already passed at its exact transitive dependency hash.
      try { writeFileSync(item.marker, `${Date.now()}\n`); } catch {}
      cached.push(item.pkg);
    } else {
      toRun.push({ ...item, allRecords, dirtyRecords });
    }
  }

  if (toRun.length === 0) {
    if (!quiet) {
      const note = skippedFiles ? ` (${skippedFiles} files verified via graph)` : "";
      console.log(`✓ js-test: ${cached.length}/${targets.length} cached${note} in ${formatDuration(performance.now() - t0)}`);
    }
    return { ok: true, total: targets.length, cached: cached.length, ran: 0, failed: 0 };
  }

  const slot = acquireWorktreeSlot(cacheRoot, "test-js");
  process.on("SIGINT", abortAllChildren);
  process.on("SIGTERM", abortAllChildren);
  try {
    const vitestBin = findVitestBin(root);
    // Bound Vitest worker threads so we stay fast without exceeding RAM when multiple worktrees run.
    const totalWorkers = computeConcurrency({ activeSlots: slot.activeSlots, memPerWorkerMb: 900, maxCap: 4 });
    const needsPrebundle = !coverage && !noPrebundle && toRun.some((x) => !isCorePrebundledPackage(x.pkg.relDir));
    const prebundleDir = needsPrebundle ? await ensureTestPrebundles(root, allPkgs) : "";

    // Longest Processing Time (LPT) order: run heaviest packages first, overlap small packages concurrently.
    toRun.sort((a, b) => b.dirtyRecords.length - a.dirtyRecords.length);

    const ledgerUpdates = new Map();
    const failures = [];
    let availableSlots = totalWorkers;
    const queue = [...toRun];
    const running = new Set();

    const workersFor = (item) => {
      const n = item.dirtyRecords.length;
      if (n >= 20 || totalWorkers <= 1) return totalWorkers;
      if (n >= 6) return Math.min(2, totalWorkers);
      return 1;
    };

    const runOne = async (item, w) => {
      const absToRecord = new Map(item.dirtyRecords.map((r) => [r.abs, r]));
      const onPassedAbs = coverage
        ? null
        : (absPath) => {
            const rec = absToRecord.get(absPath);
            if (rec) ledgerUpdates.set(rec.relToRepo, rec.hash);
          };
      const coverageDir = coverage ? join(coverageRoot, item.pkg.slug) : "";
      const res = await runPackageTests(vitestBin, item.pkg, {
        maxWorkers: w,
        forceIsolate,
        coverageDir,
        testRecords: coverage ? null : item.dirtyRecords,
        prebundleDir,
        onPassedAbs,
      });
      if (res.ok) {
        if (!coverage) {
          for (const rec of item.dirtyRecords) ledgerUpdates.set(rec.relToRepo, rec.hash);
          try { writeFileSync(item.marker, `${Date.now()}\n`); } catch {}
        }
        if (!quiet) {
          const skipped = item.allRecords.length - item.dirtyRecords.length;
          const fileNote = skipped > 0 ? ` (${item.dirtyRecords.length}/${item.allRecords.length} files)` : "";
          const retryNote = res.retriedIsolated ? ` (+${res.retriedIsolated} isolated)` : "";
          let covNote = "";
          if (coverageDir) {
            try {
              const summary = JSON.parse(readFileSync(join(coverageDir, "coverage-summary.json"), "utf8")).total;
              if (summary?.lines) covNote = `  lines=${summary.lines.pct}% branches=${summary.branches?.pct ?? 0}%`;
            } catch {}
          }
          console.log(`  ok    ${item.pkg.relDir.padEnd(24)} ${formatDuration(res.ms).padStart(7)}${fileNote}${retryNote}${covNote}`);
        }
      } else {
        failures.push({ pkg: item.pkg, res });
        console.error(`  FAIL  ${item.pkg.relDir.padEnd(24)} ${formatDuration(res.ms).padStart(7)}${res.timedOut ? " (timeout)" : ""}`);
        const names = failedTests(res.output);
        if (names.length) console.error(names.map((n) => `    × ${n}`).join("\n"));
        const tail = res.output.trim().split("\n").slice(-25).join("\n");
        if (tail) console.error(tail.replace(/^/gm, "    | "));
      }
    };

    await new Promise((resolveAll) => {
      const pump = () => {
        if (aborted) {
          if (running.size === 0) resolveAll();
          return;
        }
        while (queue.length > 0 && availableSlots > 0) {
          // Pick the first queued package that fits in availableSlots (or run the next big one when idle).
          const idx = queue.findIndex((it) => workersFor(it) <= availableSlots);
          if (idx < 0) break;
          const [item] = queue.splice(idx, 1);
          const w = workersFor(item);
          availableSlots -= w;
          const p = runOne(item, w).finally(() => {
            availableSlots += w;
            running.delete(p);
            if (queue.length === 0 && running.size === 0) resolveAll();
            else pump();
          });
          running.add(p);
        }
        if (queue.length === 0 && running.size === 0) resolveAll();
      };
      pump();
    });

    if (!coverage && ledgerUpdates.size > 0) {
      mergeFilePassLedger(fileLedgerPath, ledgerUpdates);
    }

    const elapsed = formatDuration(performance.now() - t0);
    if (aborted || failures.length > 0) {
      console.error(`✗ js-test: ${failures.length} failed, ${toRun.length - failures.length} passed, ${cached.length} cached in ${elapsed}`);
      return { ok: false, total: targets.length, cached: cached.length, ran: toRun.length, failed: failures.length || 1 };
    }

    if (!quiet) {
      const skipNote = skippedFiles ? `, ${skippedFiles} unchanged files skipped` : "";
      console.log(`✓ js-test: ${toRun.length} passed, ${cached.length} cached${skipNote} (workers=${totalWorkers}) in ${elapsed}`);
    }
    return { ok: true, total: targets.length, cached: cached.length, ran: toRun.length, failed: 0 };
  } finally {
    process.off("SIGINT", abortAllChildren);
    process.off("SIGTERM", abortAllChildren);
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
