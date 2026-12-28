#!/usr/bin/env node
// Incremental builder for Mini's JavaScript workspace (check-case, SDK/UI, apps, and .minipkg packing).
//
//   node tools/build-js.mjs [--force] [--quiet] [--verbose]
//
// Preserves `pnpm build` semantics while skipping packages whose transitive inputs and on-disk outputs are
// unchanged. Uses stat-accelerated SHA-256 hashing and direct parallel child execution (no noisy pnpm
// ANSI redraw spam) so no-op checks take <50ms and incremental builds stay under 2-3s.
import { fork, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { availableParallelism } from "node:os";
import { delimiter, dirname, join, normalize, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { CHANGES, appVersion } from "./app-version.mjs";
import { checkCase } from "./check-case.mjs";
import { packAll } from "./pack-apps.mjs";
import { getSharedCacheRoot } from "./worktree-pool.mjs";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const CACHE_VERSION = 3; // Cached references now retain individual paths under assets/.
const SKIP_DIRS = new Set(["node_modules", "dist", ".git", "target"]);
const TEST_DIRS = new Set(["test", "e2e"]);
const SOURCE_EXT = /\.(?:[cm]?[jt]sx?|css|html|json)$/;
const REL_REF_RE = /["']((?:\.\.\/)+[^"']+)["']/g;
const WORKSPACE_GROUPS = [
  { dir: "sdk", group: "sdk-ui" },
  { dir: "ui", group: "sdk-ui" },
  { dir: "apps", group: "apps" },
];
const GLOBAL_INPUTS = [
  "package.json",
  "pnpm-lock.yaml",
  "pnpm-workspace.yaml",
  "tsconfig.base.json",
  ".npmrc",
  "node_modules/.pnpm/lock.yaml",
  "tools/build-js.mjs",
  "tools/build-esbuild.mjs",
  "tools/esbuild-barrels.mjs",
  "tools/esbuild-parts.mjs",
  "tools/esbuild-split.mjs",
];
const REQUIRED_OUTPUT = { "sdk/js": "layout-edit.iife.js", "ui/shell": "index.html" };

const toPosix = (p) => p.split(sep).join("/");
const isPlainObject = (v) => Boolean(v) && typeof v === "object" && !Array.isArray(v);
const emptyCache = () => ({
  version: CACHE_VERSION,
  packages: {},
  packs: {},
  packerHash: "",
  catalogStateHash: "",
  fileStats: {},
  catalogEntries: {},
});

/** Stat-accelerated SHA-256 + optional relative cross-package ref extractor. */
function hashFileCached(absPath, relKey, st, prevStats, nextStats, extractRefs, root, pkgRelDir, dirPath, fileName, dirtyFlag) {
  const mtimeMs = Math.trunc(st.mtimeMs);
  const size = st.size;
  const cached = prevStats[relKey];
  if (cached && cached[0] === mtimeMs && cached[1] === size && (!extractRefs || Array.isArray(cached[3]))) {
    nextStats[relKey] = cached;
    return { sha: cached[2], refs: cached[3] ?? null };
  }
  if (dirtyFlag) dirtyFlag.changed = true;
  const bytes = readFileSync(absPath);
  const sha = createHash("sha256").update(bytes).digest("hex");
  let refs = null;
  if (extractRefs && SOURCE_EXT.test(fileName) && !/\.(?:test|e2e)\./.test(fileName)) {
    const found = new Set();
    const text = bytes.toString("utf8");
    REL_REF_RE.lastIndex = 0;
    let m = REL_REF_RE.exec(text);
    while (m !== null) {
      const ref = toPosix(relative(root, normalize(join(dirPath, m[1]))));
      if (ref.startsWith("assets/")) {
        found.add(ref.split(/[?#]/, 1)[0]);
      } else {
        const candidate = ref.split("/", 2).join("/");
        if (candidate !== pkgRelDir) found.add(candidate);
      }
      m = REL_REF_RE.exec(text);
    }
    refs = [...found];
  } else if (extractRefs) {
    refs = [];
  }
  nextStats[relKey] = refs !== null ? [mtimeMs, size, sha, refs] : [mtimeMs, size, sha];
  return { sha, refs };
}

/** Deterministic content hash of all files under `dir`, or null if absent. */
function hashTree(dir, root, skipDirs, prevStats, nextStats, pkgRelDir, onRefs, dirtyFlag) {
  if (!existsSync(dir)) return null;
  const h = createHash("sha256");
  const walk = (d, inTestDir) => {
    for (const name of readdirSync(d).sort()) {
      if (name === ".DS_Store" || skipDirs.has(name)) continue;
      const p = join(d, name);
      const st = lstatSync(p);
      const rel = toPosix(relative(dir, p));
      if (st.isSymbolicLink()) {
        h.update(`L\0${rel}\0${readlinkSync(p)}\0`);
      } else if (st.isDirectory()) {
        h.update(`D\0${rel}\0`);
        walk(p, inTestDir || TEST_DIRS.has(name));
      } else if (st.isFile()) {
        const relKey = toPosix(relative(root, p));
        const wantRefs = Boolean(onRefs) && !inTestDir;
        const { sha, refs } = hashFileCached(p, relKey, st, prevStats, nextStats, wantRefs, root, pkgRelDir, d, name, dirtyFlag);
        h.update(`F\0${rel}\0${st.size}\0${sha}\0`);
        if (onRefs && refs?.length) onRefs(refs);
      }
    }
  };
  walk(dir, false);
  return h.digest("hex");
}

function hashFiles(root, relPaths, prevStats, nextStats, dirtyFlag) {
  const h = createHash("sha256");
  for (const rel of relPaths) {
    const p = join(root, rel);
    const st = lstatSync(p, { throwIfNoEntry: false });
    if (!st || st.isDirectory()) {
      h.update(`M\0${rel}\0`);
      continue;
    }
    const { sha } = hashFileCached(p, rel, st, prevStats, nextStats, false, root, "", dirname(p), rel, dirtyFlag);
    h.update(`F\0${rel}\0${st.size}\0${sha}\0`);
  }
  return h.digest("hex");
}

function discoverAndHashInputs(root, prevStats, nextStats, dirtyFlag) {
  const pkgs = [];
  for (const { dir, group } of WORKSPACE_GROUPS) {
    const parent = join(root, dir);
    if (!existsSync(parent)) continue;
    for (const name of readdirSync(parent).sort()) {
      if (name.startsWith(".") || name.startsWith("_")) continue;
      const pkgDir = join(parent, name);
      const manifestPath = join(pkgDir, "package.json");
      if (!lstatSync(pkgDir).isDirectory() || !existsSync(manifestPath)) continue;
      const json = JSON.parse(readFileSync(manifestPath, "utf8"));
      pkgs.push({
        relDir: `${dir}/${name}`,
        folder: name,
        group,
        dir: pkgDir,
        name: json.name ?? `${dir}/${name}`,
        buildScript: json.scripts?.build ?? null,
        hasBuild: Boolean(json.scripts?.build),
        rawDeps: { ...json.dependencies, ...json.devDependencies },
        runtime: json.mini?.runtime ?? null,
      });
    }
  }

  const byName = new Map(pkgs.map((p) => [p.name, p]));
  const byRelDir = new Map(pkgs.map((p) => [p.relDir, p]));
  const ownHashes = new Map();

  for (const pkg of pkgs) {
    const deps = new Set();
    const assets = new Set();
    for (const [depName, spec] of Object.entries(pkg.rawDeps)) {
      if (String(spec).startsWith("workspace:") && byName.has(depName)) deps.add(byName.get(depName).relDir);
    }
    const skip = pkg.group === "apps" ? new Set([...SKIP_DIRS, "listing", CHANGES]) : SKIP_DIRS;
    const tree = hashTree(pkg.dir, root, skip, prevStats, nextStats, pkg.relDir, (refs) => {
      for (const candidate of refs) {
        if (candidate.startsWith("assets/")) assets.add(candidate);
        else if (candidate !== pkg.relDir && byRelDir.has(candidate)) deps.add(candidate);
      }
    }, dirtyFlag);
    // The small shared fixtures have no workspace package. Read their bytes even on same-size, same-mtime edits.
    const extra = assets.size ? hashFiles(root, [...assets].sort(), {}, {}) : "";
    ownHashes.set(pkg.relDir, tree + extra);
    pkg.deps = [...deps].sort();
  }

  // Apps that share a runtime (build-esbuild.mjs) are built from what all of them import, and what the libraries they use
  // import, so each depends on the others' sources and on those libraries'.
  const own = new Map(ownHashes);
  for (const group of new Set(pkgs.map((p) => p.runtime).filter(Boolean))) {
    const members = pkgs.filter((p) => p.runtime === group), read = new Set(members.map((p) => p.relDir));
    for (const relDir of read) for (const dep of byRelDir.get(relDir)?.deps ?? []) read.add(dep);
    const together = createHash("sha256").update([...read].sort().map((relDir) => `${relDir}\0${own.get(relDir)}`).join("\0")).digest("hex");
    for (const p of members) ownHashes.set(p.relDir, own.get(p.relDir) + together);
  }

  // Release builds set VITE_MINI_RELEASE_REPO, which is embedded in About.
  const buildEnv = Object.keys(process.env)
    .sort()
    .filter((name) => name === "NODE_ENV" || name.startsWith("VITE_"))
    .map((name) => [name, process.env[name]]);
  const globalHash = createHash("sha256")
    .update(JSON.stringify([CACHE_VERSION, process.versions.node, process.platform, process.arch, buildEnv]))
    .update(hashFiles(root, GLOBAL_INPUTS, prevStats, nextStats, dirtyFlag))
    .digest("hex");

  const inputHashes = new Map();
  const visiting = new Set();
  const resolveHash = (relDir) => {
    if (inputHashes.has(relDir)) return inputHashes.get(relDir);
    if (visiting.has(relDir)) return `cycle:${relDir}`;
    visiting.add(relDir);
    const h = createHash("sha256");
    h.update(`${globalHash}\0${relDir}\0${ownHashes.get(relDir)}\0`);
    for (const dep of byRelDir.get(relDir).deps) h.update(`dep\0${dep}\0${resolveHash(dep)}\0`);
    visiting.delete(relDir);
    const digest = h.digest("hex");
    inputHashes.set(relDir, digest);
    return digest;
  };
  for (const pkg of pkgs) resolveHash(pkg.relDir);
  return { pkgs, byRelDir, inputHashes };
}

function packageOutputHash(pkg, root, prevStats, nextStats, dirtyFlag) {
  const marker = REQUIRED_OUTPUT[pkg.relDir] ?? (pkg.group === "apps" ? "manifest.json" : null);
  if (!marker) return "none";
  const dist = join(pkg.dir, "dist");
  return existsSync(join(dist, marker)) ? hashTree(dist, root, new Set(), prevStats, nextStats, pkg.relDir, null, dirtyFlag) : null;
}

function packagesStateHash(outDir, root, activeIds, prevStats, nextStats, dirtyFlag) {
  const cat = join(outDir, "catalog.json");
  if (!existsSync(outDir) || !existsSync(cat)) return null;
  const h = createHash("sha256");
  for (const f of readdirSync(outDir).filter((n) => n.endsWith(".minipkg")).sort()) {
    if (!activeIds.has(f.slice(0, -".minipkg".length))) return null;
    const p = join(outDir, f);
    const st = lstatSync(p);
    const relKey = toPosix(relative(root, p));
    const { sha } = hashFileCached(p, relKey, st, prevStats, nextStats, false, root, "", outDir, f, dirtyFlag);
    h.update(`P\0${f}\0${sha}\0`);
  }
  const catSt = lstatSync(cat);
  const { sha: catSha } = hashFileCached(cat, toPosix(relative(root, cat)), catSt, prevStats, nextStats, false, root, "", outDir, "catalog.json", dirtyFlag);
  h.update(`C\0${catSha}\0`);
  return h.digest("hex");
}

function readCache(cacheFile) {
  try {
    const data = JSON.parse(readFileSync(cacheFile, "utf8"));
    if (data?.version === CACHE_VERSION && isPlainObject(data.packages) && isPlainObject(data.packs)) {
      if (!isPlainObject(data.fileStats)) data.fileStats = {};
      if (!isPlainObject(data.catalogEntries)) data.catalogEntries = {};
      return data;
    }
  } catch {}
  return emptyCache();
}

function writeCache(cacheFile, cache) {
  mkdirSync(dirname(cacheFile), { recursive: true });
  const tmp = `${cacheFile}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(cache));
  renameSync(tmp, cacheFile);
}

const HEAVY_PACKAGES = new Set(["ui/shell", "apps/portal", "apps/agent", "apps/browser", "apps/canvas"]);
const VITE_WORKER_PATH = join(dirname(fileURLToPath(import.meta.url)), "vite-worker.mjs");

/** Parse a package's build script so Vite builds skip redundant `tsc --noEmit` (already covered by `pnpm typecheck`). */
export function parseBuildScript(script) {
  const trimmed = String(script ?? "").trim();
  if (!trimmed) return { kind: "noop" };
  if (/^tsc\b.*--noEmit\s*$/.test(trimmed)) return { kind: "noop" };
  const stripped = trimmed.replace(/^tsc\b[^&]*--noEmit\s*&&\s*/, "").trim();
  const viteMatch = /^vite\s+build(?:\s+(?:-c|--config)\s+(\S+))?$/.exec(stripped);
  if (viteMatch) return { kind: "vite", configFile: viteMatch[1] ?? null };
  return { kind: "shell", script: stripped };
}

function hardlinkOrCopyDir(src, dst) {
  mkdirSync(dst, { recursive: true });
  for (const name of readdirSync(src)) {
    const s = join(src, name);
    const d = join(dst, name);
    const st = lstatSync(s);
    if (st.isDirectory()) {
      hardlinkOrCopyDir(s, d);
    } else if (st.isFile()) {
      try { linkSync(s, d); } catch { copyFileSync(s, d); }
    }
  }
}

function pkgCacheDir(root, pkg, inputHash) {
  if (process.env.MINI_NO_CACHE === "1") return null;
  const cacheRoot = getSharedCacheRoot(root);
  const slug = pkg.relDir.replace(/[^A-Za-z0-9._-]/g, "_");
  return join(cacheRoot, "js-pkg-cache", `${slug}-${inputHash.slice(0, 24)}`);
}

function tryRestorePkgDist(root, pkg, inputHash) {
  const dir = pkgCacheDir(root, pkg, inputHash);
  if (!dir || !existsSync(dir)) return false;
  const distDir = join(pkg.dir, "dist");
  const tmp = `${distDir}.restore.${process.pid}`;
  try {
    rmSync(tmp, { recursive: true, force: true });
    hardlinkOrCopyDir(dir, tmp);
    rmSync(distDir, { recursive: true, force: true });
    renameSync(tmp, distDir);
    return true;
  } catch {
    rmSync(tmp, { recursive: true, force: true });
    return false;
  }
}

function storePkgDist(root, pkg, inputHash) {
  const dir = pkgCacheDir(root, pkg, inputHash);
  const distDir = join(pkg.dir, "dist");
  if (!dir || existsSync(dir) || !existsSync(distDir)) return;
  const tmp = `${dir}.${process.pid}.tmp`;
  try {
    mkdirSync(dirname(dir), { recursive: true });
    rmSync(tmp, { recursive: true, force: true });
    hardlinkOrCopyDir(distDir, tmp);
    renameSync(tmp, dir);
  } catch {
    rmSync(tmp, { recursive: true, force: true });
  }
}

/** Run a single workspace package's build script directly (no pnpm -r startup or ANSI spam). */
function runOnePackage(root, pkg, scriptOverride, verbose) {
  return new Promise((resolvePromise, rejectPromise) => {
    const binDirs = [join(pkg.dir, "node_modules", ".bin"), join(root, "node_modules", ".bin")].filter(existsSync);
    const env = { ...process.env };
    const pathKey = Object.keys(env).find((k) => k.toLowerCase() === "path") ?? "PATH";
    env[pathKey] = [...binDirs, env[pathKey] ?? ""].join(delimiter);
    const child = spawn(scriptOverride ?? pkg.buildScript, {
      cwd: pkg.dir,
      env,
      shell: true,
      stdio: verbose ? "inherit" : ["ignore", "pipe", "pipe"],
    });
    const chunks = [];
    if (!verbose) {
      child.stdout?.on("data", (d) => chunks.push(d));
      child.stderr?.on("data", (d) => chunks.push(d));
    }
    child.on("error", (err) => rejectPromise(err));
    child.on("close", (code) => {
      if (code === 0) {
        resolvePromise();
      } else {
        const output = Buffer.concat(chunks).toString("utf8").trim();
        const detail = output ? `\n${output}` : "";
        rejectPromise(new Error(`build failed for ${pkg.relDir} (${pkg.name}, exit ${code})${detail}`));
      }
    });
  });
}

function runViteBatchInWorkers(root, items, { concurrency, verbose, onItemStart, onItemDone }) {
  return new Promise((resolvePromise, rejectPromise) => {
    const numWorkers = Math.min(concurrency, items.length);
    const workers = [];
    let nextIdx = 0;
    let doneCount = 0;
    let settled = false;
    let reqId = 1;

    const cleanup = () => {
      for (const w of workers) {
        try { w.kill(); } catch {}
      }
    };

    const fail = (err) => {
      if (settled) return;
      settled = true;
      cleanup();
      rejectPromise(err);
    };

    const assign = (w) => {
      if (settled) return;
      if (nextIdx >= items.length) {
        try { w.kill(); } catch {}
        return;
      }
      const item = items[nextIdx++];
      const id = reqId++;
      w._current = { id, item };
      onItemStart?.(item.pkg);
      w.send({
        type: "build",
        id,
        root,
        pkgDir: item.pkg.dir,
        configFile: item.parsed.configFile,
        verbose,
      });
    };

    for (let i = 0; i < numWorkers; i++) {
      const w = fork(VITE_WORKER_PATH, [], {
        cwd: root,
        env: process.env,
        stdio: verbose ? "inherit" : ["ignore", "ignore", "pipe", "ipc"],
      });
      const stderrChunks = [];
      w.stderr?.on("data", (d) => stderrChunks.push(d));
      w.on("message", (msg) => {
        if (settled || !w._current || msg?.id !== w._current.id) return;
        const { item } = w._current;
        w._current = null;
        if (msg.ok) {
          onItemDone?.(item.pkg);
          doneCount++;
          if (doneCount === items.length) {
            settled = true;
            cleanup();
            resolvePromise();
          } else {
            assign(w);
          }
        } else {
          const stderr = Buffer.concat(stderrChunks).toString("utf8").trim();
          fail(new Error(`build failed for ${item.pkg.relDir} (${item.pkg.name}): ${msg.error || stderr}`));
        }
      });
      w.on("error", fail);
      w.on("exit", (code) => {
        if (!settled && w._current) {
          const stderr = Buffer.concat(stderrChunks).toString("utf8").trim();
          fail(new Error(`vite worker exited (${code}) while building ${w._current.item.pkg.relDir}${stderr ? `\n${stderr}` : ""}`));
        }
      });
      workers.push(w);
      assign(w);
    }
  });
}

async function defaultRunBuild(root, selectedPkgs, { verbose = false, onProgress } = {}) {
  const hasVite = existsSync(join(root, "node_modules", "vite", "dist", "node", "index.js"));
  const items = selectedPkgs
    .map((pkg) => ({ pkg, parsed: parseBuildScript(pkg.buildScript) }))
    .filter((x) => x.parsed.kind !== "noop");
  if (items.length === 0) return;

  // Schedule heaviest bundles first (ui/shell, apps/portal, ...) so they overlap with smaller apps.
  items.sort((a, b) => (HEAVY_PACKAGES.has(b.pkg.relDir) ? 1 : 0) - (HEAVY_PACKAGES.has(a.pkg.relDir) ? 1 : 0));

  // Fast path: native-Go esbuild bundler over one shared esbuild service (10-15x faster than Rollup/Vite!).
  let esbuildRunner = null;
  if (hasVite && process.env.MINI_USE_VITE !== "1") {
    try {
      esbuildRunner = await import("./build-esbuild.mjs");
    } catch {}
  }

  const esbuildItems = esbuildRunner ? items.filter((x) => x.parsed.kind === "vite" && esbuildRunner.canBuildWithEsbuild(x.pkg)) : [];
  const restItems = esbuildRunner ? items.filter((x) => !(x.parsed.kind === "vite" && esbuildRunner.canBuildWithEsbuild(x.pkg))) : items;

  const total = items.length;
  let completed = 0;
  const active = new Set();
  const report = () => onProgress?.({ phase: "js", done: completed, total, active: [...active] });
  report();

  const tasks = [];
  if (esbuildItems.length > 0) {
    // esbuild runs in native Go threads; saturate all cores across the shared esbuild service.
    const esConc = Math.max(8, availableParallelism() * 4);
    let eIdx = 0;
    let eErr = null;
    const eWorker = async () => {
      while (!eErr) {
        const i = eIdx++;
        if (i >= esbuildItems.length) return;
        const { pkg } = esbuildItems[i];
        active.add(pkg.relDir);
        report();
        try {
          await esbuildRunner.buildPackageWithEsbuild(pkg);
          completed++;
        } catch (err) {
          eErr = eErr ?? err;
        } finally {
          active.delete(pkg.relDir);
          report();
        }
      }
    };
    tasks.push(
      Promise.all(Array.from({ length: Math.min(esConc, esbuildItems.length) }, eWorker)).then(() => {
        if (eErr) throw eErr;
      }),
    );
  }

  if (restItems.length > 0) {
    const envConc = Number(process.env.MINI_BUILD_JS_CONCURRENCY);
    const concurrency = Number.isSafeInteger(envConc) && envConc > 0
      ? envConc
      : Math.max(2, Math.min(6, availableParallelism()));

    const viteItems = hasVite && existsSync(VITE_WORKER_PATH) ? restItems.filter((x) => x.parsed.kind === "vite") : [];
    const shellItems = hasVite && existsSync(VITE_WORKER_PATH) ? restItems.filter((x) => x.parsed.kind !== "vite") : restItems;

    if (viteItems.length > 0) {
      tasks.push(
        runViteBatchInWorkers(root, viteItems, {
          concurrency,
          verbose,
          onItemStart(pkg) {
            active.add(pkg.relDir);
            report();
          },
          onItemDone(pkg) {
            active.delete(pkg.relDir);
            completed++;
            report();
          },
        }),
      );
    }
    if (shellItems.length > 0) {
      let idx = 0;
      let firstError = null;
      const worker = async () => {
        while (!firstError) {
          const i = idx++;
          if (i >= shellItems.length) return;
          const item = shellItems[i];
          active.add(item.pkg.relDir);
          report();
          try {
            await runOnePackage(root, item.pkg, item.parsed.script, verbose);
            completed++;
          } catch (err) {
            firstError = firstError ?? err;
          } finally {
            active.delete(item.pkg.relDir);
            report();
          }
        }
      };
      tasks.push(
        Promise.all(Array.from({ length: Math.min(concurrency, shellItems.length) }, worker)).then(() => {
          if (firstError) throw firstError;
        }),
      );
    }
  }
  await Promise.all(tasks);
}

function defaultRunCheckCase(root, { quiet = false } = {}) {
  checkCase(root, { quiet });
}

export async function buildJs({
  root = REPO_ROOT,
  cacheFile = join(root, "node_modules/.cache/mini-build.json"),
  packagesDir = join(root, "packages", ".local"),
  force = false,
  quiet = false,
  verbose = false,
  onProgress,
  runCheckCase = defaultRunCheckCase,
  runBuild = defaultRunBuild,
  runPack = packAll,
} = {}) {
  const t0 = performance.now();
  const log = (...a) => { if (!quiet) console.log(...a); };

  const cache = force ? emptyCache() : readCache(cacheFile);
  const prevStats = force ? {} : cache.fileStats;
  const nextStats = {};
  const dirtyFlag = { changed: force || Object.keys(prevStats).length === 0 };

  onProgress?.({ phase: "hash" });
  const { pkgs, byRelDir, inputHashes } = discoverAndHashInputs(root, prevStats, nextStats, dirtyFlag);

  // Run case-safety check when inputs changed or not yet verified for this cache snapshot (saves a full tree walk on no-op builds).
  const checkCaseSig = createHash("sha256")
    .update([...inputHashes.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([k, v]) => `${k}:${v}`).join("\n"))
    .digest("hex");
  if (force || dirtyFlag.changed || cache.checkCaseSig !== checkCaseSig) {
    onProgress?.({ phase: "check-case" });
    runCheckCase(root, { quiet: quiet || !verbose });
    cache.checkCaseSig = checkCaseSig;
    dirtyFlag.changed = true;
  }

  // Build shared SDK/UI prerequisites first. The shell and apps share the next pass.
  const buildPkgs = pkgs.filter((pkg) => pkg.hasBuild);
  const dependedOn = new Set(buildPkgs.flatMap((pkg) => pkg.deps));
  const stalePrereqs = [];
  const staleLeaves = [];
  const outputHashes = new Map();
  for (const pkg of buildPkgs) {
    const prev = cache.packages[pkg.relDir];
    const outHash = packageOutputHash(pkg, root, prevStats, nextStats, dirtyFlag);
    outputHashes.set(pkg.relDir, outHash);
    const upToDate = !force && prev && prev.inputHash === inputHashes.get(pkg.relDir) && outHash !== null && prev.outputHash === outHash;
    if (!upToDate) (pkg.group === "sdk-ui" && dependedOn.has(pkg.relDir) ? stalePrereqs : staleLeaves).push(pkg);
  }

  const rebuilt = [];
  const usePkgCache = !force && runBuild === defaultRunBuild;
  for (const wave of [stalePrereqs, staleLeaves]) {
    if (!wave.length) continue;
    const toBuild = [];
    for (const pkg of wave) {
      const inHash = inputHashes.get(pkg.relDir);
      if (usePkgCache && tryRestorePkgDist(root, pkg, inHash)) {
        const outHash = packageOutputHash(pkg, root, {}, nextStats);
        if (outHash !== null) {
          outputHashes.set(pkg.relDir, outHash);
          cache.packages[pkg.relDir] = { inputHash: inHash, outputHash: outHash };
          continue;
        }
      }
      toBuild.push(pkg);
    }
    if (toBuild.length) {
      await runBuild(root, toBuild, { verbose, onProgress });
      for (const pkg of toBuild) {
        // Freshly built dist/ files: bypass prevStats so newly written files are always hashed from disk.
        const outHash = packageOutputHash(pkg, root, {}, nextStats);
        if (outHash === null) throw new Error(`build for ${pkg.relDir} did not produce expected dist/ output`);
        outputHashes.set(pkg.relDir, outHash);
        const inHash = inputHashes.get(pkg.relDir);
        cache.packages[pkg.relDir] = { inputHash: inHash, outputHash: outHash };
        if (runBuild === defaultRunBuild) storePkgDist(root, pkg, inHash);
        rebuilt.push(pkg.relDir);
      }
    }
    cache.fileStats = nextStats;
    writeCache(cacheFile, cache);
  }

  for (const relDir of Object.keys(cache.packages)) {
    if (!byRelDir.has(relDir)) delete cache.packages[relDir];
  }

  const packerHash = hashFiles(root, ["tools/pack-apps.mjs", "tools/app-version.mjs", "tools/listing.mjs"], prevStats, nextStats, dirtyFlag);
  const appsDir = join(root, "apps");
  const activeApps = pkgs.filter((p) => p.group === "apps" && existsSync(join(p.dir, "dist/manifest.json")));

  const usePackCache = !force && runPack === packAll && process.env.MINI_NO_CACHE !== "1";
  const packCacheDir = usePackCache ? join(getSharedCacheRoot(root), "js-pack-cache") : null;
  const nextPackInputs = new Map();
  const stalePackApps = [];
  const restored = [];
  for (const app of activeApps) {
    const manifest = JSON.parse(readFileSync(join(app.dir, "dist/manifest.json"), "utf8"));
    const distHash = outputHashes.get(app.relDir) ?? hashTree(join(app.dir, "dist"), root, new Set(), prevStats, nextStats, app.relDir, null, dirtyFlag);
    const listingHash = hashTree(join(app.dir, "listing"), root, new Set(), prevStats, nextStats, app.relDir, null, dirtyFlag) ?? "none";
    const packLevel = process.env.MINI_PACK_LEVEL ?? "9";
    const packInputHash = createHash("sha256").update(`${packerHash}\0${packLevel}\0${distHash}\0${listingHash}\0${appVersion(app.dir, manifest)}\0`).digest("hex");
    nextPackInputs.set(app.folder, { id: manifest.id, inputHash: packInputHash });

    const pkgPath = join(packagesDir, `${manifest.id}.minipkg`);
    const prev = cache.packs[app.folder];
    let pkgSha = null;
    if (existsSync(pkgPath)) {
      const st = lstatSync(pkgPath);
      pkgSha = hashFileCached(pkgPath, toPosix(relative(root, pkgPath)), st, prevStats, nextStats, false, root, "", packagesDir, `${manifest.id}.minipkg`, dirtyFlag).sha;
    }
    const upToDate = !force && prev && prev.id === manifest.id && prev.inputHash === packInputHash && pkgSha !== null && prev.pkgSha256 === pkgSha;
    if (!upToDate) {
      const cachedPkg = packCacheDir ? join(packCacheDir, `${manifest.id}-${packInputHash.slice(0, 24)}.minipkg`) : null;
      if (cachedPkg && existsSync(cachedPkg)) {
        try {
          mkdirSync(packagesDir, { recursive: true });
          rmSync(pkgPath, { force: true });
          try { linkSync(cachedPkg, pkgPath); } catch { copyFileSync(cachedPkg, pkgPath); }
          // Record the restore as a pack would. When the restored bytes equal the old ones the catalog is not stale,
          // so the pack loop below never refreshes this entry and every later build would restore it again.
          const st = lstatSync(pkgPath);
          const sha = hashFileCached(pkgPath, toPosix(relative(root, pkgPath)), st, {}, nextStats, false, root, "", packagesDir, `${manifest.id}.minipkg`).sha;
          cache.packs[app.folder] = { id: manifest.id, inputHash: packInputHash, pkgSha256: sha };
          dirtyFlag.changed = true;
          restored.push(app.folder);
          continue;
        } catch {}
      }
      stalePackApps.push(app.folder);
    }
  }

  const activeIds = new Set([...nextPackInputs.values()].map(({ id }) => id));
  const currentCatalogState = packagesStateHash(packagesDir, root, activeIds, prevStats, nextStats, dirtyFlag);
  const catalogStale = force || cache.packerHash !== packerHash || currentCatalogState === null || cache.catalogStateHash !== currentCatalogState;

  let packed = [];
  if (stalePackApps.length || catalogStale) {
    onProgress?.({ phase: "pack", count: stalePackApps.length });
    const catalogCache = force ? {} : { ...(cache.catalogEntries ?? {}) };
    const res = runPack({ appsDir, outDir: packagesDir, only: stalePackApps, activeIds, quiet: quiet || !verbose, catalogCache });
    if (res.problems.length) throw new Error(`pack-apps failed: ${res.problems.join("; ")}`);
    packed = res.packed.map((p) => p.name);
    const nextPacks = {};
    const prunedCatalogEntries = {};
    const storePackDir = runPack === packAll && process.env.MINI_NO_CACHE !== "1" ? join(getSharedCacheRoot(root), "js-pack-cache") : null;
    if (storePackDir) mkdirSync(storePackDir, { recursive: true });
    for (const [folder, info] of nextPackInputs) {
      const pkgPath = join(packagesDir, `${info.id}.minipkg`);
      if (existsSync(pkgPath)) {
        const st = lstatSync(pkgPath);
        const sha = hashFileCached(pkgPath, toPosix(relative(root, pkgPath)), st, {}, nextStats, false, root, "", packagesDir, `${info.id}.minipkg`).sha;
        nextPacks[folder] = { id: info.id, inputHash: info.inputHash, pkgSha256: sha };
        if (storePackDir) {
          const cachedPkg = join(storePackDir, `${info.id}-${info.inputHash.slice(0, 24)}.minipkg`);
          if (!existsSync(cachedPkg)) {
            const tmpPkg = `${cachedPkg}.${process.pid}.tmp`;
            try {
              try { linkSync(pkgPath, tmpPkg); } catch { copyFileSync(pkgPath, tmpPkg); }
              renameSync(tmpPkg, cachedPkg);
            } catch {
              rmSync(tmpPkg, { force: true });
            }
          }
        }
        const key = `${info.id}.minipkg:${sha}`;
        if (catalogCache[key]) prunedCatalogEntries[key] = catalogCache[key];
      }
    }
    cache.packs = nextPacks;
    cache.catalogEntries = prunedCatalogEntries;
    cache.packerHash = packerHash;
    cache.catalogStateHash = packagesStateHash(packagesDir, root, activeIds, {}, nextStats);
    cache.fileStats = nextStats;
    writeCache(cacheFile, cache);
  } else if (dirtyFlag.changed || Object.keys(nextStats).length !== Object.keys(prevStats).length) {
    // Persist refreshed fileStats only when something actually changed (skip disk write on clean no-op).
    cache.fileStats = nextStats;
    writeCache(cacheFile, cache);
  }

  const elapsedMs = Math.round(performance.now() - t0);
  const skippedAll = rebuilt.length === 0 && packed.length === 0 && !catalogStale;
  if (!quiet) {
    const secs = elapsedMs < 1000 ? `${elapsedMs}ms` : `${(elapsedMs / 1000).toFixed(2)}s`;
    if (skippedAll) {
      log(`build-js: up to date (${pkgs.length} packages, ${activeApps.length} apps) in ${secs}`);
    } else {
      const parts = [];
      if (rebuilt.length) parts.push(`rebuilt ${rebuilt.length} (${rebuilt.slice(0, 4).join(", ")}${rebuilt.length > 4 ? `, +${rebuilt.length - 4}` : ""})`);
      if (packed.length) parts.push(`packed ${packed.length}`);
      log(`build-js: ${parts.join(", ") || "updated catalog"} in ${secs}`);
    }
  }

  return {
    rebuilt,
    packed,
    restored,
    totalPackages: pkgs.length,
    totalApps: activeApps.length,
    skippedAll,
    elapsedMs,
  };
}

const isMain = (() => {
  if (!process.argv[1]) return false;
  const a = resolve(process.argv[1]);
  const b = resolve(fileURLToPath(import.meta.url));
  return process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b;
})();

if (isMain) {
  const force = process.argv.includes("--force") || process.env.MINI_BUILD_NO_CACHE === "1";
  const quiet = process.argv.includes("--quiet");
  const verbose = process.argv.includes("--verbose") || process.argv.includes("-v");
  buildJs({ force, quiet, verbose }).catch((e) => {
    console.error(e instanceof Error ? e.message : String(e));
    process.exit(1);
  });
}
