// Run with: node --test tools/lint-style.test.mjs   (nothing in the gate runs tools/*.test.mjs)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { scanText, compare, applyUpdate, readBaseline, readAllowlist, globToRegExp, scanTree, main, totals } from './lint-style.mjs';

const css = (s) => scanText('a.css', s).counts;
const ts = (s) => scanText('a.tsx', s).counts;

// ---------------------------------------------------------------- colour

test('color: hex of every length, rgb/hsl/oklch calls, one per literal', () => {
  assert.deepEqual(css('a{color:#fff;background:#ffffff80;border-color:#abcd}'), { color: 3 });
  assert.deepEqual(css('a{color:rgb(0 0 0);b:rgba(1,2,3,.5);c:hsl(1 2% 3%);d:oklch(1 0 0)}'), { color: 4 });
  assert.deepEqual(css('a{background:linear-gradient(#fff, #000)}'), { color: 2 });
});

test('color: named colours only in colour properties', () => {
  assert.deepEqual(css('a{color:white;border:1px solid red}'), { color: 2 });
  assert.deepEqual(css('a{white-space:nowrap;font-family:red-hat;content:"white"}'), {});
  assert.deepEqual(ts('const s = { color: "white", backgroundColor: "Gray" };'), { color: 2 });
});

test('color: exclusions are transparent, currentColor, keywords, var() and its fallback, url refs', () => {
  assert.deepEqual(css('a{color:currentColor;background:transparent;border-color:inherit;fill:none}'), {});
  assert.deepEqual(css('a{color:var(--fg, #fff);background:var(--bg, var(--x, rgba(0,0,0,.5)))}'), {});
  assert.deepEqual(css('a{color:rgba(var(--rgb), .5);background:rgb(from var(--c) r g b)}'), {});
  assert.deepEqual(css('a{fill:url(#abc);background:url("data:image/svg+xml,%23fff")}'), {});
  assert.deepEqual(ts('<a href="#add">x</a> &#123;'), {});
});

test('color: literals count in custom property declarations and in TS strings', () => {
  assert.deepEqual(css(':root{--accent:#ff0000;--gap:12px}'), { color: 1 });
  assert.deepEqual(ts('const c = "#ff0000";'), { color: 1 });
});

// ---------------------------------------------------------------- fontSize

test('fontSize: literal lengths count, tokens, zero, keywords and percentages do not', () => {
  assert.deepEqual(css('a{font-size:12px}b{font-size:.8rem}c{font-size:calc(var(--fs-body) + 2px)}'), { fontSize: 3 });
  assert.deepEqual(css('a{font-size:var(--fs-body)}b{font-size:var(--fs, 12px)}c{font-size:inherit}d{font-size:120%}e{font-size:small}f{font-size:0}'), {});
  assert.deepEqual(css('a{font-size:calc(var(--fs-body) * 1.2)}'), {});
});

test('fontSize: TS number is px, quoted string and kebab in a template string are read', () => {
  assert.deepEqual(ts('const a = { fontSize: 12 }; const b = { fontSize: "1.2rem" };'), { fontSize: 2 });
  assert.deepEqual(ts('const a = { fontSize: "var(--fs-sm)" }; const c = { fontSize: size };'), {});
  assert.deepEqual(ts('const k = `font-size: 13px;`;'), { fontSize: 1 });
});

// ---------------------------------------------------------------- radius

test('radius: non-zero lengths and percentages count (pill and circle too); 0 and var() do not', () => {
  assert.deepEqual(css('a{border-radius:6px}b{border-top-left-radius:50%}c{border-radius:9999px}d{border-radius:0 4px 0 0}'), { radius: 4 });
  assert.deepEqual(css('a{border-radius:0}b{border-radius:0px}c{border-radius:var(--r-md)}d{border-radius:var(--r, 8px)}e{border-radius:inherit}'), {});
  assert.deepEqual(ts('const s = { borderRadius: 6, borderTopLeftRadius: "4px" };'), { radius: 2 });
});

// ---------------------------------------------------------------- spacing

test('spacing: padding, margin, gap lengths count once per declaration', () => {
  assert.deepEqual(css('a{padding:8px 12px;margin-top:4px;gap:6px;row-gap:2px;column-gap:1rem;padding-inline-start:3px}'), { spacing: 6 });
  assert.deepEqual(css('a{padding:calc(100% - 8px)}'), { spacing: 1 });
});

test('spacing: zero, auto, percent, var(), unitless calc, other properties do not count', () => {
  assert.deepEqual(css('a{padding:0;margin:0 auto;gap:0px;padding:50%;margin:var(--sp-3);gap:var(--g, 8px)}'), {});
  assert.deepEqual(css('a{padding:calc(var(--sp-2) * 2);width:12px;scroll-padding:8px;top:4px}'), {});
});

test('spacing: a 1px or 0.5px hairline is ignored, 2px is not', () => {
  assert.deepEqual(css('a{margin-top:-1px;padding:1px;gap:0.5px}'), {});
  assert.deepEqual(css('a{padding:1px 2px}'), { spacing: 1 });
});

test('spacing: TS number is px, once even though two readings could see it', () => {
  assert.deepEqual(ts('const s = { gap: 8, padding: "4px 8px", margin: 0, margin2: 3 };'), { spacing: 2 });
  assert.deepEqual(ts('const s = { gap: 8, padding: 6 };'), { spacing: 2 });
});

// ---------------------------------------------------------------- shadow

test('shadow: lengths and colour literals count; none, tokens and a 1px ring do not', () => {
  assert.deepEqual(css('a{box-shadow:0 1px 2px var(--shadow)}b{text-shadow:0 0 4px black}'), { shadow: 2 });
  assert.deepEqual(css('a{box-shadow:none}b{box-shadow:var(--card-shadow)}c{box-shadow:0 0 0 1px var(--line)}d{box-shadow:inset 0 0 0 1px var(--b)}'), {});
});

test('shadow: an rgba inside a shadow counts under both color and shadow', () => {
  assert.deepEqual(css('a{box-shadow:inset 0 1px 0 rgba(255,255,255,.1)}'), { shadow: 1, color: 1 });
});

test('shadow: a multi-line value is one declaration', () => {
  assert.deepEqual(css('a{\n  box-shadow:\n    0 1px 2px var(--s),\n    0 4px 8px var(--s);\n}'), { shadow: 1 });
});

// ---------------------------------------------------------------- duration

test('duration: non-zero time literals in transition and animation count once per declaration', () => {
  assert.deepEqual(css('a{transition:color .15s,background 200ms var(--ease)}b{animation:spin 1.2s linear infinite}'), { duration: 2 });
  assert.deepEqual(css('a{transition-duration:.2s}b{animation-delay:150ms}'), { duration: 2 });
  assert.deepEqual(ts("const s = { transition: 'opacity 0.3s ease' };"), { duration: 1 });
});

test('duration: tokens, zero and none do not count', () => {
  assert.deepEqual(css('a{transition:color var(--t-swap)}b{transition:none}c{transition:opacity 0s}d{transition:all var(--dur-fast) var(--ease)}'), {});
  assert.deepEqual(css('a{transition-delay:0ms}b{animation:spin var(--dur-loop-slow) linear infinite}'), {});
});

// ---------------------------------------------------------------- zIndex

test('zIndex: non-zero integers count; auto, 0 and var() do not', () => {
  assert.deepEqual(css('a{z-index:10}b{z-index:-1}c{z-index:0}d{z-index:auto}e{z-index:var(--z-menu)}'), { zIndex: 2 });
  assert.deepEqual(ts('const s = { zIndex: 5 }; const t = { zIndex: "var(--z)" }; const u = { zIndex: 0 };'), { zIndex: 1 });
});

// ---------------------------------------------------------------- comments and opt-out

test('literals inside comments are ignored', () => {
  assert.deepEqual(css('/* color:#fff; padding: 8px */ a{margin:0}'), {});
  assert.deepEqual(ts('// const c = "#fff"; fontSize: 12\nconst x = 1;'), {});
});

test('style-ok with a reason exempts its line (CSS, TS) and, alone on a line, the next line', () => {
  assert.deepEqual(css('a{color:#fff /* style-ok: brand logo colour */}'), {});
  assert.deepEqual(css('/* style-ok: brand logo colour */\na{color:#fff}\nb{color:#000}'), { color: 1 });
  assert.deepEqual(ts('const a = { fontSize: 12 }; // style-ok: canvas pixel size\nconst b = { fontSize: 13 };'), { fontSize: 1 });
  assert.deepEqual(ts('// style-ok: sample data\nconst c = "#ff0000";'), {});
});

test('style-ok without a reason exempts nothing and is counted as optOut', () => {
  assert.deepEqual(css('a{color:#fff /* style-ok */}'), { color: 1, optOut: 1 });
  assert.deepEqual(css('a{color:#fff /* style-ok: */}'), { color: 1, optOut: 1 });
  assert.deepEqual(css('a{color:#fff /* style-ok: x */}'), { color: 1, optOut: 1 });
  assert.deepEqual(ts('const c = "#fff"; // style-ok'), { color: 1, optOut: 1 });
});

test('hits carry rule, 1-based line and the trimmed source line', () => {
  const r = scanText('a.css', 'a{margin:0}\n  b{ padding: 8px }\n');
  assert.deepEqual(r.hits, [{ rule: 'spacing', line: 2, text: 'b{ padding: 8px }' }]);
});

// ---------------------------------------------------------------- compare

test('compare: equal budgets are neither worse nor better', () => {
  const b = { 'a.css': { color: 2 } };
  assert.deepEqual(compare(b, { 'a.css': { color: 2 } }), { worse: [], better: [] });
});

test('compare: a rise in one rule of one file is worse, with both numbers', () => {
  const r = compare({ 'a.css': { color: 2, radius: 1 } }, { 'a.css': { color: 3, radius: 1 } });
  assert.deepEqual(r.worse, [{ file: 'a.css', rule: 'color', baseline: 2, current: 3 }]);
  assert.deepEqual(r.better, []);
});

test('compare: a fall is better, not worse', () => {
  const r = compare({ 'a.css': { color: 3 } }, { 'a.css': { color: 1 } });
  assert.deepEqual(r.worse, []);
  assert.deepEqual(r.better, [{ file: 'a.css', rule: 'color', baseline: 3, current: 1 }]);
});

test('compare: a new file, or a new rule in a known file, has a budget of zero', () => {
  assert.equal(compare({}, { 'new.css': { spacing: 1 } }).worse.length, 1);
  assert.deepEqual(compare({ 'a.css': { color: 1 } }, { 'a.css': { color: 1, zIndex: 1 } }).worse, [
    { file: 'a.css', rule: 'zIndex', baseline: 0, current: 1 },
  ]);
});

test('compare: a removed file is not worse; it is a fall to lock in', () => {
  const r = compare({ 'gone.css': { color: 2 } }, {});
  assert.deepEqual(r.worse, []);
  assert.deepEqual(r.better, [{ file: 'gone.css', rule: 'color', baseline: 2, current: 0 }]);
});

// ---------------------------------------------------------------- baseline file

function tmp() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'lint-style-'));
}

test('applyUpdate creates the baseline when absent, sorted, without zero entries', () => {
  const file = path.join(tmp(), 'b.json');
  const r = applyUpdate(file, { 'z.css': { color: 1 }, 'a.css': { radius: 2, color: 0 }, 'q.css': {} });
  assert.equal(r.created, true);
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { version: 1, files: { 'a.css': { radius: 2 }, 'z.css': { color: 1 } } });
  assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(file, 'utf8')).files), ['a.css', 'z.css']);
});

test('applyUpdate refuses a rise and leaves the file untouched', () => {
  const file = path.join(tmp(), 'b.json');
  const original = `${JSON.stringify({ version: 1, files: { 'a.css': { color: 2 } } }, null, 2)}\n`;
  fs.writeFileSync(file, original);
  const r = applyUpdate(file, { 'a.css': { color: 3 } });
  assert.equal(r.ok, false);
  assert.equal(fs.readFileSync(file, 'utf8'), original);
  assert.equal(applyUpdate(file, { 'a.css': { color: 2 }, 'new.css': { color: 1 } }).ok, false);
});

test('applyUpdate with only falls rewrites and drops removed and zeroed files', () => {
  const file = path.join(tmp(), 'b.json');
  fs.writeFileSync(file, JSON.stringify({ version: 1, files: { 'a.css': { color: 3 }, 'gone.css': { color: 1 } } }));
  const r = applyUpdate(file, { 'a.css': { color: 1 } });
  assert.equal(r.ok, true);
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).files, { 'a.css': { color: 1 } });
});

test('applyUpdate with allowRaise writes the rise and records the reason', () => {
  const file = path.join(tmp(), 'b.json');
  fs.writeFileSync(file, JSON.stringify({ version: 1, files: { 'a.css': { color: 1 } } }));
  const r = applyUpdate(file, { 'a.css': { color: 2 } }, { allowRaise: true, reason: 'vendor swatch' });
  assert.equal(r.ok, true);
  const doc = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(doc.files['a.css'].color, 2);
  assert.deepEqual(doc.raises, [{ reason: 'vendor swatch', changes: ['a.css color: 1 -> 2'] }]);
});

test('readBaseline rejects malformed files in one line', () => {
  const dir = tmp();
  const bad = (name, body) => {
    const f = path.join(dir, name);
    fs.writeFileSync(f, body);
    assert.throws(() => readBaseline(f), (e) => !e.message.includes('\n') && e.message.includes('cannot use'));
  };
  bad('a.json', '{not json');
  bad('b.json', '[]');
  bad('c.json', JSON.stringify({ version: 1, files: { 'a.css': { color: -1 } } }));
  bad('d.json', JSON.stringify({ version: 1, files: { 'a.css': { sparkle: 1 } } }));
  bad('e.json', JSON.stringify({ version: 2, files: {} }));
});

// ---------------------------------------------------------------- allowlist and tree

test('allowlist entries need a reason; globs match paths', () => {
  const dir = tmp();
  const f = path.join(dir, 'allow.json');
  fs.writeFileSync(f, JSON.stringify({ version: 1, allow: [{ path: 'a.css' }] }));
  assert.throws(() => readAllowlist(f), /reason/);
  assert.ok(globToRegExp('ui/kit/src/tokens.css').test('ui/kit/src/tokens.css'));
  assert.ok(!globToRegExp('ui/kit/src/tokens.css').test('ui/kit/src/tokensXcss'));
  assert.ok(globToRegExp('apps/*/src/*.css').test('apps/x/src/a.css'));
  assert.ok(!globToRegExp('apps/*/src/*.css').test('apps/x/src/deep/a.css'));
  assert.ok(globToRegExp('apps/**/a.css').test('apps/x/src/deep/a.css'));
  assert.ok(globToRegExp('apps/**/a.css').test('apps/a.css'));
  assert.ok(!globToRegExp('apps/**/a.css').test('apps/x/ba.css'));
  assert.ok(!globToRegExp('**/tokens.css').test('ui/kit/src/mytokens.css'));
  assert.ok(globToRegExp('apps/**').test('apps/x/src/a.css'));
});

function fixtureRepo() {
  const dir = tmp();
  const put = (rel, body) => {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), body);
  };
  put('ui/kit/src/tokens.css', ':root{--a:#fff}');
  put('ui/kit/src/w.css', 'a{color:#fff}');
  put('ui/shell/src/x.test.tsx', 'const a = { fontSize: 12 };');
  put('ui/shell/src/x.tsx', 'const a = { fontSize: 12 };');
  put('apps/one/src/s.css', 'a{padding:8px}');
  put('apps/one/test/t.css', 'a{padding:8px}');
  put('apps/one/node_modules/p/i.css', 'a{padding:8px}');
  put('apps/one/vendor/v.css', 'a{padding:8px}');
  put('apps/one/src/fixtures/f.css', 'a{padding:8px}');
  put('apps/one/dist/o.css', 'a{padding:8px}');
  put('apps/one/src/readme.html', '<p style="padding:8px">');
  put('tools/other/o.css', 'a{padding:8px}');
  return dir;
}

test('scanTree: scope, exclusions and the allowlist', () => {
  const dir = fixtureRepo();
  const allow = [{ re: globToRegExp('ui/kit/src/tokens.css'), rules: null }];
  const { counts } = scanTree(dir, allow);
  assert.deepEqual(Object.keys(counts).sort(), ['apps/one/src/s.css', 'ui/kit/src/w.css', 'ui/shell/src/x.tsx']);
  assert.deepEqual(scanTree(dir, []).counts['ui/kit/src/tokens.css'], { color: 1 });
});

// ---------------------------------------------------------------- main

function run(dir, argv, extra = {}) {
  const log = [];
  const err = [];
  const code = main({
    argv,
    rootDir: dir,
    baselinePath: path.join(dir, 'baseline.json'),
    allowPath: path.join(dir, 'allow.json'),
    out: { log: (s) => log.push(s), error: (s) => err.push(s) },
    ...extra,
  });
  return { code, log: log.join('\n'), err: err.join('\n') };
}

function repoWithAllow() {
  const dir = fixtureRepo();
  fs.writeFileSync(path.join(dir, 'allow.json'), JSON.stringify({ version: 1, allow: [{ path: 'ui/kit/src/tokens.css', reason: 'the tokens' }] }));
  return dir;
}

test('main: --update creates the baseline, then the check passes', () => {
  const dir = repoWithAllow();
  assert.equal(run(dir, ['--update']).code, 0);
  const r = run(dir, []);
  assert.equal(r.code, 0);
  assert.match(r.log, /lint-style: ok/);
  assert.deepEqual(totals(JSON.parse(fs.readFileSync(path.join(dir, 'baseline.json'), 'utf8')).files), {
    color: 1, fontSize: 1, radius: 0, spacing: 1, shadow: 0, zIndex: 0, duration: 0, optOut: 0,
  });
});

test('main: a missing baseline fails the check', () => {
  const r = run(repoWithAllow(), []);
  assert.equal(r.code, 1);
  assert.match(r.err, /baseline.*missing/);
});

test('main: a rise fails with file, rule, baseline, now and the offending lines', () => {
  const dir = repoWithAllow();
  run(dir, ['--update']);
  fs.writeFileSync(path.join(dir, 'apps/one/src/s.css'), 'a{padding:8px}\nb{margin:4px}\n');
  const r = run(dir, []);
  assert.equal(r.code, 1);
  assert.match(r.err, /apps\/one\/src\/s\.css {2}spacing: baseline 1, now 2/);
  assert.match(r.err, /apps\/one\/src\/s\.css:2: b\{margin:4px\}/);
});

test('main: a new file with a literal fails (budget zero)', () => {
  const dir = repoWithAllow();
  run(dir, ['--update']);
  fs.writeFileSync(path.join(dir, 'apps/one/src/new.css'), 'a{color:red}');
  const r = run(dir, []);
  assert.equal(r.code, 1);
  assert.match(r.err, /new\.css {2}color: baseline 0, now 1/);
});

test('main: a fall passes and says to run --update; a removed file likewise', () => {
  const dir = repoWithAllow();
  run(dir, ['--update']);
  fs.writeFileSync(path.join(dir, 'apps/one/src/s.css'), 'a{padding:var(--sp-2)}');
  fs.rmSync(path.join(dir, 'ui/kit/src/w.css'));
  const r = run(dir, []);
  assert.equal(r.code, 0);
  assert.match(r.log, /2 budget\(s\) can be lowered.*--update/);
  assert.equal(run(dir, ['--update']).code, 0);
  assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(path.join(dir, 'baseline.json'), 'utf8')).files), ['ui/shell/src/x.tsx']);
});

test('main: --update refuses a rise; --allow-raise needs --reason and then records it', () => {
  const dir = repoWithAllow();
  run(dir, ['--update']);
  const before = fs.readFileSync(path.join(dir, 'baseline.json'), 'utf8');
  fs.writeFileSync(path.join(dir, 'apps/one/src/s.css'), 'a{padding:8px}\nb{margin:4px}\n');
  const r = run(dir, ['--update']);
  assert.equal(r.code, 1);
  assert.match(r.err, /refusing to raise/);
  assert.equal(fs.readFileSync(path.join(dir, 'baseline.json'), 'utf8'), before);
  assert.equal(run(dir, ['--update', '--allow-raise']).code, 2);
  assert.equal(run(dir, ['--update', '--allow-raise', '--reason', 'two new rows']).code, 0);
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'baseline.json'), 'utf8')).raises[0].reason, 'two new rows');
  assert.equal(run(dir, []).code, 0);
});

test('main: unknown and misplaced flags exit 2; a malformed baseline exits 1 and is not rewritten', () => {
  const dir = repoWithAllow();
  assert.equal(run(dir, ['--nope']).code, 2);
  assert.equal(run(dir, ['--allow-raise', '--reason', 'x y z']).code, 2);
  fs.writeFileSync(path.join(dir, 'baseline.json'), '{oops');
  assert.equal(run(dir, []).code, 1);
  assert.equal(run(dir, ['--update']).code, 1);
  assert.equal(fs.readFileSync(path.join(dir, 'baseline.json'), 'utf8'), '{oops');
});

test('main: a style-ok without a reason fails like any other rule', () => {
  const dir = repoWithAllow();
  run(dir, ['--update']);
  fs.writeFileSync(path.join(dir, 'apps/one/src/s.css'), 'a{padding:8px /* style-ok */}');
  const r = run(dir, []);
  assert.equal(r.code, 1);
  assert.match(r.err, /optOut: baseline 0, now 1/);
});
