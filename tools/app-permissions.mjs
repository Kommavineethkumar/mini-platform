// Guard: a built-in app that asks for a new or wider permission must ship under a new version.
//
// Why: at startup Mini refreshes a built-in app whose package changed at the same version, but it skips the refresh when the
// new copy asks for more (that needs the person's OK), and updates are only offered for a higher version. So a permission
// added without a version bump strands every existing install on the old copy, silently: its new settings, views and Labs
// switches answer "Unknown setting". See `refresh_one_with_sha` in crates/mini-host/src/apps.rs.
//
// `tools/app-permissions.lock.json` records each built-in app's version and permissions. Check: `node tools/app-permissions.mjs`.
// After a version bump: `node tools/app-permissions.mjs --update` and commit the lock with the manifest.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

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

/** Every built-in app in `apps/`: `{ id: { version, permissions } }`. */
export function readApps(root = ROOT) {
  const apps = {};
  for (const dir of fs.readdirSync(path.join(root, 'apps')).sort()) {
    const file = path.join(root, 'apps', dir, 'manifest.json');
    if (!fs.existsSync(file)) continue;
    const m = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (m.publisher?.id !== 'mini') continue;
    apps[m.id] = { version: m.version, permissions: permissionsOf(m) };
  }
  return apps;
}

/** Problems between the lock and the apps as they are now. Empty when they agree. */
export function check(lock, apps) {
  const problems = [];
  for (const [id, now] of Object.entries(apps)) {
    const was = lock[id];
    if (!was) {
      problems.push(`${id} is not in the lock. Run: node tools/app-permissions.mjs --update`);
      continue;
    }
    if (was.version === now.version) {
      const more = grown(was.permissions, now.permissions);
      if (more.length) {
        problems.push(`${id} asks for new or changed permissions (${more.join(', ')}) at the same version ${now.version}. Existing installs will never get this copy. Raise its version in manifest.json, then run: node tools/app-permissions.mjs --update`);
      } else if (JSON.stringify(was.permissions) !== JSON.stringify(now.permissions)) {
        problems.push(`${id} dropped a permission; the lock is out of date. Run: node tools/app-permissions.mjs --update`);
      }
    } else {
      problems.push(`${id} is ${now.version} but the lock has ${was.version}. Run: node tools/app-permissions.mjs --update`);
    }
  }
  for (const id of Object.keys(lock)) if (!(id in apps)) problems.push(`${id} is in the lock but no longer in apps/. Run: node tools/app-permissions.mjs --update`);
  return problems;
}

/**
 * Rewrites the lock from the apps. Refuses when an app's permissions grew at an unchanged version, because writing the lock
 * then would hide exactly the mistake this guard exists for.
 */
export function update(lock, apps) {
  const refused = [];
  for (const [id, now] of Object.entries(apps)) {
    const was = lock[id];
    if (was && was.version === now.version && grown(was.permissions, now.permissions).length) refused.push(id);
  }
  return { refused, next: apps };
}

export function main(argv = process.argv.slice(2), root = ROOT, lockFile = LOCK) {
  const lock = fs.existsSync(lockFile) ? JSON.parse(fs.readFileSync(lockFile, 'utf8')) : {};
  const apps = readApps(root);
  if (argv.includes('--update')) {
    const { refused, next } = update(lock, apps);
    if (refused.length) {
      console.error(`Not updated: ${refused.join(', ')} asks for more at an unchanged version. Raise the version first.`);
      return 1;
    }
    fs.writeFileSync(lockFile, `${JSON.stringify(next, null, 2)}\n`);
    console.log(`Wrote ${path.relative(root, lockFile)} (${Object.keys(next).length} apps).`);
    return 0;
  }
  const problems = check(lock, apps);
  for (const p of problems) console.error(p);
  return problems.length ? 1 : 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exit(main());
