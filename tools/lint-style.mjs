#!/usr/bin/env node
// Style-literal ratchet: hard-coded colours, font sizes, radii, spacing, shadows and z-indexes
// that bypass the design tokens (ui/kit/src/tokens.css) are counted per file and per rule. A
// count may fall, never rise; a file that is not in the baseline has a budget of zero.
//
//   node tools/lint-style.mjs [--update [--allow-raise --reason <why>]]   (pnpm lint:style ...)
//
// Without --update: scan, compare with tools/lint-style-baseline.json, exit 1 when any file's
// count for any rule is above its budget (file, rule, baseline, now, and the offending lines are
// printed). A count below the baseline passes and says so: run `pnpm lint:style --update` to lock
// the gain in. With --update: rewrite the baseline from the current scan, but refuse when any
// number would rise; `--allow-raise --reason "<why>"` permits it and stores the reason in the
// baseline (`raises`), so it is reviewable in the diff. An unreadable baseline is reported in
// one line and never rewritten. Exit codes: 0 ok, 1 check failed, 2 bad usage.
//
// SCOPE. ui/shell/src, ui/kit/src, ui/briefs/src, ui/bring/src, ui/draw/src, ui/past/src and apps/*/ ; .css, .ts and .tsx only (no .html, .js, .svg,
// Rust). Skipped directories: node_modules dist target build out coverage .git .claude .vite
// vendor (apps/reader/vendor is a vendored copy) test tests __tests__ e2e fixtures __snapshots__
// lab mock listing spike spikes. Skipped files: *.test.* *.spec.* *.browser.* *.e2e.* *.stories.*
// *.d.ts *.min.*. Allowlisted files (tools/lint-style-allow.json, path globs with a mandatory
// reason; first entry ui/kit/src/tokens.css, the one place literals belong) are not scanned.
//
// RULES (keys in the baseline). Every rule is counted per file. A rule is "a literal of that
// kind" found in a declaration; `var(...)` is removed first, fallback included, so
// `var(--x, #fff)` and `padding: var(--sp-2, 8px)` are clean. `url(...)` is removed too.
//   color     One per literal: hex (#rgb #rgba #rrggbb #rrggbbaa) or rgb( rgba( hsl( hsla( hwb(
//             lab( lch( oklab( oklch( whose first argument is not `from` or `var(`, anywhere in the
//             file outside comments (CSS and the strings of .ts/.tsx). Plus one per declaration of
//             a colour property (color, background*, border*, outline*, fill, stroke, caret/accent
//             colour, ...) whose value holds a named colour (white, red, gray, ...).
//             Not counted: transparent, currentColor, inherit/initial/unset, `none`, system
//             colours, `var()` fallbacks, `url(#id)` references, `href="#id"`, `&#123;`.
//   fontSize  font-size / fontSize with a non-zero literal length (px rem em pt vw vh vmin vmax ch)
//             after var() removal, or (TS) a bare number, read as px. Percentages and keywords
//             (`120%`, `small`) are relative and not counted. calc() counts when it holds a
//             length literal (`calc(var(--a) + 2px)`), not when it only multiplies by a number.
//   radius    any border-*-radius with a non-zero literal length or percentage after var()
//             removal. `0` and `0px` never count. 50% and 9999px (pill/circle) DO count, as in
//             the survey (they await a --r-pill token or an inline opt-out). 1px does count.
//   spacing   padding*, margin*, gap, row-gap, column-gap with a non-zero literal length after
//             var() removal, one per declaration (not per length). Percentages and `auto` do not
//             count. Hairline exception: a length of exactly 1px or 0.5px (any sign) is ignored,
//             so `margin-top: -1px` and `padding: 1px` pass. calc() as for fontSize.
//   shadow    box-shadow / text-shadow, one per declaration, that is not none/inherit/initial/unset
//             and, after var() removal, still holds a non-zero length other than a 1px / 0.5px
//             hairline, or a colour literal. `0 0 0 1px var(--line)` is clean. An rgba() inside a
//             shadow ALSO counts once under color (as in the survey).
//   zIndex    z-index / zIndex with a non-zero integer literal (also negative). `auto`, 0 and
//             var() do not count.
//   duration  transition / animation shorthands and their -duration / -delay longhands holding a
//             non-zero time literal (`.15s`, `200ms`) after var() removal, one per declaration.
//             Durations come from the kit's --dur-* and --t-* tokens, which the reduced-motion
//             switch rewrites; a literal skips that switch and any later retune.
//   optOut    A `style-ok` comment without a reason (see below). Always has a budget of zero in
//             practice; it is listed so it can fail the check like any other rule.
//
// CUSTOM PROPERTIES. A `--name: value` declaration is only ever a colour source: hex and colour
// functions in it count under color, like anywhere else in the file. Its other values never count,
// because the property name does not say what kind of value it is.
//
// 0 / inherit / initial / unset / auto / none are never literals. `transparent` and `currentColor`
// are not colours for the colour rule. Percentages count only for radius (see above).
//
// OPT-OUT. `/* style-ok: <reason> */` (CSS or TS) or `// style-ok: <reason>` in TS. It exempts every
// rule on the line it sits on, and on the next line when the comment is alone on its line. A
// reason of at least 3 characters is mandatory; a `style-ok` without one exempts nothing and is
// counted under optOut. Grep `style-ok` to list all exemptions.
//
// KNOWN LIMITS (regex, not a parser). Hex-like words in strings that are not styles (`#123`, `#add`)
// count as colours; style-ok them. TS values are read when they are a number, a quoted string or a
// template; computed values (`fontSize: size`, a ternary of numbers) are missed. Shorthand `font:`,
// SVG attributes (`fill="white"`) and colours in .svg/.html/Rust are not scanned. Where the same
// declaration is visible to both the CSS and the camelCase reading (`padding: '8px'` in TS), it is
// counted once. The survey's measure script counted it twice, so totals here are lower.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const BASELINE_PATH = path.join(root, 'tools', 'lint-style-baseline.json');
export const ALLOW_PATH = path.join(root, 'tools', 'lint-style-allow.json');
export const RULES = ['color', 'fontSize', 'radius', 'spacing', 'shadow', 'zIndex', 'duration', 'optOut'];
const BASELINE_VERSION = 1;
const MAX_SHOWN = 25;

const SCAN_ROOTS = ['ui/shell/src', 'ui/kit/src', 'ui/briefs/src', 'ui/bring/src', 'ui/draw/src', 'ui/past/src', 'apps'];
const SKIP_DIRS = new Set([
  'node_modules', 'dist', 'target', 'build', 'out', 'coverage', '.git', '.claude', '.vite', 'vendor',
  'test', 'tests', '__tests__', 'e2e', 'fixtures', '__snapshots__', 'lab', 'mock', 'listing', 'spike', 'spikes',
]);
const SCAN_FILE = /\.(css|ts|tsx)$/;
const SKIP_FILE = /\.(test|spec|browser|e2e|stories|min)\.[a-z]+$|\.d\.ts$/;

// ---------------------------------------------------------------------------------------- scanning

const NAMED =
  /\b(white|black|red|green|blue|yellow|orange|purple|pink|gray|grey|silver|gold|navy|teal|cyan|magenta|brown|lime|maroon|olive|aqua|fuchsia|tomato|crimson|salmon|coral|indigo|violet)\b/i;
const COLOR_PROPS =
  /^(color|background|background-color|border(-(top|right|bottom|left))?(-color)?|outline|outline-color|fill|stroke|caret-color|accent-color|text-decoration-color|column-rule-color|stop-color|flood-color)$/;
const HEX = /(?<![\w&%#])(?<!href\s*=\s*["'])#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{4}|[0-9a-fA-F]{3})(?![\w-])/g;
const FUNC = /\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch)\(\s*(?!from\b|var\()/g;
const LENGTH = /(?<![\w.#-])-?(?:\d*\.\d+|\d+)(?:px|rem|em|pt|vw|vh|vmin|vmax|ch)\b/g;
const SHADOW_COLOUR = /#[0-9a-fA-F]{3,8}\b|\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch)\(/;
const NAME = /(?<![\w$.-])(--[\w-]+|[a-zA-Z][\w-]*)\s*:(?!:)/g;

const FAMILIES = {
  fontSize: /^font-size$/,
  radius: /^border(-(top|bottom|start|end)-(left|right|start|end))?-radius$/,
  spacing: /^(padding|margin)(-(top|right|bottom|left|inline|block)(-(start|end))?)?$|^(gap|row-gap|column-gap)$/,
  shadow: /^(box-shadow|text-shadow)$/,
  zIndex: /^z-index$/,
  duration: /^(transition|animation)(-duration|-delay)?$/,
};
const TIME = /(?<![\w.#-])(?:\d*\.\d+|\d+)m?s\b/g;
const toKebab = (s) => s.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);

/** Blank out `//` and block comments, keeping every newline (so offsets and line numbers hold). */
function stripComments(text, isCss) {
  let t = text.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '));
  if (!isCss) t = t.replace(/(^|[^:'"`\\])\/\/[^\n]*/g, (m, a) => a + ' '.repeat(m.length - a.length));
  return t;
}

/** `[start, end)` spans of `name(...)` calls, with balanced parentheses. */
function callSpans(text, name) {
  const spans = [];
  const re = new RegExp(`(?<![\\w-])${name}\\(`, 'gi');
  for (const m of text.matchAll(re)) {
    if (spans.length > 0 && m.index < spans[spans.length - 1][1]) continue;
    let depth = 0;
    let i = m.index + name.length;
    for (; i < text.length; i++) {
      if (text[i] === '(') depth++;
      else if (text[i] === ')' && --depth === 0) break;
    }
    spans.push([m.index, Math.min(i + 1, text.length)]);
  }
  return spans;
}

function blank(text, spans) {
  if (spans.length === 0) return text;
  const parts = [];
  let at = 0;
  for (const [s, e] of spans) {
    parts.push(text.slice(at, s), text.slice(s, e).replace(/[^\n]/g, ' '));
    at = e;
  }
  parts.push(text.slice(at));
  return parts.join('');
}

/** Value of the declaration whose `:` ends at `from`. Stops at `;`, `}`, `{`; in TS also at a newline or a top-level comma. */
function readValue(text, from, isCss) {
  let depth = 0;
  let quote = '';
  let i = from;
  for (; i < text.length; i++) {
    const c = text[i];
    if (quote) {
      if (c === '\\') i++;
      else if (c === quote) quote = '';
      continue;
    }
    if (c === '"' || c === "'" || (c === '`' && !isCss)) quote = c;
    else if (c === '(') depth++;
    else if (c === ')') depth--;
    else if (depth <= 0 && (c === ';' || c === '}' || c === '{')) break;
    else if (!isCss && depth <= 0 && (c === '\n' || c === ',')) break;
  }
  return text.slice(from, i);
}

function lengthsOf(v) {
  return [...v.matchAll(LENGTH)].map((m) => ({ text: m[0], n: parseFloat(m[0]), px: /px$/.test(m[0]) }));
}
const isHairline = (l) => l.px && (Math.abs(l.n) === 1 || Math.abs(l.n) === 0.5);

/** The rule a declaration breaks, or null. `v` has var() and url() already removed. */
function classify(prop, v) {
  v = v.replace(/!important/gi, '').trim();
  if (v === '' || /^(inherit|initial|unset|revert|none|auto)$/i.test(v)) return null;
  if (FAMILIES.fontSize.test(prop)) return lengthsOf(v).some((l) => l.n !== 0) ? 'fontSize' : null;
  if (FAMILIES.radius.test(prop)) {
    const pct = [...v.matchAll(/(?<![\w.#-])-?(?:\d*\.\d+|\d+)%/g)].some((m) => parseFloat(m[0]) !== 0);
    return pct || lengthsOf(v).some((l) => l.n !== 0) ? 'radius' : null;
  }
  if (FAMILIES.spacing.test(prop)) return lengthsOf(v).some((l) => l.n !== 0 && !isHairline(l)) ? 'spacing' : null;
  if (FAMILIES.shadow.test(prop)) {
    const hit = lengthsOf(v).some((l) => l.n !== 0 && !isHairline(l)) || SHADOW_COLOUR.test(v) || NAMED.test(v);
    return hit ? 'shadow' : null;
  }
  if (FAMILIES.zIndex.test(prop)) return /^-?\d+$/.test(v) && parseInt(v, 10) !== 0 ? 'zIndex' : null;
  if (FAMILIES.duration.test(prop)) return [...v.matchAll(TIME)].some((t) => parseFloat(t[0]) !== 0) ? 'duration' : null;
  if (COLOR_PROPS.test(prop)) return NAMED.test(v) ? 'color' : null;
  return null;
}

/** `style-ok` comments in the raw text -> { exempt: Set of 1-based lines, bad: [{ line }] }. */
function optOuts(text, lineOf) {
  const exempt = new Set();
  const bad = [];
  const re = /\/\*\s*style-ok\b([\s\S]*?)\*\/|\/\/\s*style-ok\b([^\n]*)/g;
  for (const m of text.matchAll(re)) {
    const body = (m[1] ?? m[2] ?? '').trim();
    const first = lineOf(m.index);
    const last = lineOf(m.index + m[0].length - 1);
    const reason = /^:\s*(\S[\s\S]*)$/.exec(body)?.[1]?.trim() ?? '';
    if (reason.length < 3) {
      bad.push({ line: first });
      continue;
    }
    for (let l = first; l <= last; l++) exempt.add(l);
    const lineStart = text.lastIndexOf('\n', m.index) + 1;
    if (text.slice(lineStart, m.index).trim() === '') exempt.add(last + 1);
  }
  return { exempt, bad };
}

/**
 * Pure. Scans one file's text. `rel` decides the dialect (.css or TS). Returns
 * `{ counts: { rule: n }, hits: [{ rule, line, text }] }` where counts only holds non-zero rules.
 */
export function scanText(rel, text) {
  const isCss = rel.endsWith('.css');
  const starts = [0];
  for (let i = 0; i < text.length; i++) if (text[i] === '\n') starts.push(i + 1);
  const lineOf = (i) => {
    let lo = 0;
    let hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (starts[mid] <= i) lo = mid;
      else hi = mid - 1;
    }
    return lo + 1;
  };
  const rawLines = text.split('\n');
  const { exempt, bad } = optOuts(text, lineOf);

  const stripped = stripComments(text, isCss);
  const S = blank(stripped, callSpans(stripped, 'url'));
  const varSpans = callSpans(S, 'var');
  const M = blank(S, varSpans);
  const inVar = (i) => varSpans.some(([s, e]) => i >= s && i < e);

  const found = [];
  for (const m of M.matchAll(HEX)) found.push({ rule: 'color', index: m.index });
  for (const m of S.matchAll(FUNC)) if (!inVar(m.index)) found.push({ rule: 'color', index: m.index });

  for (const m of M.matchAll(NAME)) {
    const raw = m[1];
    if (raw.startsWith('--')) continue;
    const prop = toKebab(raw);
    let v = readValue(M, m.index + m[0].length, isCss).trim();
    if (!isCss) {
      if (/^-?\d+(\.\d+)?$/.test(v)) {
        if (!FAMILIES.zIndex.test(prop)) v += 'px';
      } else if (/^(["'`])[\s\S]*\1$/.test(v)) v = v.slice(1, -1);
    }
    const rule = classify(prop, v);
    if (rule) found.push({ rule, index: m.index });
  }

  for (const b of bad) found.push({ rule: 'optOut', line: b.line });

  const counts = {};
  const hits = [];
  for (const f of found) {
    const line = f.line ?? lineOf(f.index);
    if (f.rule !== 'optOut' && exempt.has(line)) continue;
    counts[f.rule] = (counts[f.rule] ?? 0) + 1;
    hits.push({ rule: f.rule, line, text: (rawLines[line - 1] ?? '').trim().slice(0, 140) });
  }
  hits.sort((a, b) => a.line - b.line || (a.rule < b.rule ? -1 : 1));
  return { counts, hits };
}

// ---------------------------------------------------------------------------------------- allowlist

/** Glob -> RegExp: `**` crosses directories, `*` does not. */
export function globToRegExp(glob) {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*' && glob[i + 1] === '*') {
      i++;
      // `**/` is zero or more whole directories, so `**/a.css` never matches `xa.css`.
      if (glob[i + 1] === '/') {
        re += '(?:.*/)?';
        i++;
      } else re += '.*';
    } else if (c === '*') re += '[^/]*';
    else re += c.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${re}$`);
}

/** Reads the allowlist: `{ version, allow: [{ path, reason, rules? }] }`. Throws a one-line Error when malformed. */
export function readAllowlist(file) {
  const fail = (why) => {
    throw new Error(`cannot use ${file}: ${why}`);
  };
  let doc;
  try {
    doc = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    fail(String(e.message ?? e).split('\n')[0]);
  }
  if (typeof doc !== 'object' || doc === null || !Array.isArray(doc.allow)) fail('expected an object with an "allow" array');
  return doc.allow.map((e, i) => {
    if (typeof e?.path !== 'string' || e.path === '') fail(`allow[${i}] needs a "path"`);
    if (typeof e.reason !== 'string' || e.reason.trim().length < 3) fail(`allow[${i}] (${e.path}) needs a "reason"`);
    if (e.rules !== undefined && (!Array.isArray(e.rules) || e.rules.some((r) => !RULES.includes(r)))) {
      fail(`allow[${i}] (${e.path}) has an unknown rule in "rules"`);
    }
    return { re: globToRegExp(e.path), rules: e.rules ?? null };
  });
}

// ---------------------------------------------------------------------------------------- tree scan

function walk(dir, rootDir, out) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (!SKIP_DIRS.has(e.name)) walk(p, rootDir, out);
    } else if (e.isFile() && SCAN_FILE.test(e.name) && !SKIP_FILE.test(e.name)) {
      out.push(path.relative(rootDir, p).split(path.sep).join('/'));
    }
  }
}

/** Scans the repo. Returns `{ counts: { file: { rule: n } }, hits: { file: [hit] } }`; only files with a non-zero count appear. */
export function scanTree(rootDir = root, allow = [], { cssOnly = false } = {}) {
  const files = [];
  for (const r of SCAN_ROOTS) walk(path.join(rootDir, r), rootDir, files);
  files.sort();
  const counts = {};
  const hits = {};
  for (const rel of files) {
    if (cssOnly && !rel.endsWith('.css')) continue;
    const allowed = allow.filter((a) => a.re.test(rel));
    if (allowed.some((a) => a.rules === null)) continue;
    const skipRules = new Set(allowed.flatMap((a) => a.rules ?? []));
    let text;
    try {
      text = fs.readFileSync(path.join(rootDir, rel), 'utf8');
    } catch {
      continue;
    }
    const r = scanText(rel, text);
    const kept = r.hits.filter((h) => !skipRules.has(h.rule));
    if (kept.length === 0) continue;
    hits[rel] = kept;
    counts[rel] = {};
    for (const h of kept) counts[rel][h.rule] = (counts[rel][h.rule] ?? 0) + 1;
  }
  return { counts, hits };
}

// ---------------------------------------------------------------------------------------- ratchet

/**
 * Pure. Both args are `{ file: { rule: count } }` (a missing file or rule is 0). `worse` lists every
 * (file, rule) above its budget, a file absent from the baseline having a budget of zero; `better`
 * lists every one below it, including files that no longer exist or no longer have hits.
 */
export function compare(baseline, current) {
  const worse = [];
  const better = [];
  const files = new Set([...Object.keys(baseline), ...Object.keys(current)]);
  for (const file of [...files].sort()) {
    for (const rule of RULES) {
      const b = baseline[file]?.[rule] ?? 0;
      const n = current[file]?.[rule] ?? 0;
      if (n > b) worse.push({ file, rule, baseline: b, current: n });
      else if (n < b) better.push({ file, rule, baseline: b, current: n });
    }
  }
  return { worse, better };
}

export function totals(counts) {
  const t = Object.fromEntries(RULES.map((r) => [r, 0]));
  for (const rules of Object.values(counts)) for (const r of RULES) t[r] += rules[r] ?? 0;
  return t;
}

function serialize(counts, raises) {
  const files = {};
  for (const file of Object.keys(counts).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))) {
    const entry = {};
    for (const r of RULES) if ((counts[file][r] ?? 0) > 0) entry[r] = counts[file][r];
    if (Object.keys(entry).length > 0) files[file] = entry;
  }
  const doc = { version: BASELINE_VERSION, files };
  if (raises.length > 0) doc.raises = raises;
  return `${JSON.stringify(doc, null, 2)}\n`;
}

/** Reads and checks a baseline file. Throws an Error with a one-line message otherwise. */
export function readBaseline(file) {
  const fail = (why) => {
    throw new Error(
      `cannot use ${file}: ${why}. Regenerate it by deleting it and running \`pnpm lint:style --update\`, ` +
        'or restore it with `git checkout -- tools/lint-style-baseline.json`',
    );
  };
  let doc;
  try {
    doc = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    fail(String(e.message ?? e).split('\n')[0]);
  }
  const isMap = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
  if (!isMap(doc) || !isMap(doc.files)) fail('expected a JSON object with a "files" object');
  if (doc.version !== BASELINE_VERSION) fail(`unsupported version ${JSON.stringify(doc.version)}`);
  for (const [f, rules] of Object.entries(doc.files)) {
    if (!isMap(rules)) fail(`entry for ${f} is not an object`);
    for (const [rule, n] of Object.entries(rules)) {
      if (!RULES.includes(rule)) fail(`unknown rule ${rule} for ${f}`);
      if (!Number.isInteger(n) || n < 0) fail(`count for ${f} ${rule} is not a whole number`);
    }
  }
  if (doc.raises !== undefined && !Array.isArray(doc.raises)) fail('"raises" is not an array');
  return doc;
}

/**
 * Writes `file` from `current` counts. Creates it when absent. Otherwise refuses (file untouched)
 * when any count rose, unless `allowRaise` with a `reason`, which is then stored in `raises`.
 */
export function applyUpdate(file, current, { allowRaise = false, reason = '' } = {}) {
  if (!fs.existsSync(file)) {
    fs.writeFileSync(file, serialize(current, []));
    return { ok: true, created: true, worse: [], better: [] };
  }
  const baseline = readBaseline(file);
  const { worse, better } = compare(baseline.files, current);
  if (worse.length > 0 && !allowRaise) return { ok: false, created: false, worse, better };
  const raises = [...(baseline.raises ?? [])];
  if (worse.length > 0) {
    raises.push({ reason, changes: worse.map((w) => `${w.file} ${w.rule}: ${w.baseline} -> ${w.current}`) });
  }
  fs.writeFileSync(file, serialize(current, raises));
  return { ok: true, created: false, worse, better };
}

// ---------------------------------------------------------------------------------------- CLI

function parseArgs(argv) {
  const opts = { update: false, allowRaise: false, reason: '' };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--update') opts.update = true;
    else if (a === '--allow-raise') opts.allowRaise = true;
    else if (a === '--reason') opts.reason = argv[++i] ?? '';
    else if (a.startsWith('--reason=')) opts.reason = a.slice('--reason='.length);
    else return { error: `unknown argument: ${a}` };
  }
  if (opts.allowRaise && !opts.update) return { error: '--allow-raise only applies with --update' };
  if (opts.reason && !opts.allowRaise) return { error: '--reason only applies with --allow-raise' };
  if (opts.allowRaise && opts.reason.trim().length < 3) return { error: '--allow-raise needs --reason "<why the budget may rise>"' };
  return opts;
}

export function main({
  argv = [],
  baselinePath = BASELINE_PATH,
  allowPath = ALLOW_PATH,
  rootDir = root,
  collect = scanTree,
  out = { log: console.log, error: console.error },
} = {}) {
  const opts = parseArgs(argv);
  if (opts.error) {
    out.error(`lint-style: ${opts.error}`);
    return 2;
  }
  const exists = fs.existsSync(baselinePath);
  if (!opts.update && !exists) {
    out.error('lint-style: tools/lint-style-baseline.json is missing; run `pnpm lint:style --update` to create it');
    return 1;
  }
  let baseline = { files: {} };
  if (exists) {
    try {
      baseline = readBaseline(baselinePath);
    } catch (e) {
      out.error(`lint-style: ${e.message}`);
      return 1;
    }
  }
  let scan;
  try {
    scan = collect(rootDir, readAllowlist(allowPath));
  } catch (e) {
    out.error(`lint-style: ${e.message}`);
    return 1;
  }
  const t = totals(scan.counts);
  out.log(
    `lint-style: ${Object.keys(scan.counts).length} files with literals; ` +
      RULES.filter((r) => r !== 'optOut' || t.optOut > 0).map((r) => `${r} ${t[r]}`).join(', '),
  );

  if (opts.update) {
    const r = applyUpdate(baselinePath, scan.counts, opts);
    if (!r.ok) {
      out.error('lint-style: refusing to raise budgets; baseline unchanged. Worse:');
      for (const w of r.worse) out.error(`  ${w.file} ${w.rule}: baseline ${w.baseline}, now ${w.current}`);
      out.error('  fix the code, or pass --allow-raise --reason "<why>" to record the raise');
      return 1;
    }
    out.log(r.created ? 'lint-style: baseline created' : 'lint-style: baseline updated');
    return 0;
  }

  const { worse, better } = compare(baseline.files, scan.counts);
  if (worse.length > 0) {
    out.error('lint-style: FAIL, hard-coded style values rose above the baseline (use a token from ui/kit/src/tokens.css, or `/* style-ok: <reason> */`):');
    for (const w of worse) {
      out.error(`  ${w.file}  ${w.rule}: baseline ${w.baseline}, now ${w.current}`);
      const lines = (scan.hits[w.file] ?? []).filter((h) => h.rule === w.rule);
      for (const h of lines.slice(0, MAX_SHOWN)) out.error(`    ${w.file}:${h.line}: ${h.text}`);
      if (lines.length > MAX_SHOWN) out.error(`    ... and ${lines.length - MAX_SHOWN} more`);
    }
    return 1;
  }
  if (better.length > 0) {
    out.log(
      `lint-style: ${better.length} budget(s) can be lowered; lock the gain in: run \`pnpm lint:style --update\` and commit tools/lint-style-baseline.json:`,
    );
    for (const b of better.slice(0, MAX_SHOWN)) out.log(`  ${b.file}  ${b.rule}: baseline ${b.baseline}, now ${b.current}`);
    if (better.length > MAX_SHOWN) out.log(`  ... and ${better.length - MAX_SHOWN} more`);
  }
  out.log('lint-style: ok');
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exit(main({ argv: process.argv.slice(2) }));
}
