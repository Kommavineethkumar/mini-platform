// Run with: node --test tools/tokenize-style.test.mjs   (nothing in the gate runs tools/*.test.mjs)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readTokens, tokenizeText, tokenizeTsText, listFiles, run, main, EXCLUDED_FILES, TOKENS_REL } from './tokenize-style.mjs';
import { scanTree, readAllowlist, ALLOW_PATH } from './lint-style.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TOKENS_CSS = fs.readFileSync(path.join(root, TOKENS_REL), 'utf8');
const T = readTokens(TOKENS_CSS);
const fix = (s) => tokenizeText(s, T).text;

// ---------------------------------------------------------------- tokens

test('tokens: read from tokens.css :root, no problems, scales complete', () => {
  assert.deepEqual(T.problems, []);
  assert.equal(T.fs.get(13), '--fs-body');
  assert.equal(T.fs.get(10.5), '--fs-micro');
  assert.equal(T.fw.get(600), '--fw-semibold');
  assert.equal(T.r.get(8), '--r-md');
  assert.equal(T.r.get(999), '--r-pill');
  assert.equal(T.round, '--r-round');
  assert.equal(T.sp.get(2), '--sp-05');
  assert.equal(T.sp.get(48), '--sp-12');
});

test('tokens: ambiguous or conflicting names are dropped and reported, never guessed', () => {
  const t = readTokens(':root{--sp-1:4px;--sp-x:4px;--sp-2:8px;--sp-2:9px}');
  assert.equal(t.sp.has(4), false);
  assert.equal(t.sp.has(8), false);
  assert.equal(t.problems.length, 2);
  assert.equal(readTokens('.a{--sp-1:4px}\n@media(x){:root{--sp-1:4px}}').sp.size, 0, 'only a top-level :root counts');
});

// ---------------------------------------------------------------- font-size / font-weight

test('font-size: px on the scale becomes the token, others stay', () => {
  assert.equal(fix('a{font-size:13px}'), 'a{font-size:var(--fs-body)}');
  assert.equal(fix('a{font-size: 10.5px !important}'), 'a{font-size: var(--fs-micro) !important}');
  assert.equal(fix('a{font-size:12.5px}'), 'a{font-size:12.5px}');
  assert.equal(fix('a{font-size:1.2em;font-size:120%;font-size:0;font-size:calc(13px * var(--text-scale))}'), 'a{font-size:1.2em;font-size:120%;font-size:0;font-size:calc(13px * var(--text-scale))}');
  assert.equal(fix('a{font:13px/1.4 system-ui}'), 'a{font:13px/1.4 system-ui}', 'the font shorthand is not touched');
});

test('font-weight: 400-700 become tokens; keywords and off-scale numbers stay', () => {
  assert.equal(fix('a{font-weight:600;font-weight:400}'), 'a{font-weight:var(--fw-semibold);font-weight:var(--fw-regular)}');
  assert.equal(fix('a{font-weight:normal;font-weight:bold;font-weight:650;font-weight:300}'), 'a{font-weight:normal;font-weight:bold;font-weight:650;font-weight:300}');
});

// ---------------------------------------------------------------- radius

test('radius: each px component, 50% only as the whole value, 999px exactly', () => {
  assert.equal(fix('a{border-radius:8px}'), 'a{border-radius:var(--r-md)}');
  assert.equal(fix('a{border-radius:8px 8px 0 0}'), 'a{border-radius:var(--r-md) var(--r-md) 0 0}');
  assert.equal(fix('a{border-radius:50%}'), 'a{border-radius:var(--r-round)}');
  assert.equal(fix('a{border-radius:50% 0}'), 'a{border-radius:50% 0}');
  assert.equal(fix('a{border-radius:999px}'), 'a{border-radius:var(--r-pill)}');
  assert.equal(fix('a{border-radius:9999px}'), 'a{border-radius:9999px}');
  assert.equal(fix('a{border-radius:7px 6px}'), 'a{border-radius:7px var(--r-sm)}');
  assert.equal(fix('a{border-top-left-radius:12px;border-bottom-right-radius:50%}'), 'a{border-top-left-radius:var(--r-xl);border-bottom-right-radius:var(--r-round)}');
  assert.equal(fix('a{border-radius:10px / 6px}'), 'a{border-radius:var(--r-lg) / var(--r-sm)}');
  assert.equal(fix('a{border-radius:0;border-radius:1px}'), 'a{border-radius:0;border-radius:1px}');
});

// ---------------------------------------------------------------- spacing

test('spacing: shorthand with mixed components', () => {
  assert.equal(fix('a{padding:6px 13px 0 auto}'), 'a{padding:var(--sp-15) 13px 0 auto}');
  assert.equal(fix('a{padding:4px 8px 12px 16px}'), 'a{padding:var(--sp-1) var(--sp-2) var(--sp-3) var(--sp-4)}');
  assert.equal(fix('a{margin:0 auto}'), 'a{margin:0 auto}');
  assert.equal(fix('a{margin:-4px 2px}'), 'a{margin:-4px var(--sp-05)}', 'negative components stay');
  assert.equal(fix('a{padding:1px 0.5px 10%}'), 'a{padding:1px 0.5px 10%}');
});

test('spacing: longhands, logical variants, gap family', () => {
  assert.equal(fix('a{padding-left:8px;margin-block-start:12px;padding-inline:4px 6px;gap:8px;row-gap:4px;column-gap:16px}'),
    'a{padding-left:var(--sp-2);margin-block-start:var(--sp-3);padding-inline:var(--sp-1) var(--sp-15);gap:var(--sp-2);row-gap:var(--sp-1);column-gap:var(--sp-4)}');
  assert.equal(fix('a{gap:8px 5px}'), 'a{gap:var(--sp-2) 5px}');
});

test('spacing: nothing inside calc/min/max/clamp/var/url; var() components skipped, siblings still replaced', () => {
  assert.equal(fix('a{padding:calc(8px + 4px) 8px}'), 'a{padding:calc(8px + 4px) var(--sp-2)}');
  assert.equal(fix('a{padding:min(8px, 4px);margin:max(8px,4px);gap:clamp(4px,8px,12px)}'), 'a{padding:min(8px, 4px);margin:max(8px,4px);gap:clamp(4px,8px,12px)}');
  assert.equal(fix('a{padding:var(--x, 8px) 12px}'), 'a{padding:var(--x, 8px) var(--sp-3)}');
  assert.equal(fix('a{padding:var(--sp-2, 8px)}'), 'a{padding:var(--sp-2, 8px)}');
});

// ---------------------------------------------------------------- never touched

test('other properties are never touched', () => {
  const s = 'a{width:8px;height:12px;top:4px;left:8px;inset:8px;translate:8px 4px;line-height:16px;letter-spacing:8px;border:8px solid red;border-width:8px;box-shadow:0 8px 12px #000;opacity:.4;transition:all 100ms;animation:x 170ms;z-index:8;color:#fff;margin-left:auto}';
  assert.equal(fix(s), s);
});

test('exclusions: custom properties, at-rule preludes, url(), strings, comments, @keyframes names', () => {
  const s = [
    ':root{--pad:8px;--fs:13px;--r:8px;--w:600}',
    '@media (min-width:600px){a{color:red}}',
    '@container (min-width:12px){a{color:red}}',
    '@supports (font-size:13px) and (padding:8px){a{color:red}}',
    '@keyframes pad8px{from{opacity:0}to{opacity:1}}',
    'a{background:url(data:image/svg+xml;utf8,<svg padding="8px"/>);content:"padding: 8px; font-size: 13px"}',
    '/* a{padding:8px;font-size:13px;border-radius:8px} */',
    'a{padding:var(--a,8px)}',
  ].join('\n');
  assert.equal(fix(s), s);
  assert.equal(fix('a{padding:8px/* 8px */4px}'), 'a{padding:var(--sp-2)/* 8px */var(--sp-1)}');
  assert.equal(fix('@media (min-width:600px){a{padding:8px}}'), '@media (min-width:600px){a{padding:var(--sp-2)}}');
  assert.equal(fix('@keyframes k{from{padding:8px}}'), '@keyframes k{from{padding:var(--sp-2)}}', 'declarations inside keyframes are ordinary');
});

test('style-ok: same line, previous alone-on-line comment, a reason is mandatory', () => {
  assert.equal(fix('a{padding:8px /* style-ok: pinned by the geometry test */}'), 'a{padding:8px /* style-ok: pinned by the geometry test */}');
  assert.equal(fix('/* style-ok: pinned */\na{padding:8px;gap:4px}\nb{padding:8px}'), '/* style-ok: pinned */\na{padding:8px;gap:4px}\nb{padding:var(--sp-2)}');
  assert.equal(fix('a{padding:8px /* style-ok */}'), 'a{padding:var(--sp-2) /* style-ok */}', 'a bare style-ok exempts nothing');
  assert.equal(fix('a{\n  padding:8px; /* style-ok: pinned */\n  gap:4px;\n}'), 'a{\n  padding:8px; /* style-ok: pinned */\n  gap:var(--sp-1);\n}');
  assert.equal(tokenizeText('a{padding:8px /* style-ok: pinned */}', T).skipped.optOut.spacing, 1);
});

// ---------------------------------------------------------------- bytes preserved

test('dense one-line rules and formatting survive byte for byte', () => {
  const src = '.a{padding:6px 8px;font-size:13px;border-radius:50%;margin:0}.b:hover{font-weight:600!important;gap:4px}\n.c {\n  padding : 8px   12px ;\r\n  font-size:  14px  !important ;\n}\n';
  const out = fix(src);
  assert.equal(out, '.a{padding:var(--sp-15) var(--sp-2);font-size:var(--fs-body);border-radius:var(--r-round);margin:0}.b:hover{font-weight:var(--fw-semibold)!important;gap:var(--sp-1)}\n.c {\n  padding : var(--sp-2)   var(--sp-3) ;\r\n  font-size:  var(--fs-title)  !important ;\n}\n');
  assert.equal(fix('a{padding:8px}'), 'a{padding:var(--sp-2)}');
  assert.equal(fix('a{padding:8px;}b{padding:8px'), 'a{padding:var(--sp-2);}b{padding:var(--sp-2)', 'a last declaration without ; or }');
});

test('idempotent: a second pass changes nothing', () => {
  const src = '.a{padding:6px 13px 0 auto;font-size:13px;border-radius:8px 50%;gap:5px 8px;font-weight:500}@media(x){.b{margin:12px}}';
  const once = fix(src);
  assert.notEqual(once, src);
  assert.equal(fix(once), once);
  assert.equal(tokenizeText(once, T).replacements.length, 0);
});

// ---------------------------------------------------------------- property-based

test('property: every replacement resolves, through tokens.css, to exactly the literal it replaced', () => {
  const resolve = (tokenName) => {
    const m = new RegExp(`(?:^|[;{\\s])${tokenName}\\s*:\\s*([^;}]+)`).exec(TOKENS_CSS);
    assert.ok(m, `${tokenName} is declared in tokens.css`);
    return m[1].trim().replace(/^calc\(\s*([\d.]+px)\s*\*\s*var\(--text-scale\)\s*\)$/, '$1');
  };
  const props = ['font-size', 'font-weight', 'border-radius', 'border-top-left-radius', 'padding', 'padding-block-end', 'margin', 'margin-left', 'gap', 'row-gap', 'column-gap'];
  let seed = 12345;
  const rnd = (n) => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n;
  const lits = [];
  for (let n = 0; n <= 60; n++) lits.push(`${n}px`, `${n}.5px`);
  lits.push('999px', '9999px', '50%', '400', '500', '600', '700', '650', 'auto', '0', '1px');
  let checked = 0;
  for (let i = 0; i < 20000; i++) {
    const prop = props[rnd(props.length)];
    const parts = Array.from({ length: 1 + rnd(4) }, () => lits[rnd(lits.length)]);
    const r = tokenizeText(`a{${prop}:${parts.join(' ')}}`, T);
    for (const x of r.replacements) {
      assert.equal(resolve(x.token), x.from, `${prop}: ${x.from} -> ${x.to}`);
      assert.equal(x.to, `var(${x.token})`);
      checked++;
    }
  }
  assert.ok(checked > 1000, `checked ${checked} replacements`);
});

test('property: every token of every scale is reachable from its own literal', () => {
  for (const [group, prop, fmt] of [['fs', 'font-size', (n) => `${n}px`], ['fw', 'font-weight', String], ['r', 'border-radius', (n) => `${n}px`], ['sp', 'padding', (n) => `${n}px`]]) {
    for (const [n, name] of T[group]) {
      assert.equal(fix(`a{${prop}:${fmt(n)}}`), `a{${prop}:var(${name})}`, `${prop} ${n}`);
    }
  }
});

// ---------------------------------------------------------------- files

function tmpTree(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tokenize-style-'));
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), text);
  }
  fs.writeFileSync(path.join(dir, 'allow.json'), JSON.stringify({ version: 1, allow: [{ path: 'ui/shell/src/allowed.css', reason: 'test allowlist' }] }));
  return dir;
}
const quiet = () => {
  const lines = [];
  return { lines, log: (s) => lines.push(s), error: (s) => lines.push(`ERR ${s}`) };
};

test('scope: kit/shell/apps css only; never tokens.css, the lint allowlist, excluded files, test/lab dirs; --only limits', () => {
  const css = 'a{padding:8px}';
  const dir = tmpTree({
    [TOKENS_REL]: `:root{--sp-2:8px}`,
    'ui/kit/src/widgets.css': css,
    'ui/shell/src/allowed.css': css,
    'ui/shell/src/lab/x.css': css,
    'ui/shell/src/a.test.css': css,
    'ui/shell/src/code.tsx': 'const s = "padding: 8px"',
    'apps/foo/src/styles.css': css,
    'apps/foo/node_modules/x.css': css,
    'apps/island/src/styles.css': css,
    'crates/x/y.css': css,
  });
  const allowPath = path.join(dir, 'allow.json');
  assert.deepEqual(listFiles({ rootDir: dir, allowPath }), ['apps/foo/src/styles.css', 'ui/kit/src/widgets.css', 'ui/shell/src/code.tsx']);
  assert.deepEqual(listFiles({ rootDir: dir, allowPath, only: ['apps'] }), ['apps/foo/src/styles.css']);
  assert.deepEqual(listFiles({ rootDir: dir, allowPath, only: ['ui/kit/src/widgets.css'] }), ['ui/kit/src/widgets.css']);
  assert.deepEqual(listFiles({ rootDir: dir, allowPath, only: ['ui/k'] }), [], 'a prefix matches whole path segments');
});

test('run: dry run writes nothing; --write applies; a second --write changes nothing', () => {
  const dir = tmpTree({
    [TOKENS_REL]: ':root{--sp-2:8px;--fs-body:calc(13px * var(--text-scale));--r-md:8px;--fw-bold:700}',
    'ui/kit/src/a.css': '.a{padding:8px;font-size:13px;border-radius:8px;font-weight:700;gap:5px}',
    'ui/shell/src/allowed.css': '.a{padding:8px}',
  });
  const allowPath = path.join(dir, 'allow.json');
  const file = path.join(dir, 'ui/kit/src/a.css');
  const before = fs.readFileSync(file, 'utf8');
  const io = quiet();
  assert.equal(main({ argv: [], out: io, rootDir: dir, allowPath }), 0);
  assert.equal(fs.readFileSync(file, 'utf8'), before);
  assert.match(io.lines.join('\n'), /1 would change/);
  assert.match(io.lines.join('\n'), /gap \(1\): 5px x1/);
  assert.equal(main({ argv: ['--write'], out: quiet(), rootDir: dir, allowPath }), 0);
  const after = fs.readFileSync(file, 'utf8');
  assert.equal(after, '.a{padding:var(--sp-2);font-size:var(--fs-body);border-radius:var(--r-md);font-weight:var(--fw-bold);gap:5px}');
  assert.equal(fs.readFileSync(path.join(dir, 'ui/shell/src/allowed.css'), 'utf8'), '.a{padding:8px}');
  const second = run({ rootDir: dir, allowPath, write: true });
  assert.equal(second.changedFiles.size, 0);
  assert.equal(fs.readFileSync(file, 'utf8'), after);
});

test('main: bad arguments exit 2', () => {
  const io = quiet();
  assert.equal(main({ argv: ['--nope'], out: io }), 2);
  assert.equal(main({ argv: ['--only'], out: io }), 2);
});

test('scope agrees with lint-style: every CSS file it counts is listed here, or excluded on purpose', () => {
  const lintCss = Object.keys(scanTree(root, readAllowlist(ALLOW_PATH)).counts).filter((f) => f.endsWith('.css'));
  const ours = new Set(listFiles());
  const excluded = new Set(EXCLUDED_FILES.map((e) => e.path));
  for (const f of lintCss) assert.ok(ours.has(f) || excluded.has(f), `${f} is counted by lint-style but not reachable by the codemod`);
});

test('every excluded file exists and carries a reason', () => {
  for (const e of EXCLUDED_FILES) {
    assert.ok(fs.existsSync(path.join(root, e.path)), e.path);
    assert.ok(e.reason.length > 20, e.path);
  }
});

// ---------------------------------------------------------------- TS/TSX inline styles

const fixTs = (s) => tokenizeTsText(s, T).text;
const v = (map, n) => `"var(${map.get(n)})"`;

test('ts: style={{}} literals move onto tokens; unitless numbers are px, fontWeight stays a weight', () => {
  assert.equal(
    fixTs('<div style={{ fontSize: 13, fontWeight: 600, borderRadius: 8, gap: 8 }} />'),
    `<div style={{ fontSize: ${v(T.fs, 13)}, fontWeight: ${v(T.fw, 600)}, borderRadius: ${v(T.r, 8)}, gap: ${v(T.sp, 8)} }} />`,
  );
  assert.equal(
    fixTs('<div style={{ padding: "8px 12px", margin: \'4px 0\' }} />'),
    `<div style={{ padding: "var(${T.sp.get(8)}) var(${T.sp.get(12)})", margin: 'var(${T.sp.get(4)}) 0' }} />`,
  );
});

test('ts: CSSProperties objects are rewritten; other objects are not', () => {
  assert.equal(fixTs('const s: CSSProperties = { gap: 8 };'), `const s: CSSProperties = { gap: ${v(T.sp, 8)} };`);
  assert.equal(
    fixTs('const s: Record<string, JSX.CSSProperties> = { a: { padding: 4 } };'),
    `const s: Record<string, JSX.CSSProperties> = { a: { padding: ${v(T.sp, 4)} } };`,
  );
  assert.equal(fixTs('const box = (): CSSProperties => ({ gap: 8 });'), `const box = (): CSSProperties => ({ gap: ${v(T.sp, 8)} });`);
  for (const src of ['const layout = { gap: 8, padding: 12 };', 'ctx.font = "12px sans";', '<text fontSize={12} />', 'h("div", { style: { gap: 8 } })']) {
    assert.equal(fixTs(src), src);
  }
});

test('ts: computed, off-scale, zero, unitless and non-style keys are left alone', () => {
  const same = [
    '<div style={{ gap: size }} />',
    '<div style={{ gap: 8 * scale }} />',
    '<div style={{ gap: on ? 8 : 4 }} />',
    '<div style={{ padding: `${p}px` }} />',
    '<div style={{ fontSize: 12.5, fontWeight: 650, gap: 5 }} />',
    '<div style={{ margin: 0, padding: "0" }} />',
    '<div style={{ lineHeight: 1.4, opacity: 0.5, flex: 1, zIndex: 8, width: 8 }} />',
    '<div style={{ gap: 1, padding: "calc(8px + 1px)" }} />',
    '<div style={{ /* gap: 8, */ fontSize: "var(--fs-body)" }} />',
  ];
  for (const src of same) assert.equal(fixTs(src), src, src);
  const r = tokenizeTsText('<div style={{ fontSize: 12.5, gap: 5 }} />', T);
  assert.deepEqual(r.off.map((o) => [o.family, o.value]), [['font-size', '12.5'], ['gap', '5']]);
});

test('ts: style-ok exempts the line and is counted; re-running changes nothing', () => {
  const src = '<div style={{\n  gap: 8, // style-ok: matches the native toolbar\n  padding: 8,\n}} />';
  const r = tokenizeTsText(src, T);
  assert.equal(r.text, `<div style={{\n  gap: 8, // style-ok: matches the native toolbar\n  padding: ${v(T.sp, 8)},\n}} />`);
  assert.equal(r.skipped.optOut.spacing, 1);
  assert.equal(fixTs(r.text), r.text);
});

test('ts: run() rewrites .tsx, skips tests, generated files and the island dirs', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tokenize-ts-'));
  const put = (rel, body) => {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), body);
  };
  const allowPath = path.join(dir, 'allow.json');
  fs.writeFileSync(allowPath, JSON.stringify({ version: 1, allow: [] }));
  put(TOKENS_REL, TOKENS_CSS);
  const src = '<div style={{ gap: 8 }} />';
  for (const rel of ['apps/foo/src/a.tsx', 'apps/foo/src/a.test.tsx', 'apps/foo/src/b.gen.ts', 'apps/island/src/c.tsx', 'ui/shell/src/pages/island/d.tsx']) put(rel, src);
  const res = run({ rootDir: dir, allowPath, write: true });
  assert.deepEqual([...res.changedFiles.keys()], ['apps/foo/src/a.tsx']);
  assert.equal(fs.readFileSync(path.join(dir, 'apps/foo/src/a.tsx'), 'utf8'), `<div style={{ gap: ${v(T.sp, 8)} }} />`);
  assert.equal(fs.readFileSync(path.join(dir, 'apps/island/src/c.tsx'), 'utf8'), src);
  fs.rmSync(dir, { recursive: true, force: true });
});
