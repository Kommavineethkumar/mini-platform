#!/usr/bin/env node
// Fast, worktree-safe, low-disk-space build orchestrator for Mini with uvx-style terminal output.
//
//   node tools/build.mjs [options]
//
// Options:
//   --debug, --dev     fast debug build (target/debug/mini, shares deps with cargo test / gate.sh)
//   --release          fast local release build (default: target/release/mini, LTO off, incremental on)
//   --dist, --lto      full shipping release build (target/release/mini, fat LTO, <=25 MiB budget)
//   --headless         build without desktop window (--no-default-features)
//   --js-only          only build JS/UI/apps and pack .minipkg
//   --rust-only        only build the Rust mini binary
//   --force            bypass JS incremental cache
//   --prune            reclaim build disk space (old incremental sessions, stale seeds, unused caches)
//   --verbose, -v      stream full underlying tool output
//   --quiet, -q        minimal output (errors and final path only)
//   -h, --help         show this help
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { availableParallelism } from "node:os";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { isLocalMini, localIdentity, matchesIdentity, signLocalMini } from "./local-sign.mjs";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SEED_SCHEMA_VERSION = 1;
const SPINNER = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];

// Workspace dependency graph (reverse edges used for zero-staleness fingerprint invalidation).
export const WORKSPACE_DEPS = {
  "mini-assets": [],
  "mini-contract": [],
  "mini-seal": [],
  "mini-trust": ["mini-contract"],
  "mini-store": ["mini-contract", "mini-seal"],
  "mini-caps": ["mini-contract", "mini-seal"],
  "mini-runtime": ["mini-contract"],
  "mini-mcp": ["mini-contract"],
  "mini-portal": ["mini-contract", "mini-caps"],
  "mini-host": ["mini-contract", "mini-store", "mini-caps", "mini-seal", "mini-trust"],
  "mini-desktop": ["mini-contract", "mini-host"],
  mini: ["mini-assets", "mini-contract", "mini-host", "mini-portal", "mini-mcp", "mini-runtime", "mini-desktop", "mini-caps", "mini-trust"],
};

function isMainModule(metaUrl) {
  if (!process.argv[1]) return false;
  const a = resolve(process.argv[1]);
  const b = resolve(fileURLToPath(metaUrl));
  return process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b;
}

const WORKSPACE_CRATE_PREFIXES = Object.keys(WORKSPACE_DEPS).flatMap((n) => [n, n.replaceAll("-", "_")]);

/** True when a Cargo target file/dir name belongs to a workspace crate (copied, never hardlinked, on ext4/NTFS). */
export function isWorkspaceArtifactName(name) {
  const stem = name.startsWith("lib") ? name.slice(3) : name;
  for (const prefix of WORKSPACE_CRATE_PREFIXES) {
    if (stem === prefix || stem.startsWith(`${prefix}-`) || stem.startsWith(`${prefix}.`)) return true;
  }
  return false;
}

const toPosix = (p) => p.split(sep).join("/");
const stripAnsi = (s) => s.replace(new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, "g"), "");

export function formatDuration(ms) {
  if (ms < 1000) return `${Math.round(ms)}ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(ms < 10_000 ? 2 : 1)}s`;
  const m = Math.floor(ms / 60_000);
  const s = ((ms % 60_000) / 1000).toFixed(1);
  return `${m}m ${s}s`;
}

export function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
}

function createReporter({ quiet = false, verbose = false } = {}) {
  const isTTY =
    Boolean(process.stdout.isTTY) &&
    !process.env.NO_COLOR &&
    !process.env.CI &&
    process.env.TERM !== "dumb" &&
    !quiet &&
    !verbose;
  const c = isTTY
    ? {
        dim: (s) => `\x1b[2m${s}\x1b[0m`,
        bold: (s) => `\x1b[1m${s}\x1b[0m`,
        cyan: (s) => `\x1b[36m${s}\x1b[0m`,
        green: (s) => `\x1b[32m${s}\x1b[0m`,
        yellow: (s) => `\x1b[33m${s}\x1b[0m`,
        red: (s) => `\x1b[31m${s}\x1b[0m`,
      }
    : {
        dim: (s) => s,
        bold: (s) => s,
        cyan: (s) => s,
        green: (s) => s,
        yellow: (s) => s,
        red: (s) => s,
      };

  let timer = null;
  let frame = 0;
  let statusText = "";
  let lineOpen = false;

  const render = () => {
    if (!isTTY || !statusText) return;
    const spin = c.cyan(SPINNER[frame++ % SPINNER.length]);
    process.stdout.write(`\r\x1b[2K${spin} ${statusText}`);
    lineOpen = true;
  };

  const clearLine = () => {
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
    if (lineOpen) {
      process.stdout.write("\r\x1b[2K");
      lineOpen = false;
    }
    statusText = "";
  };

  return {
    c,
    spin(text) {
      if (!isTTY) return;
      statusText = text;
      render();
      if (!timer) timer = setInterval(render, 80);
    },
    step(label, detail, elapsedMs) {
      clearLine();
      if (quiet) return;
      const padLabel = label.padEnd(8);
      const time = elapsedMs !== undefined ? c.dim(formatDuration(elapsedMs).padStart(7)) : "";
      const left = `  ${c.dim(padLabel)}  ${detail}`;
      if (elapsedMs !== undefined) {
        const plainLen = 2 + padLabel.length + 2 + stripAnsi(detail).length;
        const gap = Math.max(2, 64 - plainLen);
        process.stdout.write(`${left}${" ".repeat(gap)}${time}\n`);
      } else {
        process.stdout.write(`${left}\n`);
      }
    },
    ok(text) {
      clearLine();
      if (quiet) return;
      process.stdout.write(`${c.green("✓")} ${c.bold(text)}\n`);
    },
    warn(text) {
      clearLine();
      if (quiet) return;
      process.stderr.write(`${c.yellow("!")} ${text}\n`);
    },
    fail(text, details) {
      clearLine();
      process.stderr.write(`${c.red("✗")} ${c.bold(text)}\n`);
      if (details) process.stderr.write(`${details.trimEnd()}\n`);
    },
    stop: clearLine,
  };
}

/** Check whether node_modules matches pnpm-lock.yaml without spawning pnpm (~2ms). */
export function isPnpmUpToDate(root) {
  const lock = join(root, "pnpm-lock.yaml");
  const installedLock = join(root, "node_modules", ".pnpm", "lock.yaml");
  const modulesYaml = join(root, "node_modules", ".modules.yaml");
  const sdkNodeModules = join(root, "sdk", "js", "node_modules");
  if (!existsSync(lock) || !existsSync(installedLock) || !existsSync(modulesYaml) || !existsSync(sdkNodeModules)) return false;
  try {
    const a = readFileSync(lock);
    const b = readFileSync(installedLock);
    return a.length === b.length && a.equals(b);
  } catch {
    return false;
  }
}

function runCommandCapture(cmd, args, { cwd, env, verbose = false } = {}) {
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(cmd, args, {
      cwd,
      env,
      shell: process.platform === "win32",
      stdio: verbose ? "inherit" : ["ignore", "pipe", "pipe"],
    });
    const chunks = [];
    if (!verbose) {
      child.stdout?.on("data", (d) => chunks.push(d));
      child.stderr?.on("data", (d) => chunks.push(d));
    }
    child.on("error", rejectPromise);
    child.on("close", (code) => {
      const output = Buffer.concat(chunks).toString("utf8");
      if (code === 0) resolvePromise(output);
      else rejectPromise(Object.assign(new Error(`${cmd} ${args.join(" ")} exited with code ${code}`), { output, code }));
    });
  });
}

function ensurePathTools() {
  const extra = [];
  const home = process.env.HOME ?? process.env.USERPROFILE ?? "";
  if (home) {
    extra.push(join(home, ".cargo", "bin"), join(home, ".local", "bin"));
  }
  if (process.platform === "darwin") {
    extra.push("/opt/homebrew/bin", "/opt/homebrew/opt/rustup/bin", "/usr/local/bin");
  } else if (process.platform === "win32") {
    const localAppData = process.env.LOCALAPPDATA ?? (home ? join(home, "AppData", "Local") : "");
    const appData = process.env.APPDATA ?? (home ? join(home, "AppData", "Roaming") : "");
    if (localAppData) extra.push(join(localAppData, "pnpm"));
    if (appData) extra.push(join(appData, "npm"));
  }
  const sepChar = process.platform === "win32" ? ";" : ":";
  const cur = (process.env.PATH ?? "").split(sepChar);
  const additions = extra.filter((d) => existsSync(d) && !cur.includes(d));
  if (additions.length) {
    process.env.PATH = [...additions, ...cur].join(sepChar);
  }
}

/**
 * Read rustc sysroot + version info at most once per toolchain/PATH combination and cache in `<cacheRoot>/rustc-info.json`.
 * Eliminates 3 redundant `rustc` spawns per build (~600ms saved on Windows, ~80ms on macOS/Linux).
 */
function getRustcInfo(root, cacheRoot) {
  let toolchainContent = "";
  for (const name of ["rust-toolchain.toml", "rust-toolchain"]) {
    const p = join(root, name);
    if (existsSync(p)) {
      try { toolchainContent = readFileSync(p, "utf8"); } catch {}
      break;
    }
  }
  const cacheKey = createHash("sha256")
    .update(`${toolchainContent}\0${process.env.RUSTUP_TOOLCHAIN ?? ""}\0${process.env.PATH ?? ""}`)
    .digest("hex");
  const cacheFile = cacheRoot ? join(cacheRoot, "rustc-info.json") : null;
  if (cacheFile && existsSync(cacheFile)) {
    try {
      const parsed = JSON.parse(readFileSync(cacheFile, "utf8"));
      if (parsed?.cacheKey === cacheKey && parsed.sysroot && parsed.rustcVer && existsSync(parsed.sysroot)) {
        return parsed;
      }
    } catch {}
  }

  let sysroot = "";
  let rustcVer = "unknown";
  let hostTriple = "";
  try {
    sysroot = execFileSync("rustc", ["--print", "sysroot"], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    rustcVer = execFileSync("rustc", ["-vV"], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    hostTriple = /^host:\s+(\S+)/m.exec(rustcVer)?.[1] ?? "";
  } catch {
    return { cacheKey, sysroot: "", rustcVer: "unknown", hostTriple: "" };
  }
  const info = { cacheKey, sysroot, rustcVer, hostTriple };
  if (cacheFile && sysroot && hostTriple) {
    try {
      mkdirSync(cacheRoot, { recursive: true });
      writeFileSync(cacheFile, JSON.stringify(info));
    } catch {}
  }
  return info;
}

/**
 * Auto-detect Rust's bundled fast `lld` linker on Linux (`gcc-ld/ld.lld`) and Windows (`rust-lld.exe`).
 * Zero external installation required (ships inside Rust 1.99.1 sysroot); 3-8x faster than GNU ld / MSVC link.exe.
 */
export function detectFastLinkerEnv(root, rustcInfo = null) {
  if (process.env.MINI_NO_LLD === "1") return { label: "default", env: {} };
  if (process.platform === "darwin") return { label: "ld-prime", env: {} };
  // Respect any caller-provided linker/rustflags overrides.
  if (process.env.RUSTFLAGS || process.env.CARGO_ENCODED_RUSTFLAGS) return { label: "custom", env: {} };

  const { sysroot, hostTriple, rustcVer } = rustcInfo ?? getRustcInfo(root, null);
  if (!sysroot || !hostTriple) return { label: "default", env: {} };

  const targetBinDir = join(sysroot, "lib", "rustlib", hostTriple, "bin");
  if (process.platform === "linux") {
    // Rust 1.90+ uses bundled rust-lld by default on x86_64-unknown-linux-gnu.
    // Leaving CARGO_ENCODED_RUSTFLAGS unset avoids a separate Cargo fingerprint hash so
    // `tools/build.mjs --debug` and plain `cargo test` share 100% of compiled artifacts.
    const verMatch = /^rustc\s+(\d+)\.(\d+)/m.exec(rustcVer ?? "");
    const major = verMatch ? Number(verMatch[1]) : 0;
    const minor = verMatch ? Number(verMatch[2]) : 0;
    if (hostTriple === "x86_64-unknown-linux-gnu" && (major > 1 || (major === 1 && minor >= 90))) {
      return { label: "rust-lld-default", env: {} };
    }
    const gccLdDir = join(targetBinDir, "gcc-ld");
    if (existsSync(join(gccLdDir, "ld.lld"))) {
      return {
        label: "rust-lld",
        env: { CARGO_ENCODED_RUSTFLAGS: `-Clink-arg=-B${gccLdDir}\x1f-Clink-arg=-fuse-ld=lld` },
      };
    }
  } else if (process.platform === "win32" && hostTriple.includes("msvc")) {
    const rustLld = join(targetBinDir, "rust-lld.exe");
    const tripleEnv = `CARGO_TARGET_${hostTriple.toUpperCase().replaceAll("-", "_")}_LINKER`;
    if (existsSync(rustLld) && !process.env[tripleEnv]) {
      return {
        label: "rust-lld",
        env: { [tripleEnv]: rustLld },
      };
    }
  }
  return { label: "default", env: {} };
}

/** Resolve git common dir directly from `.git` without spawning `git` (~0.1ms vs ~100ms on Windows). */
function getGitCommonDir(root) {
  const dotGit = join(root, ".git");
  try {
    const st = lstatSync(dotGit);
    if (st.isDirectory()) return dotGit;
    if (st.isFile()) {
      const m = /^gitdir:\s*(.+)$/m.exec(readFileSync(dotGit, "utf8"));
      if (m) {
        const gitDir = resolve(root, m[1].trim());
        const commonFile = join(gitDir, "commondir");
        if (existsSync(commonFile)) {
          return resolve(gitDir, readFileSync(commonFile, "utf8").trim());
        }
        return gitDir;
      }
    }
  } catch {}
  try {
    const raw = execFileSync("git", ["rev-parse", "--git-common-dir"], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    return raw ? resolve(root, raw) : null;
  } catch {
    return null;
  }
}

function getCacheRoot(root) {
  if (process.env.MINI_BUILD_CACHE_DIR) return resolve(process.env.MINI_BUILD_CACHE_DIR);
  const gitCommon = getGitCommonDir(root);
  if (gitCommon) return join(gitCommon, "mini-build-cache");
  return join(root, ".mini-build-cache");
}

function hashFileFast(absPath, key, prevStats, nextStats) {
  let st;
  try {
    st = lstatSync(absPath);
  } catch {
    return "missing";
  }
  if (!st.isFile()) return "missing";
  const mtimeMs = Math.trunc(st.mtimeMs);
  const size = st.size;
  const ino = st.ino ?? 0;
  const cached = prevStats?.[key];
  if (cached && cached[0] === mtimeMs && cached[1] === size && cached[2] === ino) {
    if (nextStats) nextStats[key] = cached;
    return cached[3];
  }
  const sha = createHash("sha256").update(readFileSync(absPath)).digest("hex");
  if (nextStats) nextStats[key] = [mtimeMs, size, ino, sha];
  return sha;
}

function hashDirectory(dir, skipNames = new Set(), prevStats = null, nextStats = null) {
  if (!existsSync(dir)) return "missing";
  const h = createHash("sha256");
  const walk = (d) => {
    for (const name of readdirSync(d).sort()) {
      if (name === ".DS_Store" || skipNames.has(name)) continue;
      const p = join(d, name);
      const st = lstatSync(p);
      const rel = toPosix(relative(dir, p));
      if (st.isDirectory()) {
        h.update(`D\0${rel}\0`);
        walk(p);
      } else if (st.isFile()) {
        const sha = hashFileFast(p, p, prevStats, nextStats);
        h.update(`F\0${rel}\0${st.size}\0${sha}\0`);
      }
    }
  };
  walk(dir);
  return h.digest("hex");
}

function hashSingleFile(path, prevStats = null, nextStats = null) {
  return hashFileFast(path, path, prevStats, nextStats);
}

/**
 * Deterministic content hashes for every workspace crate + embedded inputs.
 * Stat-accelerated via `(mtimeMs, size, ino)` so unchanged checks take ~8ms while still catching
 * forward edits, backdated mtimes, git checkouts, and atomic renames.
 */
export function computeWorkspaceCrateHashes(root, { prevStats = null, nextStats = null } = {}) {
  const skip = new Set(["target", "node_modules", ".git"]);
  const hashes = {};
  const rootCargoHash = hashSingleFile(join(root, "Cargo.toml"), prevStats, nextStats);
  const lockHash = hashSingleFile(join(root, "Cargo.lock"), prevStats, nextStats);

  const cratesDir = join(root, "crates");
  if (existsSync(cratesDir)) {
    for (const name of readdirSync(cratesDir).sort()) {
      const dir = join(cratesDir, name);
      if (!lstatSync(dir).isDirectory() || !existsSync(join(dir, "Cargo.toml"))) continue;
      const h = createHash("sha256");
      h.update(`root\0${rootCargoHash}\0lock\0${lockHash}\0`);
      h.update(hashDirectory(dir, skip, prevStats, nextStats));
      if (name === "mini-assets") {
        const shellDist = process.env.MINI_SHELL_DIST ? resolve(process.env.MINI_SHELL_DIST) : join(root, "ui/shell/dist");
        const localPkgs = process.env.MINI_LOCAL_PACKAGES ? resolve(process.env.MINI_LOCAL_PACKAGES) : join(root, "packages", ".local");
        h.update(`shell\0${shellDist}\0${hashDirectory(shellDist, skip, prevStats, nextStats)}\0`);
        h.update(`pkgs\0${localPkgs}\0${hashDirectory(localPkgs, skip, prevStats, nextStats)}\0`);
        h.update(`lic\0${hashSingleFile(join(root, "third-party-licenses.json"), prevStats, nextStats)}\0`);
      } else if (name === "mini") {
        h.update(`tpl\0${hashDirectory(join(root, "tools/templates"), skip, prevStats, nextStats)}\0`);
        h.update(`ico\0${hashSingleFile(join(root, "assets/brand/mini.ico"), prevStats, nextStats)}\0`);
      }
      hashes[name] = h.digest("hex");
    }
  }
  return hashes;
}

/** Expand a set of dirty workspace crates to include all transitive workspace reverse-dependents. */
export function expandReverseDependents(changedCrates, depsMap = WORKSPACE_DEPS) {
  const rev = new Map();
  for (const [crate, deps] of Object.entries(depsMap)) {
    for (const d of deps) {
      if (!rev.has(d)) rev.set(d, []);
      rev.get(d).push(crate);
    }
  }
  const dirty = new Set(changedCrates);
  const queue = [...changedCrates];
  while (queue.length) {
    const cur = queue.shift();
    for (const dep of rev.get(cur) ?? []) {
      if (!dirty.has(dep)) {
        dirty.add(dep);
        queue.push(dep);
      }
    }
  }
  return dirty;
}

function jsDistDirs(root) {
  const dirs = ["ui/shell", "sdk/js"];
  const apps = join(root, "apps");
  if (existsSync(apps)) {
    for (const app of readdirSync(apps, { withFileTypes: true })) {
      if (app.isDirectory()) dirs.push(join("apps", app.name));
    }
  }
  return dirs.filter((dir) => existsSync(join(root, dir, "package.json"))).map((dir) => join(dir, "dist"));
}

// Only restore missing generated dist directories. Never let a seed nominate a destination
// or replace packages/ (which also holds tracked files and local work).
export function hydrateJsSeed(root, cacheRoot) {
  const jsSeed = join(cacheRoot, "js-seed");
  const dstCache = join(root, "node_modules", ".cache", "mini-build.json");
  if (existsSync(dstCache) || !existsSync(join(jsSeed, "manifest.json"))) return false;
  try {
    const parsed = JSON.parse(readFileSync(join(jsSeed, "mini-build.json"), "utf8"));
    for (const rel of jsDistDirs(root)) {
      const src = join(jsSeed, "tree", rel);
      if (existsSync(src)) cloneZeroCopy(src, join(root, rel), { mutable: true });
    }
    // Rehash this checkout and regenerate packages from verified outputs.
    parsed.fileStats = {};
    mkdirSync(dirname(dstCache), { recursive: true });
    writeFileSync(dstCache, JSON.stringify(parsed), { flag: "wx" });
    return true;
  } catch {
    return false;
  }
}

/** Publish JS build outputs into `<cacheRoot>/js-seed` via CoW/hardlinks (0 extra physical bytes). */
function publishJsSeed(root, cacheRoot) {
  const jsSeed = join(cacheRoot, "js-seed");
  const lockDir = join(cacheRoot, ".lock-js-seed");
  mkdirSync(cacheRoot, { recursive: true });
  try { mkdirSync(lockDir); } catch { return false; }
  try {
    const tmp = join(cacheRoot, `.tmp-js-seed-${process.pid}`);
    rmSync(tmp, { recursive: true, force: true });
    mkdirSync(join(tmp, "tree"), { recursive: true });
    for (const rel of jsDistDirs(root)) {
      const src = join(root, rel);
      if (existsSync(src)) cloneZeroCopy(src, join(tmp, "tree", rel), { mutable: true });
    }
    const cacheSrc = join(root, "node_modules", ".cache", "mini-build.json");
    if (existsSync(cacheSrc)) copyFileSync(cacheSrc, join(tmp, "mini-build.json"));
    writeFileSync(join(tmp, "manifest.json"), JSON.stringify({ version: SEED_SCHEMA_VERSION, updatedAt: Date.now() }));
    rmSync(jsSeed, { recursive: true, force: true });
    renameSync(tmp, jsSeed);
    return true;
  } catch {
    return false;
  } finally {
    rmSync(lockDir, { recursive: true, force: true });
  }
}

/**
 * Remove Cargo .fingerprint entries for dirty workspace crates so Cargo cannot skip a stale artifact.
 * Preserves compiled `build-script-build` fingerprints (only removing `run-build-script` + `lib-*`/`bin-*`)
 * so Cargo re-runs build scripts in ~25ms instead of recompiling & relinking build.rs (~1s) on every edit.
 */
export function invalidateCrateFingerprints(profileTargetDir, dirtyCrates, { includeBuildScriptCompile = false } = {}) {
  const fpDir = join(profileTargetDir, ".fingerprint");
  if (!existsSync(fpDir) || dirtyCrates.size === 0) return 0;
  const exactNames = new Set();
  for (const name of dirtyCrates) {
    exactNames.add(name);
    exactNames.add(name.replaceAll("-", "_"));
  }
  let removed = 0;
  for (const entry of readdirSync(fpDir)) {
    const m = /^(.+)-([0-9a-f]{16})$/.exec(entry);
    if (!m || !exactNames.has(m[1])) continue;
    const sub = join(fpDir, entry);
    if (!includeBuildScriptCompile && existsSync(join(sub, "build-script-build-script-build"))) {
      continue;
    }
    // Cargo may be compiling this crate in another launch. Invalidate only its freshness
    // markers: deleting the directory breaks Cargo's later dep-info write.
    for (const file of readdirSync(sub)) {
      if (/^(?:lib-|bin-|run-build-script-|build-script-)/.test(file) && !file.endsWith(".json")) {
        rmSync(join(sub, file), { force: true });
        removed++;
      }
    }
  }
  return removed;
}

/**
 * Keep only the newest finalized incremental session directory per crate under `target/<profile>/incremental/`.
 * Also cleans orphaned `*-working` directories left behind by previous interrupted/failed builds when `cleanWorking` is true.
 * Cuts incremental disk usage roughly in half immediately after each build without losing incremental speed.
 */
export function pruneOldIncrementalSessions(profileTargetDir, { cleanWorking = false, pruneDuplicateCrateHashes = false } = {}) {
  const incDir = join(profileTargetDir, "incremental");
  if (!existsSync(incDir)) return { removedDirs: 0, freedBytes: 0 };
  let removedDirs = 0;
  let freedBytes = 0;
  const crateHashGroups = new Map();
  for (const crateDirName of readdirSync(incDir)) {
    const crateDir = join(incDir, crateDirName);
    let st;
    try { st = lstatSync(crateDir); } catch { continue; }
    if (!st.isDirectory()) continue;
    const dashIdx = crateDirName.lastIndexOf("-");
    if (pruneDuplicateCrateHashes && dashIdx > 0) {
      const crateName = crateDirName.slice(0, dashIdx);
      if (!crateHashGroups.has(crateName)) crateHashGroups.set(crateName, []);
      crateHashGroups.get(crateName).push({ path: crateDir, mtimeMs: st.mtimeMs });
    }
    const sessions = [];
    for (const entry of readdirSync(crateDir)) {
      if (!entry.startsWith("s-") || entry.endsWith(".lock")) continue;
      const p = join(crateDir, entry);
      if (entry.endsWith("-working")) {
        if (cleanWorking) {
          freedBytes += dirSizeBytes(p);
          rmSync(p, { recursive: true, force: true });
          removedDirs++;
        }
        continue;
      }
      try {
        const est = lstatSync(p);
        if (est.isDirectory()) sessions.push({ name: entry, path: p, mtimeMs: est.mtimeMs });
      } catch {}
    }
    if (sessions.length <= 1) continue;
    sessions.sort((a, b) => b.mtimeMs - a.mtimeMs);
    for (const old of sessions.slice(1)) {
      freedBytes += dirSizeBytes(old.path);
      rmSync(old.path, { recursive: true, force: true });
      // Also remove its matching lock file (s-<id>-<hash>.lock).
      const parts = old.name.split("-");
      if (parts.length >= 3) {
        const lockFile = join(crateDir, `${parts[0]}-${parts[1]}-${parts[2]}.lock`);
        rmSync(lockFile, { force: true });
      }
      removedDirs++;
    }
  }
  if (pruneDuplicateCrateHashes) {
    for (const dirs of crateHashGroups.values()) {
      if (dirs.length <= 1) continue;
      dirs.sort((a, b) => b.mtimeMs - a.mtimeMs);
      for (const old of dirs.slice(1)) {
        freedBytes += dirSizeBytes(old.path);
        rmSync(old.path, { recursive: true, force: true });
        removedDirs++;
      }
    }
  }
  return { removedDirs, freedBytes };
}

function dirSizeBytes(dir) {
  let total = 0;
  if (!existsSync(dir)) return 0;
  const walk = (d) => {
    for (const name of readdirSync(d)) {
      const p = join(d, name);
      let st;
      try { st = lstatSync(p); } catch { continue; }
      if (st.isDirectory()) walk(p);
      else if (st.isFile()) total += st.size;
    }
  };
  try { walk(dir); } catch {}
  return total;
}

/**
 * Recursively clone a directory or single file using zero-extra-byte hardlinks (Linux ext4 & Windows NTFS).
 * When `copyWorkspace` is true, workspace-crate artifacts (`mini*`) are copied instead of hardlinked so
 * in-place compiler/linker writes in one worktree can never mutate a shared seed inode.
 */
function hardlinkTree(src, dst, { copyWorkspace = false } = {}) {
  let st;
  try {
    st = lstatSync(src);
  } catch {
    return false;
  }
  if (st.isFile()) {
    mkdirSync(dirname(dst), { recursive: true });
    rmSync(dst, { force: true });
    try {
      linkSync(src, dst);
      return true;
    } catch {
      return false;
    }
  }
  if (!st.isDirectory()) return false;
  mkdirSync(dst, { recursive: true });
  for (const name of readdirSync(src)) {
    const s = join(src, name);
    const d = join(dst, name);
    const est = lstatSync(s);
    const mustCopy = copyWorkspace && isWorkspaceArtifactName(name);
    if (est.isDirectory()) {
      const ok = mustCopy ? copyTree(s, d) : hardlinkTree(s, d, { copyWorkspace });
      if (!ok) return false;
    } else if (est.isFile()) {
      try {
        if (mustCopy) copyFileSync(s, d);
        else linkSync(s, d);
      } catch {
        return false;
      }
    }
  }
  return true;
}

/** Recursively copy a small directory (e.g. `.fingerprint/`, ~2 MB) so mtime alignment never mutates shared seed inodes. */
function copyTree(src, dst) {
  let st;
  try {
    st = lstatSync(src);
  } catch {
    return false;
  }
  if (st.isFile()) {
    mkdirSync(dirname(dst), { recursive: true });
    copyFileSync(src, dst);
    return true;
  }
  if (!st.isDirectory()) return false;
  mkdirSync(dst, { recursive: true });
  for (const name of readdirSync(src)) {
    const s = join(src, name);
    const d = join(dst, name);
    const est = lstatSync(s);
    if (est.isDirectory()) copyTree(s, d);
    else if (est.isFile()) copyFileSync(s, d);
  }
  return true;
}

/**
 * Zero-extra-byte clone of a directory or file:
 * - macOS (APFS): `cp -cR` (CoW clonefile)
 * - Linux (btrfs/xfs): `cp --reflink=always -a` (CoW reflink), falling back to ext4 hardlinks (`hardlinkTree`)
 * - Windows (NTFS): NTFS hardlinks (`hardlinkTree`)
 * Pass `{ mutable: true }` for small directories/files modified in place (`.fingerprint/`, `mini.exe`, `js-seed`).
 * Pass `{ copyWorkspace: true }` for Cargo `deps/`/`build/` so third-party crates hardlink at 0 B while workspace crates copy safely.
 */
export function cloneZeroCopy(src, dst, { mutable = false, copyWorkspace = false } = {}) {
  mkdirSync(dirname(dst), { recursive: true });
  if (lstatSync(dst, { throwIfNoEntry: false })) return false;
  if (process.platform === "darwin") {
    const res = spawnSync("cp", ["-cR", src, dst], { stdio: "ignore" });
    return res.status === 0;
  }
  if (process.platform === "linux") {
    const res = spawnSync("cp", ["--reflink=always", "-a", src, dst], { stdio: "ignore" });
    if (res.status === 0) return true;
    return mutable ? copyTree(src, dst) : hardlinkTree(src, dst, { copyWorkspace });
  }
  if (process.platform === "win32") {
    return mutable ? copyTree(src, dst) : hardlinkTree(src, dst, { copyWorkspace });
  }
  return false;
}

function cloneStrategyLabel() {
  if (process.platform === "darwin") return "CoW";
  if (process.platform === "win32") return "NTFS hardlink";
  return "reflink/hardlink";
}

function computeSeedKey(root, { profileKey, headless, linkerLabel = "default", rustcVer = "unknown" }) {
  const lockHash = hashSingleFile(join(root, "Cargo.lock"));
  const cargoTomlHash = hashSingleFile(join(root, "Cargo.toml"));
  const raw = `${SEED_SCHEMA_VERSION}\0${rustcVer}\0${lockHash}\0${cargoTomlHash}\0${profileKey}\0${headless ? "headless" : "desktop"}\0${linkerLabel}`;
  return `${profileKey}-${headless ? "hl" : "dt"}-${createHash("sha256").update(raw).digest("hex").slice(0, 14)}`;
}

/** Hydrate `<worktree>/target/<profileDir>` from the shared zero-copy seed if this worktree has no deps yet. */
function hydrateFromSeed(profileTargetDir, seedDir) {
  if (lstatSync(profileTargetDir, { throwIfNoEntry: false })) return false;
  const seedManifestPath = join(seedDir, "seed-manifest.json");
  const seedDeps = join(seedDir, "deps");
  if (!existsSync(seedManifestPath) || !existsSync(seedDeps)) return false;

  const tmp = `${profileTargetDir}.hydrate.${process.pid}`;
  rmSync(tmp, { recursive: true, force: true });
  mkdirSync(tmp, { recursive: true });
  for (const [sub, cloneOpts] of [
    ["deps", { copyWorkspace: true }],
    ["build", { copyWorkspace: true }],
    [".fingerprint", { mutable: true }],
  ]) {
    const s = join(seedDir, sub);
    if (existsSync(s) && !cloneZeroCopy(s, join(tmp, sub), cloneOpts)) {
      rmSync(tmp, { recursive: true, force: true });
      return false;
    }
  }
  // Rebuild workspace crates against this checkout. External include_str! inputs are
  // outside the crate hashes, so never advance Cargo timestamps or restore a final executable.
  renameSync(tmp, profileTargetDir);
  return true;
}

/** Hydrate `<targetDir>/debug` from the shared cross-worktree zero-copy seed (~80ms, 0 extra bytes). */
export function hydrateDebugTarget(root, targetDir, { headless = true } = {}) {
  const cacheRoot = getCacheRoot(root);
  const rustcInfo = getRustcInfo(root, cacheRoot);
  const linker = detectFastLinkerEnv(root, rustcInfo);
  const seedKey = computeSeedKey(root, { profileKey: "debug", headless, linkerLabel: linker.label, rustcVer: rustcInfo.rustcVer });
  const seedDir = join(cacheRoot, "seeds", seedKey);
  return hydrateFromSeed(join(targetDir, "debug"), seedDir);
}

/** Publish `<targetDir>/debug` as a shared zero-copy seed for other worktrees if missing or stale. */
export function publishDebugTarget(root, targetDir, crateHashes, { headless = true } = {}) {
  const cacheRoot = getCacheRoot(root);
  const rustcInfo = getRustcInfo(root, cacheRoot);
  const linker = detectFastLinkerEnv(root, rustcInfo);
  const seedKey = computeSeedKey(root, { profileKey: "debug", headless, linkerLabel: linker.label, rustcVer: rustcInfo.rustcVer });
  return publishSeed(cacheRoot, seedKey, "debug", headless, join(targetDir, "debug"), crateHashes, { force: false });
}

/** Publish a compact, incremental-free zero-copy seed so new worktrees hydrate in ~80ms at 0 extra physical bytes. */
function publishSeed(cacheRoot, seedKey, profileKey, headless, profileTargetDir, crateHashes, { force = false } = {}) {
  const seedsRoot = join(cacheRoot, "seeds");
  const seedDir = join(seedsRoot, seedKey);
  const lockDir = join(seedsRoot, `.lock-${seedKey}`);
  mkdirSync(seedsRoot, { recursive: true });

  // Refresh at most once every 5 minutes (or immediately if no seed exists yet for this seedKey).
  const existingManifest = join(seedDir, "seed-manifest.json");
  if (!force && existsSync(existingManifest)) {
    try {
      const prev = JSON.parse(readFileSync(existingManifest, "utf8"));
      const sameCrates = JSON.stringify(prev.crates ?? {}) === JSON.stringify(crateHashes);
      const ageMs = Date.now() - statSync(existingManifest).mtimeMs;
      if (sameCrates || ageMs < 5 * 60 * 1000) return false;
    } catch {}
  }

  // Non-blocking atomic lock: if another parallel agent is publishing right now, skip immediately.
  try {
    mkdirSync(lockDir);
  } catch {
    return false;
  }

  try {
    const tmp = join(seedsRoot, `.tmp-${seedKey}-${process.pid}`);
    rmSync(tmp, { recursive: true, force: true });
    mkdirSync(tmp, { recursive: true });
    for (const [sub, cloneOpts] of [
      ["deps", { copyWorkspace: true }],
      ["build", { copyWorkspace: true }],
      [".fingerprint", { mutable: true }],
    ]) {
      const src = join(profileTargetDir, sub);
      if (existsSync(src) && !cloneZeroCopy(src, join(tmp, sub), cloneOpts)) {
        rmSync(tmp, { recursive: true, force: true });
        return false;
      }
    }
    writeFileSync(
      join(tmp, "seed-manifest.json"),
      JSON.stringify({ version: SEED_SCHEMA_VERSION, seedKey, profileKey, headless, crates: crateHashes, createdAt: Date.now() }),
    );
    rmSync(seedDir, { recursive: true, force: true });
    renameSync(tmp, seedDir);

    // Prune older seeds for the same profile+feature prefix so only 1 seed per profile stays on disk.
    const prefix = `${profileKey}-${headless ? "hl" : "dt"}-`;
    for (const name of readdirSync(seedsRoot)) {
      if (name !== seedKey && name.startsWith(prefix)) {
        rmSync(join(seedsRoot, name), { recursive: true, force: true });
      }
    }
    return true;
  } finally {
    rmSync(lockDir, { recursive: true, force: true });
  }
}

/** Run `cargo build` with `--message-format=json-render-diagnostics` for clean uvx progress & error output. */
function runCargoBuild({ root, args, env, verbose, reporter, profileLabel }) {
  return new Promise((resolvePromise, rejectPromise) => {
    const fullArgs = [...args, "--message-format=json-render-diagnostics"];
    const child = spawn("cargo", fullArgs, { cwd: root, env, stdio: ["ignore", "pipe", "pipe"] });
    const compiled = [];
    const warnings = [];
    const errors = [];
    let binPath = null;
    let rebuilt = false;
    let stdoutBuf = "";
    const stderrChunks = [];

    child.stdout.setEncoding("utf8").on("data", (chunk) => {
      stdoutBuf += chunk;
      for (let nl = stdoutBuf.indexOf("\n"); nl !== -1; nl = stdoutBuf.indexOf("\n")) {
        const line = stdoutBuf.slice(0, nl).trim();
        stdoutBuf = stdoutBuf.slice(nl + 1);
        if (!line.startsWith("{")) continue;
        let msg;
        try { msg = JSON.parse(line); } catch { continue; }
        if (msg.reason === "compiler-artifact") {
          const name = msg.target?.name ?? msg.package_id;
          if (!msg.fresh) {
            compiled.push(name);
            reporter.spin(`Compiling ${name} (${compiled.length}) [${profileLabel}]`);
          }
          if (msg.executable && msg.target?.name === "mini" && msg.target.kind?.includes("bin")) {
            binPath = msg.executable;
            rebuilt = msg.fresh === false;
          }
        } else if (msg.reason === "compiler-message") {
          const level = msg.message?.level;
          const rendered = msg.message?.rendered ?? msg.message?.message ?? "";
          if (level === "error") errors.push(rendered);
          else if (level === "warning") warnings.push(rendered);
        }
      }
    });

    child.stderr.on("data", (chunk) => {
      if (verbose) process.stderr.write(chunk);
      stderrChunks.push(chunk);
      const text = chunk.toString("utf8");
      const m = text.match(/(?:Compiling|Blocking)\s+([^\s\r\n]+)/);
      if (m) reporter.spin(`${m[0].trim()} [${profileLabel}]`);
    });

    child.on("error", rejectPromise);
    child.on("close", (code) => {
      if (code === 0) {
        if (!binPath) return rejectPromise(new Error("Cargo did not report a Mini executable."));
        resolvePromise({ compiled, warnings, binPath, rebuilt });
      } else {
        const stderr = Buffer.concat(stderrChunks).toString("utf8").trim();
        const detail = errors.length ? errors.join("\n") : stderr;
        rejectPromise(Object.assign(new Error(`cargo build failed (exit ${code})`), { output: detail }));
      }
    });
  });
}

async function loadCargoGc() {
  try {
    return await import("./cargo-gc.mjs");
  } catch {
    return null;
  }
}

function configuredMaxIncrementalBytes() {
  const envMb = Number(process.env.MINI_INCREMENTAL_MAX_MB);
  const mb = Number.isFinite(envMb) && envMb >= 0 ? envMb : 1024;
  return mb * 1024 * 1024;
}

async function pruneWorkspaceCaches(root, reporter) {
  const t0 = performance.now();
  let freed = 0;
  let items = 0;
  const targetDir = resolve(root, process.env.CARGO_TARGET_DIR || "target");
  const gc = await loadCargoGc();
  const maxIncrementalBytes = configuredMaxIncrementalBytes();
  for (const prof of ["debug", "release", "dev-fast"]) {
    const dir = join(targetDir, prof);
    if (!existsSync(dir)) continue;
    if (gc?.pruneProfileTarget) {
      const res = gc.pruneProfileTarget(dir, {
        cleanWorking: true,
        keepHashesPerCrate: 1,
        keepHashesPerArtifact: 1,
        maxIncrementalBytes,
        maxTestBinaries: 4,
      });
      freed += res.freedBytes;
      items += res.removedItems;
    } else {
      const inc = pruneOldIncrementalSessions(dir, { cleanWorking: true, pruneDuplicateCrateHashes: true });
      freed += inc.freedBytes;
      items += inc.removedDirs;
    }
  }
  const timingsDir = join(targetDir, "cargo-timings");
  if (existsSync(timingsDir)) {
    freed += dirSizeBytes(timingsDir);
    rmSync(timingsDir, { recursive: true, force: true });
    items++;
  }
  const cacheRoot = getCacheRoot(root);
  const seedsRoot = join(cacheRoot, "seeds");
  if (existsSync(seedsRoot)) {
    for (const name of readdirSync(seedsRoot)) {
      if (name.startsWith(".tmp-") || name.startsWith(".lock-")) {
        const p = join(seedsRoot, name);
        freed += dirSizeBytes(p);
        rmSync(p, { recursive: true, force: true });
        items++;
      }
    }
  }
  reporter.ok(`Pruned ${items} stale cache item(s), freed ${formatBytes(freed)} in ${formatDuration(performance.now() - t0)}`);
}

function parseArgs(argv) {
  const opts = {
    mode: "release-fast", // default: fast local release (<=10s incremental, ~50 MB binary)
    headless: false,
    jsOnly: false,
    rustOnly: false,
    force: false,
    prune: false,
    verbose: false,
    quiet: false,
    help: false,
  };
  for (const a of argv) {
    switch (a) {
      case "--debug":
      case "--dev":
        opts.mode = "debug";
        break;
      case "--release":
        opts.mode = "release-fast";
        break;
      case "--dist":
      case "--lto":
        opts.mode = "release-dist";
        break;
      case "--headless":
        opts.headless = true;
        break;
      case "--js-only":
        opts.jsOnly = true;
        break;
      case "--rust-only":
        opts.rustOnly = true;
        break;
      case "--force":
        opts.force = true;
        break;
      case "--prune":
        opts.prune = true;
        break;
      case "--verbose":
      case "-v":
        opts.verbose = true;
        break;
      case "--quiet":
      case "-q":
        opts.quiet = true;
        break;
      case "-h":
      case "--help":
        opts.help = true;
        break;
      default:
        throw new Error(`unknown option: ${a} (run with --help)`);
    }
  }
  return opts;
}

const HELP = `Usage: scripts/build.sh [options]

  (default)        fast local release build (LTO off, incremental on) -> target/release/mini
  --debug, --dev   fast debug build (debug=0, shares deps with cargo test) -> target/debug/mini
  --dist, --lto    full shipping release build (fat LTO, <=25 MiB budget) -> target/release/mini
  --headless       build without desktop window (--no-default-features)
  --js-only        only build JS/UI/apps and pack .minipkg
  --rust-only      only build the Rust mini binary
  --force          bypass JS incremental cache
  --prune          reclaim stale incremental sessions and build caches
  --verbose, -v    stream full underlying tool output
  --quiet, -q      minimal output
`;

export async function runBuild(argv = process.argv.slice(2), root = REPO_ROOT) {
  // Internal detached background seed refresh (never blocks interactive builds).
  if (argv[0] === "--refresh-seed") {
    ensurePathTools();
    const cacheRoot = getCacheRoot(root);
    if (argv[1] === "js") {
      publishJsSeed(root, cacheRoot);
      return;
    }
    const mode = argv[1] || "release-fast";
    const headless = argv[2] === "1";
    const profileDirName = mode === "debug" ? "debug" : "release";
    const targetDir = process.env.CARGO_TARGET_DIR ? resolve(root, process.env.CARGO_TARGET_DIR) : join(root, "target");
    const profileTargetDir = join(targetDir, profileDirName);
    const rustcInfo = getRustcInfo(root, cacheRoot);
    const linker = detectFastLinkerEnv(root, rustcInfo);
    const seedKey = computeSeedKey(root, { profileKey: mode, headless, linkerLabel: linker.label, rustcVer: rustcInfo.rustcVer });
    const crateHashes = computeWorkspaceCrateHashes(root);
    publishSeed(cacheRoot, seedKey, mode, headless, profileTargetDir, crateHashes, { force: true });
    return;
  }

  const opts = parseArgs(argv);
  if (opts.help) {
    process.stdout.write(HELP);
    return;
  }

  ensurePathTools();
  const reporter = createReporter({ quiet: opts.quiet, verbose: opts.verbose });
  if (opts.prune) {
    await pruneWorkspaceCaches(root, reporter);
    return;
  }

  const totalStart = performance.now();

  try {
    // 1. JS dependencies (skipped in ~2ms if node_modules matches pnpm-lock.yaml)
    if (!opts.rustOnly) {
      const depsStart = performance.now();
      if (!opts.force && isPnpmUpToDate(root)) {
        reporter.step("deps", "up to date", performance.now() - depsStart);
      } else {
        reporter.spin("Installing JavaScript dependencies...");
        await runCommandCapture("pnpm", ["install", "--frozen-lockfile", "--prefer-offline"], {
          cwd: root,
          env: process.env,
          verbose: opts.verbose,
        });
        reporter.step("deps", "installed (pnpm-lock.yaml)", performance.now() - depsStart);
      }

      // 2. Incremental JS workspace + app packing (imported after deps are installed)
      const jsStart = performance.now();
      if (opts.mode !== "release-dist" && !process.env.MINI_PACK_LEVEL) {
        process.env.MINI_PACK_LEVEL = "1";
      }
      const cacheRootForJs = getCacheRoot(root);
      if (!opts.force) hydrateJsSeed(root, cacheRootForJs);
      reporter.spin("Checking JS workspace...");
      const { buildJs } = await import("./build-js.mjs");
      const jsRes = await buildJs({
        root,
        force: opts.force,
        quiet: true,
        verbose: opts.verbose,
        onProgress(ev) {
          if (ev.phase === "check-case") reporter.spin("Checking case-safe paths...");
          else if (ev.phase === "hash") reporter.spin("Checking JS workspace...");
          else if (ev.phase === "js") {
            const cur = ev.active.slice(0, 2).join(", ");
            reporter.spin(`Building JS (${ev.done}/${ev.total})${cur ? ` ${cur}` : ""}`);
          } else if (ev.phase === "pack") {
            reporter.spin(`Packing apps (${ev.count || "catalog"})...`);
          }
        },
      });
      if (jsRes.skippedAll) {
        reporter.step("js", `cached (${jsRes.totalPackages} packages, ${jsRes.totalApps} apps)`, performance.now() - jsStart);
      } else {
        const parts = [];
        if (jsRes.rebuilt.length) {
          const preview = jsRes.rebuilt.slice(0, 3).join(", ") + (jsRes.rebuilt.length > 3 ? `, +${jsRes.rebuilt.length - 3}` : "");
          parts.push(`rebuilt ${jsRes.rebuilt.length} (${preview})`);
        }
        if (jsRes.packed.length) parts.push(`packed ${jsRes.packed.length}`);
        reporter.step("js", parts.join(", ") || "updated catalog", performance.now() - jsStart);
      }
      const jsSeedManifest = join(cacheRootForJs, "js-seed", "manifest.json");
      if (!existsSync(jsSeedManifest)) {
        publishJsSeed(root, cacheRootForJs);
      } else if (!jsRes.skippedAll) {
        try {
          const bgJs = spawn(
            process.execPath,
            [fileURLToPath(import.meta.url), "--refresh-seed", "js"],
            { cwd: root, env: process.env, detached: true, windowsHide: true, stdio: "ignore" },
          );
          bgJs.unref();
        } catch {}
      }
      if (opts.jsOnly) {
        reporter.ok(`JS workspace ready in ${formatDuration(performance.now() - totalStart)}`);
        return;
      }
    }

    // 3. Worktree-isolated Rust target and shared dependency cache
    const isDebug = opts.mode === "debug";
    const isDist = opts.mode === "release-dist";
    const profileDirName = isDebug ? "debug" : "release";
    const profileLabel = isDebug ? "dev" : isDist ? "release-dist" : "release-fast";
    // Always isolate target-dir per worktree (unless the caller explicitly set CARGO_TARGET_DIR).
    const targetDir = process.env.CARGO_TARGET_DIR ? resolve(root, process.env.CARGO_TARGET_DIR) : join(root, "target");
    const profileTargetDir = join(targetDir, profileDirName);
    const cacheRoot = getCacheRoot(root);
    const rustcInfo = getRustcInfo(root, cacheRoot);
    const linker = detectFastLinkerEnv(root, rustcInfo);
    const seedKey = computeSeedKey(root, { profileKey: opts.mode, headless: opts.headless, linkerLabel: linker.label, rustcVer: rustcInfo.rustcVer });
    const seedDir = join(cacheRoot, "seeds", seedKey);

    const cacheStart = performance.now();
    reporter.spin("Checking Rust cache...");
    const hydrated = hydrateFromSeed(profileTargetDir, seedDir);
    if (hydrated) {
      reporter.step("cache", `${cloneStrategyLabel()} hydrated from shared seed (0 B extra)`, performance.now() - cacheStart);
    }

    // These hashes can force a rebuild, but only Cargo knows about all compiler inputs.
    const hashStatePath = join(profileTargetDir, ".mini-crate-hashes.json");
    let prevState = null;
    try {
      const parsed = JSON.parse(readFileSync(hashStatePath, "utf8"));
      if (parsed && typeof parsed.crates === "object") prevState = parsed;
    } catch {}
    const prevHashes = prevState?.crates ?? null;
    const prevFileStats = !opts.force && prevState?.fileStats ? prevState.fileStats : null;
    const nextFileStats = {};
    const crateHashes = computeWorkspaceCrateHashes(root, { prevStats: prevFileStats, nextStats: nextFileStats });

    const binName = process.platform === "win32" ? "mini.exe" : "mini";
    const expectedBin = join(profileTargetDir, binName);
    const identity = !isDist && !opts.headless ? localIdentity(root) : undefined;
    const changedCrates = Object.keys(crateHashes).filter((name) => prevHashes?.[name] !== crateHashes[name]);
    // A Cargo no-op restores its unsigned hardlink over a local signature. Relink just Mini
    // for opt-in signing or when removing the signature, leaving dependencies cached.
    if (identity || isLocalMini(expectedBin)) changedCrates.push("mini");
    invalidateCrateFingerprints(profileTargetDir, expandReverseDependents(changedCrates));

    const rustStart = performance.now();
    // 4. Cargo build
    const cargoArgs = ["build", "-p", "mini"];
    if (!isDebug) cargoArgs.push("--release");
    if (opts.headless) cargoArgs.push("--no-default-features");

    let buildSlot = { activeSlots: 1, release() {} };
    let adaptiveJobs = null;
    try {
      const pool = await import("./worktree-pool.mjs");
      buildSlot = pool.acquireWorktreeSlot(cacheRoot, "build-rust");
      adaptiveJobs = pool.computeConcurrency({ activeSlots: buildSlot.activeSlots, memPerWorkerMb: 1200, maxCap: 16 });
    } catch {}
    const cargoEnv = {
      ...process.env,
      ...linker.env,
      CARGO_TARGET_DIR: targetDir,
      CARGO_INCREMENTAL: isDist ? "0" : "1",
      ...(adaptiveJobs && !process.env.CARGO_BUILD_JOBS ? { CARGO_BUILD_JOBS: String(adaptiveJobs) } : {}),
    };
    const fastWorkspaceCrates = [
      "MINI",
      "MINI_HOST",
      "MINI_PORTAL",
      "MINI_DESKTOP",
      "MINI_STORE",
      "MINI_RUNTIME",
      "MINI_CAPS",
      "MINI_MCP",
      "MINI_TRUST",
      "MINI_CONTRACT",
      "MINI_ASSETS",
    ];
    if (opts.mode === "release-fast") {
      const cgu = String(Math.min(32, Math.max(16, availableParallelism() * 2)));
      cargoEnv.CARGO_PROFILE_RELEASE_LTO = "off";
      cargoEnv.CARGO_PROFILE_RELEASE_CODEGEN_UNITS = cgu;
      cargoEnv.CARGO_PROFILE_RELEASE_DEBUG = "0";
      // Keep all 160 third-party dependencies + crypto crates optimized while skipping slow LLVM opt passes
      // on workspace crates during fast local incremental builds (3-5x faster workspace rebuilds, smaller inc caches).
      for (const pkg of fastWorkspaceCrates) {
        cargoEnv[`CARGO_PROFILE_RELEASE_PACKAGE_${pkg}_OPT_LEVEL`] = "0";
      }
    } else if (isDist) {
      delete cargoEnv.CARGO_PROFILE_RELEASE_LTO;
      delete cargoEnv.CARGO_PROFILE_RELEASE_CODEGEN_UNITS;
      for (const pkg of fastWorkspaceCrates) {
        delete cargoEnv[`CARGO_PROFILE_RELEASE_PACKAGE_${pkg}_OPT_LEVEL`];
      }
    }

    reporter.spin(`Compiling mini (${profileLabel})...`);
    let rustRes;
    try {
      rustRes = await runCargoBuild({
        root,
        args: cargoArgs,
        env: cargoEnv,
        verbose: opts.verbose,
        reporter,
        profileLabel,
      });
    } finally {
      buildSlot.release();
    }

    const outBin = rustRes.binPath;
    if (!lstatSync(outBin).isFile()) throw new Error("Cargo did not produce a regular executable.");
    if (identity) {
      if (resolve(outBin) !== expectedBin || (!rustRes.rebuilt && !matchesIdentity(outBin, identity))) {
        throw new Error("Refusing to sign a cached or unexpected Mini executable.");
      }
      const signStart = performance.now();
      if (signLocalMini(outBin, identity)) reporter.step("sign", "verified local macOS identity", performance.now() - signStart);
    } else if (isLocalMini(outBin)) {
      throw new Error("Cargo retained a locally signed Mini after local signing was disabled.");
    }

    // Save hashes only after Cargo and any required signature verification succeeded.
    mkdirSync(profileTargetDir, { recursive: true });
    writeFileSync(
      hashStatePath,
      JSON.stringify({ crates: crateHashes, fileStats: nextFileStats }),
    );

    // Enforce O(1) bounded disk space across 1,000+ incremental builds (prunes superseded sessions,
    // duplicate crate hashes, orphaned .rlib/.rmeta/test binaries, and enforces incremental disk cap).
    if (!isDist) {
      const gc = await loadCargoGc();
      if (gc?.pruneProfileTarget) {
        gc.pruneProfileTarget(profileTargetDir, {
          cleanWorking: false,
          keepHashesPerCrate: 1,
          keepHashesPerArtifact: 1,
          maxIncrementalBytes: configuredMaxIncrementalBytes(),
          maxTestBinaries: 6,
        });
      } else {
        pruneOldIncrementalSessions(profileTargetDir, { pruneDuplicateCrateHashes: true });
      }
    }

    // Publish CoW seed synchronously only if none exists yet for this Cargo.lock/profile;
    // periodic refreshes of an existing seed run detached in the background so incremental builds stay <= 1-2s.
    const seedManifest = join(seedDir, "seed-manifest.json");
    if (!existsSync(seedManifest)) {
      publishSeed(cacheRoot, seedKey, opts.mode, opts.headless, profileTargetDir, crateHashes, { force: true });
    } else {
      try {
        const ageMs = Date.now() - statSync(seedManifest).mtimeMs;
        if (ageMs >= 5 * 60 * 1000) {
          const bg = spawn(
            process.execPath,
            [fileURLToPath(import.meta.url), "--refresh-seed", opts.mode, opts.headless ? "1" : "0"],
            {
              cwd: root,
              env: { ...process.env, CARGO_TARGET_DIR: targetDir },
              detached: true,
              windowsHide: true,
              stdio: "ignore",
            },
          );
          bg.unref();
        }
      } catch {}
    }

    const rustElapsed = performance.now() - rustStart;
    if (rustRes.compiled.length === 0) {
      reporter.step("rust", `up to date (${profileLabel})`, rustElapsed);
    } else {
      const uniq = [...new Set(rustRes.compiled)];
      const preview = uniq.slice(0, 4).join(", ") + (uniq.length > 4 ? `, +${uniq.length - 4}` : "");
      const warnSuffix = rustRes.warnings.length ? `, ${rustRes.warnings.length} warning(s)` : "";
      reporter.step("rust", `compiled ${preview} (${profileLabel}${warnSuffix})`, rustElapsed);
    }

    const relOut = toPosix(relative(root, outBin));
    const shownOut = relOut.startsWith("..") ? outBin : relOut;
    const sizeText = existsSync(outBin) ? ` (${formatBytes(statSync(outBin).size)})` : "";
    const totalElapsed = formatDuration(performance.now() - totalStart);
    if (opts.quiet) {
      process.stdout.write(`${shownOut}\n`);
    } else {
      reporter.ok(`Built ${shownOut}${sizeText} in ${totalElapsed}`);
    }
  } catch (err) {
    const details = err?.output || (err instanceof Error ? err.message : String(err));
    reporter.fail(`Build failed in ${formatDuration(performance.now() - totalStart)}`, details);
    process.exitCode = 1;
  } finally {
    reporter.stop();
  }
}

if (isMainModule(import.meta.url)) {
  runBuild().catch((err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
