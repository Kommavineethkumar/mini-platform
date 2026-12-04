#!/usr/bin/env node
// Incremental builder for Mini's JavaScript workspace (check-case, SDK/UI, apps, and .minipkg packing).
//
//   node tools/build-js.mjs [--force] [--quiet]
//
// Preserves `pnpm build` semantics while skipping packages whose transitive inputs and on-disk outputs are
// unchanged. Leaving untouched `ui/shell/dist/` and `packages/` unmodified avoids spurious `mini-host`
// recompilation and relinking in Cargo.
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, readlinkSync, renameSync, writeFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { dirname, join, normalize, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { RETIRED, packAll } from "./pack-apps.mjs";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const CACHE_VERSION = 1;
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
  "node_modules/.modules.yaml",
  "tools/build-js.mjs",
];
const REQUIRED_OUTPUT = { "sdk/js": "layout-edit.iife.js", "ui/shell": "index.html" };

const toPosix = (p) => p.split(sep).join("/");
const sha256File = (file) => createHash("sha256").update(readFileSync(file)).digest("hex");
const isPlainObject = (v) => Boolean(v) && typeof v === "object" && !Array.isArray(v);
const emptyCache = () => ({ version: CACHE_VERSION, packages: {}, packs: {}, packerHash: "", catalogStateHash: "" });

/** Deterministic content hash of all files under `dir`, or null if absent. Optionally invokes `onFile` per file. */
function hashTree(dir, skipDirs = new Set(), onFile) {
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
        const bytes = readFileSync(p);
        h.update(`F\0${rel}\0${bytes.length}\0`);
        h.update(bytes);
        if (onFile && !inTestDir) onFile(d, name, bytes);
      }
    }
  };
  walk(dir, false);
  return h.digest("hex");
}

function hashFiles(root, relPaths) {
  const h = createHash("sha256");
  for (const rel of relPaths) {
    const p = join(root, rel);
    if (!existsSync(p)) {
      h.update(`M\0${rel}\0`);
      continue;
    }
    const bytes = readFileSync(p);
    h.update(`F\0${rel}\0${bytes.length}\0`);
    h.update(bytes);
  }
  return h.digest("hex");
}

function discoverAndHashInputs(root) {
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
        retired: group === "apps" && Object.hasOwn(RETIRED, name),
        dir: pkgDir,
        name: json.name ?? `${dir}/${name}`,
        hasBuild: Boolean(json.scripts?.build),
        rawDeps: { ...json.dependencies, ...json.devDependencies },
      });
    }
  }

  const byName = new Map(pkgs.map((p) => [p.name, p]));
  const byRelDir = new Map(pkgs.map((p) => [p.relDir, p]));
  const ownHashes = new Map();

  // Single pass per package: hash own inputs and auto-detect cross-package relative imports.
  for (const pkg of pkgs) {
    const deps = new Set();
    for (const [depName, spec] of Object.entries(pkg.rawDeps)) {
      if (String(spec).startsWith("workspace:") && byName.has(depName)) deps.add(byName.get(depName).relDir);
    }
    const skip = pkg.group === "apps" ? new Set([...SKIP_DIRS, "listing"]) : SKIP_DIRS;
    ownHashes.set(
      pkg.relDir,
      hashTree(pkg.dir, skip, (dirPath, fileName, bytes) => {
        if (!SOURCE_EXT.test(fileName) || /\.(?:test|e2e)\./.test(fileName)) return;
        const text = bytes.toString("utf8");
        REL_REF_RE.lastIndex = 0;
        let m = REL_REF_RE.exec(text);
        while (m !== null) {
          const parts = toPosix(relative(root, normalize(join(dirPath, m[1])))).split("/");
          if (parts.length >= 2) {
            const candidate = `${parts[0]}/${parts[1]}`;
            if (candidate !== pkg.relDir && byRelDir.has(candidate)) deps.add(candidate);
          }
          m = REL_REF_RE.exec(text);
        }
      }),
    );
    pkg.deps = [...deps].sort();
  }

  // Release builds set VITE_MINI_RELEASE_REPO, which is embedded in About.
  const buildEnv = Object.keys(process.env).sort()
    .filter((name) => name === "NODE_ENV" || name.startsWith("VITE_"))
    .map((name) => [name, process.env[name]]);
  const globalHash = createHash("sha256")
    .update(JSON.stringify([CACHE_VERSION, process.versions.node, process.platform, process.arch, buildEnv]))
    .update(hashFiles(root, GLOBAL_INPUTS))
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

function packageOutputHash(pkg) {
  const marker = REQUIRED_OUTPUT[pkg.relDir] ?? (pkg.group === "apps" ? "manifest.json" : null);
  if (!marker) return "none";
  const dist = join(pkg.dir, "dist");
  return existsSync(join(dist, marker)) ? hashTree(dist) : null;
}

function packagesStateHash(outDir, activeIds) {
  const cat = join(outDir, "catalog.json");
  if (!existsSync(outDir) || !existsSync(cat)) return null;
  const h = createHash("sha256");
  for (const f of readdirSync(outDir).filter((n) => n.endsWith(".minipkg")).sort()) {
    if (!activeIds.has(f.slice(0, -".minipkg".length))) return null;
    h.update(`P\0${f}\0${sha256File(join(outDir, f))}\0`);
  }
  h.update(`C\0${sha256File(cat)}\0`);
  return h.digest("hex");
}

function readCache(cacheFile) {
  try {
    const data = JSON.parse(readFileSync(cacheFile, "utf8"));
    if (data?.version === CACHE_VERSION && isPlainObject(data.packages) && isPlainObject(data.packs)) return data;
  } catch {}
  return emptyCache();
}

function writeCache(cacheFile, cache) {
  mkdirSync(dirname(cacheFile), { recursive: true });
  const tmp = `${cacheFile}.${process.pid}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(cache, null, 2)}\n`);
  renameSync(tmp, cacheFile);
}

function defaultRunBuild(root, selectedPkgs) {
  const envConc = Number(process.env.MINI_BUILD_JS_CONCURRENCY);
  const concurrency = Number.isSafeInteger(envConc) && envConc > 0
    ? envConc
    : Math.max(4, Math.min(16, availableParallelism()));
  const args = ["-r", `--workspace-concurrency=${concurrency}`];
  for (const pkg of selectedPkgs) args.push("--filter", pkg.name);
  args.push("build");
  const res = spawnSync("pnpm", args, {
    cwd: root,
    stdio: "inherit",
    shell: process.platform === "win32",
  });
  if (res.error) throw res.error;
  if (res.status !== 0) throw new Error(`pnpm ${args.join(" ")} failed with exit code ${res.status}`);
}

function defaultRunCheckCase(root) {
  execFileSync(process.execPath, [join(root, "tools/check-case.mjs")], { cwd: root, stdio: "inherit" });
}

export function buildJs({
  root = REPO_ROOT,
  cacheFile = join(root, "node_modules/.cache/mini-build.json"),
  packagesDir = join(root, "packages"),
  force = false,
  quiet = false,
  runCheckCase = defaultRunCheckCase,
  runBuild = defaultRunBuild,
  runPack = packAll,
} = {}) {
  const log = (...a) => { if (!quiet) console.log(...a); };

  runCheckCase(root);

  const cache = force ? emptyCache() : readCache(cacheFile);
  const { pkgs, byRelDir, inputHashes } = discoverAndHashInputs(root);

  // Build shared SDK/UI prerequisites first. The shell and apps can share the next pass,
  // including when the shell imports an app's source directly.
  const buildPkgs = pkgs.filter((pkg) => pkg.hasBuild && !pkg.retired);
  const dependedOn = new Set(buildPkgs.flatMap((pkg) => pkg.deps));
  const stalePrereqs = [];
  const staleLeaves = [];
  const outputHashes = new Map();
  for (const pkg of buildPkgs) {
    const prev = cache.packages[pkg.relDir];
    const outHash = packageOutputHash(pkg);
    outputHashes.set(pkg.relDir, outHash);
    const upToDate = !force && prev && prev.inputHash === inputHashes.get(pkg.relDir) && outHash !== null && prev.outputHash === outHash;
    if (!upToDate) (pkg.group === "sdk-ui" && dependedOn.has(pkg.relDir) ? stalePrereqs : staleLeaves).push(pkg);
  }

  const rebuilt = [];
  for (const wave of [stalePrereqs, staleLeaves]) {
    if (!wave.length) continue;
    runBuild(root, wave);
    for (const pkg of wave) {
      const outHash = packageOutputHash(pkg);
      if (outHash === null) throw new Error(`build for ${pkg.relDir} did not produce expected dist/ output`);
      outputHashes.set(pkg.relDir, outHash);
      cache.packages[pkg.relDir] = { inputHash: inputHashes.get(pkg.relDir), outputHash: outHash };
      rebuilt.push(pkg.relDir);
    }
    writeCache(cacheFile, cache);
  }

  for (const relDir of Object.keys(cache.packages)) {
    if (!byRelDir.has(relDir)) delete cache.packages[relDir];
  }

  const packerHash = hashFiles(root, ["tools/pack-apps.mjs", "tools/listing.mjs"]);
  const appsDir = join(root, "apps");
  const activeApps = pkgs.filter((p) => p.group === "apps" && !p.retired && existsSync(join(p.dir, "dist/manifest.json")));

  const nextPackInputs = new Map();
  const stalePackApps = [];
  for (const app of activeApps) {
    const manifest = JSON.parse(readFileSync(join(app.dir, "dist/manifest.json"), "utf8"));
    const distHash = outputHashes.get(app.relDir) ?? hashTree(join(app.dir, "dist"));
    const listingHash = hashTree(join(app.dir, "listing")) ?? "none";
    const packInputHash = createHash("sha256").update(`${packerHash}\0${distHash}\0${listingHash}\0`).digest("hex");
    nextPackInputs.set(app.folder, { id: manifest.id, inputHash: packInputHash });

    const pkgPath = join(packagesDir, `${manifest.id}.minipkg`);
    const prev = cache.packs[app.folder];
    const pkgSha = existsSync(pkgPath) ? sha256File(pkgPath) : null;
    const upToDate = !force && prev && prev.id === manifest.id && prev.inputHash === packInputHash && pkgSha !== null && prev.pkgSha256 === pkgSha;
    if (!upToDate) stalePackApps.push(app.folder);
  }

  const activeIds = new Set([...nextPackInputs.values()].map(({ id }) => id));
  const currentCatalogState = packagesStateHash(packagesDir, activeIds);
  const catalogStale = force || cache.packerHash !== packerHash || currentCatalogState === null || cache.catalogStateHash !== currentCatalogState;

  let packed = [];
  if (stalePackApps.length || catalogStale) {
    const res = runPack({ appsDir, outDir: packagesDir, only: stalePackApps, activeIds, quiet });
    if (res.problems.length) throw new Error(`pack-apps failed: ${res.problems.join("; ")}`);
    packed = res.packed.map((p) => p.name);
    const nextPacks = {};
    for (const [folder, info] of nextPackInputs) {
      const pkgPath = join(packagesDir, `${info.id}.minipkg`);
      if (existsSync(pkgPath)) {
        nextPacks[folder] = { id: info.id, inputHash: info.inputHash, pkgSha256: sha256File(pkgPath) };
      }
    }
    cache.packs = nextPacks;
    cache.packerHash = packerHash;
    cache.catalogStateHash = packagesStateHash(packagesDir, activeIds);
    writeCache(cacheFile, cache);
  } else {
    log(`build-js: up to date (${pkgs.length} workspace packages, ${activeApps.length} packed apps)`);
  }

  return { rebuilt, packed, skippedAll: rebuilt.length === 0 && packed.length === 0 && !catalogStale };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const force = process.argv.includes("--force") || process.env.MINI_BUILD_NO_CACHE === "1";
  const quiet = process.argv.includes("--quiet");
  try {
    buildJs({ force, quiet });
  } catch (e) {
    console.error(e instanceof Error ? e.message : String(e));
    process.exit(1);
  }
}
