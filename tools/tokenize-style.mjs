#!/usr/bin/env node
// Style codemod: replaces a hard-coded CSS value with its design token ONLY when the token's value is exactly equal,
// so rendering does not change. Deterministic and re-runnable (a second --write changes nothing), because this branch is
// rebased onto a main that keeps adding literals. CSS only; .ts/.tsx are not touched.
//
//   node tools/tokenize-style.mjs                          dry run: per-rule counts and the top off-scale values
//   node tools/tokenize-style.mjs --write                  apply
//   node tools/tokenize-style.mjs --only ui/kit/src        limit to a path prefix (repeatable; a file or a directory)
//
// The token values are read from the :root of ui/kit/src/tokens.css at run time; nothing is hard-coded here.
//
// RULES (exact matches only; anything else is left alone and, when it is a literal off the scale, counted as off-scale)
//   font-size     `Npx`                      -> var(--fs-*)    (the token is `calc(Npx * var(--text-scale))`: it now follows the text size)
//   font-weight   400 500 600 700            -> var(--fw-*)    (`normal` / `bold` are left alone)
//   radius        border-radius and the four corner longhands: each px component -> var(--r-*); `50%` -> var(--r-round) only as the
//                 whole value; 999px -> var(--r-pill) (9999px is NOT 999px and stays)
//   spacing       padding, margin (longhands and logical variants), gap, row-gap, column-gap: each positive px component -> var(--sp-*).
//                 0, auto, percentages, negative values, 1px / 0.5px and anything inside a function (calc, min, max, clamp, var, url) stay.
// NEVER rewritten: custom-property declarations, at-rule preludes, url(), strings, comments, var() fallbacks, a declaration
// carrying a `style-ok` opt-out (same line rule as tools/lint-style.mjs), files on the lint allowlist, EXCLUDED_FILES below.
// Not touched at all in this version: geometry (width/height/top/left/inset/translate), line-height, letter-spacing, border widths,
// box-shadow, opacity, transition/animation, z-index, colours. Those need judgment.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readAllowlist, ALLOW_PATH } from './lint-style.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const TOKENS_REL = 'ui/kit/src/tokens.css';

// Same scope as tools/lint-style.mjs (keep in sync; tokenize-style.test.mjs checks that every CSS file lint-style counts is reachable here).
const SCAN_ROOTS = ['ui/shell/src', 'ui/kit/src', 'apps'];
const SKIP_DIRS = new Set([
  'node_modules', 'dist', 'target', 'build', 'out', 'coverage', '.git', '.claude', '.vite', 'vendor',
  'test', 'tests', '__tests__', 'e2e', 'fixtures', '__snapshots__', 'lab', 'mock', 'listing', 'spike', 'spikes',
]);
const SKIP_FILE = /\.(test|spec|browser|e2e|stories|min)\.[a-z]+$|\.d\.ts$/;

/**
 * Stylesheets whose font sizes must NOT start following the user's text-size setting (--text-scale), or that can render
 * without tokens.css. Evidence gathered for every other in-scope file: tokens.css reaches it, because
 *  - the shell loads it through `import "@mini/kit"` (ui/shell/src/main.tsx), whose index.ts imports tokens.css first. Its pop-out windows,
 *    menu-bar popover and notch island are routes of that one bundle, not separate documents;
 *  - every app imports `@mini/kit` at runtime from the entry that loads its CSS (checked per app; voice does it in ui/mount.tsx, the
 *    headless session view loads no CSS), and the host also serves the same sheet as /shared/v1/kit.css;
 *  - the Builder embeds tokens.css raw into the previews and packages it generates (apps/builder/src/core/preview.ts, package.ts).
 * So nothing in scope renders without tokens.css; the two entries below are excluded because their geometry is fixed by native code.
 */
export const EXCLUDED_FILES = [
  {
    path: 'apps/island/src/styles.css',
    reason: 'The Island app is a fixed-geometry native overlay: an absolutely positioned canvas and chips (--chip-r: 296px, --cap-l: 58px) that the shell clips with a clip-path. Scaling its type with --text-scale would overflow that geometry.',
  },
  {
    path: 'ui/shell/src/pages/island/island.css',
    reason: 'The notch island draws one black shape sized to the hardware notch (28px compact strip, --isl-top, overflow hidden, ears capped at 84px); its type must not grow with the text-size setting.',
  },
];

// ---------------------------------------------------------------------------------------- scanning CSS

function skipString(text, i) {
  const q = text[i];
  let j = i + 1;
  while (j < text.length && text[j] !== q && text[j] !== '\n') j += text[j] === '\\' ? 2 : 1;
  return Math.min(j + 1, text.length);
}

const LEAD = /^(?:\s+|\/\*[\s\S]*?\*\/)*/;
const PROP = /^(--[\w-]+|-?[A-Za-z_][\w-]*)\s*:/;

/** `{ prop, valueStart, valueEnd, declStart, declEnd }` when text[start,end) is a declaration, else null. */
function parseDeclaration(text, start, end) {
  const seg = text.slice(start, end);
  const lead = LEAD.exec(seg)[0].length;
  const m = PROP.exec(seg.slice(lead));
  if (!m) return null;
  const valueStart = start + lead + m[0].length;
  return { prop: m[1], valueStart, valueEnd: end, declStart: start + lead, declEnd: end };
}

/**
 * Pure. Every declaration of a stylesheet with the preludes of the blocks around it, in order. Comments, strings and
 * parentheses are respected, so a minified one-line rule and `url(data:...;...)` split correctly.
 */
export function* declarations(text) {
  const stack = [];
  let segStart = 0;
  let paren = 0;
  let i = 0;
  const n = text.length;
  while (i < n) {
    const c = text[i];
    if (c === '/' && text[i + 1] === '*') {
      const e = text.indexOf('*/', i + 2);
      i = e < 0 ? n : e + 2;
      continue;
    }
    if (c === '"' || c === "'") {
      i = skipString(text, i);
      continue;
    }
    if (c === '\\') {
      i += 2;
      continue;
    }
    if (c === '(') paren++;
    else if (c === ')') {
      if (paren > 0) paren--;
    } else if (paren === 0) {
      if (c === '{') {
        stack.push(text.slice(segStart, i));
        segStart = i + 1;
      } else if (c === ';' || c === '}') {
        const d = parseDeclaration(text, segStart, i);
        if (d) yield { ...d, stack: stack.slice() };
        segStart = i + 1;
        if (c === '}') stack.pop();
      }
    }
    i++;
  }
  const d = parseDeclaration(text, segStart, n);
  if (d) yield { ...d, stack: stack.slice() };
}

/** Same text with comments and strings blanked to spaces (offsets and newlines kept), so scanning a value cannot see them. */
function mask(text) {
  const out = text.split('');
  const blank = (a, b) => {
    for (let k = a; k < b; k++) if (out[k] !== '\n') out[k] = ' ';
  };
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if (c === '/' && text[i + 1] === '*') {
      const e = text.indexOf('*/', i + 2);
      const end = e < 0 ? text.length : e + 2;
      blank(i, end);
      i = end;
    } else if (c === '"' || c === "'") {
      const end = skipString(text, i);
      blank(i, end);
      i = end;
    } else i += c === '\\' ? 2 : 1;
  }
  return out.join('');
}

/** `style-ok` comments, exactly as tools/lint-style.mjs reads them: the set of exempt 1-based lines. */
function exemptLines(text, lineOf) {
  const exempt = new Set();
  const re = /\/\*\s*style-ok\b([\s\S]*?)\*\/|\/\/\s*style-ok\b([^\n]*)/g;
  for (const m of text.matchAll(re)) {
    const body = (m[1] ?? m[2] ?? '').trim();
    const reason = /^:\s*(\S[\s\S]*)$/.exec(body)?.[1]?.trim() ?? '';
    if (reason.length < 3) continue; // a bare style-ok exempts nothing (lint-style counts it as optOut)
    const first = lineOf(m.index);
    const last = lineOf(m.index + m[0].length - 1);
    for (let l = first; l <= last; l++) exempt.add(l);
    const lineStart = text.lastIndexOf('\n', m.index) + 1;
    if (text.slice(lineStart, m.index).trim() === '') exempt.add(last + 1);
  }
  return exempt;
}

function makeLineOf(text) {
  const nl = [];
  for (let i = text.indexOf('\n'); i >= 0; i = text.indexOf('\n', i + 1)) nl.push(i);
  return (idx) => {
    let lo = 0;
    let hi = nl.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (nl[mid] < idx) lo = mid + 1;
      else hi = mid;
    }
    return lo + 1;
  };
}

// ---------------------------------------------------------------------------------------- tokens

const NUM = String.raw`(?:\d+(?:\.\d+)?|\.\d+)`;
const FS_VALUE = new RegExp(String.raw`^calc\(\s*(${NUM})px\s*\*\s*var\(--text-scale\)\s*\)$|^(${NUM})px$`);
const PX_VALUE = new RegExp(String.raw`^(${NUM})px$`);

/**
 * Reads the scales from the top-level `:root` rule(s) of tokens.css:
 * `{ fs, fw, r, sp: Map<number, name>, round: name | null, problems: [string] }`. A name declared twice with different values, or
 * two names with one value, is ambiguous: it is dropped and reported in `problems`, never guessed.
 */
export function readTokens(cssText) {
  const raw = { fs: new Map(), fw: new Map(), r: new Map(), sp: new Map() };
  const problems = [];
  const seen = new Map();
  let round = null;
  for (const d of declarations(cssText)) {
    const selector = d.stack[0]?.replace(/\/\*[\s\S]*?\*\//g, '') ?? '';
    if (d.stack.length !== 1 || !selector.split(',').some((s) => s.trim() === ':root')) continue;
    if (!/^--(fs|fw|r|sp)-[\w-]+$/.test(d.prop) || seen.get(d.prop) === null) continue;
    const value = cssText.slice(d.valueStart, d.valueEnd).replace(/\/\*[\s\S]*?\*\//g, '').trim();
    if (seen.has(d.prop) && seen.get(d.prop) !== value) {
      problems.push(`${d.prop} is declared twice in :root with different values`);
      seen.set(d.prop, null);
      continue;
    }
    seen.set(d.prop, value);
  }
  for (const [prop, value] of seen) {
    if (value === null) continue;
    const [, group, rest] = /^--(fs|fw|r|sp)-([\w-]+)$/.exec(prop);
    let n;
    if (group === 'fs') n = FS_VALUE.exec(value)?.slice(1).find((x) => x !== undefined);
    else if (group === 'fw') n = /^\d+$/.test(value) ? value : undefined;
    else if (group === 'r' && value === '50%') {
      if (rest === 'round') round = prop;
      else problems.push(`${prop} is 50% but is not --r-round`);
      continue;
    } else n = PX_VALUE.exec(value)?.[1];
    if (n === undefined) {
      problems.push(`${prop}: cannot read "${value}" as a ${group} scale value`);
      continue;
    }
    const num = Number.parseFloat(n);
    if (raw[group].has(num)) raw[group].get(num).push(prop);
    else raw[group].set(num, [prop]);
  }
  const maps = { fs: new Map(), fw: new Map(), r: new Map(), sp: new Map() };
  for (const g of Object.keys(raw)) {
    for (const [num, names] of raw[g]) {
      if (names.length === 1) maps[g].set(num, names[0]);
      else problems.push(`${names.join(' and ')} share the value ${num}: not used (ambiguous)`);
    }
  }
  return { ...maps, round, problems };
}

// ---------------------------------------------------------------------------------------- rules

const SPACING_PROP = /^(?:(?:padding|margin)(?:-(?:top|right|bottom|left|block|inline)(?:-(?:start|end))?)?|(?:row-|column-)?gap)$/;
const RADIUS_PROP = /^border(?:-(?:top|bottom)-(?:left|right))?-radius$/;
export const RULES = ['font-size', 'font-weight', 'radius', 'spacing'];

/** The family a property is reported under: padding-left -> padding, border-top-left-radius -> border-radius. */
function familyOf(prop) {
  if (RADIUS_PROP.test(prop)) return 'border-radius';
  if (/^padding/.test(prop)) return 'padding';
  if (/^margin/.test(prop)) return 'margin';
  if (/gap$/.test(prop)) return 'gap';
  return prop;
}

const PX_G = new RegExp(String.raw`(?<![\w.%#+-])(${NUM})px(?![\w%.-])`, 'g');
const IMPORTANT = /!\s*important\s*$/i;

/**
 * Pure. Plans the replacements for one declaration. `value` is the masked value text (comments and strings blanked).
 * Returns `{ rule, edits: [{ start, end, to, from, token }], off: [string] }` or null when the property is not ours.
 */
function planDeclaration(prop, value, tokens) {
  const p = prop.toLowerCase();
  const bang = IMPORTANT.exec(value);
  const body = bang ? value.slice(0, bang.index) : value;
  const trimmed = body.trim();
  const lead = body.length - body.trimStart().length;
  const edits = [];
  const off = [];
  const add = (start, end, from, token) => edits.push({ start, end, from, token, to: `var(${token})` });

  if (p === 'font-size') {
    const m = PX_VALUE.exec(trimmed);
    if (!m) return { rule: 'font-size', edits, off };
    const n = Number.parseFloat(m[1]);
    if (n === 0) return { rule: 'font-size', edits, off };
    const token = tokens.fs.get(n);
    if (token) add(lead, lead + trimmed.length, trimmed, token);
    else off.push(trimmed);
    return { rule: 'font-size', edits, off };
  }
  if (p === 'font-weight') {
    if (!/^\d+$/.test(trimmed)) return { rule: 'font-weight', edits, off };
    const token = tokens.fw.get(Number.parseInt(trimmed, 10));
    if (token) add(lead, lead + trimmed.length, trimmed, token);
    else off.push(trimmed);
    return { rule: 'font-weight', edits, off };
  }
  const radius = RADIUS_PROP.test(p);
  if (!radius && !SPACING_PROP.test(p)) return null;
  const rule = radius ? 'radius' : 'spacing';
  if (radius && trimmed === '50%' && tokens.round) {
    add(lead, lead + trimmed.length, trimmed, tokens.round);
    return { rule, edits, off };
  }
  // Top-level components only: depth 0 outside every function, so calc()/min()/var()/url() are never entered.
  const depth = new Uint8Array(body.length);
  let d = 0;
  for (let i = 0; i < body.length; i++) {
    if (body[i] === ')' && d > 0) d--;
    depth[i] = d;
    if (body[i] === '(') d++;
  }
  PX_G.lastIndex = 0;
  for (const m of body.matchAll(PX_G)) {
    if (depth[m.index] !== 0) continue;
    const n = Number.parseFloat(m[1]);
    if (n === 0) continue;
    if (!radius && (n === 1 || n === 0.5)) continue; // a hairline, never a spacing step
    const token = (radius ? tokens.r : tokens.sp).get(n);
    if (token) add(m.index, m.index + m[0].length, m[0], token);
    else off.push(m[0]);
  }
  if (radius) {
    for (const m of body.matchAll(/(?<![\w.%#+-])(\d+(?:\.\d+)?|\.\d+)%/g)) if (depth[m.index] === 0 && Number.parseFloat(m[1]) !== 0) off.push(m[0]);
  }
  return { rule, edits, off };
}

// ---------------------------------------------------------------------------------------- one file

/**
 * Pure. Rewrites one stylesheet's text. Returns
 * `{ text, replacements: [{ rule, prop, decl, line, from, token, to }], skipped: { optOut: { rule: n } }, off: [{ rule, family, value }] }`.
 */
export function tokenizeText(text, tokens) {
  const masked = mask(text);
  const lineOf = makeLineOf(text);
  let exempt = null;
  const edits = [];
  const replacements = [];
  const off = [];
  const skipped = { optOut: {} };
  for (const decl of declarations(text)) {
    if (decl.prop.startsWith('--')) continue; // custom properties are never rewritten
    const plan = planDeclaration(decl.prop, masked.slice(decl.valueStart, decl.valueEnd), tokens);
    if (!plan || (plan.edits.length === 0 && plan.off.length === 0)) continue;
    exempt ??= exemptLines(text, lineOf);
    const first = lineOf(decl.declStart);
    const last = lineOf(Math.max(decl.declStart, decl.declEnd - 1));
    let isExempt = false;
    for (let l = first; l <= last; l++) if (exempt.has(l)) isExempt = true;
    if (isExempt) {
      skipped.optOut[plan.rule] = (skipped.optOut[plan.rule] ?? 0) + plan.edits.length;
      continue;
    }
    for (const e of plan.edits) {
      edits.push({ start: decl.valueStart + e.start, end: decl.valueStart + e.end, to: e.to });
      replacements.push({ rule: plan.rule, prop: decl.prop.toLowerCase(), decl: decl.declStart, line: lineOf(decl.valueStart + e.start), from: e.from, token: e.token, to: e.to });
    }
    for (const v of plan.off) off.push({ rule: plan.rule, family: familyOf(decl.prop.toLowerCase()), value: v });
  }
  let out = text;
  for (const e of edits.sort((a, b) => b.start - a.start)) out = out.slice(0, e.start) + e.to + out.slice(e.end);
  return { text: out, replacements, skipped, off };
}

// ---------------------------------------------------------------------------------------- one TS/TSX file

/** Same length as `text`; comments, and the contents of strings and templates, blanked (quotes kept). */
function maskTs(text) {
  const out = text.split('');
  const blank = (a, b) => {
    for (let k = a; k < b; k++) if (out[k] !== '\n') out[k] = ' ';
  };
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if (c === '/' && text[i + 1] === '/') {
      const end = text.indexOf('\n', i);
      const e = end === -1 ? text.length : end;
      blank(i, e);
      i = e;
    } else if (c === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2);
      const e = end === -1 ? text.length : end + 2;
      blank(i, e);
      i = e;
    } else if (c === '"' || c === "'" || c === '`') {
      let j = i + 1;
      while (j < text.length && text[j] !== c && !(c !== '`' && text[j] === '\n')) j += text[j] === '\\' ? 2 : 1;
      blank(i + 1, Math.min(j, text.length));
      i = j + 1;
    } else i++;
  }
  return out.join('');
}

/** Index of the `}` closing the `{` at `open` in masked text, or -1. */
function closeBrace(masked, open) {
  let d = 0;
  for (let i = open; i < masked.length; i++) {
    if (masked[i] === '{') d++;
    else if (masked[i] === '}' && --d === 0) return i;
  }
  return -1;
}

/**
 * Style object literals: the inner object of `style={{ ... }}`, and an object literal assigned to or returned as a
 * `CSSProperties` (`const s: CSSProperties = {`, `Record<string, CSSProperties> = {`, `): CSSProperties => ({`).
 */
function styleRegions(masked) {
  const regions = [];
  const starts = [];
  for (const m of masked.matchAll(/\bstyle=\{\s*\{/g)) starts.push(m.index + m[0].length - 1);
  for (const m of masked.matchAll(/\bCSSProperties\b[\s>\]\[]*(?:=>?)\s*\(?\s*\{/g)) starts.push(m.index + m[0].length - 1);
  for (const open of starts.sort((a, b) => a - b)) {
    if (regions.some(([a, b]) => open > a && open < b)) continue;
    const close = closeBrace(masked, open);
    if (close !== -1) regions.push([open, close]);
  }
  return regions;
}

const TS_NUMBER = /^-?(?:\d+(?:\.\d+)?|\.\d+)(?![\w.])/;
const TS_STRING = /^(["'])([^"'\\\n]*)\1/;

/**
 * Pure. Rewrites the literal style values of one .ts/.tsx file's style objects (see styleRegions). Only a whole
 * `key: <number | "string">` property directly followed by `,` or `}` is read; anything computed is left alone.
 * A unitless number means px, except for fontWeight. Same result shape as tokenizeText.
 */
export function tokenizeTsText(text, tokens) {
  const masked = maskTs(text);
  const lineOf = makeLineOf(text);
  let exempt = null;
  const edits = [];
  const replacements = [];
  const off = [];
  const skipped = { optOut: {} };
  for (const [open, close] of styleRegions(masked)) {
    const keyRe = /(?<![\w$.])([a-zA-Z]+)\s*:\s*/g;
    keyRe.lastIndex = open + 1;
    let m;
    while ((m = keyRe.exec(masked)) && m.index < close) {
      const before = masked.slice(open, m.index).trimEnd();
      if (!/[{,]$/.test(before)) continue; // a ternary or a type annotation, not an object key
      const prop = m[1].replace(/[A-Z]/g, (x) => `-${x.toLowerCase()}`);
      const at = m.index + m[0].length;
      const rest = text.slice(at, close);
      const num = TS_NUMBER.exec(rest);
      const str = num ? null : TS_STRING.exec(rest);
      if (!num && !str) continue;
      const litEnd = at + (num ?? str)[0].length;
      if (!/^\s*[,}]/.test(masked.slice(litEnd, close + 1))) continue; // part of an expression
      let value;
      if (num) {
        if (prop === 'font-weight') value = num[0];
        else if (prop === 'font-size' || prop.endsWith('radius') || SPACING_PROP.test(prop)) value = `${num[0]}px`;
        else continue;
      } else value = str[2];
      const plan = planDeclaration(prop, value, tokens);
      if (!plan || (plan.edits.length === 0 && plan.off.length === 0)) continue;
      exempt ??= exemptLines(text, lineOf);
      if (exempt.has(lineOf(m.index))) {
        skipped.optOut[plan.rule] = (skipped.optOut[plan.rule] ?? 0) + plan.edits.length;
        continue;
      }
      for (const v of plan.off) off.push({ rule: plan.rule, family: familyOf(prop), value: num && prop !== 'font-weight' ? num[0] : v });
      if (plan.edits.length === 0) continue;
      let next = value;
      for (const e of [...plan.edits].sort((a, b) => b.start - a.start)) next = next.slice(0, e.start) + e.to + next.slice(e.end);
      const q = str ? str[1] : '"';
      edits.push({ start: at, end: litEnd, to: `${q}${next}${q}` });
      for (const e of plan.edits) {
        replacements.push({ rule: plan.rule, prop, decl: m.index, line: lineOf(m.index), from: num ? num[0] : e.from, token: e.token, to: e.to });
      }
    }
  }
  let out = text;
  for (const e of edits.sort((a, b) => b.start - a.start)) out = out.slice(0, e.start) + e.to + out.slice(e.end);
  return { text: out, replacements, skipped, off };
}

// ---------------------------------------------------------------------------------------- tree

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
    } else if (e.isFile() && SCAN_EXT.test(e.name) && !SKIP_FILE.test(e.name) && !GENERATED_FILE.test(e.name)) {
      out.push(path.relative(rootDir, p).split(path.sep).join('/'));
    }
  }
}

const SCAN_EXT = /\.(css|ts|tsx)$/;
const GENERATED_FILE = /(?:\.gen|\.generated|-generated)\.[a-z]+$/;
/** TS/TSX under these share the fixed geometry of EXCLUDED_FILES, so their inline styles are left alone too. */
export const EXCLUDED_TS_DIRS = ['apps/island/src', 'ui/shell/src/pages/island'];

/** The CSS and TS/TSX files this codemod may touch: lint-style's scope minus tokens.css, the lint allowlist, EXCLUDED_FILES and EXCLUDED_TS_DIRS. */
export function listFiles({ rootDir = root, allowPath = ALLOW_PATH, only = [] } = {}) {
  const files = [];
  for (const r of SCAN_ROOTS) walk(path.join(rootDir, r), rootDir, files);
  const allow = readAllowlist(allowPath);
  const excluded = new Set(EXCLUDED_FILES.map((e) => e.path));
  const prefixes = only.map((o) => o.replace(/^\.\//, '').replace(/\/+$/, ''));
  return files
    .filter((f) => f !== TOKENS_REL && !excluded.has(f) && !allow.some((a) => a.re.test(f)))
    .filter((f) => f.endsWith('.css') || !EXCLUDED_TS_DIRS.some((d) => f.startsWith(`${d}/`)))
    .filter((f) => prefixes.length === 0 || prefixes.some((p) => f === p || f.startsWith(`${p}/`)))
    .sort();
}

function top(map, n) {
  return [...map].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, n);
}

/** Runs the codemod over the tree. Returns `{ files, changedFiles, stats, off, problems }`; writes only when `write`. */
export function run({ rootDir = root, allowPath = ALLOW_PATH, only = [], write = false } = {}) {
  const tokens = readTokens(fs.readFileSync(path.join(rootDir, TOKENS_REL), 'utf8'));
  const files = listFiles({ rootDir, allowPath, only });
  const stats = Object.fromEntries(RULES.map((r) => [r, { replaced: 0, decls: new Set(), optOut: 0 }]));
  const off = new Map(); // `${rule}\t${family}` -> Map(value -> count)
  const changedFiles = new Map();
  for (const rel of files) {
    const abs = path.join(rootDir, rel);
    const before = fs.readFileSync(abs, 'utf8');
    const r = rel.endsWith('.css') ? tokenizeText(before, tokens) : tokenizeTsText(before, tokens);
    for (const x of r.replacements) {
      stats[x.rule].replaced++;
      stats[x.rule].decls.add(`${rel}:${x.decl}`);
    }
    for (const [rule, n] of Object.entries(r.skipped.optOut)) stats[rule].optOut += n;
    for (const x of r.off) {
      const k = `${x.rule}\t${x.family}`;
      if (!off.has(k)) off.set(k, new Map());
      off.get(k).set(x.value, (off.get(k).get(x.value) ?? 0) + 1);
    }
    if (r.text !== before) {
      changedFiles.set(rel, r.replacements.length);
      if (write) fs.writeFileSync(abs, r.text);
    }
  }
  return { files, changedFiles, stats, off, problems: tokens.problems };
}

export function main({ argv = process.argv.slice(2), out = console, rootDir = root, allowPath = ALLOW_PATH } = {}) {
  const only = [];
  let write = false;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--write') write = true;
    else if (argv[i] === '--only') only.push(argv[++i] ?? '');
    else {
      out.error(`tokenize-style: unknown argument ${argv[i]} (use --write, --only <path prefix>)`);
      return 2;
    }
  }
  if (only.some((o) => !o)) {
    out.error('tokenize-style: --only needs a path prefix');
    return 2;
  }
  let res;
  try {
    res = run({ rootDir, allowPath, only, write });
  } catch (e) {
    out.error(`tokenize-style: ${String(e.message ?? e).split('\n')[0]}`);
    return 2;
  }
  out.log(`tokenize-style ${write ? '--write' : '(dry run)'}: ${res.files.length} CSS/TS files in scope${only.length ? ` (--only ${only.join(' ')})` : ''}, ${res.changedFiles.size} ${write ? 'changed' : 'would change'}`);
  for (const p of res.problems) out.log(`  warning: ${p}`);
  out.log('rule         replacements  declarations  skipped(style-ok)');
  for (const rule of RULES) {
    const s = res.stats[rule];
    out.log(`${rule.padEnd(12)} ${String(s.replaced).padStart(12)}  ${String(s.decls.size).padStart(12)}  ${String(s.optOut).padStart(17)}`);
  }
  out.log('off-scale literals left alone (top 8 per property):');
  const keys = [...res.off.keys()].sort();
  for (const k of keys) {
    const m = res.off.get(k);
    const total = [...m.values()].reduce((a, b) => a + b, 0);
    out.log(`  ${k.split('\t')[1]} (${total}): ${top(m, 8).map(([v, c]) => `${v} x${c}`).join(', ')}`);
  }
  out.log(`excluded files: ${EXCLUDED_FILES.map((e) => e.path).join(', ')}`);
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exit(main());
}
