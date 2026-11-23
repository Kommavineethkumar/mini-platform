import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { compare, applyUpdate, countClippy, countBiome } from './lint-ratchet.mjs';

test('equal counts: nothing worse, nothing better', () => {
  assert.deepEqual(compare({ a: 2, b: 1 }, { a: 2, b: 1 }), { worse: [], better: [] });
});

test('a higher count is worse', () => {
  assert.deepEqual(compare({ a: 2 }, { a: 3 }).worse, ['a']);
});

test('a rule absent from the baseline is worse', () => {
  assert.deepEqual(compare({ a: 1 }, { a: 1, b: 1 }).worse, ['b']);
});

test('a lower count (or a vanished rule) is better', () => {
  assert.deepEqual(compare({ a: 3 }, { a: 1 }).better, ['a']);
  assert.deepEqual(compare({ a: 3, b: 1 }, { a: 3 }), { worse: [], better: ['b'] });
});

function tmpFile(name) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lint-ratchet-'));
  return path.join(dir, name);
}

test('--update with a higher count leaves the file untouched and fails', () => {
  const file = tmpFile('baseline.json');
  const original = JSON.stringify({ biome: { a: 2 }, clippy: { c: 1 } }, null, 2) + '\n';
  fs.writeFileSync(file, original);
  const r = applyUpdate(file, { biome: { a: 3 }, clippy: { c: 1 } });
  assert.equal(r.ok, false);
  assert.deepEqual(r.worse, ['biome:a']);
  assert.equal(fs.readFileSync(file, 'utf8'), original);
});

test('--update with only lower counts rewrites sorted and drops zeroed rules', () => {
  const file = tmpFile('baseline.json');
  fs.writeFileSync(file, JSON.stringify({ biome: { a: 5, b: 2 }, clippy: { c: 1 } }));
  const r = applyUpdate(file, { biome: { a: 4 }, clippy: {} });
  assert.equal(r.ok, true);
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { biome: { a: 4 }, clippy: {} });
});

test('--update creates the baseline when none exists', () => {
  const file = tmpFile('baseline.json');
  const r = applyUpdate(file, { biome: { z: 1, a: 2 }, clippy: { y: 3 } });
  assert.equal(r.ok, true);
  const text = fs.readFileSync(file, 'utf8');
  assert.deepEqual(Object.keys(JSON.parse(text).biome), ['a', 'z']);
});

test('countClippy de-duplicates per lint+file+line+column and ignores non-lints', () => {
  const msg = (code, line, level = 'warning') =>
    JSON.stringify({
      reason: 'compiler-message',
      message: { code: code && { code }, level, spans: [{ file_name: 'a.rs', line_start: line, column_start: 1, is_primary: true }] },
    });
  const out = [
    msg('clippy::needless_return', 1),
    msg('clippy::needless_return', 1), // same diagnostic from the test target
    msg('clippy::needless_return', 2),
    msg('unused_variables', 3),
    msg(null, 4), // summary line, no code
    JSON.stringify({ reason: 'build-finished', success: true }),
  ].join('\n');
  assert.deepEqual(countClippy(out), { 'clippy::needless_return': 2, unused_variables: 1 });
});

test('countBiome counts by category and keeps parse errors under their own key', () => {
  const report = {
    diagnostics: [
      { category: 'lint/suspicious/noExplicitAny', severity: 'warning' },
      { category: 'lint/suspicious/noExplicitAny', severity: 'warning' },
      { category: 'parse', severity: 'error' },
      { severity: 'error' },
    ],
  };
  assert.deepEqual(countBiome(report), {
    'lint/suspicious/noExplicitAny': 2,
    parse: 1,
    '(uncategorised)': 1,
  });
});
