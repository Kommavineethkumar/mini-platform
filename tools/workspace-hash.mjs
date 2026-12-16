// Stat-accelerated transitive content hashing for JS/TS workspace packages.
// Shared by tools/typecheck.mjs and tools/test-js.mjs so unchanged packages hit cache in <1ms
// both within a worktree and across concurrent git worktrees.
import { createHash } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join, normalize, relative, sep } from "node:path";

const SKIP_DIRS = new Set(["node_modules", "dist", ".git", "target"]);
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
];

const toPosix = (p) => p.split(sep).join("/");

function hashFileCached(absPath, relKey, st, prevStats, nextStats, extractRefs, root, pkgRelDir, dirPath, fileName) {
  const mtimeMs = Math.trunc(st.mtimeMs);
  const size = st.size;
  const ino = st.ino ?? 0;
  const cached = prevStats[relKey];
  if (cached && cached[0] === mtimeMs && cached[1] === size && cached[2] === ino && (!extractRefs || Array.isArray(cached[4]))) {
    nextStats[relKey] = cached;
    return { sha: cached[3], refs: cached[4] ?? null };
  }
  const bytes = readFileSync(absPath);
  const sha = createHash("sha256").update(bytes).digest("hex");
  let refs = null;
  if (extractRefs && SOURCE_EXT.test(fileName)) {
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
  nextStats[relKey] = refs !== null ? [mtimeMs, size, ino, sha, refs] : [mtimeMs, size, ino, sha];
  return { sha, refs };
}

function hashTree(dir, root, skipDirs, prevStats, nextStats, pkgRelDir, onRefs) {
  if (!existsSync(dir)) return null;
  const h = createHash("sha256");
  const walk = (d) => {
    for (const name of readdirSync(d).sort()) {
      if (name === ".DS_Store" || skipDirs.has(name)) continue;
      const p = join(d, name);
      let st;
      try { st = lstatSync(p); } catch { continue; }
      const rel = toPosix(relative(dir, p));
      if (st.isSymbolicLink()) {
        h.update(`L\0${rel}\0${readlinkSync(p)}\0`);
      } else if (st.isDirectory()) {
        h.update(`D\0${rel}\0`);
        walk(p);
      } else if (st.isFile()) {
        const relKey = toPosix(relative(root, p));
        const { sha, refs } = hashFileCached(p, relKey, st, prevStats, nextStats, Boolean(onRefs), root, pkgRelDir, d, name);
        h.update(`F\0${rel}\0${st.size}\0${sha}\0`);
        if (onRefs && refs?.length) onRefs(refs);
      }
    }
  };
  walk(dir);
  return h.digest("hex");
}

function hashFiles(root, relPaths, prevStats, nextStats) {
  const h = createHash("sha256");
  for (const rel of relPaths) {
    const p = join(root, rel);
    const st = lstatSync(p, { throwIfNoEntry: false });
    if (!st || st.isDirectory()) {
      h.update(`M\0${rel}\0`);
      continue;
    }
    const { sha } = hashFileCached(p, rel, st, prevStats, nextStats, false, root, "", dirname(p), rel);
    h.update(`F\0${rel}\0${st.size}\0${sha}\0`);
  }
  return h.digest("hex");
}

export function loadStatCache(statCachePath) {
  try {
    const parsed = JSON.parse(readFileSync(statCachePath, "utf8"));
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed;
  } catch {}
  return {};
}

export function saveStatCache(statCachePath, nextStats) {
  try {
    mkdirSync(dirname(statCachePath), { recursive: true });
    const tmp = `${statCachePath}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(nextStats));
    renameSync(tmp, statCachePath);
  } catch {}
}

/**
 * Discover all JS/TS workspace packages and compute deterministic transitive input hashes.
 * Includes `test/` files (unlike build-js.mjs) so both typecheck and vitest invalidate accurately.
 */
export function discoverJsWorkspacePackages(root, { extraGlobalTag = "", statCachePath = null } = {}) {
  const prevStats = statCachePath ? loadStatCache(statCachePath) : {};
  const nextStats = {};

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
        slug: `${dir}-${name}`.replace(/[^A-Za-z0-9._-]/g, "_"),
        group,
        dir: pkgDir,
        name: json.name ?? `${dir}/${name}`,
        scripts: json.scripts ?? {},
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
      if (String(spec).startsWith("workspace:") && byName.has(depName)) {
        deps.add(byName.get(depName).relDir);
      }
    }
    const skip = pkg.group === "apps" ? new Set([...SKIP_DIRS, "listing"]) : SKIP_DIRS;
    const tree = hashTree(pkg.dir, root, skip, prevStats, nextStats, pkg.relDir, (refs) => {
      for (const candidate of refs) {
        if (candidate.startsWith("assets/")) assets.add(candidate);
        else if (candidate !== pkg.relDir && byRelDir.has(candidate)) deps.add(candidate);
      }
    });
    const extra = assets.size ? hashFiles(root, [...assets].sort(), prevStats, nextStats) : "";
    ownHashes.set(pkg.relDir, `${tree}\0${extra}`);
    pkg.deps = [...deps].sort();
  }

  const globalHash = createHash("sha256")
    .update(JSON.stringify([process.versions.node, process.platform, process.arch, extraGlobalTag]))
    .update(hashFiles(root, GLOBAL_INPUTS, prevStats, nextStats))
    .digest("hex");

  const inputHashes = new Map();
  const visiting = new Set();
  const resolveHash = (relDir) => {
    if (inputHashes.has(relDir)) return inputHashes.get(relDir);
    if (visiting.has(relDir)) return `cycle:${relDir}`;
    visiting.add(relDir);
    const h = createHash("sha256");
    h.update(`${globalHash}\0${relDir}\0${ownHashes.get(relDir)}\0`);
    for (const dep of byRelDir.get(relDir).deps) {
      h.update(`dep\0${dep}\0${resolveHash(dep)}\0`);
    }
    visiting.delete(relDir);
    const digest = h.digest("hex").slice(0, 32);
    inputHashes.set(relDir, digest);
    return digest;
  };

  for (const pkg of pkgs) {
    pkg.inputHash = resolveHash(pkg.relDir);
  }

  if (statCachePath) saveStatCache(statCachePath, nextStats);
  return pkgs;
}
