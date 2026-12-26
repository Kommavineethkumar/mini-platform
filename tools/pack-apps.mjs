#!/usr/bin/env node
// Zip every built app (apps/*/dist) into packages/.local/<appId>.minipkg and write packages/.local/catalog.json.
//
//   node tools/pack-apps.mjs [--apps notes,terminal] [--out packages/.local] [--quiet]
//
// Deterministic: entries sorted, fixed timestamps and attributes, level-9 deflate, so the same dist/ always gives the same
// bytes (and sha256). Full builds reconcile the output with the current app set. Explicit subset packs merge into it.
import { createHash } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { appVersion, withVersion } from "./app-version.mjs";
import { checkListing, describe as describeListing } from "./listing.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const workspaceApps = join(root, "apps");
// fflate is a devDependency of @mini/sdk (so no root change is needed): resolve it lazily so importing
// this module before `pnpm install` finishes (e.g. in a fresh worktree) never throws.
let _fflate;
function fflate() {
  if (!_fflate) _fflate = createRequire(join(root, "sdk/js/package.json"))("fflate");
  return _fflate;
}

// Retired package ids stay out of the catalog (PL-21). Voice Island (source folder removed) declared the same action ids as
// Voice 2.0 (`voiceisland.say.v1`, `voiceisland.stop.v1`), so offering it next to Voice hit `action_id_taken`. Copies already
// installed are moved to Voice + Island by the shell (ui/shell/src/state/islandMigration.ts), which needs only the new packages.
// packAll deletes these ids' .minipkg from the output folder, so a package left by an older checkout never reaches the catalog,
// including on a partial `--apps` run (which skips the general stale-package sweep).
export const RETIRED_PACKAGE_IDS = ["dev.mini.voice-island"];

const MAX_PACKAGE = 50 * 1024 * 1024;
// DOS timestamps carry no timezone; local-time constructor => identical bytes on every machine.
const FIXED_TIME = new Date(2020, 0, 1, 0, 0, 0);

const flag = (n) => process.argv.includes(`--${n}`);
const opt = (n) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : undefined; };

/** All regular files below `dir` as sorted posix-relative paths. Symlinks are an error (CONTRACT.md § 1). */
export function listFiles(dir) {
  const out = [];
  const walk = (d) => {
    for (const name of readdirSync(d).sort()) {
      if (name === ".DS_Store") continue;
      const p = join(d, name);
      const st = lstatSync(p);
      if (st.isSymbolicLink()) throw new Error(`${relative(dir, p)} is a symlink; packages must not contain symlinks`);
      if (st.isDirectory()) walk(p);
      else if (st.isFile()) out.push(relative(dir, p).split(sep).join("/"));
    }
  };
  walk(dir);
  return out.sort();
}

/** Throws with a readable message when the folder is not a valid package root. */
export function validateDist(_dist, files, manifest) {
  if (!files.includes("manifest.json")) throw new Error("no manifest.json");
  for (const f of files) if (f.startsWith("/") || f.split("/").includes("..") || f.includes("\\")) throw new Error(`bad path ${f}`);
  if (manifest.schema !== "mini.app/v1") throw new Error('manifest.schema must be "mini.app/v1"');
  if (!/^[a-z0-9.-]{3,100}$/.test(manifest.id ?? "")) throw new Error(`bad app id ${manifest.id}`);
  if (!/^\d+\.\d+\.\d+/.test(manifest.version ?? "")) throw new Error(`bad version ${manifest.version}`);
  if (manifest.entry?.ui && !files.includes(manifest.entry.ui)) throw new Error(`entry.ui ${manifest.entry.ui} is missing from dist`);
  if (manifest.entry?.worker && !files.includes(manifest.entry.worker)) throw new Error(`entry.worker ${manifest.entry.worker} is missing from dist`);
  if (manifest.entry?.widgetWorker && !files.includes(manifest.entry.widgetWorker)) throw new Error(`entry.widgetWorker ${manifest.entry.widgetWorker} is missing from dist`);
  if (manifest.icon && !files.includes(manifest.icon)) throw new Error(`icon ${manifest.icon} is missing from dist`);
}

/**
 * Deterministic zip of a dist folder. Returns the bytes.
 * `listingDir` (default: none) is a source folder `listing/` (listing.json and screenshots/) that is added to the package
 * under `listing/` unless dist already carries one. The listing rules (screenshots, sizes, alt text) are checked here
 * (tools/listing.mjs, shared with the host's install check).
 * `appDir` (default: none) is the app's source folder: its `changes/` raise the version in the package (tools/app-version.mjs).
 */
const PRECOMPRESSED = /\.(?:woff2|png|jpe?g|webp|avif|gz|br|mp3|ogg|mp4|webm)$/i;
function defaultPackLevel() {
  const n = Number(process.env.MINI_PACK_LEVEL);
  return Number.isInteger(n) && n >= 0 && n <= 9 ? n : 9;
}
const zipLevel = (name, lvl) => (PRECOMPRESSED.test(name) ? 0 : lvl);

export function packDir(dist, listingDir, appDir) {
  const files = listFiles(dist);
  const manifest = JSON.parse(readFileSync(join(dist, "manifest.json"), "utf8"));
  validateDist(dist, files, manifest);
  const lvl = defaultPackLevel();
  const entries = {};
  for (const f of files) entries[f] = [new Uint8Array(readFileSync(join(dist, f))), { level: zipLevel(f, lvl), mtime: FIXED_TIME }];
  const version = appDir ? appVersion(appDir, manifest) : manifest.version;
  if (version !== manifest.version) {
    entries["manifest.json"][0] = new TextEncoder().encode(withVersion(readFileSync(join(dist, "manifest.json"), "utf8"), version));
    manifest.version = version;
  }
  if (listingDir && existsSync(listingDir) && !files.some((f) => f.startsWith("listing/"))) {
    for (const f of listFiles(listingDir)) {
      const name = `listing/${f}`;
      entries[name] = [new Uint8Array(readFileSync(join(listingDir, f))), { level: zipLevel(name, lvl), mtime: FIXED_TIME }];
    }
  }
  const found = Object.entries(entries).filter(([name]) => name.startsWith("listing/")).map(([name, [b]]) => describeListing(name, b));
  try { checkListing(found); } catch (e) { throw new Error(`listing: ${e.message}`); }
  const bytes = fflate().zipSync(entries, { level: lvl, mtime: FIXED_TIME });
  if (bytes.length > MAX_PACKAGE) throw new Error(`package is ${bytes.length} bytes (max ${MAX_PACKAGE})`);
  return { bytes, manifest };
}

const sha256 = (b) => createHash("sha256").update(b).digest("hex");

function writeAtomic(file, data) {
  const bytes = typeof data === "string" ? Buffer.from(data) : data;
  try {
    if (readFileSync(file).equals(bytes)) return;
  } catch (e) {
    if (e?.code !== "ENOENT") throw e;
  }
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, bytes);
  renameSync(tmp, file);
}

/** Rebuild catalog.json from the .minipkg files in `outDir`. Optional `catalogCache` maps `<file>:<sha256>` -> entry to skip unzipping unchanged archives. */
export function buildCatalog(outDir, catalogCache) {
  const entries = [];
  for (const f of readdirSync(outDir).filter((f) => f.endsWith(".minipkg")).sort()) {
    const bytes = readFileSync(join(outDir, f));
    const digest = sha256(bytes);
    const cacheKey = `${f}:${digest}`;
    const cached = catalogCache && typeof catalogCache === "object" ? catalogCache[cacheKey] : undefined;
    if (cached && cached.sha256 === digest && cached.size === bytes.length && cached.manifest?.id) {
      entries.push(cached);
      continue;
    }
    const files = fflate().unzipSync(new Uint8Array(bytes), { filter: (x) => x.name === "manifest.json" || x.name.startsWith("listing/") });
    if (!files["manifest.json"]) { console.warn(`! ${f}: no manifest.json inside, skipped`); continue; }
    const manifest = JSON.parse(new TextDecoder().decode(files["manifest.json"]));
    const entry = { packageId: manifest.id, version: manifest.version, sha256: digest, size: bytes.length, manifest };
    // What the Library shows without opening the package (works offline): summary, keywords, screenshots (files stay in the package).
    let listing = null;
    try { listing = checkListing(Object.entries(files).filter(([n]) => n.startsWith("listing/")).map(([n, b]) => describeListing(n, b))); }
    catch (e) { console.warn(`! ${f}: ${e.message}`); }
    if (listing) entry.listing = listing;
    if (catalogCache && typeof catalogCache === "object") catalogCache[cacheKey] = entry;
    entries.push(entry);
  }
  entries.sort((a, b) => a.packageId.localeCompare(b.packageId));
  writeAtomic(join(outDir, "catalog.json"), `${JSON.stringify(entries, null, 2)}\n`);
  return entries;
}

// An incremental full build supplies all active IDs while packing only the changed apps.
export function packAll({ appsDir = workspaceApps, outDir = join(root, "packages", ".local"), only, activeIds, quiet = false, catalogCache } = {}) {
  mkdirSync(outDir, { recursive: true });
  const log = (...a) => { if (!quiet) console.log(...a); };
  const names = readdirSync(appsDir).filter((n) => !n.startsWith(".") && !n.startsWith("_") && lstatSync(join(appsDir, n)).isDirectory())
    .filter((n) => only ? only.includes(n) : appsDir !== workspaceApps || existsSync(join(appsDir, n, "manifest.json")));
  const packed = [];
  const problems = [];
  for (const id of RETIRED_PACKAGE_IDS) {
    const stale = join(outDir, `${id}.minipkg`);
    if (existsSync(stale)) { unlinkSync(stale); log(`- retired package ${id}: removed ${id}.minipkg`); }
  }
  for (const name of names) {
    const dist = join(appsDir, name, "dist");
    if (!existsSync(join(dist, "manifest.json"))) { log(`- ${name}: no dist/ (run its build first), skipped`); continue; }
    try {
      const { bytes, manifest } = packDir(dist, join(appsDir, name, "listing"), join(appsDir, name));
      writeAtomic(join(outDir, `${manifest.id}.minipkg`), bytes);
      packed.push({ name, id: manifest.id, version: manifest.version, size: bytes.length, sha256: sha256(bytes) });
      log(`+ ${manifest.id}@${manifest.version}  ${(bytes.length / 1024).toFixed(1)} KB  ${sha256(bytes).slice(0, 12)}`);
    } catch (e) { problems.push(`${name}: ${e.message}`); console.error(`x ${name}: ${e.message}`); }
  }
  if (only) for (const o of only) if (!names.includes(o)) { problems.push(`${o}: no such app folder`); console.error(`x ${o}: no such app folder`); }
  const keep = activeIds ?? (only ? undefined : new Set(packed.map((p) => p.id)));
  if (keep && !problems.length) {
    for (const f of readdirSync(outDir)) {
      if (!f.endsWith(".minipkg") || keep.has(f.slice(0, -".minipkg".length))) continue;
      unlinkSync(join(outDir, f));
      log(`- removed stale package ${f}`);
    }
  }
  const catalog = buildCatalog(outDir, catalogCache);
  log(`catalog.json: ${catalog.length} package${catalog.length === 1 ? "" : "s"}`);
  return { packed, catalog, problems };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const only = opt("apps")?.split(",").filter(Boolean);
  const { problems } = packAll({ only, outDir: opt("out") ? resolve(opt("out")) : undefined, quiet: flag("quiet") });
  if (problems.length) process.exit(1);
}
