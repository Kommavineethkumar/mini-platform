#!/usr/bin/env node
// Incremental, worktree-safe, O(1)-disk Rust test runner for Mini.
//
//   node tools/test-rust.mjs [--force] [--quiet] [--include-desktop] [-p <crate>...] [-- <cargo-args>]
//
// Combines four optimizations that plain `cargo test` lacks:
// 1. Cross-worktree content-hashed pass cache: unchanged crates skip in <1ms (0 CPU, 0 RAM, 0 disk).
// 2. Zero-copy CoW/hardlink hydration of `target/debug` from `<git-common-dir>/mini-build-cache/seeds/`
//    so new worktrees share compiled third-party dependencies at 0 extra physical bytes.
// 3. Cross-worktree CPU/RAM slot coordination (`CARGO_BUILD_JOBS`) so concurrent worktrees never OOM.
// 4. Automatic post-test `cargo-gc.mjs` pruning so repeated incremental builds stay O(1) disk space.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  computeWorkspaceCrateHashes,
  detectFastLinkerEnv,
  formatBytes,
  formatDuration,
  hydrateDebugTarget,
  publishDebugTarget,
  WORKSPACE_DEPS,
} from "./build.mjs";
import { pruneProfileTarget } from "./cargo-gc.mjs";
import { acquireWorktreeSlot, computeConcurrency, getSharedCacheRoot } from "./worktree-pool.mjs";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const CACHE_SCHEMA = "cargo-test-v2";

// Includes [dev-dependencies] (e.g. mini-host tests depend on mini-portal, mini-runtime, mini-assets)
// so incremental crate pass-caching is 100% sound.
export const WORKSPACE_TEST_DEPS = {
  ...WORKSPACE_DEPS,
  "mini-host": [
    ...new Set([...WORKSPACE_DEPS["mini-host"], "mini-portal", "mini-runtime", "mini-assets"]),
  ],
  "mini-desktop": [
    ...new Set([...WORKSPACE_DEPS["mini-desktop"], "mini-assets"]),
  ],
};

function computeTransitiveCrateHashes(crateHashes, depsMap = WORKSPACE_TEST_DEPS) {
  const out = {};
  const visiting = new Set();
  const resolveHash = (name) => {
    if (out[name]) return out[name];
    if (visiting.has(name)) return `cycle:${name}`;
    visiting.add(name);
    const h = createHash("sha256");
    h.update(`${CACHE_SCHEMA}\0${process.platform}\0${process.arch}\0${name}\0${crateHashes[name] ?? "missing"}\0`);
    for (const dep of (depsMap[name] ?? []).slice().sort()) {
      h.update(`dep\0${dep}\0${resolveHash(dep)}\0`);
    }
    visiting.delete(name);
    const digest = h.digest("hex").slice(0, 32);
    out[name] = digest;
    return digest;
  };
  for (const name of Object.keys(crateHashes).sort()) {
    resolveHash(name);
  }
  return out;
}

function runCargoTest(root, args, env) {
  return new Promise((resolvePromise) => {
    const t0 = performance.now();
    const child = spawn("cargo", args, {
      cwd: root,
      env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    const chunks = [];
    child.stdout?.on("data", (d) => chunks.push(d));
    child.stderr?.on("data", (d) => chunks.push(d));
    child.on("error", (err) => {
      resolvePromise({ ok: false, code: 1, ms: performance.now() - t0, output: String(err) });
    });
    child.on("close", (code) => {
      resolvePromise({
        ok: code === 0,
        code: code ?? 1,
        ms: performance.now() - t0,
        output: Buffer.concat(chunks).toString("utf8"),
      });
    });
  });
}

export async function runRustTests(argv = process.argv.slice(2), root = REPO_ROOT) {
  let force = process.env.MINI_NO_CACHE === "1";
  let quiet = false;
  let includeDesktop = false;
  let keepMiniDefaultFeatures = false;
  let noGc = false;
  const requestedCrates = [];
  const passthrough = [];

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--") {
      passthrough.push(...argv.slice(i + 1));
      break;
    }
    if (a === "--force" || a === "--no-cache") force = true;
    else if (a === "--quiet" || a === "-q") quiet = true;
    else if (a === "--include-desktop") includeDesktop = true;
    else if (a === "--with-default-features") keepMiniDefaultFeatures = true;
    else if (a === "--no-gc") noGc = true;
    else if ((a === "-p" || a === "--package") && argv[i + 1]) requestedCrates.push(argv[++i]);
    else passthrough.push(a);
  }

  // If caller passed a test filter or extra cargo args, bypass the crate-level pass cache.
  if (passthrough.length > 0) force = true;

  const t0 = performance.now();
  const cacheRoot = getSharedCacheRoot(root);
  const passCacheDir = join(cacheRoot, "test-rust-pass");
  const targetDir = process.env.CARGO_TARGET_DIR ? resolve(root, process.env.CARGO_TARGET_DIR) : join(root, "target");
  const debugDir = join(targetDir, "debug");
  const statPath = join(targetDir, ".mini-rust-test-stats.json");
  mkdirSync(passCacheDir, { recursive: true });

  let prevStats = null;
  try {
    prevStats = JSON.parse(readFileSync(statPath, "utf8"));
  } catch {}
  const nextStats = {};
  const ownHashes = computeWorkspaceCrateHashes(root, { prevStats, nextStats });
  const transitiveHashes = computeTransitiveCrateHashes(ownHashes);

  try {
    mkdirSync(dirname(statPath), { recursive: true });
    writeFileSync(statPath, JSON.stringify(nextStats));
  } catch {}

  const crates = requestedCrates.length
    ? requestedCrates.filter((c) => Object.hasOwn(transitiveHashes, c))
    : Object.keys(transitiveHashes).filter((c) => includeDesktop || c !== "mini-desktop");

  const featureMode = includeDesktop || keepMiniDefaultFeatures ? "full" : "headless";
  const cached = [];
  const toRun = [];
  for (const c of crates) {
    const keyTag = c === "mini" ? `${c}-${featureMode}` : c;
    const marker = join(passCacheDir, `${keyTag}-${transitiveHashes[c]}.ok`);
    if (!force && existsSync(marker)) {
      cached.push(c);
    } else {
      toRun.push({ name: c, keyTag, marker });
    }
  }

  if (toRun.length === 0) {
    if (!quiet) {
      console.log(`✓ rust-test: ${cached.length}/${crates.length} crates cached in ${formatDuration(performance.now() - t0)}`);
    }
    return { ok: true, total: crates.length, cached: cached.length, ran: 0, failed: 0 };
  }

  const slot = acquireWorktreeSlot(cacheRoot, "test-rust");
  try {
    // Hydrate target/debug from shared zero-copy worktree seed (~80ms, 0 extra bytes) if absent.
    try { hydrateDebugTarget(root, targetDir, { headless: !includeDesktop }); } catch {}

    const jobs = computeConcurrency({ activeSlots: slot.activeSlots, memPerWorkerMb: 1200, maxCap: 8 });
    const linker = detectFastLinkerEnv(root);
    const cargoEnv = {
      ...process.env,
      ...linker.env,
      CARGO_TARGET_DIR: targetDir,
      CARGO_BUILD_JOBS: process.env.CARGO_BUILD_JOBS || String(jobs),
      CARGO_PROFILE_DEV_DEBUG: process.env.CARGO_PROFILE_DEV_DEBUG ?? "0",
      MINI_PORTAL_TEST_FAST_KDF: "1",
    };

    // Never pass `--no-default-features` alongside other crates: Cargo applies it to every `-p` package in the invocation.
    const miniHeadless = !includeDesktop && !keepMiniDefaultFeatures;
    const normalCrates = miniHeadless ? toRun.filter((x) => x.name !== "mini") : toRun;
    const headlessMini = miniHeadless ? toRun.filter((x) => x.name === "mini") : [];

    const invocations = [];
    if (normalCrates.length) {
      const args = ["test", "--locked"];
      for (const item of normalCrates) args.push("-p", item.name);
      if (passthrough.length) args.push(...passthrough);
      invocations.push({ items: normalCrates, args });
    }
    if (headlessMini.length) {
      const args = ["test", "--locked", "-p", "mini", "--no-default-features"];
      if (passthrough.length) args.push(...passthrough);
      invocations.push({ items: headlessMini, args });
    }

    let failedResult = null;
    let failedItems = [];
    for (const inv of invocations) {
      const res = await runCargoTest(root, inv.args, cargoEnv);
      if (!res.ok) {
        failedResult = res;
        failedItems = inv.items;
        break;
      }
      if (passthrough.length === 0) {
        for (const item of inv.items) {
          try {
            writeFileSync(item.marker, `${Date.now()}\n`);
            const prefix = `${item.keyTag}-`;
            const old = readdirSync(passCacheDir)
              .filter((f) => f.startsWith(prefix) && f.endsWith(".ok") && join(passCacheDir, f) !== item.marker)
              .map((f) => {
                const p = join(passCacheDir, f);
                let mtimeMs = 0;
                try { mtimeMs = statSync(p).mtimeMs; } catch {}
                return { p, mtimeMs };
              })
              .sort((a, b) => b.mtimeMs - a.mtimeMs);
            for (const stale of old.slice(3)) {
              try { rmSync(stale.p, { force: true }); } catch {}
            }
          } catch {}
        }
      }
    }

    // Enforce O(1) disk bounds on target/debug after every test run.
    let gcNote = "";
    if (!noGc && existsSync(debugDir)) {
      const maxMb = Number(process.env.MINI_INCREMENTAL_MAX_MB);
      const maxIncrementalBytes = (Number.isFinite(maxMb) && maxMb >= 0 ? maxMb : 1024) * 1024 * 1024;
      const gc = pruneProfileTarget(debugDir, {
        cleanWorking: false,
        keepHashesPerCrate: 1,
        keepHashesPerArtifact: 1,
        maxIncrementalBytes,
        maxTestBinaries: 16,
      });
      if (gc.freedBytes > 0) gcNote = `, gc freed ${formatBytes(gc.freedBytes)}`;
    }

    const elapsed = formatDuration(performance.now() - t0);
    if (failedResult) {
      console.error(`✗ rust-test failed (${failedItems.map((x) => x.name).join(", ")}) in ${elapsed}`);
      const tail = failedResult.output.trim().split("\n").slice(-40).join("\n");
      if (tail) console.error(tail.replace(/^/gm, "    | "));
      return { ok: false, total: crates.length, cached: cached.length, ran: toRun.length, failed: failedItems.length };
    }

    // Publish compact zero-copy debug seed so other worktrees hydrate in ~80ms at 0 extra bytes.
    try { publishDebugTarget(root, targetDir, ownHashes, { headless: !includeDesktop }); } catch {}

    if (!quiet) {
      console.log(`✓ rust-test: ${toRun.length} crate(s) passed, ${cached.length} cached (jobs=${jobs}${gcNote}) in ${elapsed}`);
    }
    return { ok: true, total: crates.length, cached: cached.length, ran: toRun.length, failed: 0 };
  } finally {
    slot.release();
  }
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  runRustTests()
    .then((res) => { if (!res.ok) process.exit(1); })
    .catch((err) => {
      console.error(err instanceof Error ? err.message : String(err));
      process.exit(1);
    });
}
