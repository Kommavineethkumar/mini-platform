import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { permissionsOf, grown, check, update, readApps, LOCK } from './app-permissions.mjs';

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

test('a permission added at the same version fails and names the app and permission', () => {
  const problems = check({ 'dev.mini.x': app('1.0.0', [{ id: 'kv' }]) }, { 'dev.mini.x': app('1.0.0', [{ id: 'kv' }, { id: 'model' }]) });
  assert.equal(problems.length, 1);
  assert.match(problems[0], /dev\.mini\.x.*model.*same version 1\.0\.0/);
});

test('a reworded reason at the same version passes', () => {
  const lock = { 'dev.mini.x': app('1.0.0', [{ id: 'kv', reason: 'old' }]) };
  assert.deepEqual(check(lock, { 'dev.mini.x': app('1.0.0', [{ id: 'kv', reason: 'new' }]) }), []);
});

test('a version bump passes only once the lock is updated', () => {
  const lock = { 'dev.mini.x': app('1.0.0', [{ id: 'kv' }]) };
  const now = { 'dev.mini.x': app('1.1.0', [{ id: 'kv' }, { id: 'model' }]) };
  assert.equal(check(lock, now).length, 1);
  const { refused, next } = update(lock, now);
  assert.deepEqual(refused, []);
  assert.deepEqual(check(next, now), []);
});

test('--update refuses to record permissions that grew at the same version', () => {
  const lock = { 'dev.mini.x': app('1.0.0', [{ id: 'kv' }]) };
  assert.deepEqual(update(lock, { 'dev.mini.x': app('1.0.0', [{ id: 'kv' }, { id: 'model' }]) }).refused, ['dev.mini.x']);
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
