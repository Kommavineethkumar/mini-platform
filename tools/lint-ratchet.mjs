#!/usr/bin/env node
// Lint ratchet: Biome and clippy diagnostic counts per rule may fall, never rise,
// and no new rule may appear.
//
//   node tools/lint-ratchet.mjs [--update]
//
// Without --update: run both tools, compare with tools/lint-baseline.json, exit
// non-zero on any rise or new rule. With --update: record the counts. The baseline
// is created if absent; otherwise it is rewritten only if nothing rose.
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

/** Writes `file` unless a count rose. Creates it when absent (the only time counts may "rise"). */
export function applyUpdate(file, current) {
  if (!fs.existsSync(file)) {
    fs.writeFileSync(file, serialize(current));
    return { ok: true, created: true, worse: [], better: [] };
  }
  const baseline = JSON.parse(fs.readFileSync(file, 'utf8'));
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
    const key = [code, span?.file_name, span?.line_start, span?.column_start].join('\0');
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
  return countClippy(r.stdout);
}

function hasCommand(name) {
  return run('sh', ['-c', `command -v ${name}`]).status === 0;
}

const total = (o) => Object.values(o).reduce((a, b) => a + b, 0);

function main(argv) {
  const update = argv.includes('--update');
  const unknown = argv.filter((a) => a !== '--update');
  if (unknown.length > 0) {
    console.error(`lint-ratchet: unknown argument: ${unknown[0]}`);
    return 2;
  }
  if (!update && !fs.existsSync(BASELINE_PATH)) {
    console.error('lint-ratchet: tools/lint-baseline.json is missing; run `node tools/lint-ratchet.mjs --update` to create it');
    return 1;
  }
  let current;
  try {
    current = { biome: runBiome(), clippy: runClippy() };
  } catch (e) {
    console.error(`lint-ratchet: ${e.message}`);
    return 1;
  }
  console.log(
    `lint-ratchet: biome ${total(current.biome)} diagnostics in ${Object.keys(current.biome).length} rules; ` +
      `clippy ${total(current.clippy)} in ${Object.keys(current.clippy).length} lints`,
  );

  if (update) {
    const r = applyUpdate(BASELINE_PATH, current);
    if (!r.ok) {
      console.error('lint-ratchet: refusing to raise counts; baseline unchanged. Worse:');
      for (const w of r.worse) console.error(`  ${w}`);
      return 1;
    }
    console.log(r.created ? 'lint-ratchet: baseline created' : 'lint-ratchet: baseline updated');
    return 0;
  }

  const baseline = JSON.parse(fs.readFileSync(BASELINE_PATH, 'utf8'));
  const { worse, better } = compareAll(baseline, current);
  if (better.length > 0) {
    console.log('lint-ratchet: improved (run `node tools/lint-ratchet.mjs --update` to lock it in):');
    for (const b of better) console.log(`  ${b}`);
  }
  if (worse.length > 0) {
    console.error('lint-ratchet: FAIL, counts rose or new rules appeared:');
    for (const w of worse) {
      const [s, ...rest] = w.split(':');
      const rule = rest.join(':');
      console.error(`  ${w}: baseline ${baseline[s]?.[rule] ?? 0}, now ${current[s][rule]}`);
    }
    return 1;
  }
  console.log('lint-ratchet: ok');
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exit(main(process.argv.slice(2)));
}
