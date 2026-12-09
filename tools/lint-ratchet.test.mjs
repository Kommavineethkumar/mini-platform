import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { compare, applyUpdate, countClippy, countBiome, assertBiomeChecked, assertClippyStream, main } from './lint-ratchet.mjs';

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

test('biome report with zero files checked fails', () => {
  assert.throws(() => assertBiomeChecked({ summary: { changed: 0, unchanged: 0 }, diagnostics: [] }), /zero files/);
  assert.throws(() => assertBiomeChecked({ diagnostics: [] }), /zero files/);
  assert.doesNotThrow(() => assertBiomeChecked({ summary: { changed: 0, unchanged: 5 } }));
});

test('clippy stream without build messages fails; a clean build stream is fine', () => {
  assert.throws(() => assertClippyStream(''), /no build messages/);
  assert.throws(() => assertClippyStream('{"reason":"compiler-message"}\n'), /no build messages/);
  assert.doesNotThrow(() => assertClippyStream('{"reason":"compiler-artifact"}\n{"reason":"build-finished","success":true}\n'));
});

test('countClippy keys on repo-relative paths', () => {
  const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
  const m = (file) =>
    JSON.stringify({
      reason: 'compiler-message',
      message: { code: { code: 'clippy::x' }, level: 'warning', spans: [{ file_name: file, line_start: 1, column_start: 1, is_primary: true }] },
    });
  assert.deepEqual(countClippy([m('crates/a.rs'), m(path.join(root, 'crates/a.rs'))].join('\n')), { 'clippy::x': 1 });
});

// ---- main() ----
function harness({ baseline, biome = {}, clippy = {}, platform = 'darwin', argv = [] }) {
  const file = tmpFile('baseline.json');
  if (baseline !== undefined) fs.writeFileSync(file, typeof baseline === 'string' ? baseline : `${JSON.stringify(baseline, null, 2)}\n`);
  const log = [];
  const err = [];
  const code = main({
    argv,
    baselinePath: file,
    collectBiome: () => biome,
    collectClippy: () => clippy,
    platform,
    out: { log: (l) => log.push(l), error: (l) => err.push(l) },
  });
  return { code, file, text: log.concat(err).join('\n'), err: err.join('\n'), exists: fs.existsSync(file) };
}
const base = { biome: { a: 2 }, clippy: { 'clippy::c': 1 } };
const baseText = `${JSON.stringify(base, null, 2)}\n`;

test('main: no baseline, no --update fails and mentions --update', () => {
  const r = harness({ biome: { a: 1 } });
  assert.notEqual(r.code, 0);
  assert.match(r.err, /--update/);
  assert.equal(r.exists, false);
});

test('main: no baseline with --update creates the file', () => {
  const r = harness({ argv: ['--update'], biome: { b: 1, a: 2 }, clippy: { 'clippy::c': 3 } });
  assert.equal(r.code, 0);
  assert.deepEqual(JSON.parse(fs.readFileSync(r.file, 'utf8')), { biome: { a: 2, b: 1 }, clippy: { 'clippy::c': 3 } });
});

test('main: unchanged counts pass', () => {
  const r = harness({ baseline: base, biome: { a: 2 }, clippy: { 'clippy::c': 1 } });
  assert.equal(r.code, 0);
  assert.match(r.text, /ok/);
});

test('main: a higher count fails and names the rule', () => {
  const r = harness({ baseline: base, biome: { a: 3 }, clippy: { 'clippy::c': 1 } });
  assert.notEqual(r.code, 0);
  assert.match(r.err, /biome:a: baseline 2, now 3/);
});

test('main: a new rule fails and names it', () => {
  const r = harness({ baseline: base, biome: { a: 2, n: 1 }, clippy: { 'clippy::c': 1 } });
  assert.notEqual(r.code, 0);
  assert.match(r.err, /biome:n: baseline 0, now 1/);
});

test('main: a lower count fails until the baseline is re-recorded, and says how', () => {
  const r = harness({ baseline: base, biome: { a: 1 }, clippy: { 'clippy::c': 1 } });
  assert.notEqual(r.code, 0);
  assert.match(r.err, /biome:a: baseline 2, now 1/);
  assert.match(r.err, /pnpm lint --update/);
  assert.match(r.err, /commit tools\/lint-baseline\.json/);
});

test('main: a rule that disappeared fails until the baseline is re-recorded', () => {
  const r = harness({ baseline: base, biome: { a: 2 }, clippy: {} });
  assert.notEqual(r.code, 0);
  assert.match(r.err, /clippy:clippy::c: baseline 1, now 0/);
  assert.match(r.err, /pnpm lint --update/);
});

test('main: rises and falls together report both and fail', () => {
  const r = harness({ baseline: { biome: { a: 2, b: 2 }, clippy: {} }, biome: { a: 3, b: 1 }, clippy: {} });
  assert.notEqual(r.code, 0);
  assert.match(r.err, /biome:a: baseline 2, now 3/);
  assert.match(r.err, /biome:b: baseline 2, now 1/);
});

for (const [label, text] of [
  ['not JSON', '{ "biome": '],
  ['an array', '[]'],
  ['null', 'null'],
  ['a section that is not an object', '{ "biome": [], "clippy": {} }'],
  ['a count that is not a whole number', '{ "biome": { "a": "2" }, "clippy": {} }'],
]) {
  test(`main: a baseline that is ${label} fails with one plain line naming the file`, () => {
    for (const argv of [[], ['--update']]) {
      const r = harness({ baseline: text, argv, biome: { a: 2 }, clippy: {} });
      assert.equal(r.code, 1);
      assert.equal(r.err.split('\n').length, 1, r.err);
      assert.ok(r.err.includes(r.file), r.err);
      assert.match(r.err, /pnpm lint --update/);
      assert.doesNotMatch(r.err, /\n\s+at /);
      assert.equal(fs.readFileSync(r.file, 'utf8'), text, 'the file is left as it was');
    }
  });
}

test('CLI: a corrupt baseline exits 1 with one line and no stack trace', async () => {
  const { spawnSync } = await import('node:child_process');
  const file = tmpFile('baseline.json');
  fs.writeFileSync(file, '{ nope');
  const script = new URL('./lint-ratchet.mjs', import.meta.url).pathname;
  const code = `import { main } from ${JSON.stringify(script)};
    process.exit(main({ baselinePath: ${JSON.stringify(file)}, collectBiome: () => ({}), collectClippy: () => ({}) }));`;
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', code], { encoding: 'utf8' });
  assert.equal(r.status, 1, r.stderr);
  assert.equal(r.stderr.trim().split('\n').length, 1, r.stderr);
  assert.doesNotMatch(r.stderr, /\n\s+at /);
});

test('main off macOS: lower clippy counts are not compared (the baseline is recorded on macOS)', () => {
  const r = harness({ baseline: base, platform: 'linux', biome: { a: 2 }, clippy: {} });
  assert.equal(r.code, 0);
});

test('main: --update with a higher count fails and leaves the file byte-identical', () => {
  const r = harness({ baseline: baseText, argv: ['--update'], biome: { a: 9 }, clippy: { 'clippy::c': 1 } });
  assert.notEqual(r.code, 0);
  assert.match(r.err, /biome:a/);
  assert.equal(fs.readFileSync(r.file, 'utf8'), baseText);
});

test('main: --update with lower counts rewrites sorted and drops zero-count rules', () => {
  const b = { biome: { z: 2, a: 5 }, clippy: { 'clippy::c': 1 } };
  const r = harness({ baseline: b, argv: ['--update'], biome: { z: 1, a: 5 }, clippy: {} });
  assert.equal(r.code, 0);
  const written = fs.readFileSync(r.file, 'utf8');
  assert.equal(written, `${JSON.stringify({ biome: { a: 5, z: 1 }, clippy: {} }, null, 2)}\n`);
});

test('main: a collector failure (tool error, empty output) fails', () => {
  const file = tmpFile('baseline.json');
  fs.writeFileSync(file, baseText);
  const err = [];
  const code = main({
    argv: [],
    baselinePath: file,
    collectBiome: () => {
      throw new Error('biome checked zero files');
    },
    collectClippy: () => ({}),
    out: { log() {}, error: (l) => err.push(l) },
  });
  assert.notEqual(code, 0);
  assert.match(err.join('\n'), /zero files/);
});

test('main off macOS: clippy comparison is skipped with one clear line, biome still compared', () => {
  const ok = harness({ baseline: base, platform: 'linux', biome: { a: 2 }, clippy: { 'clippy::c': 99, 'clippy::new': 1 } });
  assert.equal(ok.code, 0);
  assert.equal(ok.text.split('\n').filter((l) => /skipped on linux.*macOS/.test(l)).length, 1);
  const bad = harness({ baseline: base, platform: 'win32', biome: { a: 3 }, clippy: {} });
  assert.notEqual(bad.code, 0);
  assert.match(bad.err, /biome:a/);
});

test('main off macOS: a failing clippy collector still fails', () => {
  const file = tmpFile('baseline.json');
  fs.writeFileSync(file, baseText);
  const code = main({
    argv: [],
    baselinePath: file,
    collectBiome: () => ({ a: 2 }),
    collectClippy: () => {
      throw new Error('cargo clippy exited 101');
    },
    platform: 'linux',
    out: { log() {}, error() {} },
  });
  assert.notEqual(code, 0);
});

test('main --update off macOS leaves the clippy section alone', () => {
  const r = harness({ baseline: base, platform: 'linux', argv: ['--update'], biome: { a: 1 }, clippy: { 'clippy::other': 7 } });
  assert.equal(r.code, 0);
  assert.deepEqual(JSON.parse(fs.readFileSync(r.file, 'utf8')), { biome: { a: 1 }, clippy: { 'clippy::c': 1 } });
});

test('main --update off macOS refuses to create a baseline', () => {
  const r = harness({ platform: 'linux', argv: ['--update'], biome: { a: 1 } });
  assert.notEqual(r.code, 0);
  assert.equal(r.exists, false);
});

test('main --biome-only never runs clippy, compares Biome, and leaves the clippy section as recorded, on macOS too', () => {
  const file = tmpFile('baseline.json');
  fs.writeFileSync(file, baseText);
  const code = main({
    argv: ['--biome-only'],
    baselinePath: file,
    collectBiome: () => ({ a: 2 }),
    collectClippy: () => {
      throw new Error('clippy must not run');
    },
    platform: 'darwin',
    out: { log() {}, error() {} },
  });
  assert.equal(code, 0);
  const bad = harness({ baseline: base, argv: ['--biome-only'], biome: { a: 3 } });
  assert.notEqual(bad.code, 0);
  assert.match(bad.err, /biome:a/);
  const up = harness({ baseline: base, argv: ['--biome-only', '--update'], biome: { a: 1 }, clippy: { 'clippy::c': 9 } });
  assert.equal(up.code, 0);
  assert.deepEqual(JSON.parse(fs.readFileSync(up.file, 'utf8')), { biome: { a: 1 }, clippy: { 'clippy::c': 1 } });
});

test('main --biome-only --update refuses to create a baseline (the clippy section comes from macOS)', () => {
  const r = harness({ argv: ['--biome-only', '--update'], biome: { a: 1 } });
  assert.notEqual(r.code, 0);
  assert.equal(r.exists, false);
});
