import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { permissionsOf, grown, check, main, update, readApps, LOCK } from './app-permissions.mjs';
import { appVersion } from './app-version.mjs';

const app = (version, caps) => ({ version, permissions: permissionsOf({ capabilities: caps }) });

test('permissions leave out the reason and ignore key order', () => {
  const a = permissionsOf({ capabilities: [{ id: 'net', reason: 'one', hosts: ['a'], mode: 'r' }] });
  const b = permissionsOf({ capabilities: [{ mode: 'r', hosts: ['a'], reason: 'two', id: 'net' }] });
  assert.deepEqual(a, b);
});

test('a new permission or changed limits count as grown; a removal does not', () => {
  const prev = permissionsOf({ capabilities: [{ id: 'net', hosts: ['a'] }, { id: 'kv' }] });
  assert.deepEqual(grown(prev, permissionsOf({ capabilities: [{ id: 'net', hosts: ['a'] }, { id: 'kv' }, { id: 'model' }] })), ['model']);
  assert.deepEqual(grown(prev, permissionsOf({ capabilities: [{ id: 'net', hosts: ['a', 'b'] }, { id: 'kv' }] })), ['net']);
  assert.deepEqual(grown(prev, permissionsOf({ capabilities: [{ id: 'kv' }] })), []);
});

test('a new permission fails until --update, which also says whose version to raise', () => {
  const lock = { 'dev.mini.x': app('1.0.0', [{ id: 'kv' }]) };
  const now = { 'dev.mini.x': app('1.0.0', [{ id: 'kv' }, { id: 'model' }]) };
  const problems = check(lock, now);
  assert.equal(problems.length, 1);
  assert.match(problems[0], /dev\.mini\.x.*model.*--update/);
  const { refused, raise, next } = update(lock, now);
  assert.deepEqual([refused, raise], [[], { 'dev.mini.x': ['model'] }]);
  assert.deepEqual(check(next, now), []);
});

test('a reworded reason at the same version passes', () => {
  const lock = { 'dev.mini.x': app('1.0.0', [{ id: 'kv', reason: 'old' }]) };
  assert.deepEqual(check(lock, { 'dev.mini.x': app('1.0.0', [{ id: 'kv', reason: 'new' }]) }), []);
});

test('a version changed by hand is named, with the way to raise it, and --update does not record it', () => {
  const lock = { 'dev.mini.x': app('1.0.0', [{ id: 'kv' }]) };
  const now = { 'dev.mini.x': app('1.1.0', [{ id: 'kv' }]) };
  assert.match(check(lock, now)[0], /by hand \(1\.0\.0 -> 1\.1\.0\).*app-version\.mjs raise/);
  assert.equal(update(lock, now).refused.length, 1);
});

test('--update raises the version of an app that asks for more, once, and records it', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mini-perms-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const dir = path.join(root, 'apps/x'), lock = path.join(root, 'lock.json');
  const put = (...ids) => fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify({ id: 'dev.mini.x', version: '1.4.2', publisher: { id: 'mini' }, capabilities: ids.map((id) => ({ id })) }));
  fs.mkdirSync(dir, { recursive: true });
  put('kv');
  assert.equal(main(['--update'], root, lock), 0);
  assert.equal(appVersion(dir), '1.4.2');
  put('kv', 'model');
  assert.equal(main([], root, lock), 1);
  assert.equal(main(['--update'], root, lock), 0);
  assert.equal(main(['--update'], root, lock), 0);
  assert.equal(appVersion(dir), '1.5.0');
  assert.equal(main([], root, lock), 0);
});

test('every built-in app in apps/ agrees with tools/app-permissions.lock.json', () => {
  const lock = JSON.parse(fs.readFileSync(LOCK, 'utf8'));
  assert.deepEqual(check(lock, readApps()), []);
});

test('every built-in app names its views in a shape Mini can install', () => {
  for (const dir of fs.readdirSync(new URL('../apps/', import.meta.url))) {
    const file = new URL(`../apps/${dir}/manifest.json`, import.meta.url);
    if (!fs.existsSync(file)) continue;
    // A merge can leave valid JSON with one view inside another: the app is then refused on every device.
    for (const view of JSON.parse(fs.readFileSync(file, 'utf8')).views ?? []) {
      assert.ok((view.slots ?? []).every((s) => typeof s === 'string'), `apps/${dir}/manifest.json: the slots of view "${view.id}" must all be names`);
    }
  }
});

test('no built-in app lists more actions than the host lets one install with', () => {
  const max = Number(/pub const MAX: usize = (\d+);/.exec(fs.readFileSync(new URL('../crates/mini-contract/src/invoke_scope.rs', import.meta.url), 'utf8'))?.[1]);
  const apps = new URL('../apps/', import.meta.url);
  assert.ok(max > 0);
  for (const name of fs.readdirSync(apps)) {
    const file = new URL(`${name}/manifest.json`, apps);
    if (!fs.existsSync(file)) continue;
    const listed = JSON.parse(fs.readFileSync(file, 'utf8')).capabilities?.find((c) => c.id === 'actions.invoke')?.actions?.length ?? 0;
    assert.ok(listed <= max, `${name} lists ${listed} actions; the host takes ${max}, so it could not be installed`);
  }
});
