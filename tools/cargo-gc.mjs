#!/usr/bin/env node
// Bounded O(1)-disk garbage collector for Cargo `target/` directories across 1,000+ incremental builds.
//
// Why this exists:
// Cargo never deletes old `<crate>-<old_hash>` directories in `incremental/`, `.fingerprint/`, `build/`,
// or orphaned `.rlib`/`.rmeta`/test executables in `deps/`. On large workspaces (`mini-host` 130k LOC,
// `mini-portal` 80k LOC), a single incremental session can be ~700-980 MB and a `.rlib` ~220-272 MB,
// causing `target/` to balloon to 15-100+ GB over repeated incremental builds.
//
// This module enforces strict O(1) steady-state disk bounds while keeping active incremental caches warm:
//   1. Prunes superseded sessions & duplicate `<crate>-<old_hash>` dirs in `incremental/`.
//   2. Enforces a hard disk ceiling (`maxIncrementalBytes`, default 1024 MiB / MINI_INCREMENTAL_MAX_MB).
//   3. Prunes orphaned old-hash `.rlib`, `.rmeta`, `.d`, `.so`/`.dylib`/`.dll`, and test binaries in `deps/`.
//   4. Prunes stale duplicate `<crate>-<old_hash>` dirs in `build/` and `.fingerprint/`.
import { existsSync, lstatSync, readdirSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ARTIFACT_RE = /^(lib)?([A-Za-z0-9_-]+)-([0-9a-f]{16})(\.[A-Za-z0-9._-]+)?$/;
const HASH_DIR_RE = /^(.+)-([0-9a-zA-Z]{10,16})$/;

// Leaf/thin crates whose incremental caches cost tens/hundreds of MB but save near-zero rebuild time.
const LOW_VALUE_INC_CRATES = new Set(["mini", "mini_assets", "build_script_build"]);

export function dirSizeBytes(dir) {
  let total = 0;
  if (!existsSync(dir)) return 0;
  const walk = (d) => {
    let entries;
    try {
      entries = readdirSync(d);
    } catch {
      return;
    }
    for (const name of entries) {
      const p = join(d, name);
      let st;
      try {
        st = lstatSync(p);
      } catch {
        continue;
      }
      if (st.isDirectory()) walk(p);
      else if (st.isFile()) total += st.size;
    }
  };
  walk(dir);
  return total;
}

function safeRm(targetPath) {
  try {
    rmSync(targetPath, { recursive: true, force: true });
    return true;
  } catch {
    return false;
  }
}

function newestMtimeMs(dir) {
  let max = 0;
  try {
    max = lstatSync(dir).mtimeMs;
    for (const name of readdirSync(dir)) {
      try {
        const t = lstatSync(join(dir, name)).mtimeMs;
        if (t > max) max = t;
      } catch {}
    }
  } catch {}
  return max;
}

/**
 * Prune `target/<profile>/incremental/`:
 * - Keeps only the newest finalized session (`s-*`) inside each crate-hash directory.
 * - Cleans orphaned `*-working` directories (immediately when `cleanWorking`, or older than `workingGraceMs`).
 * - Keeps at most `keepHashesPerCrate` newest `<crate>-<hash>` directories per crate name.
 * - Enforces a strict `maxIncrementalBytes` ceiling (evicting low-value/oldest caches first) so disk
 *   usage stays strictly O(1) across 1,000+ incremental builds.
 */
export function pruneIncremental(
  profileTargetDir,
  {
    cleanWorking = false,
    workingGraceMs = 10 * 60 * 1000,
    keepHashesPerCrate = 1,
    maxIncrementalBytes = null,
    dryRun = false,
  } = {},
) {
  const incDir = join(profileTargetDir, "incremental");
  if (!existsSync(incDir)) return { removedDirs: 0, freedBytes: 0, remainingBytes: 0 };

  const now = Date.now();
  let removedDirs = 0;
  let freedBytes = 0;
  const crateGroups = new Map();

  for (const crateDirName of readdirSync(incDir)) {
    const crateDir = join(incDir, crateDirName);
    let st;
    try {
      st = lstatSync(crateDir);
    } catch {
      continue;
    }
    if (!st.isDirectory()) continue;

    // 1. Prune old finalized sessions & stale working dirs inside this crate-hash directory.
    const sessions = [];
    let entries;
    try {
      entries = readdirSync(crateDir);
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (!entry.startsWith("s-") || entry.endsWith(".lock")) continue;
      const p = join(crateDir, entry);
      let est;
      try {
        est = lstatSync(p);
      } catch {
        continue;
      }
      if (!est.isDirectory()) continue;
      if (entry.endsWith("-working")) {
        if (cleanWorking || now - est.mtimeMs > workingGraceMs) {
          const sz = dirSizeBytes(p);
          if (!dryRun) safeRm(p);
          freedBytes += sz;
          removedDirs++;
        }
        continue;
      }
      sessions.push({ name: entry, path: p, mtimeMs: est.mtimeMs });
    }

    if (sessions.length > 1) {
      sessions.sort((a, b) => b.mtimeMs - a.mtimeMs);
      for (const old of sessions.slice(1)) {
        const sz = dirSizeBytes(old.path);
        if (!dryRun) {
          safeRm(old.path);
          const parts = old.name.split("-");
          if (parts.length >= 3) safeRm(join(crateDir, `${parts[0]}-${parts[1]}-${parts[2]}.lock`));
        }
        freedBytes += sz;
        removedDirs++;
      }
    }

    const m = HASH_DIR_RE.exec(crateDirName);
    const crateName = m ? m[1] : crateDirName;
    if (!crateGroups.has(crateName)) crateGroups.set(crateName, []);
    crateGroups.get(crateName).push({
      crateName,
      name: crateDirName,
      path: crateDir,
      mtimeMs: newestMtimeMs(crateDir),
    });
  }

  // 2. Keep at most `keepHashesPerCrate` newest hashes per crate name.
  const survivors = [];
  for (const dirs of crateGroups.values()) {
    dirs.sort((a, b) => b.mtimeMs - a.mtimeMs);
    const keep = Math.max(0, keepHashesPerCrate);
    for (const item of dirs.slice(0, keep)) survivors.push(item);
    for (const old of dirs.slice(keep)) {
      const sz = dirSizeBytes(old.path);
      if (!dryRun) safeRm(old.path);
      freedBytes += sz;
      removedDirs++;
    }
  }

  // 3. Enforce strict hard ceiling on total incremental disk usage (O(1) guarantee across 1,000 builds).
  let remainingBytes = 0;
  if (maxIncrementalBytes !== null && maxIncrementalBytes >= 0) {
    for (const s of survivors) {
      s.size = dirSizeBytes(s.path);
      remainingBytes += s.size;
    }
    if (remainingBytes > maxIncrementalBytes) {
      // Evict low-value leaf crates first, then oldest unused caches (keeping the hottest crate cache last).
      survivors.sort((a, b) => {
        const aLow = LOW_VALUE_INC_CRATES.has(a.crateName) ? 0 : 1;
        const bLow = LOW_VALUE_INC_CRATES.has(b.crateName) ? 0 : 1;
        if (aLow !== bLow) return aLow - bLow;
        return a.mtimeMs - b.mtimeMs;
      });
      for (const victim of survivors) {
        if (remainingBytes <= maxIncrementalBytes) break;
        if (!dryRun) safeRm(victim.path);
        freedBytes += victim.size;
        remainingBytes -= victim.size;
        removedDirs++;
      }
    }
  } else {
    remainingBytes = dirSizeBytes(incDir);
  }

  return { removedDirs, freedBytes, remainingBytes };
}

const WORKSPACE_STEMS = new Set([
  "mini",
  "mini-assets",
  "mini_assets",
  "mini-contract",
  "mini_contract",
  "mini-trust",
  "mini_trust",
  "mini-store",
  "mini_store",
  "mini-seal",
  "mini_seal",
  "mini-caps",
  "mini_caps",
  "mini-host",
  "mini_host",
  "mini-runtime",
  "mini_runtime",
  "mini-mcp",
  "mini_mcp",
  "mini-portal",
  "mini_portal",
  "mini-desktop",
  "mini_desktop",
]);

export function isWorkspaceStem(stem) {
  return WORKSPACE_STEMS.has(stem);
}

/**
 * Prune orphaned old-hash compiled artifacts in `target/<profile>/deps/`:
 * - By default (`workspaceOnly: true`), prunes duplicate hashes ONLY for workspace crates (e.g. 272 MB
 *   `libmini_portal-*.rlib`, 220 MB `libmini_host-*.rlib`, 37 MB `.rmeta`) and compiled test executables
 *   (106-239 MB each), never evicting multi-feature third-party crates (zero false-positive rebuilds).
 * - Optionally bounds total integration test executables in `deps/` to `maxTestBinaries` newest ones so running
 *   dozens of integration test targets over 1,000 builds never accumulates multi-GB stale binaries.
 */
export function pruneStaleDepsArtifacts(
  profileTargetDir,
  {
    keepHashesPerArtifact = 1,
    maxTestBinaries = null,
    activeGraceMs = 0,
    workspaceOnly = true,
    dryRun = false,
  } = {},
) {
  const depsDir = join(profileTargetDir, "deps");
  if (!existsSync(depsDir)) return { removedFiles: 0, freedBytes: 0 };

  const now = Date.now();
  const groups = new Map();
  const testExecutables = [];

  for (const name of readdirSync(depsDir)) {
    const m = ARTIFACT_RE.exec(name);
    if (!m) continue;
    const p = join(depsDir, name);
    let st;
    try {
      st = lstatSync(p);
    } catch {
      continue;
    }
    if (!st.isFile()) continue;

    const libPrefix = m[1] ?? "";
    const stem = m[2];
    const hash = m[3];
    const ext = m[4] ?? "";

    // Track compiled test executables (no lib prefix, no extension or .exe, executable bit on unix or .exe on win).
    const isExe =
      !libPrefix &&
      (ext === "" || ext === ".exe") &&
      (process.platform === "win32" ? ext === ".exe" : (st.mode & 0o111) !== 0);
    const item = { name, path: p, stem, hash, ext, size: st.size, mtimeMs: st.mtimeMs, mode: st.mode };
    if (isExe) testExecutables.push(item);

    // Skip third-party library artifacts when workspaceOnly is enabled so multi-feature deps stay warm.
    if (workspaceOnly && !isWorkspaceStem(stem) && !isExe) continue;

    const key = `${libPrefix}${stem}${ext}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(item);
  }

  let removedFiles = 0;
  let freedBytes = 0;
  const removedPaths = new Set();

  // 1. Prune duplicate older hashes of the exact same artifact (e.g. two 272 MB `libmini_portal-*.rlib`).
  const keep = Math.max(1, keepHashesPerArtifact);
  for (const list of groups.values()) {
    if (list.length <= keep) continue;
    list.sort((a, b) => b.mtimeMs - a.mtimeMs);
    for (const old of list.slice(keep)) {
      if (activeGraceMs > 0 && now - old.mtimeMs < activeGraceMs) continue;
      if (!dryRun) safeRm(old.path);
      removedPaths.add(old.path);
      freedBytes += old.size;
      removedFiles++;
    }
  }

  // 2. Optionally cap total stale integration test executables in `deps/`.
  if (maxTestBinaries !== null && maxTestBinaries >= 0) {
    const liveTests = testExecutables.filter((t) => !removedPaths.has(t.path));
    if (liveTests.length > maxTestBinaries) {
      liveTests.sort((a, b) => b.mtimeMs - a.mtimeMs);
      for (const old of liveTests.slice(maxTestBinaries)) {
        if (activeGraceMs > 0 && now - old.mtimeMs < activeGraceMs) continue;
        if (!dryRun) {
          safeRm(old.path);
          // Remove matching `.d` depfile if present.
          const dPath = join(depsDir, `${old.stem}-${old.hash}.d`);
          if (existsSync(dPath)) safeRm(dPath);
        }
        freedBytes += old.size;
        removedFiles++;
      }
    }
  }

  return { removedFiles, freedBytes };
}

/**
 * Prune stale duplicate `<crate>-<old_hash>` directories in `target/<profile>/build/` and `.fingerprint/`.
 * Preserves distinct build-script compile vs run directories and multi-feature third-party crates.
 */
export function pruneStaleMetaDirs(
  profileTargetDir,
  { keepHashesPerCrate = 2, workspaceOnly = true, dryRun = false } = {},
) {
  let removedDirs = 0;
  let freedBytes = 0;
  const keep = Math.max(1, keepHashesPerCrate);

  for (const sub of ["build", ".fingerprint"]) {
    const dir = join(profileTargetDir, sub);
    if (!existsSync(dir)) continue;
    const groups = new Map();
    for (const name of readdirSync(dir)) {
      const m = /^(.+)-([0-9a-f]{16})$/.exec(name);
      if (!m) continue;
      if (workspaceOnly && !isWorkspaceStem(m[1])) continue;
      const p = join(dir, name);
      let st;
      try {
        st = lstatSync(p);
      } catch {
        continue;
      }
      if (!st.isDirectory()) continue;

      // Classify `.fingerprint` entries by kind (build-script-build vs run-build-script vs lib/bin/test)
      // so pruning never deletes a crate's build-script fingerprint while keeping its lib fingerprint.
      let kind = "dir";
      if (sub === ".fingerprint") {
        try {
          const files = readdirSync(p);
          if (files.some((f) => f.startsWith("build-script-build-script-build"))) kind = "bs-compile";
          else if (files.some((f) => f.startsWith("run-build-script"))) kind = "bs-run";
          else if (files.some((f) => f.startsWith("test-"))) kind = "test";
          else if (files.some((f) => f.startsWith("bin-"))) kind = "bin";
          else kind = "lib";
        } catch {}
      } else {
        try {
          const files = readdirSync(p);
          kind = files.includes("out") ? "out" : "script";
        } catch {}
      }
      const key = `${m[1]}:${kind}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push({ path: p, mtimeMs: newestMtimeMs(p) });
    }

    for (const list of groups.values()) {
      if (list.length <= keep) continue;
      list.sort((a, b) => b.mtimeMs - a.mtimeMs);
      for (const old of list.slice(keep)) {
        const sz = dirSizeBytes(old.path);
        if (!dryRun) safeRm(old.path);
        freedBytes += sz;
        removedDirs++;
      }
    }
  }

  return { removedDirs, freedBytes };
}

/**
 * Full bounded GC across one Cargo profile directory (`target/debug`, `target/release`, etc.).
 */
export function pruneProfileTarget(
  profileTargetDir,
  {
    cleanWorking = false,
    keepHashesPerCrate = 1,
    keepHashesPerArtifact = 1,
    maxIncrementalBytes = null,
    maxTestBinaries = null,
    activeGraceMs = 0,
    dryRun = false,
  } = {},
) {
  if (!existsSync(profileTargetDir)) {
    return { freedBytes: 0, removedItems: 0, incremental: { removedDirs: 0, freedBytes: 0, remainingBytes: 0 }, deps: { removedFiles: 0, freedBytes: 0 }, meta: { removedDirs: 0, freedBytes: 0 } };
  }
  const incremental = pruneIncremental(profileTargetDir, {
    cleanWorking,
    keepHashesPerCrate,
    maxIncrementalBytes,
    dryRun,
  });
  const deps = pruneStaleDepsArtifacts(profileTargetDir, {
    keepHashesPerArtifact,
    maxTestBinaries,
    activeGraceMs,
    dryRun,
  });
  const meta = pruneStaleMetaDirs(profileTargetDir, {
    keepHashesPerCrate: Math.max(keepHashesPerCrate, 2),
    dryRun,
  });
  return {
    freedBytes: incremental.freedBytes + deps.freedBytes + meta.freedBytes,
    removedItems: incremental.removedDirs + deps.removedFiles + meta.removedDirs,
    incremental,
    deps,
    meta,
  };
}

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
}

function isMainModule(metaUrl) {
  if (!process.argv[1]) return false;
  return resolve(process.argv[1]) === resolve(fileURLToPath(metaUrl));
}

if (isMainModule(import.meta.url)) {
  const args = process.argv.slice(2);
  const dryRun = args.includes("--dry-run");
  const pruneTests = args.includes("--prune-tests");
  const maxIncArg = args.find((a) => a.startsWith("--max-inc-mb="));
  const keepArg = args.find((a) => a.startsWith("--keep-hashes="));
  const envMaxMb = Number(process.env.MINI_INCREMENTAL_MAX_MB);
  const maxIncMb = maxIncArg
    ? Number(maxIncArg.split("=")[1])
    : Number.isFinite(envMaxMb) && envMaxMb >= 0
      ? envMaxMb
      : 1024;
  const keepHashes = keepArg ? Number(keepArg.split("=")[1]) : 1;
  const targetDir = resolve(process.cwd(), process.env.CARGO_TARGET_DIR || "target");

  const t0 = performance.now();
  let totalFreed = 0;
  let totalItems = 0;
  for (const prof of ["debug", "release", "dev-fast"]) {
    const dir = join(targetDir, prof);
    if (!existsSync(dir)) continue;
    const res = pruneProfileTarget(dir, {
      cleanWorking: true,
      keepHashesPerCrate: keepHashes,
      keepHashesPerArtifact: keepHashes,
      maxIncrementalBytes: maxIncMb * 1024 * 1024,
      maxTestBinaries: pruneTests ? 2 : 6,
      dryRun,
    });
    totalFreed += res.freedBytes;
    totalItems += res.removedItems;
    if (res.removedItems > 0) {
      console.log(
        `  ${prof}: ${dryRun ? "would free" : "freed"} ${formatBytes(res.freedBytes)} (${res.incremental.removedDirs} inc, ${res.deps.removedFiles} deps, ${res.meta.removedDirs} meta)`,
      );
    }
  }
  const timings = join(targetDir, "cargo-timings");
  if (existsSync(timings)) {
    const sz = dirSizeBytes(timings);
    if (!dryRun) safeRm(timings);
    totalFreed += sz;
    totalItems++;
  }
  const elapsed = Math.round(performance.now() - t0);
  console.log(
    `cargo-gc: ${dryRun ? "would free" : "freed"} ${formatBytes(totalFreed)} (${totalItems} items) in ${elapsed}ms`,
  );
}
