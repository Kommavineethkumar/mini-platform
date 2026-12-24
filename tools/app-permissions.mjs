// Guard: a built-in app that asks for a new or wider permission must ship under a new version.
//
// Why: at startup Mini refreshes a built-in app whose package changed at the same version, but it skips the refresh when the
// new copy asks for more (that needs the person's OK), and updates are only offered for a higher version. So a permission
// added without a version bump strands every existing install on the old copy, silently: its new settings, views and Labs
// switches answer "Unknown setting". See `refresh_one_with_sha` in crates/mini-host/src/apps.rs.
//
// `tools/app-permissions.lock.json` records each built-in app's permissions, and the version its manifest starts from.
// Check: `node tools/app-permissions.mjs`. After you add a permission: `node tools/app-permissions.mjs --update`. It writes the
// lock and raises the app's version (tools/app-version.mjs). Commit both with the manifest.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { builtInApps, raise } from './app-version.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const LOCK = path.join(ROOT, 'tools', 'app-permissions.lock.json');

/** Sorts object keys so two permission records compare by content, not key order. */
function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map((k) => [k, canonical(value[k])]));
  return value;
}

/** A manifest's permissions as the host compares them (`caps_of`): id -> limits, with the person-facing reason left out. */
export function permissionsOf(manifest) {
  const out = {};
  for (const cap of manifest.capabilities ?? []) {
    if (typeof cap?.id !== 'string') continue;
    const { id, reason: _reason, ...limits } = cap;
    out[id] = canonical(limits);
  }
  return Object.fromEntries(Object.keys(out).sort().map((k) => [k, out[k]]));
}

/** Permission ids that are new in `next`, or whose limits changed (the host may count that as wider). Removals are fine. */
export function grown(prev, next) {
  return Object.keys(next).filter((id) => !(id in prev) || JSON.stringify(prev[id]) !== JSON.stringify(next[id]));
}

/** Every built-in app in `apps/`: `{ id: { version, permissions } }`. The version is the manifest's own, without the changes since. */
export function readApps(root = ROOT) {
  const byFolder = builtInApps(root).sort((a, b) => (a.dir < b.dir ? -1 : 1));
  return Object.fromEntries(byFolder.map(({ dir, manifest }) => [manifest.id, { version: JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8')).version, permissions: permissionsOf(manifest) }]));
}

/** An app whose `version` was changed in its manifest: two branches that do that clash, so a file in `changes/` raises it. */
const handRaised = (id, was, now) => `${id}: "version" in manifest.json is changed by hand (${was.version} -> ${now.version}). Put ${was.version} back and run: node tools/app-version.mjs raise <app> <major|minor|patch> "What changed" (docs/dev/MERGING.md)`;

/** Problems between the lock and the apps as they are now. Empty when they agree. */
export function check(lock, apps) {
  const problems = [];
  for (const [id, now] of Object.entries(apps)) {
    const was = lock[id];
    if (!was) {
      problems.push(`${id} is not in the lock. Run: node tools/app-permissions.mjs --update`);
      continue;
    }
    if (was.version !== now.version) problems.push(handRaised(id, was, now));
    const more = grown(was.permissions, now.permissions);
    if (more.length) {
      problems.push(`${id} asks for new or changed permissions (${more.join(', ')}). Existing installs only get them with a higher version. Run: node tools/app-permissions.mjs --update (it raises the version too)`);
    } else if (JSON.stringify(was.permissions) !== JSON.stringify(now.permissions)) {
      problems.push(`${id} dropped a permission; the lock is out of date. Run: node tools/app-permissions.mjs --update`);
    }
  }
  for (const id of Object.keys(lock)) if (!(id in apps)) problems.push(`${id} is in the lock but no longer in apps/. Run: node tools/app-permissions.mjs --update`);
  return problems;
}

/**
 * What `--update` does: the new lock, the apps whose permissions grew (`raise`: id -> the permissions), whose version has to go up
 * in the same step, and what stops it (`refused`).
 */
export function update(lock, apps) {
  const refused = [], raise = {};
  for (const [id, now] of Object.entries(apps)) {
    const was = lock[id];
    if (!was) continue;
    if (was.version !== now.version) refused.push(handRaised(id, was, now));
    const more = grown(was.permissions, now.permissions);
    if (more.length) raise[id] = more;
  }
  return { refused, raise, next: apps };
}

const readLock = (file) => (fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {});
const writeLock = (file, apps) => fs.writeFileSync(file, `${JSON.stringify(apps, null, 2)}\n`);

/** After `fold` (tools/app-version.mjs): the versions in the lock follow the manifests. Permissions are not touched here. */
export function record(root = ROOT, lockFile = LOCK) {
  const apps = readApps(root), lock = readLock(lockFile);
  writeLock(lockFile, Object.fromEntries(Object.entries(lock).map(([id, was]) => [id, { ...was, version: apps[id]?.version ?? was.version }])));
}

export function main(argv = process.argv.slice(2), root = ROOT, lockFile = LOCK) {
  const lock = readLock(lockFile);
  const apps = readApps(root);
  if (argv.includes('--update')) {
    const { refused, raise: toRaise, next } = update(lock, apps);
    if (refused.length) {
      console.error(`Not updated.\n${refused.join('\n')}`);
      return 1;
    }
    for (const { dir, manifest } of builtInApps(root)) {
      const more = toRaise[manifest.id];
      if (more) console.log(`Raised ${manifest.id}: ${path.relative(root, raise(dir, 'minor', `Asks for ${more.join(', ')}`))}`);
    }
    writeLock(lockFile, next);
    console.log(`Wrote ${path.relative(root, lockFile)} (${Object.keys(next).length} apps).`);
    return 0;
  }
  const problems = check(lock, apps);
  for (const p of problems) console.error(p);
  return problems.length ? 1 : 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exit(main());
