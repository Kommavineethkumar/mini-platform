#!/usr/bin/env node
// Incremental, cross-worktree content-hashed TypeScript checker for Mini.
//
//   node tools/typecheck.mjs [--force] [--quiet] [--filter <pkg>]
//
// Eliminates redundant full `tsc` passes across 31 workspace packages:
// - Unchanged packages hit the shared worktree pass cache in <1ms (0 CPU, 0 RAM).
// - Changed packages run `tsc --incremental --tsBuildInfoFile ... --noEmit` directly
//   (no pnpm wrapper overhead) with memory- and worktree-slot-bounded concurrency.
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { formatDuration } from "./build.mjs";
import { discoverJsWorkspacePackages } from "./workspace-hash.mjs";
import { acquireWorktreeSlot, computeConcurrency, getSharedCacheRoot } from "./worktree-pool.mjs";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const CACHE_SCHEMA = "tsc-v1";

function findTscBin(root) {
  const local = join(root, "node_modules", ".bin", process.platform === "win32" ? "tsc.cmd" : "tsc");
  return existsSync(local) ? local : "tsc";
}

function runTsc(tscBin, pkg, buildInfoFile) {
  return new Promise((resolvePromise) => {
    const t0 = performance.now();
    mkdirSync(dirname(buildInfoFile), { recursive: true });
    const args = ["-p", "tsconfig.json", "--noEmit", "--incremental", "--tsBuildInfoFile", buildInfoFile];
    const env = { ...process.env };
    if (pkg.relDir === "ui/shell" && !/--max-old-space-size=/.test(env.NODE_OPTIONS ?? "")) {
      env.NODE_OPTIONS = [env.NODE_OPTIONS, "--max-old-space-size=6144"].filter(Boolean).join(" ");
    }
    const child = spawn(tscBin, args, {
      cwd: pkg.dir,
      env,
      shell: process.platform === "win32",
      stdio: ["ignore", "pipe", "pipe"],
    });
    const chunks = [];
    child.stdout?.on("data", (d) => chunks.push(d));
    child.stderr?.on("data", (d) => chunks.push(d));
    child.on("error", (err) => {
      resolvePromise({ pkg, ok: false, ms: performance.now() - t0, output: String(err) });
    });
    child.on("close", (code, signal) => {
      resolvePromise({
        pkg,
        ok: code === 0,
        // Killed rather than finished: by the system when memory runs out (SIGKILL, or 137 through the shell of `.bin/tsc`),
        // or by Node at its heap limit (SIGABRT, 134). It found no type error, and it wrote nothing.
        killed: signal === "SIGKILL" || signal === "SIGABRT" || code === 137 || code === 134,
        ms: performance.now() - t0,
        output: Buffer.concat(chunks).toString("utf8"),
      });
    });
  });
}

export async function runTypecheck(argv = process.argv.slice(2), root = REPO_ROOT) {
  const force = argv.includes("--force") || argv.includes("--no-cache") || process.env.MINI_NO_CACHE === "1";
  const quiet = argv.includes("--quiet") || argv.includes("-q");
  const filters = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--filter" && argv[i + 1]) {
      filters.push(argv[++i]);
    }
  }

  const t0 = performance.now();
  const cacheRoot = getSharedCacheRoot(root);
  const passCacheDir = join(cacheRoot, "typecheck-pass");
  const buildInfoDir = join(root, "node_modules", ".cache", "tsbuildinfo");
  const statCachePath = join(root, "node_modules", ".cache", "mini-js-stats.json");
  mkdirSync(passCacheDir, { recursive: true });

  const allPkgs = discoverJsWorkspacePackages(root, { extraGlobalTag: CACHE_SCHEMA, statCachePath });
  let targets = allPkgs.filter((p) => Boolean(p.scripts.typecheck) && existsSync(join(p.dir, "tsconfig.json")));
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
      console.log(`✓ typecheck: ${cached.length}/${targets.length} cached in ${formatDuration(performance.now() - t0)}`);
    }
    return { ok: true, total: targets.length, cached: cached.length, ran: 0, failed: 0 };
  }

  const slot = acquireWorktreeSlot(cacheRoot, "typecheck");
  try {
    // Each tsc process on large packages (ui/shell) can peak around ~1.5-2 GB RSS.
    const concurrency = computeConcurrency({ activeSlots: slot.activeSlots, memPerWorkerMb: 1800, maxCap: 6 });
    const tscBin = findTscBin(root);
    // Run heaviest packages first so they don't form a long tail at the end.
    const HEAVY = new Set(["ui/shell", "apps/portal", "apps/agent", "apps/browser", "apps/canvas"]);
    toRun.sort((a, b) => (HEAVY.has(b.pkg.relDir) ? 1 : 0) - (HEAVY.has(a.pkg.relDir) ? 1 : 0));

    let nextIdx = 0;
    const failures = [];
    const worker = async () => {
      while (nextIdx < toRun.length) {
        const item = toRun[nextIdx++];
        const buildInfo = join(buildInfoDir, `${item.pkg.slug}.tsbuildinfo`);
        const res = await runTsc(tscBin, item.pkg, buildInfo);
        if (res.ok) {
          try { writeFileSync(item.marker, `${Date.now()}\n`); } catch {}
        } else {
          failures.push(res);
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(concurrency, toRun.length) }, () => worker()));

    // A check that was killed says nothing about the types. Side by side, the large packages can need more memory than
    // the machine has, so each of those runs once more by itself.
    for (const lost of failures.filter((f) => f.killed)) {
      const item = toRun.find((x) => x.pkg === lost.pkg);
      const again = await runTsc(tscBin, item.pkg, join(buildInfoDir, `${item.pkg.slug}.tsbuildinfo`));
      failures.splice(failures.indexOf(lost), 1);
      if (again.ok) {
        try { writeFileSync(item.marker, `${Date.now()}\n`); } catch {}
      } else {
        failures.push(again);
      }
    }

    const elapsed = formatDuration(performance.now() - t0);
    if (failures.length > 0) {
      for (const f of failures) {
        const why = f.killed ? ": stopped before it finished, most likely out of memory" : "";
        console.error(`✗ typecheck failed: ${f.pkg.relDir} (${formatDuration(f.ms)})${why}`);
        if (f.output.trim()) console.error(f.output.trimEnd());
      }
      console.error(`✗ typecheck: ${failures.length} failed, ${toRun.length - failures.length} passed, ${cached.length} cached in ${elapsed}`);
      return { ok: false, total: targets.length, cached: cached.length, ran: toRun.length, failed: failures.length };
    }

    if (!quiet) {
      console.log(`✓ typecheck: ${toRun.length} checked, ${cached.length} cached (concurrency=${concurrency}) in ${elapsed}`);
    }
    return { ok: true, total: targets.length, cached: cached.length, ran: toRun.length, failed: 0 };
  } finally {
    slot.release();
  }
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  runTypecheck()
    .then((res) => { if (!res.ok) process.exit(1); })
    .catch((err) => {
      console.error(err instanceof Error ? err.message : String(err));
      process.exit(1);
    });
}
