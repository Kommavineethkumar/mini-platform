#!/usr/bin/env node
// The version of each built-in app, without a line that every branch changes.
//
//   node tools/app-version.mjs                               every app and its version now
//   node tools/app-version.mjs raise agent minor "Undo for tidied files"
//   node tools/app-version.mjs fold                          on main only: see below
//
// `version` in apps/<app>/manifest.json is where the count starts. Each change adds its own small file to apps/<app>/changes/
// (`raise` writes it: "minor: Undo for tidied files"), and the version is the one in the manifest raised by those files. So two
// branches that change the same app merge without a clash, and the version still goes up once for each.
// tools/pack-apps.mjs writes the result into the package: that is the version people install, and what updates compare.
//
// `fold` writes the versions of now into the manifests and takes the files away. The versions stay the same. It is housekeeping
// for when the folders get long, done on main on its own, never in a branch with other work.
// Why, and what to do in a merge: docs/dev/MERGING.md.
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const CHANGES = "changes";
const NOTE = /^(major|minor|patch): \S/;

/** The notes in an app's folder: `{ file, kind, text }`, by name. Throws on a file that is not one. */
export function changesOf(appDir) {
  const dir = join(appDir, CHANGES);
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((f) => f !== ".DS_Store").sort().map((file) => {
    const line = readFileSync(join(dir, file), "utf8").trim(), kind = NOTE.exec(line)?.[1];
    if (!kind || !file.endsWith(".md")) throw new Error(`${join(dir, file)} must be one line like "minor: What changed". Write it with: node tools/app-version.mjs raise <app> <major|minor|patch> "What changed"`);
    return { file, kind, text: line.slice(kind.length + 2) };
  });
}

/**
 * `base` raised by all of `kinds`, whatever order they came in. One more file always gives a higher version, so a version that
 * went out is never used for something else: after a minor change, the patches count from there (1.4.2, a minor and a patch: 1.5.1).
 */
export function raised(base, kinds) {
  if (!kinds.length) return base;
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(base);
  if (!m) throw new Error(`${base} is not a version like 1.2.3`);
  const count = (kind) => kinds.filter((k) => k === kind).length, [major, minor, patch] = ["major", "minor", "patch"].map(count);
  if (major) return `${Number(m[1]) + major}.${minor}.${patch}`;
  if (minor) return `${m[1]}.${Number(m[2]) + minor}.${patch}`;
  return `${m[1]}.${m[2]}.${Number(m[3]) + patch}`;
}

/** The version an app has now. `manifest` is its parsed manifest, read from the folder when it is left out. */
export function appVersion(appDir, manifest = JSON.parse(readFileSync(join(appDir, "manifest.json"), "utf8"))) {
  return raised(manifest.version, changesOf(appDir).map((c) => c.kind));
}

/** The text of a manifest with another version, and every other character as it was. */
export function withVersion(text, version) {
  const before = JSON.parse(text);
  if (before.version === version) return text;
  const next = text.replace(/("version"\s*:\s*")[^"]*"/, (_, start) => `${start}${version}"`);
  if (JSON.stringify(JSON.parse(next)) !== JSON.stringify({ ...before, version })) throw new Error(`${before.id}: "version" must stand before any other "version" in manifest.json`);
  return next;
}

/** Every built-in app: `{ dir, manifest }`, with the version it has now, by id. */
export function builtInApps(root = ROOT) {
  const apps = [];
  for (const name of readdirSync(join(root, "apps"))) {
    const dir = join(root, "apps", name), file = join(dir, "manifest.json");
    if (!existsSync(file)) continue;
    const manifest = JSON.parse(readFileSync(file, "utf8"));
    if (manifest.publisher?.id === "mini") apps.push({ dir, manifest: { ...manifest, version: appVersion(dir, manifest) } });
  }
  return apps.sort((a, b) => a.manifest.id.localeCompare(b.manifest.id));
}

/** Writes the file that raises an app's version, and returns its path. The end of the name is random: two branches never write the same one. */
export function raise(appDir, kind, text) {
  const line = `${kind}: ${text.replace(/\s+/g, " ").trim()}`;
  if (!NOTE.test(line)) throw new Error("Say major, minor or patch, and what changed in a few words.");
  if (!existsSync(join(appDir, "manifest.json"))) throw new Error(`${appDir} has no manifest.json`);
  const words = text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48).replace(/-+$/, "") || "change";
  const file = join(appDir, CHANGES, `${words}-${randomBytes(3).toString("hex")}.md`);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${line}\n`, { flag: "wx" });
  return file;
}

/** Writes each app's version of now into its manifest and removes its notes. Returns the apps that changed: `{ id, version }`. */
export function fold(root = ROOT) {
  const changed = [];
  for (const { dir, manifest } of builtInApps(root)) {
    if (!changesOf(dir).length) continue;
    const file = join(dir, "manifest.json");
    writeFileSync(file, withVersion(readFileSync(file, "utf8"), manifest.version));
    rmSync(join(dir, CHANGES), { recursive: true });
    changed.push({ id: manifest.id, version: manifest.version });
  }
  return changed;
}

async function main([command, ...args]) {
  if (!command) {
    for (const { dir, manifest } of builtInApps()) {
      const n = changesOf(dir).length;
      console.log(`${manifest.id} ${manifest.version}${n ? `  (${n} ${n === 1 ? "change" : "changes"} since the manifest's)` : ""}`);
    }
  } else if (command === "raise" && args.length === 3) {
    const dir = join(ROOT, "apps", args[0]);
    raise(dir, args[1], args[2]);
    console.log(`${args[0]} is ${appVersion(dir)} now. Commit the new file in apps/${args[0]}/${CHANGES}/ with your change.`);
  } else if (command === "fold" && !args.length) {
    const changed = fold();
    // The two other places that are written from the manifests, and that branches leave alone.
    const { record } = await import("./app-permissions.mjs");
    const { write } = await import("./build-actions-list.mjs");
    record();
    const pages = write();
    console.log(changed.length ? changed.map((a) => `${a.id} ${a.version}`).join("\n") : "No app had changes to fold.");
    if (pages.length) console.log(`${pages.length} pages of the list of actions were written again.`);
  } else {
    console.error('usage: node tools/app-version.mjs [raise <app> <major|minor|patch> "What changed" | fold]');
    process.exit(2);
  }
}

// Not awaited: `fold` loads app-permissions.mjs, which loads this file and would wait for it.
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main(process.argv.slice(2)).catch((e) => { console.error(e.message); process.exit(1); });
