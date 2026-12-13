#!/usr/bin/env node
// Incremental builder for Mini's JavaScript workspace (check-case, SDK/UI, apps, and .minipkg packing).
//
//   node tools/build-js.mjs [--force] [--quiet] [--verbose]
//
// Preserves `pnpm build` semantics while skipping packages whose transitive inputs and on-disk outputs are
// unchanged. Uses stat-accelerated SHA-256 hashing and direct parallel child execution (no noisy pnpm
// ANSI redraw spam) so no-op checks take <50ms and incremental builds stay under 2-3s.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, readlinkSync, renameSync, writeFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { delimiter, dirname, join, normalize, relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { checkCase } from "./check-case.mjs";
import { packAll } from "./pack-apps.mjs";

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
    const skip = pkg.group === "apps" ? new Set([...SKIP_DIRS, "listing"]) : SKIP_DIRS;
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

/** Run a single `vite build` package in-process via Vite's JS API (eliminates ~400ms Node+Vite CLI cold boot). */
let _viteModule;
async function runViteInProcess(root, pkg, verbose) {
  if (!_viteModule) {
    const viteEntry = join(root, "node_modules", "vite", "dist", "node", "index.js");
    _viteModule = await import(pathToFileURL(viteEntry).href);
  }
  const configFile = ["vite.config.ts", "vite.config.mts", "vite.config.js", "vite.config.mjs"]
    .map((f) => join(pkg.dir, f))
    .find(existsSync);
  if (!configFile) return false;
  await _viteModule.build({
    root: pkg.dir,
    configFile,
    logLevel: verbose ? "info" : "error",
  });
  return true;
}

/** Run a single workspace package's build script directly (no pnpm -r startup or ANSI spam). */
function runOnePackage(root, pkg, verbose) {
  return new Promise((resolvePromise, rejectPromise) => {
    const binDirs = [join(pkg.dir, "node_modules", ".bin"), join(root, "node_modules", ".bin")].filter(existsSync);
    const env = { ...process.env };
    const pathKey = Object.keys(env).find((k) => k.toLowerCase() === "path") ?? "PATH";
    env[pathKey] = [...binDirs, env[pathKey] ?? ""].join(delimiter);
    const child = spawn(pkg.buildScript, {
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

async function defaultRunBuild(root, selectedPkgs, { verbose = false, onProgress } = {}) {
  // For small incremental rebuilds (1-2 pure `vite build` packages), run Vite programmatically in-process
  // to skip ~400ms per-package Node + Vite CLI cold startup (apps/notes drops from ~1.0s to ~0.45s!).
  const allPlainVite =
    selectedPkgs.length <= 2 &&
    selectedPkgs.every((p) => p.buildScript?.trim() === "vite build") &&
    existsSync(join(root, "node_modules", "vite", "dist", "node", "index.js"));
  if (allPlainVite) {
    let done = 0;
    for (const pkg of selectedPkgs) {
      onProgress?.({ phase: "js", done, total: selectedPkgs.length, active: [pkg.relDir] });
      const ran = await runViteInProcess(root, pkg, verbose);
      if (!ran) await runOnePackage(root, pkg, verbose);
      done++;
      onProgress?.({ phase: "js", done, total: selectedPkgs.length, active: [] });
    }
    return;
  }

  const envConc = Number(process.env.MINI_BUILD_JS_CONCURRENCY);
  const concurrency = Number.isSafeInteger(envConc) && envConc > 0
    ? envConc
    : Math.max(4, Math.min(12, availableParallelism()));

  const total = selectedPkgs.length;
  let completed = 0;
  let idx = 0;
  let firstError = null;
  const active = new Set();

  const report = () => {
    onProgress?.({
      phase: "js",
      done: completed,
      total,
      active: [...active],
    });
  };
  report();

  const worker = async () => {
    while (!firstError) {
      const i = idx++;
      if (i >= total) return;
      const pkg = selectedPkgs[i];
      active.add(pkg.relDir);
      report();
      try {
        await runOnePackage(root, pkg, verbose);
        completed++;
      } catch (err) {
        firstError = firstError ?? err;
      } finally {
        active.delete(pkg.relDir);
        report();
      }
    }
  };

  await Promise.all(Array.from({ length: Math.min(concurrency, total) }, worker));
  if (firstError) throw firstError;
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
  for (const wave of [stalePrereqs, staleLeaves]) {
    if (!wave.length) continue;
    await runBuild(root, wave, { verbose, onProgress });
    for (const pkg of wave) {
      // Freshly built dist/ files: bypass prevStats so newly written files are always hashed from disk.
      const outHash = packageOutputHash(pkg, root, {}, nextStats);
      if (outHash === null) throw new Error(`build for ${pkg.relDir} did not produce expected dist/ output`);
      outputHashes.set(pkg.relDir, outHash);
      cache.packages[pkg.relDir] = { inputHash: inputHashes.get(pkg.relDir), outputHash: outHash };
      rebuilt.push(pkg.relDir);
    }
    cache.fileStats = nextStats;
    writeCache(cacheFile, cache);
  }

  for (const relDir of Object.keys(cache.packages)) {
    if (!byRelDir.has(relDir)) delete cache.packages[relDir];
  }

  const packerHash = hashFiles(root, ["tools/pack-apps.mjs", "tools/listing.mjs"], prevStats, nextStats, dirtyFlag);
  const appsDir = join(root, "apps");
  const activeApps = pkgs.filter((p) => p.group === "apps" && existsSync(join(p.dir, "dist/manifest.json")));

  const nextPackInputs = new Map();
  const stalePackApps = [];
  for (const app of activeApps) {
    const manifest = JSON.parse(readFileSync(join(app.dir, "dist/manifest.json"), "utf8"));
    const distHash = outputHashes.get(app.relDir) ?? hashTree(join(app.dir, "dist"), root, new Set(), prevStats, nextStats, app.relDir, null, dirtyFlag);
    const listingHash = hashTree(join(app.dir, "listing"), root, new Set(), prevStats, nextStats, app.relDir, null, dirtyFlag) ?? "none";
    const packInputHash = createHash("sha256").update(`${packerHash}\0${distHash}\0${listingHash}\0`).digest("hex");
    nextPackInputs.set(app.folder, { id: manifest.id, inputHash: packInputHash });

    const pkgPath = join(packagesDir, `${manifest.id}.minipkg`);
    const prev = cache.packs[app.folder];
    let pkgSha = null;
    if (existsSync(pkgPath)) {
      const st = lstatSync(pkgPath);
      pkgSha = hashFileCached(pkgPath, toPosix(relative(root, pkgPath)), st, prevStats, nextStats, false, root, "", packagesDir, `${manifest.id}.minipkg`, dirtyFlag).sha;
    }
    const upToDate = !force && prev && prev.id === manifest.id && prev.inputHash === packInputHash && pkgSha !== null && prev.pkgSha256 === pkgSha;
    if (!upToDate) stalePackApps.push(app.folder);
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
    for (const [folder, info] of nextPackInputs) {
      const pkgPath = join(packagesDir, `${info.id}.minipkg`);
      if (existsSync(pkgPath)) {
        const st = lstatSync(pkgPath);
        const sha = hashFileCached(pkgPath, toPosix(relative(root, pkgPath)), st, {}, nextStats, false, root, "", packagesDir, `${info.id}.minipkg`).sha;
        nextPacks[folder] = { id: info.id, inputHash: info.inputHash, pkgSha256: sha };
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
