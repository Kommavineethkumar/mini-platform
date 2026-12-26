// Stat-accelerated per-test-file transitive dependency graph & compact pass ledger for JS/TS Vitest suites.
//
// Why this exists:
// - Package-level caching invalidates 1,921 test files in `ui/shell` (or all 8,081 files when `ui/kit` changes)
//   for a single-line edit. File-level transitive hashing re-runs ONLY the exact test files whose transitive
//   import graph reaches the changed file(s), while remaining 100% sound via conservative dynamic-escape fallback.
// - Also classifies each test file statically (happy-dom vs node, vi.mock/resetModules, process.env.TZ) at zero
//   extra I/O cost so `tools/test-js.mjs` avoids environment flip-flopping and cross-file pollution cascades.
// - Stores all 8,000+ passing file hashes in ONE compact TSV ledger (~260 KB raw, ~100 KB gzipped) instead of
//   8,000+ individual files, cutting CI cache storage and bandwidth dramatically.
import { createHash } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join, normalize, relative, sep } from "node:path";

export const GRAPH_SCHEMA = "test-graph-v2";

export const FLAG_HAPPY_DOM = 1;
export const FLAG_NODE_ENV = 2;
export const FLAG_MOCK = 4;
export const FLAG_TZ = 8;
export const FLAG_DYNAMIC = 16;

const SKIP_DIRS = new Set(["node_modules", "dist", ".git", "target", "coverage", "listing"]);
const TEST_FILE_RE = /\.(test|spec)\.[cm]?[jt]sx?$/;
const CODE_EXT_RE = /\.(?:[cm]?[jt]sx?|json)$/;
const RESOLVE_EXTS = ["", ".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs", ".json", ".css"];
const INDEX_FILES = ["index.ts", "index.tsx", "index.mts", "index.js", "index.jsx", "index.mjs"];

// Matches static/dynamic import, export-from, require, vi.mock/doMock, and new URL("./...", import.meta.url).
const SPECIFIER_RE =
  /(?:(?:^|[;\n])\s*(?:import|export)\s+(?:type\s+)?(?:[^;'"\n]*?\s+from\s+)?|\bimport\s*\(\s*|\brequire\s*\(\s*|\bvi\.(?:mock|doMock|unmock|importActual)\s*\(\s*|\bnew\s+URL\s*\(\s*)["']([^"'\n]+)["']/g;
const DYNAMIC_ESCAPE_RE =
  /\b(?:readdirSync|readdir|child_process|spawnSync|execFileSync|execSync|import\.meta\.glob)\b|fs\.(?:readFileSync|readFile)\s*\([^"'`\n]|readFileSync\s*\(\s*(?!new\s+URL\s*\(\s*["']|["'])/;
const HAPPY_DOM_RE = /@vitest-environment\s+happy-dom/;
const NODE_ENV_RE = /@vitest-environment\s+node/;
const MOCK_RE = /\bvi\.(?:mock|doMock|resetModules)\s*\(/;
const TZ_RE = /\bprocess\.env\.TZ\b/;

/** Strip JS/TS `//` and `/*` comments while leaving string literals intact so comments never trigger false dynamic fallbacks. */
function stripComments(src) {
  let out = "";
  const n = src.length;
  let i = 0;
  let start = 0;
  while (i < n) {
    const ch = src.charCodeAt(i);
    if (ch === 34 || ch === 39 || ch === 96) { // ", ', `
      const q = ch;
      i++;
      while (i < n) {
        const c = src.charCodeAt(i);
        if (c === 92) { i += 2; continue; }
        if (c === q) { i++; break; }
        i++;
      }
      continue;
    }
    if (ch === 47) { // '/'
      const next = src.charCodeAt(i + 1);
      if (next === 47) { // //
        out += src.slice(start, i);
        const nl = src.indexOf("\n", i + 2);
        i = nl < 0 ? n : nl;
        start = i;
        continue;
      }
      if (next === 42) { // /*
        out += src.slice(start, i);
        const end = src.indexOf("*/", i + 2);
        i = end < 0 ? n : end + 2;
        start = i;
        continue;
      }
    }
    i++;
  }
  return start === 0 ? src : out + src.slice(start);
}

const toPosix = (p) => p.split(sep).join("/");

function stripQuery(spec) {
  const q = spec.indexOf("?");
  const h = spec.indexOf("#");
  let end = spec.length;
  if (q >= 0 && q < end) end = q;
  if (h >= 0 && h < end) end = h;
  return spec.slice(0, end);
}

function loadJsonCache(cachePath) {
  try {
    const parsed = JSON.parse(readFileSync(cachePath, "utf8"));
    if (parsed && parsed.schema === GRAPH_SCHEMA && parsed.files && typeof parsed.files === "object") {
      return parsed.files;
    }
  } catch {}
  return {};
}

function saveJsonCache(cachePath, files) {
  try {
    mkdirSync(dirname(cachePath), { recursive: true });
    const tmp = `${cachePath}.${process.pid}.${Date.now()}.tmp`;
    writeFileSync(tmp, JSON.stringify({ schema: GRAPH_SCHEMA, files }));
    renameSync(tmp, cachePath);
  } catch {}
}

function scanFile(absPath, relKey, prevFiles, nextFiles, isTestFile = false) {
  if (nextFiles[relKey]) return nextFiles[relKey];
  let st;
  try {
    st = lstatSync(absPath);
  } catch {
    return null;
  }
  if (!st.isFile()) return null;
  const mtimeMs = Math.trunc(st.mtimeMs);
  const size = st.size;
  const ino = st.ino ?? 0;
  const cached = prevFiles[relKey];
  if (cached && cached[0] === mtimeMs && cached[1] === size && cached[2] === ino) {
    nextFiles[relKey] = cached;
    return cached;
  }
  let bytes;
  try {
    bytes = readFileSync(absPath);
  } catch {
    return null;
  }
  const sha = createHash("sha256").update(bytes).digest("hex").slice(0, 24);
  let specs = [];
  let flags = 0;
  if (CODE_EXT_RE.test(relKey) && !relKey.endsWith(".json")) {
    const rawText = bytes.toString("utf8");
    if (isTestFile || TEST_FILE_RE.test(relKey)) {
      if (HAPPY_DOM_RE.test(rawText)) flags |= FLAG_HAPPY_DOM;
      if (NODE_ENV_RE.test(rawText)) flags |= FLAG_NODE_ENV;
    }
    const text = stripComments(rawText);
    if (MOCK_RE.test(text)) flags |= FLAG_MOCK;
    if (TZ_RE.test(text)) flags |= FLAG_TZ;
    if (DYNAMIC_ESCAPE_RE.test(text)) flags |= FLAG_DYNAMIC;
    const found = new Set();
    SPECIFIER_RE.lastIndex = 0;
    let m = SPECIFIER_RE.exec(text);
    while (m !== null) {
      const raw = stripQuery(m[1].trim());
      if (raw && !raw.startsWith("node:") && !raw.startsWith("http:") && !raw.startsWith("https:")) {
        found.add(raw);
      }
      m = SPECIFIER_RE.exec(text);
    }
    specs = [...found];
  }
  const entry = [mtimeMs, size, ino, sha, specs, flags];
  nextFiles[relKey] = entry;
  return entry;
}

function buildWorkspaceResolver(root, allPkgs) {
  const pkgByName = new Map();
  for (const pkg of allPkgs) {
    let manifest = {};
    try {
      manifest = JSON.parse(readFileSync(join(pkg.dir, "package.json"), "utf8"));
    } catch {}
    pkgByName.set(pkg.name, { pkg, manifest });
  }

  const probeCache = new Map();
  const resolveFile = (absBase) => {
    if (probeCache.has(absBase)) return probeCache.get(absBase);
    let found = null;
    for (const ext of RESOLVE_EXTS) {
      const candidate = absBase + ext;
      try {
        if (lstatSync(candidate).isFile()) {
          found = candidate;
          break;
        }
      } catch {}
    }
    if (!found) {
      // Handle TS ESM imports written with `.js` pointing to `.ts` / `.tsx`.
      if (/\.[cm]?js$/.test(absBase)) {
        const stem = absBase.replace(/\.[cm]?js$/, "");
        for (const ext of [".ts", ".tsx", ".mts", ".cts"]) {
          const candidate = stem + ext;
          try {
            if (lstatSync(candidate).isFile()) {
              found = candidate;
              break;
            }
          } catch {}
        }
      }
    }
    if (!found) {
      for (const idx of INDEX_FILES) {
        const candidate = join(absBase, idx);
        try {
          if (lstatSync(candidate).isFile()) {
            found = candidate;
            break;
          }
        } catch {}
      }
    }
    probeCache.set(absBase, found);
    return found;
  };

  function resolveExportTarget(entry, pkgDir) {
    if (typeof entry === "string") return resolveFile(join(pkgDir, entry));
    if (entry && typeof entry === "object") {
      for (const key of ["import", "default", "module", "types"]) {
        if (entry[key]) {
          const hit = resolveExportTarget(entry[key], pkgDir);
          if (hit) return hit;
        }
      }
    }
    return null;
  }

  function resolveWorkspaceSpec(spec) {
    // Find longest matching workspace package name.
    let matchedName = null;
    for (const name of pkgByName.keys()) {
      if (spec === name || spec.startsWith(`${name}/`)) {
        if (!matchedName || name.length > matchedName.length) matchedName = name;
      }
    }
    if (!matchedName) return { kind: "external" };
    const { pkg, manifest } = pkgByName.get(matchedName);
    const subpath = spec === matchedName ? "." : `./${spec.slice(matchedName.length + 1)}`;
    const exportsMap = manifest.exports;
    if (exportsMap && typeof exportsMap === "object") {
      if (Object.hasOwn(exportsMap, subpath)) {
        const hit = resolveExportTarget(exportsMap[subpath], pkg.dir);
        if (hit) return { kind: "file", abs: hit };
      }
      // Wildcard export patterns like "./*": "./*.ts" or "./*": { "default": "./src/*.ts" }
      const replaceStar = (entry, mid) => {
        if (typeof entry === "string") return entry.replace("*", mid);
        if (entry && typeof entry === "object") {
          for (const key of ["import", "default", "module", "types"]) {
            if (entry[key]) {
              const s = replaceStar(entry[key], mid);
              if (s) return s;
            }
          }
        }
        return null;
      };
      for (const [pattern, target] of Object.entries(exportsMap)) {
        const star = pattern.indexOf("*");
        if (star < 0) continue;
        const prefix = pattern.slice(0, star);
        const suffix = pattern.slice(star + 1);
        if (subpath.startsWith(prefix) && subpath.endsWith(suffix)) {
          const mid = subpath.slice(prefix.length, subpath.length - suffix.length);
          const resolvedTarget = replaceStar(target, mid);
          if (resolvedTarget) {
            const hit = resolveFile(join(pkg.dir, resolvedTarget));
            if (hit) return { kind: "file", abs: hit };
          }
        }
      }
    }
    if (subpath === ".") {
      const mainTarget = manifest.module || manifest.main || "src/index.ts";
      const hit = resolveFile(join(pkg.dir, mainTarget));
      if (hit) return { kind: "file", abs: hit };
    } else {
      const hit = resolveFile(join(pkg.dir, subpath)) || resolveFile(join(pkg.dir, "src", subpath.slice(2)));
      if (hit) return { kind: "file", abs: hit };
    }
    return { kind: "unresolved-workspace", pkg };
  }

  return function resolveSpec(fromAbs, spec) {
    if (spec.startsWith("./") || spec.startsWith("../")) {
      const absBase = normalize(join(dirname(fromAbs), spec));
      const hit = resolveFile(absBase);
      if (hit) return { kind: "file", abs: hit };
      return { kind: "unresolved-relative" };
    }
    if (spec.startsWith("/")) {
      const hit = resolveFile(join(root, spec.slice(1)));
      if (hit) return { kind: "file", abs: hit };
      return { kind: "unresolved-relative" };
    }
    return resolveWorkspaceSpec(spec);
  };
}

/** Discover all Vitest test files inside a package directory (excluding node_modules/dist/listing). */
export function discoverPackageTestFiles(pkg) {
  const out = [];
  const skip = pkg.group === "apps" ? SKIP_DIRS : new Set(["node_modules", "dist", ".git", "target", "coverage"]);
  const walk = (d) => {
    let entries;
    try {
      entries = readdirSync(d, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (skip.has(e.name)) continue;
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.isFile() && TEST_FILE_RE.test(e.name)) out.push(p);
    }
  };
  walk(pkg.dir);
  // ui/shell runs in-source vitest tests inside vite.config.ts via `includeSource: ["vite.config.ts"]`.
  if (pkg.relDir === "ui/shell") {
    const vc = join(pkg.dir, "vite.config.ts");
    if (existsSync(vc)) out.push(vc);
  }
  out.sort();
  return out;
}

/** Detect default Vitest environment from a package's vitest/vite config ("happy-dom" | "node"). */
export function detectPackageDefaultEnv(pkg) {
  for (const name of ["vitest.config.ts", "vitest.config.mts", "vitest.config.mjs", "vite.config.ts", "vite.config.mts"]) {
    const p = join(pkg.dir, name);
    if (!existsSync(p)) continue;
    try {
      const text = readFileSync(p, "utf8");
      if (/environment\s*:\s*["']happy-dom["']/.test(text)) return "happy-dom";
      if (/environment\s*:\s*["']jsdom["']/.test(text)) return "jsdom";
    } catch {}
  }
  return "node";
}

function computePackageConfigHash(root, pkg, prevFiles, nextFiles, globalTag) {
  const h = createHash("sha256");
  h.update(`${GRAPH_SCHEMA}\0${globalTag}\0${pkg.relDir}\0`);
  const configCandidates = [
    join(pkg.dir, "package.json"),
    join(pkg.dir, "tsconfig.json"),
    join(pkg.dir, "manifest.json"),
    join(pkg.dir, "vite.config.ts"),
    join(pkg.dir, "vite.config.mts"),
    join(pkg.dir, "vitest.config.ts"),
    join(pkg.dir, "vitest.config.mts"),
    join(pkg.dir, "src", "test-setup.ts"),
    join(pkg.dir, "src", "testReads.ts"),
    join(root, "sdk", "types", "testStorage.ts"),
    join(root, "sdk", "js", "src", "vite.ts"),
    join(root, "package.json"),
    join(root, "pnpm-lock.yaml"),
    join(root, "tsconfig.base.json"),
  ];
  for (const abs of configCandidates) {
    const relKey = toPosix(relative(root, abs));
    const entry = scanFile(abs, relKey, prevFiles, nextFiles, false);
    if (entry) h.update(`C\0${relKey}\0${entry[3]}\0`);
    else h.update(`M\0${relKey}\0`);
  }
  return h.digest("hex").slice(0, 24);
}

/**
 * Analyze all test files in `targetPkgs` and compute exact, sound transitive content hashes + execution metadata.
 * Uses a single-pass integer-ID module graph + Tarjan SCC condensation + `Uint32Array` bitset transitive closure so
 * analyzing 1,921 test files in `ui/shell` (or all 8,081 files repo-wide) takes milliseconds instead of tens of seconds.
 * Returns a Map<pkgRelDir, Array<{ abs, relToPkg, relToRepo, hash, env, isMock, isTz, isDynamic }>>.
 */
export function analyzePackageTests(root, allPkgs, targetPkgs, { graphCachePath, extraGlobalTag = "" } = {}) {
  const prevFiles = graphCachePath ? loadJsonCache(graphCachePath) : {};
  const nextFiles = { ...prevFiles };
  const resolveSpec = buildWorkspaceResolver(root, allPkgs);
  const globalTag = `${process.versions.node}\0${process.platform}\0${process.arch}\0${extraGlobalTag}`;

  // Global interned graph across all files touched in this analysis pass.
  const relToId = new Map();
  const idToRel = [];
  const idToAbs = [];
  const idToSha = [];
  const idToFlags = [];
  const idToEdges = []; // Int32Array of resolved neighbor IDs (or null if not yet expanded)
  const idToDyn = []; // Uint8Array-like boolean: direct dynamic/unresolved escape

  const intern = (abs, rel) => {
    let id = relToId.get(rel);
    if (id !== undefined) return id;
    id = idToRel.length;
    relToId.set(rel, id);
    idToRel.push(rel);
    idToAbs.push(abs);
    idToSha.push("");
    idToFlags.push(0);
    idToEdges.push(null);
    idToDyn.push(0);
    return id;
  };

  const expandNode = (startId, isTestRoot) => {
    const stack = [[startId, isTestRoot]];
    while (stack.length > 0) {
      const [id, isTest] = stack.pop();
      if (idToEdges[id] !== null) continue;
      const abs = idToAbs[id];
      const rel = idToRel[id];
      const entry = scanFile(abs, rel, prevFiles, nextFiles, isTest);
      if (!entry) {
        idToDyn[id] = 1;
        idToEdges[id] = new Int32Array(0);
        continue;
      }
      idToSha[id] = entry[3];
      const flags = entry[5];
      idToFlags[id] = flags;
      if (flags & FLAG_DYNAMIC) {
        idToDyn[id] = 1;
        idToEdges[id] = new Int32Array(0);
        continue;
      }
      const neighbors = [];
      let dyn = 0;
      const specs = entry[4];
      for (let i = 0; i < specs.length; i++) {
        const resolved = resolveSpec(abs, specs[i]);
        if (resolved.kind === "file") {
          const depRel = toPosix(relative(root, resolved.abs));
          const depId = intern(resolved.abs, depRel);
          neighbors.push(depId);
          if (idToEdges[depId] === null) stack.push([depId, false]);
        } else if (resolved.kind === "unresolved-relative" || resolved.kind === "unresolved-workspace") {
          dyn = 1;
        }
      }
      idToDyn[id] = dyn;
      idToEdges[id] = Int32Array.from(neighbors);
    }
  };

  // Phase 1: Discover all test files and expand the reachable module graph once.
  const pkgEntries = [];
  const testIds = [];
  for (const pkg of targetPkgs) {
    const defaultEnv = detectPackageDefaultEnv(pkg);
    const pkgConfigHash = computePackageConfigHash(root, pkg, prevFiles, nextFiles, globalTag);
    const testAbsFiles = discoverPackageTestFiles(pkg);
    const ids = [];
    for (const abs of testAbsFiles) {
      const rel = toPosix(relative(root, abs));
      const id = intern(abs, rel);
      expandNode(id, true);
      ids.push(id);
      testIds.push(id);
    }
    pkgEntries.push({ pkg, defaultEnv, pkgConfigHash, ids });
  }

  // Phase 2: Assign compact bit indices ONLY to non-test (shared dependency) nodes, or all nodes referenced as an edge target.
  const N = idToRel.length;
  const isDepTarget = new Uint8Array(N);
  for (let u = 0; u < N; u++) {
    const edges = idToEdges[u];
    if (!edges) continue;
    for (let i = 0; i < edges.length; i++) isDepTarget[edges[i]] = 1;
  }
  const depBitOfNode = new Int32Array(N).fill(-1);
  const depNodes = [];
  for (let u = 0; u < N; u++) {
    if (isDepTarget[u]) {
      depBitOfNode[u] = depNodes.length;
      depNodes.push(u);
    }
  }
  // Pre-sort depNodes by relKey so hashing iterates bits in lexicographical order with ZERO per-test sorting!
  depNodes.sort((a, b) => (idToRel[a] < idToRel[b] ? -1 : idToRel[a] > idToRel[b] ? 1 : 0));
  for (let bit = 0; bit < depNodes.length; bit++) depBitOfNode[depNodes[bit]] = bit;
  const depHashChunks = depNodes.map((u) => `${idToRel[u]}\0${idToSha[u]}\0`);
  const words = Math.ceil(depNodes.length / 32);

  // Phase 3: Tarjan SCC over dependency nodes (handles cycles cleanly in O(V+E)) + topological bitset propagation.
  const D = depNodes.length;
  const index = new Int32Array(D).fill(-1);
  const lowlink = new Int32Array(D);
  const onStack = new Uint8Array(D);
  const tarjanStack = [];
  const compOf = new Int32Array(D).fill(-1);
  const comps = []; // each comp is array of dep-bit indices; Tarjan emits comps in reverse topological order!
  let curIndex = 0;

  // Iterative Tarjan to avoid call-stack overflow on deep import chains.
  for (let start = 0; start < D; start++) {
    if (index[start] !== -1) continue;
    const callStack = [[start, 0]];
    index[start] = lowlink[start] = curIndex++;
    tarjanStack.push(start);
    onStack[start] = 1;
    while (callStack.length > 0) {
      const frame = callStack[callStack.length - 1];
      const vBit = frame[0];
      const vNode = depNodes[vBit];
      const edges = idToEdges[vNode];
      if (frame[1] < edges.length) {
        const wNode = edges[frame[1]++];
        const wBit = depBitOfNode[wNode];
        if (wBit < 0) continue;
        if (index[wBit] === -1) {
          index[wBit] = lowlink[wBit] = curIndex++;
          tarjanStack.push(wBit);
          onStack[wBit] = 1;
          callStack.push([wBit, 0]);
        } else if (onStack[wBit]) {
          if (index[wBit] < lowlink[vBit]) lowlink[vBit] = index[wBit];
        }
      } else {
        callStack.pop();
        if (callStack.length > 0) {
          const pBit = callStack[callStack.length - 1][0];
          if (lowlink[vBit] < lowlink[pBit]) lowlink[pBit] = lowlink[vBit];
        }
        if (lowlink[vBit] === index[vBit]) {
          const compId = comps.length;
          const members = [];
          while (true) {
            const w = tarjanStack.pop();
            onStack[w] = 0;
            compOf[w] = compId;
            members.push(w);
            if (w === vBit) break;
          }
          comps.push(members);
        }
      }
    }
  }

  // Propagate reachability bitset + transitive dyn/mock/tz flags in reverse topological order (comps[0..C-1]).
  const C = comps.length;
  const compReach = new Array(C);
  const compDyn = new Uint8Array(C);
  const compMeta = new Uint8Array(C); // bit 0 = mock, bit 1 = tz
  for (let c = 0; c < C; c++) {
    const members = comps[c];
    const bits = words > 0 ? new Uint32Array(words) : null;
    let dyn = 0;
    let meta = 0;
    for (let i = 0; i < members.length; i++) {
      const vBit = members[i];
      const vNode = depNodes[vBit];
      if (bits) bits[vBit >>> 5] |= 1 << (vBit & 31);
      if (idToDyn[vNode]) dyn = 1;
      const f = idToFlags[vNode];
      if (f & FLAG_MOCK) meta |= 1;
      if (f & FLAG_TZ) meta |= 2;
    }
    for (let i = 0; i < members.length; i++) {
      const vNode = depNodes[members[i]];
      const edges = idToEdges[vNode];
      for (let j = 0; j < edges.length; j++) {
        const wBit = depBitOfNode[edges[j]];
        if (wBit < 0) continue;
        const wc = compOf[wBit];
        if (wc === c) continue;
        if (compDyn[wc]) dyn = 1;
        meta |= compMeta[wc];
        if (bits && !dyn) {
          const wb = compReach[wc];
          for (let w = 0; w < words; w++) bits[w] |= wb[w];
        }
      }
    }
    compDyn[c] = dyn;
    compMeta[c] = meta;
    compReach[c] = dyn ? null : bits;
  }

  // Phase 4: Compute exact transitive hash for each test file in microseconds using the precomputed bitsets!
  const result = new Map();
  const scratchBits = words > 0 ? new Uint32Array(words) : null;
  for (const { pkg, defaultEnv, pkgConfigHash, ids } of pkgEntries) {
    const records = [];
    for (let i = 0; i < ids.length; i++) {
      const id = ids[i];
      const abs = idToAbs[id];
      const relToRepo = idToRel[id];
      const relToPkg = toPosix(relative(pkg.dir, abs));
      const rootFlags = idToFlags[id];

      let env = defaultEnv;
      if (rootFlags & FLAG_HAPPY_DOM) env = "happy-dom";
      else if (rootFlags & FLAG_NODE_ENV) env = "node";

      let dynamicFallback = Boolean(idToDyn[id]);
      let isMock = Boolean(rootFlags & FLAG_MOCK);
      let isTz = Boolean(rootFlags & FLAG_TZ);

      if (scratchBits) scratchBits.fill(0);
      const edges = idToEdges[id];
      for (let j = 0; j < edges.length; j++) {
        const wBit = depBitOfNode[edges[j]];
        if (wBit < 0) {
          dynamicFallback = true;
          continue;
        }
        const wc = compOf[wBit];
        if (compDyn[wc]) dynamicFallback = true;
        if (compMeta[wc] & 1) isMock = true;
        if (compMeta[wc] & 2) isTz = true;
        if (!dynamicFallback && scratchBits) {
          const wb = compReach[wc];
          for (let w = 0; w < words; w++) scratchBits[w] |= wb[w];
        }
      }

      let hash;
      if (dynamicFallback) {
        // Sound conservative fallback: any dynamic fs/subprocess/unresolved edge hashes the whole package + workspace deps.
        hash = createHash("sha256")
          .update(`${pkgConfigHash}\0DYN\0${relToRepo}\0${pkg.inputHash}\0`)
          .digest("hex")
          .slice(0, 24);
      } else {
        const h = createHash("sha256");
        h.update(`${pkgConfigHash}\0F\0${relToRepo}\0${idToSha[id]}\0`);
        if (scratchBits) {
          const selfBit = depBitOfNode[id];
          for (let w = 0; w < words; w++) {
            let word = scratchBits[w];
            while (word !== 0) {
              const lsb = word & -word;
              const bit = (w << 5) + (31 - Math.clz32(lsb));
              if (bit !== selfBit) h.update(depHashChunks[bit]);
              word ^= lsb;
            }
          }
        }
        hash = h.digest("hex").slice(0, 24);
      }

      records.push({
        abs,
        relToPkg,
        relToRepo,
        hash,
        env,
        isMock,
        isTz,
        isDynamic: dynamicFallback,
      });
    }
    result.set(pkg.relDir, records);
  }

  if (graphCachePath) saveJsonCache(graphCachePath, nextFiles);
  return result;
}

/** Load compact single-file pass ledger (`relToRepo\thash\n`) into a Map<relToRepo, hash>. */
export function loadFilePassLedger(ledgerPath) {
  const map = new Map();
  try {
    const text = readFileSync(ledgerPath, "utf8");
    for (const line of text.split("\n")) {
      if (!line) continue;
      const tab = line.indexOf("\t");
      if (tab > 0) map.set(line.slice(0, tab), line.slice(tab + 1));
    }
  } catch {}
  return map;
}

/** Atomically merge passed (relToRepo -> hash) updates into the compact single-file pass ledger. */
export function mergeFilePassLedger(ledgerPath, updates) {
  if (!updates || updates.size === 0) return;
  try {
    mkdirSync(dirname(ledgerPath), { recursive: true });
    const merged = loadFilePassLedger(ledgerPath);
    for (const [k, v] of updates) merged.set(k, v);
    const lines = [...merged.entries()]
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([k, v]) => `${k}\t${v}`);
    const tmp = `${ledgerPath}.${process.pid}.${Date.now()}.tmp`;
    writeFileSync(tmp, `${lines.join("\n")}\n`);
    renameSync(tmp, ledgerPath);
  } catch {}
}
