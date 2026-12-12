// Drives every control the chrome draws in the frames lab (lab/frames) through rest, pointer hover and keyboard focus with a real
// pointer and a real key press, crops a screenshot of each state and fails when a state cannot be told from another. It runs for
// the classic shell and for every theme pack, in light and dark, at 1280 and 390 wide.
//
// What fails, per control (one control per kind: the same tag, classes, role, parents and state is visited once):
//   no hover                     - an enabled button, link, tab or switch looks the same under the pointer as at rest. A text field
//                                  (or a button drawn as one, with the text cursor) and a resize handle answer with the cursor,
//                                  and the current item of a set (aria-selected, aria-current, a checked radio) does nothing
//                                  when pressed, so those three are not held to it.
//   moves under the pointer      - once the pointer is over the control's middle the control is no longer there, so a press
//                                  lands on its neighbour.
//   no focus indicator           - the control takes keyboard focus and nothing is drawn for it.
//   focus ring under 3:1         - what keyboard focus draws does not reach 3:1 against what was behind it. It is judged on the
//                                  outer edge of the pixels that changed (the ring's own line, or the edge of a fill).
//   selected looks like unselected - of two controls of one kind, the one that is on (aria-selected, aria-current, aria-pressed,
//                                  aria-checked) has the same fill and the same computed look as the one that is off, and its
//                                  crop holds no colour the other's lacks (a marker drawn beside it, such as an underline).
//   hover looks like selected    - the one that is off, under the pointer, has the fill and the computed look of the one that is on,
//                                  and the one that is on holds no colour it lacks.
// A control whose box changes size when it takes focus (an address field that widens) cannot be compared pixel for pixel; it is
// counted in the unit's line as "not measured".
//
// A problem is reported only when a second visit of the same page finds it again.
// ALLOW lists the few cases a design draws that way on purpose, each with its reason; an entry that matched nothing prints a NOTE.
// The self-test plants a control with each fault (and sound ones) in the classic shell and fails when the check misses a fault
// or reports a sound control.
//
// STATE_PACKS=<id,id> visits only those ("classic" is the shell with no pack); package.json runs the check as shards,
// states.<shard>.browser.mjs, because the runner gives a file 90 s. STATE_SELFTEST=1 runs the self-test first (the first shard
// sets it). STATE_SHOTS=<dir> writes <pack>-<width>-<mode>.png, the failing controls' states side by side (STATE_SHOTS_ALL=1:
// every control). Transitions are switched off in the page so a state is read where it ends, not on its way there.
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright-core';
import { decodePng, ratio } from '../../../../../tools/visual-gate/lib/png.mjs';

const STARTED = Date.now();
const BASE = process.env.TEST_BASE_URL;
const PACKS = process.env.STATE_PACKS ? process.env.STATE_PACKS.split(',').map((p) => p.trim()).filter(Boolean) : null;
const WIDTHS = process.env.STATE_WIDTHS ? process.env.STATE_WIDTHS.split(',').map(Number) : [1280, 390];
const HEIGHT = 800;
const SHOTS = process.env.STATE_SHOTS;
const MAX_CONTROLS = 90;

/** Cases a design draws on purpose. `pack` and `width` narrow an entry; `sig` is matched against the control's kind as printed. */
const ALLOW = [];

// ------------------------------------------------------------------ in the page

/** Installs `window.__states`: the list of controls drawn in the chrome, and a reading of one of them. */
const install = () => {
  const SEL = 'button, a[href], input:not([type=hidden]), select, textarea, summary, [role=button], [role=tab], [role=menuitem], [role=menuitemcheckbox], [role=menuitemradio], [role=option], [role=switch], [role=checkbox], [role=radio], [role=slider], [role=separator][tabindex], [tabindex]:not([tabindex="-1"])';
  const ON = ['aria-selected', 'aria-current', 'aria-pressed', 'aria-checked'];
  const cls = (e) => (typeof e.className === 'string' ? e.className : e.className?.baseVal || '').trim().split(/\s+/).filter(Boolean);
  const look = (cs) => [cs.color, cs.backgroundColor, cs.backgroundImage, cs.boxShadow, cs.borderTopColor, cs.borderRightColor, cs.borderBottomColor, cs.borderLeftColor, cs.borderTopWidth, cs.borderBottomWidth, cs.borderLeftWidth, cs.fontWeight, cs.opacity, cs.textDecorationLine, cs.filter, cs.transform, cs.visibility, cs.display].join('|');
  window.__states = {
    list(root, max) {
      const out = []; const seen = new Set();
      const vw = innerWidth, vh = innerHeight;
      for (const e of document.querySelectorAll(`${root} :is(${SEL})`)) {
        if (e.closest('iframe, [inert], .sr-only, .skip')) continue;
        const r = e.getBoundingClientRect();
        if (r.width < 1 || r.height < 1 || r.right < 2 || r.bottom < 2 || r.left > vw - 2 || r.top > vh - 2) continue;
        const cs = getComputedStyle(e);
        if (cs.visibility === 'hidden' || cs.display === 'none') continue;
        const cx = Math.min(vw - 1, Math.max(0, r.left + r.width / 2)), cy = Math.min(vh - 1, Math.max(0, r.top + r.height / 2));
        const top = document.elementFromPoint(cx, cy);
        if (!top || !(top === e || e.contains(top))) continue;
        const disabled = e.disabled === true || e.getAttribute('aria-disabled') === 'true';
        const on = ON.filter((a) => e.hasAttribute(a) && e.getAttribute(a) !== 'false');
        const up = []; let a = e.parentElement; for (let i = 0; i < 2 && a; i++, a = a.parentElement) up.push(cls(a)[0] || a.tagName.toLowerCase());
        const kind = `${e.tagName.toLowerCase()}${e.tagName === 'INPUT' ? `[${e.type}]` : ''}${cls(e).sort().map((c) => `.${c}`).join('')}${e.getAttribute('role') ? `@${e.getAttribute('role')}` : ''} in ${up.join(' in ')}`;
        const sig = `${kind}${on.length ? ` {${on.map((k) => `${k}=${e.getAttribute(k)}`).join(',')}}` : ''}${disabled ? ' {disabled}' : ''}`;
        if (seen.has(sig)) continue;
        seen.add(sig);
        const id = `st-${out.length}`; e.setAttribute('data-st', id);
        const text = e.tagName === 'TEXTAREA' || (e.tagName === 'INPUT' && !/^(checkbox|radio|range|button|submit|color|file)$/.test(e.type)) || cs.cursor === 'text';
        out.push({
          id, sig, kind, disabled, text, on: on.length > 0,
          current: e.getAttribute('aria-selected') === 'true' || (e.hasAttribute('aria-current') && e.getAttribute('aria-current') !== 'false') || (/radio/.test(e.getAttribute('role') || e.type || '') && (e.getAttribute('aria-checked') === 'true' || e.checked === true)),
          handle: e.getAttribute('role') === 'separator',
          name: (e.getAttribute('aria-label') || e.getAttribute('title') || e.getAttribute('placeholder') || e.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 32),
        });
        if (out.length >= max) break;
      }
      return out;
    },
    /** The control's box, whether it holds focus, and its computed look: itself, its ::before and ::after, and what it contains. */
    read(id) {
      const e = document.querySelector(`[data-st="${id}"]`);
      if (!e) return null;
      const r = e.getBoundingClientRect();
      const parts = [look(getComputedStyle(e))];
      for (const p of ['::before', '::after']) { const cs = getComputedStyle(e, p); parts.push(cs.content === 'none' ? '-' : `${look(cs)}|${cs.width}|${cs.height}`); }
      for (const c of [...e.querySelectorAll('*')].slice(0, 24)) parts.push(`${c.tagName}.${cls(c).join('.')}:${look(getComputedStyle(c))}`);
      return { rect: { x: r.left, y: r.top, w: r.width, h: r.height }, focused: document.activeElement === e, look: parts.join('\n') };
    },
    blur() { const a = document.activeElement; if (a && a !== document.body) a.blur(); },
    /** A reading of the control two frames from now, after `before` ('blur' or 'focus') if given: one round trip per state. */
    async settled(id, before) {
      if (before === 'blur') this.blur();
      if (before === 'focus') document.querySelector(`[data-st="${id}"]`)?.focus({ preventScroll: true });
      await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
      return this.read(id);
    },
    /** A point of the window that is over no control, where the pointer waits between readings. */
    park() {
      const vw = innerWidth, vh = innerHeight;
      for (const [x, y] of [[vw - 2, vh - 2], [vw - 2, vh / 2], [vw / 2, vh - 2], [2, vh - 2], [vw / 2, vh / 2], [vw - 2, 2]]) {
        const el = document.elementFromPoint(x, y);
        if (el && !el.closest(SEL)) return [x, y];
      }
      return [vw - 2, vh - 2];
    },
  };
};

// ------------------------------------------------------------------ measuring

const PAD = 8;
const clipOf = (rect, vp) => {
  const x = Math.max(0, Math.floor(rect.x - PAD)), y = Math.max(0, Math.floor(rect.y - PAD));
  const w = Math.min(vp.width - x, Math.ceil(rect.w + 2 * PAD) + 1), h = Math.min(vp.height - y, Math.ceil(rect.h + 2 * PAD) + 1);
  return { x, y, width: Math.max(1, Math.min(w, 700)), height: Math.max(1, Math.min(h, 240)) };
};
const pxAt = (img, x, y) => { const i = (y * img.width + x) * 4; return [img.data[i], img.data[i + 1], img.data[i + 2]]; };

/** The pixels that differ by more than `tol` in a channel between two crops of one size. */
function changed(a, b, tol) {
  const pts = [];
  for (let y = 0; y < a.height; y++) for (let x = 0; x < a.width; x++) {
    const i = (y * a.width + x) * 4;
    if (Math.max(Math.abs(a.data[i] - b.data[i]), Math.abs(a.data[i + 1] - b.data[i + 1]), Math.abs(a.data[i + 2] - b.data[i + 2])) > tol) pts.push([x, y]);
  }
  return pts;
}

/** The control's fill: the commonest colour on a line a few pixels inside its box, where text and icons rarely reach. */
function fillOf(img, [x0, y0, x1, y1]) {
  const count = new Map(); let best = null, most = 0;
  const add = (x, y) => {
    if (x < 0 || y < 0 || x >= img.width || y >= img.height) return;
    const c = pxAt(img, x, y); const k = (c[0] << 16) | (c[1] << 8) | c[2]; const n = (count.get(k) || 0) + 1;
    count.set(k, n); if (n > most) { most = n; best = c; }
  };
  const w = x1 - x0, h = y1 - y0;
  const ix = Math.min(4, Math.floor(w / 4)), iy = Math.min(4, Math.floor(h / 4)), rx = Math.min(10, Math.floor(w / 3)), ry = Math.min(10, Math.floor(h / 3));
  for (let x = x0 + rx; x < x1 - rx; x++) { add(x, y0 + iy); add(x, y1 - 1 - iy); }
  for (let y = y0 + ry; y < y1 - ry; y++) { add(x0 + ix, y); add(x1 - 1 - ix, y); }
  return best;
}
const sameFill = (p, q) => !!p && !!q && Math.max(...p.map((v, i) => Math.abs(v - q[i]))) <= 5;

/** True when crop `a` holds a colour (8 pixels or more of it) that crop `b` has nothing near: a marker `b` does not carry. */
function hasColourMissingFrom(a, b) {
  const buckets = (img) => { const m = new Map(); for (let i = 0; i < img.data.length; i += 4) { const k = ((img.data[i] >> 3) << 10) | ((img.data[i + 1] >> 3) << 5) | (img.data[i + 2] >> 3); m.set(k, (m.get(k) || 0) + 1); } return m; };
  const rgb = (k) => [(k >> 10) << 3, ((k >> 5) & 31) << 3, (k & 31) << 3];
  const theirs = [...buckets(b).keys()].map(rgb);
  for (const [k, n] of buckets(a)) {
    if (n < 8) continue;
    const c = rgb(k);
    if (!theirs.some((t) => Math.abs(t[0] - c[0]) <= 24 && Math.abs(t[1] - c[1]) <= 24 && Math.abs(t[2] - c[2]) <= 24)) return true;
  }
  return false;
}

/**
 * The contrast of what focus drew, on its outer edge: in each row the two leftmost and two rightmost changed pixels, in each
 * column the two highest and two lowest, each against the pixel that was there at rest. The value is the 70th centile, so the
 * blended pixels of a rounded corner do not decide it.
 */
function ringContrast(rest, focus, pts) {
  const rows = new Map(), cols = new Map();
  for (const [x, y] of pts) { (rows.get(y) || rows.set(y, []).get(y)).push(x); (cols.get(x) || cols.set(x, []).get(x)).push(y); }
  const edge = new Set();
  for (const [y, xs] of rows) { xs.sort((p, q) => p - q); for (const x of [...xs.slice(0, 2), ...xs.slice(-2)]) edge.add(y * 10000 + x); }
  for (const [x, ys] of cols) { ys.sort((p, q) => p - q); for (const y of [...ys.slice(0, 2), ...ys.slice(-2)]) edge.add(y * 10000 + x); }
  const ratios = [...edge].map((k) => { const x = k % 10000, y = Math.floor(k / 10000); return ratio(pxAt(focus, x, y), pxAt(rest, x, y)); }).sort((a, b) => a - b);
  return ratios[Math.min(ratios.length - 1, Math.floor(ratios.length * 0.7))];
}

const twoFrames = (page) => page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));

/**
 * Visits the controls under `root` and returns `{ records, problems }`; a problem is `{ sig, name, problem, detail }`.
 * Each control is read at rest (pointer parked, nothing focused), under the pointer, and focused after a key press.
 */
async function sweep(page, root = '.shell') {
  await page.addStyleTag({ content: '*, *::before, *::after { transition: none !important; animation: none !important; }' });
  await page.evaluate(install);
  const vp = page.viewportSize();
  const park = await page.evaluate(() => window.__states.park());
  const list = await page.evaluate(({ root, max }) => window.__states.list(root, max), { root, max: MAX_CONTROLS });
  const shoot = (clip) => page.screenshot({ clip, animations: 'disabled', caret: 'hide' });
  const settled = (id, before) => page.evaluate(([i, b]) => window.__states.settled(i, b), [id, before]);
  const problems = [];
  const records = [];
  for (const c of list) {
    const rec = { ...c, crops: {}, problems: [] };
    const fail = (problem, detail = '') => { rec.problems.push(problem); problems.push({ sig: c.sig, name: c.name, problem, detail }); };
    records.push(rec);
    await page.mouse.move(park[0], park[1]);
    const rest = await settled(c.id, 'blur');
    if (!rest) continue;
    const clip = clipOf(rest.rect, vp);
    const inner = [Math.round(rest.rect.x - clip.x), Math.round(rest.rect.y - clip.y), Math.round(rest.rect.x - clip.x + rest.rect.w), Math.round(rest.rect.y - clip.y + rest.rect.h)];
    rec.crops.rest = await shoot(clip);
    const iRest = decodePng(rec.crops.rest);
    rec.fill = fillOf(iRest, inner); rec.look = rest.look; rec.image = iRest;
    if (c.disabled) continue;
    const at = [Math.min(vp.width - 1, rest.rect.x + rest.rect.w / 2), Math.min(vp.height - 1, rest.rect.y + rest.rect.h / 2)];
    await page.mouse.move(at[0], at[1], { steps: 2 });
    const hover = await settled(c.id);
    rec.crops.hover = await shoot(clip);
    const iHover = decodePng(rec.crops.hover);
    rec.hoverFill = fillOf(iHover, inner); rec.hoverLook = hover?.look; rec.hoverImage = iHover;
    const away = hover && (at[0] < hover.rect.x || at[0] > hover.rect.x + hover.rect.w || at[1] < hover.rect.y || at[1] > hover.rect.y + hover.rect.h);
    if (away) fail('moves under the pointer', `${Math.round(hover.rect.x - rest.rect.x)},${Math.round(hover.rect.y - rest.rect.y)}px`);
    else if (!c.text && !c.handle && !c.current && changed(iRest, iHover, 6).length <= 3) fail('no hover');
    await page.mouse.move(park[0], park[1]);
    await page.keyboard.press('Shift');
    const focus = await settled(c.id, 'focus');
    if (focus?.focused) {
      // Focus may move the control (a strip that opens around it): it is cropped where it now is. A control that changed size is not measured.
      const fclip = clipOf(focus.rect, vp);
      rec.crops.focus = await shoot(fclip);
      const iFocus = decodePng(rec.crops.focus);
      if (Math.abs(focus.rect.w - rest.rect.w) > 0.5 || Math.abs(focus.rect.h - rest.rect.h) > 0.5 || iFocus.width !== iRest.width || iFocus.height !== iRest.height) rec.unmeasured = true;
      else {
        const pts = changed(iRest, iFocus, 14);
        if (pts.length <= 8) fail('no focus indicator');
        else { const r = ringContrast(iRest, iFocus, pts); if (r < 3) fail('focus ring under 3:1', r.toFixed(2)); }
      }
    }
  }
  await page.evaluate(() => window.__states.blur());
  await page.mouse.move(park[0], park[1]);
  // On against off, for two controls of one kind.
  const kinds = new Map();
  for (const r of records) if (!r.disabled && r.look) (kinds.get(r.kind) || kinds.set(r.kind, []).get(r.kind)).push(r);
  for (const group of kinds.values()) {
    const on = group.find((r) => r.on), off = group.find((r) => !r.on);
    if (!on || !off) continue;
    const add = (rec, problem) => { rec.problems.push(problem); problems.push({ sig: rec.sig, name: rec.name, problem, detail: '' }); };
    if (sameFill(on.fill, off.fill) && on.look === off.look && !hasColourMissingFrom(on.image, off.image)) add(on, 'selected looks like unselected');
    else if (off.hoverImage && sameFill(on.fill, off.hoverFill) && on.look === off.hoverLook && !hasColourMissingFrom(on.image, off.hoverImage)) add(off, 'hover looks like selected');
  }
  return { records, problems };
}

// ------------------------------------------------------------------ running

const failures = [];
const used = new Set();

const allowed = (pack, width, p) => {
  const i = ALLOW.findIndex((a) => (!a.pack || a.pack === pack) && (!a.width || a.width === width) && a.problem === p.problem && a.sig.test(p.sig));
  if (i >= 0) used.add(i);
  return i >= 0;
};

const labUrl = ({ pack, dark }) => {
  const q = new URLSearchParams();
  if (pack && pack !== 'classic') q.set('pack', pack);
  if (dark) q.set('dark', '1');
  q.set('resume', '1');
  return `${BASE}/lab/frames/index.html?${q}`;
};

async function openLab(page, opts) {
  const url = labUrl(opts);
  await page.goto(url);
  await page.waitForFunction(() => window.__lab, undefined, { timeout: 15000 }).catch(() => { throw new Error(`the lab page did not load (window.__lab was never set): ${url}`); });
  await page.evaluate(() => document.fonts.ready);
  await twoFrames(page);
}

/** The states of `records` side by side, as a PNG. */
async function sheet(browser, title, records, path) {
  const esc = (s) => String(s).replace(/[&<>]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[ch]));
  const img = (b) => (b ? `<img src="data:image/png;base64,${b.toString('base64')}">` : '<span>–</span>');
  const rows = records.map((r) => `<tr><td colspan="3" class="${r.problems.length ? 'bad' : ''}"><b>${esc(r.name || '(no name)')}</b> <code>${esc(r.sig)}</code> <i>${esc(r.problems.join(', '))}</i></td></tr><tr>${['rest', 'hover', 'focus'].map((s) => `<td>${img(r.crops[s])}</td>`).join('')}</tr>`).join('');
  const page = await browser.newPage({ viewport: { width: 1100, height: 800 } });
  await page.setContent(`<!doctype html><meta charset="utf-8"><style>body{font:11px sans-serif;margin:6px;background:#888}table{border-collapse:collapse;background:#ddd}td{border:1px solid #999;padding:2px}code{font-size:9px}i{color:#b00020;font-style:normal;font-weight:600}.bad{background:#ffe1e1}img{display:block;zoom:1.5;max-width:220px}</style><h3 style="margin:2px">${esc(title)}: rest | hover | keyboard focus</h3><table>${rows}</table>`);
  await page.screenshot({ path, fullPage: true });
  await page.close();
}

/** One pack, width and mode in a browser of its own, closed afterwards whatever happens. */
async function unit(pack, width, mode) {
  const where = `${pack} ${width} ${mode}`;
  const started = Date.now();
  let browser = null;
  try {
    browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, headless: true });
    const context = await browser.newContext({ viewport: { width, height: HEIGHT }, colorScheme: mode });
    const page = await context.newPage();
    await openLab(page, { pack, dark: mode === 'dark' });
    const { records, problems } = await sweep(page);
    let real = problems.filter((p) => !allowed(pack, width, p));
    if (real.length) {
      // A problem counts when it shows twice: the page is loaded again and only what the second visit also finds is kept.
      await openLab(page, { pack, dark: mode === 'dark' });
      const again = (await sweep(page)).problems;
      real = real.filter((p) => again.some((q) => q.sig === p.sig && q.problem === p.problem));
    }
    if (!records.length) real.push({ sig: '.shell', name: '', problem: 'no control found in the chrome', detail: '' });
    if (SHOTS) {
      const shown = process.env.STATE_SHOTS_ALL === '1' ? records : records.filter((r) => r.problems.length);
      if (shown.length) await sheet(browser, where, shown, `${SHOTS}/${pack}-${width}-${mode}.png`);
    }
    if (real.length) {
      for (const p of real) failures.push(`${where}: ${p.problem}${p.detail ? ` (${p.detail})` : ''}: "${p.name}" ${p.sig}`);
      console.log(`FAIL ${where} states (${real.length} of ${records.length} controls)`);
    } else { const skipped = records.filter((r) => r.unmeasured).length; console.log(`ok   ${where} states (${records.length} controls${skipped ? `, ${skipped} not measured for focus` : ''}, ${((Date.now() - started) / 1000).toFixed(1)} s)`); }
  } catch (e) {
    failures.push(`${where}: unit failed: ${e.message.split('\n')[0]}`);
    console.log(`FAIL ${where} unit`);
  } finally {
    if (browser) await browser.close().catch(() => {});
  }
}

/**
 * Plants one control per fault in the classic shell, and one sound control, and runs the sweep on them alone. Fails when a
 * planted fault is not reported, or the sound control is.
 */
async function selfTest() {
  const where = 'selftest';
  let browser = null;
  try {
    browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, headless: true });
    const page = await (await browser.newContext({ viewport: { width: 1280, height: HEIGHT } })).newPage();
    await openLab(page, { pack: 'classic' });
    await page.evaluate(() => {
      const box = document.createElement('div');
      box.className = 'st-plant';
      box.innerHTML = `<style>
        .st-plant { position: fixed; left: 300px; top: 200px; z-index: 99999; display: flex; gap: 24px; padding: 24px; background: #fff; }
        .st-plant button { all: unset; width: 60px; height: 28px; background: #eee; color: #000; text-align: center; font: 12px/28px sans-serif; }
        .st-plant button:hover { background: #bbb; }
        .st-plant button:focus-visible { outline: 2px solid #00f; outline-offset: 1px; }
        .st-plant .st-dead:hover { background: #eee; }
        .st-plant .st-dead:focus-visible { outline: none; }
        .st-plant .st-faint:focus-visible { outline-color: #e4e4e4; }
        .st-plant .st-same[aria-pressed="true"] { background: #bbb; }
        .st-plant:hover .st-runs { transform: translateY(60px); }
        .st-plant .st-tab { position: relative; }
        .st-plant .st-tab:hover { background: #eee; color: #333; }
        .st-plant .st-tab[aria-selected="true"] { color: #333; }
        .st-plant .st-tab[aria-selected="true"]::after { content: ""; position: absolute; left: 0; right: 0; bottom: -4px; height: 2px; background: #00f; }
      </style>
        <button class="st-runs">runs</button>
        <button class="st-tab" role="tab" aria-selected="false">tab</button><button class="st-tab" role="tab" aria-selected="true">tab</button>
        <button class="st-good">good</button><button class="st-dead">dead</button><button class="st-faint">faint</button>
        <button class="st-pair" aria-pressed="false">off</button><button class="st-pair" aria-pressed="true">on</button>
        <button class="st-same" aria-pressed="false">off</button><button class="st-same" aria-pressed="true">on</button>`;
      document.querySelector('.shell').appendChild(box);
    });
    const { problems } = await sweep(page, '.st-plant');
    const got = (cls, problem) => problems.some((p) => p.sig.includes(cls) && p.problem === problem);
    const want = [['.st-dead', 'no hover'], ['.st-dead', 'no focus indicator'], ['.st-faint', 'focus ring under 3:1'], ['.st-pair', 'selected looks like unselected'], ['.st-same', 'hover looks like selected'], ['.st-runs', 'moves under the pointer']];
    const missed = want.filter(([cls, problem]) => !got(cls, problem)).map(([cls, problem]) => `the planted ${cls} was not reported as "${problem}"`);
    // Sound: a plain button, and a tab whose selection is an underline of its own colour (hover gives the unselected tab the same ink).
    const wrong = problems.filter((p) => /\.st-(good|tab)/.test(p.sig)).map((p) => `the sound control ${p.sig.split(' ')[0]} was reported as "${p.problem}"`);
    for (const m of [...missed, ...wrong]) failures.push(`${where}: ${m}`);
    console.log(`${missed.length + wrong.length ? 'FAIL' : 'ok  '} ${where} (${want.length} planted faults)`);
  } catch (e) {
    failures.push(`${where}: unit failed: ${e.message.split('\n')[0]}`);
    console.log(`FAIL ${where} unit`);
  } finally {
    if (browser) await browser.close().catch(() => {});
  }
}

let packs = [];
{
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, headless: true });
  try {
    const page = await browser.newPage();
    await openLab(page, { pack: 'classic' });
    packs = ['classic', ...await page.evaluate(() => window.__lab.frames.map((f) => f.pack))];
  } finally { await browser.close().catch(() => {}); }
}
if (PACKS) packs = packs.filter((p) => PACKS.includes(p));
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
if (process.env.STATE_SELFTEST === '1') await selfTest();
for (const pack of packs) for (const width of WIDTHS) for (const mode of ['light', 'dark']) await unit(pack, width, mode);
ALLOW.forEach((a, i) => { if (!used.has(i) && (!a.pack || packs.includes(a.pack)) && (!a.width || WIDTHS.includes(a.width))) console.log(`NOTE an allowance matched nothing: ${a.pack ?? 'any pack'} "${a.problem}" ${a.sig}`); });
console.log(`states ${PACKS ? PACKS.join(',') : 'all packs'}: ${((Date.now() - STARTED) / 1000).toFixed(1)} seconds`);
if (failures.length) { console.error(`\n${failures.length} failed:\n${failures.join('\n')}`); process.exit(1); }
