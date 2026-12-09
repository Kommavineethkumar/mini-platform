#!/usr/bin/env node
// Lint ratchet: Biome and clippy diagnostic counts per rule may fall, never rise,
// and no new rule may appear. A fall is locked in at once, so freed room cannot be refilled.
//
//   node tools/lint-ratchet.mjs [--update]      (pnpm lint [--update])
//   node tools/lint-ratchet.mjs --biome-only    (pnpm lint:biome)
//
// Without --update: run both tools, compare with tools/lint-baseline.json, exit
// non-zero on any difference. A rise or new rule is a failure to fix; a fall (or a rule
// gone) fails until `pnpm lint --update` re-records the baseline and it is committed.
// With --update: record the counts. The baseline is created if absent; otherwise it is
// rewritten only if nothing rose. An unreadable or malformed baseline is reported in one
// line and never rewritten.
//
// Platform rule: clippy findings differ by OS (platform-gated Rust code) and the baseline
// is recorded on macOS. Off macOS clippy still runs and must exit 0 with a real build
// stream, but its per-lint comparison is skipped and --update leaves the clippy section
// alone. The Biome comparison runs everywhere.
//
// --biome-only: Biome alone, in seconds, with no cargo build; the clippy section is left as
// recorded. For a quick check before a merge; CI and the gate run both tools.
//
// CARGO_TARGET_DIR is respected from the environment and never set here.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const BASELINE_PATH = path.join(root, 'tools', 'lint-baseline.json');
const SECTIONS = ['biome', 'clippy'];
const MAX_BUFFER = 1024 * 1024 * 1024;

/** Pure. Both args are `{ rule: count }`. */
export function compare(baseline, current) {
  const worse = [];
  const better = [];
  for (const [rule, n] of Object.entries(current)) {
    if (!(rule in baseline) || n > baseline[rule]) worse.push(rule);
    else if (n < baseline[rule]) better.push(rule);
  }
  for (const rule of Object.keys(baseline)) {
    if (!(rule in current)) better.push(rule);
  }
  return { worse: worse.sort(), better: better.sort() };
}

/** Compare whole `{ biome, clippy }` documents; rule names come back prefixed. */
export function compareAll(baseline, current) {
  const worse = [];
  const better = [];
  for (const s of SECTIONS) {
    const r = compare(baseline[s] ?? {}, current[s] ?? {});
    worse.push(...r.worse.map((x) => `${s}:${x}`));
    better.push(...r.better.map((x) => `${s}:${x}`));
  }
  return { worse, better };
}

function sortedObject(o) {
  return Object.fromEntries(Object.entries(o).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

function serialize(doc) {
  const out = {};
  for (const s of SECTIONS) {
    out[s] = sortedObject(Object.fromEntries(Object.entries(doc[s] ?? {}).filter(([, n]) => n > 0)));
  }
  return JSON.stringify(out, null, 2) + '\n';
}

/**
 * Reads and checks a baseline file: an object whose `biome` and `clippy` sections (each optional)
 * map rule names to whole counts. Throws an Error with a one-line message otherwise.
 */
export function readBaseline(file) {
  const fail = (why) => {
    throw new Error(
      `cannot use ${file}: ${why}. Regenerate it on macOS by deleting it and running \`pnpm lint --update\`, ` +
        'or restore it with `git checkout -- tools/lint-baseline.json`',
    );
  };
  let doc;
  try {
    doc = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    fail(String(e.message ?? e).split('\n')[0]);
  }
  const isMap = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
  if (!isMap(doc)) fail('expected a JSON object with "biome" and "clippy" sections');
  for (const s of SECTIONS) {
    if (doc[s] === undefined) continue;
    if (!isMap(doc[s])) fail(`section "${s}" is not an object`);
    for (const [rule, n] of Object.entries(doc[s])) {
      if (!Number.isInteger(n) || n < 0) fail(`"${s}" count for ${rule} is not a whole number`);
    }
  }
  return doc;
}

/** Writes `file` unless a count rose. Creates it when absent (the only time counts may "rise"). */
export function applyUpdate(file, current) {
  if (!fs.existsSync(file)) {
    fs.writeFileSync(file, serialize(current));
    return { ok: true, created: true, worse: [], better: [] };
  }
  const baseline = readBaseline(file);
  const { worse, better } = compareAll(baseline, current);
  if (worse.length > 0) return { ok: false, created: false, worse, better };
  fs.writeFileSync(file, serialize(current));
  return { ok: true, created: false, worse, better };
}

/** Biome JSON report -> counts per category. Non-lint diagnostics (parse, ...) keep their own category. */
export function countBiome(report) {
  const counts = {};
  for (const d of report.diagnostics ?? []) {
    const key = d.category || '(uncategorised)';
    counts[key] = (counts[key] ?? 0) + 1;
  }
  return sortedObject(counts);
}

function repoRelative(file) {
  if (typeof file !== 'string' || !path.isAbsolute(file)) return file;
  const rel = path.relative(root, file);
  return rel.startsWith('..') ? file : rel.split(path.sep).join('/');
}

/** Throws when Biome's report says no files were checked (a config matching nothing). */
export function assertBiomeChecked(report) {
  const s = report.summary ?? {};
  const checked = (s.changed ?? 0) + (s.unchanged ?? 0);
  if (!(checked > 0)) throw new Error('biome checked zero files; refusing to treat an empty run as an improvement');
}

/** Throws when clippy's JSON stream has no build messages at all (empty or truncated output). */
export function assertClippyStream(stdout) {
  for (const line of stdout.split('\n')) {
    if (line.includes('"compiler-artifact"') || line.includes('"build-finished"')) return;
  }
  throw new Error('cargo clippy printed no build messages; refusing to treat empty output as zero warnings');
}

/** `cargo clippy --message-format json` stdout -> counts per lint, each distinct diagnostic once. */
export function countClippy(stdout) {
  const seen = new Set();
  const counts = {};
  for (const line of stdout.split('\n')) {
    if (!line.startsWith('{')) continue;
    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      continue;
    }
    if (msg.reason !== 'compiler-message') continue;
    const m = msg.message;
    const code = m?.code?.code;
    if (!code || (m.level !== 'warning' && m.level !== 'error')) continue;
    if (/^E\d{4}$/.test(code)) continue; // rustc error codes are not lints
    const span = (m.spans ?? []).find((s) => s.is_primary) ?? m.spans?.[0];
    const key = [code, repoRelative(span?.file_name), span?.line_start, span?.column_start].join('\0');
    if (seen.has(key)) continue;
    seen.add(key);
    counts[code] = (counts[code] ?? 0) + 1;
  }
  return sortedObject(counts);
}

function run(cmd, args) {
  return spawnSync(cmd, args, { cwd: root, encoding: 'utf8', maxBuffer: MAX_BUFFER, env: process.env });
}

function runBiome() {
  const bin = path.join(root, 'node_modules', '.bin', 'biome');
  const r = run(bin, ['lint', '--reporter=json', '--max-diagnostics=none', '.']);
  if (r.error) throw new Error(`could not run biome: ${r.error.message}`);
  // Biome exits 1 when it reports errors, which is expected; what matters is a parseable
  // report. Its "reporter is experimental" banner goes to stderr, so stdout is pure JSON.
  let report;
  try {
    report = JSON.parse(r.stdout);
  } catch {
    throw new Error(`biome did not print JSON (exit ${r.status}):\n${r.stdout.slice(0, 500)}\n${r.stderr.slice(0, 1000)}`);
  }
  if (report.summary?.diagnosticsNotPrinted) {
    throw new Error(`biome truncated ${report.summary.diagnosticsNotPrinted} diagnostics`);
  }
  assertBiomeChecked(report);
  return countBiome(report);
}

function runClippy() {
  if (!hasCommand('cargo') && fs.existsSync(path.join(os.homedir(), '.cargo', 'bin'))) {
    process.env.PATH = `${path.join(os.homedir(), '.cargo', 'bin')}${path.delimiter}${process.env.PATH}`;
  }
  const r = run('cargo', ['clippy', '--workspace', '--all-targets', '--locked', '--message-format', 'json']);
  if (r.error) throw new Error(`could not run cargo: ${r.error.message}`);
  if (r.status !== 0) {
    throw new Error(`cargo clippy exited ${r.status} (compile error?):\n${(r.stderr ?? '').slice(-3000)}`);
  }
  assertClippyStream(r.stdout);
  return countClippy(r.stdout);
}

function hasCommand(name) {
  return run('sh', ['-c', `command -v ${name}`]).status === 0;
}

const total = (o) => Object.values(o).reduce((a, b) => a + b, 0);

/**
 * CLI entry. Everything external is injectable so tests need no tools: returns the exit code.
 * Options: argv, baselinePath, collectBiome(), collectClippy(), platform, out{log,error}.
 */
export function main({
  argv = [],
  baselinePath = BASELINE_PATH,
  collectBiome = runBiome,
  collectClippy = runClippy,
  platform = process.platform,
  out = { log: console.log, error: console.error },
} = {}) {
  const update = argv.includes('--update');
  const biomeOnly = argv.includes('--biome-only');
  const unknown = argv.filter((a) => a !== '--update' && a !== '--biome-only');
  if (unknown.length > 0) {
    out.error(`lint-ratchet: unknown argument: ${unknown[0]}`);
    return 2;
  }
  const exists = fs.existsSync(baselinePath);
  if (!update && !exists) {
    out.error('lint-ratchet: tools/lint-baseline.json is missing; run `pnpm lint --update` on macOS to create it');
    return 1;
  }
  const compareClippy = platform === 'darwin' && !biomeOnly;
  if (update && !exists && (platform !== 'darwin' || biomeOnly)) {
    out.error('lint-ratchet: the baseline must be created on macOS (the clippy section is recorded there)');
    return 1;
  }
  let baseline = { biome: {}, clippy: {} };
  if (exists) {
    try {
      baseline = readBaseline(baselinePath);
    } catch (e) {
      out.error(`lint-ratchet: ${e.message}`);
      return 1;
    }
  }
  let biome;
  let clippy;
  try {
    biome = collectBiome();
    clippy = biomeOnly ? (baseline.clippy ?? {}) : collectClippy();
  } catch (e) {
    out.error(`lint-ratchet: ${e.message}`);
    return 1;
  }
  const current = { biome, clippy: compareClippy ? clippy : (baseline.clippy ?? {}) };
  out.log(
    `lint-ratchet: biome ${total(biome)} diagnostics in ${Object.keys(biome).length} rules; ` +
      (biomeOnly ? 'clippy not run' : `clippy ${total(clippy)} in ${Object.keys(clippy).length} lints`),
  );
  if (biomeOnly) {
    out.log('lint-ratchet: --biome-only: clippy not run, its section left as recorded');
  } else if (!compareClippy) {
    out.log(`lint-ratchet: clippy comparison skipped on ${platform}: the baseline is recorded on macOS`);
  }

  if (update) {
    const r = applyUpdate(baselinePath, current);
    if (!r.ok) {
      out.error('lint-ratchet: refusing to raise counts; baseline unchanged. Worse:');
      for (const w of r.worse) out.error(`  ${w}`);
      return 1;
    }
    out.log(r.created ? 'lint-ratchet: baseline created' : 'lint-ratchet: baseline updated');
    return 0;
  }

  const { worse, better } = compareAll(baseline, current);
  const detail = (key) => {
    const [sec, ...rest] = key.split(':');
    const rule = rest.join(':');
    return `  ${key}: baseline ${baseline[sec]?.[rule] ?? 0}, now ${current[sec]?.[rule] ?? 0}`;
  };
  if (worse.length > 0) {
    out.error('lint-ratchet: FAIL, counts rose or new rules appeared:');
    for (const w of worse) out.error(detail(w));
  }
  if (better.length > 0) {
    out.error(
      'lint-ratchet: FAIL, counts fell below the baseline; lock the improvement in: ' +
        'run `pnpm lint --update` and commit tools/lint-baseline.json:',
    );
    for (const b of better) out.error(detail(b));
  }
  if (worse.length > 0 || better.length > 0) return 1;
  out.log('lint-ratchet: ok');
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exit(main({ argv: process.argv.slice(2) }));
}
