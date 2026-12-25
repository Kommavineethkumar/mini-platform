// Visits every theme frame in the frames lab (lab/frames) and runs the checks every frame must pass, then that frame's own case.
// A frame is visited when a built-in pack names it and it is registered in FRAMES; the lab lists them in `window.__lab.frames`.
// With no frame registered this prints "0 frames" and passes. FRAME_SHOTS=<dir> writes <pack>-<width>-<mode>.png and, from the
// design mock, <pack>-<width>-<mode>.mock.png; a frame in OPEN_SHOTS is also shot open in light (<pack>-<width>-light-open[.mock].png).
//
// Every frame is visited at 1280 and 390 wide, light and dark. A frame with no entry in CASES fails once ("no case registered").
// The shared checks, and what each one fails on:
//   the chrome is live          - no control in the chrome is drawn, enabled and outside [inert].
//   no horizontal page scroll   - the page (document or body) is wider than the window.
//   targets big enough          - the chrome has no control at all, or a link, button or [data-do] control in it is under 24px
//                                 wide or tall (44px under a coarse pointer).
//   zero open views renders     - with no app open the chrome has no control, or has a heading with no text and no aria-label.
//   narrowing keeps the chrome live - there is no enabled control to focus at 1280, focus does not land on it, or after narrowing to
//                                 390 focus has dropped to <body>, is inside [inert], is on something hidden or detached, or the
//                                 page scrolls sideways at 390. Focus may stay on the control or be moved by the frame. Inert chrome
//                                 is not itself a fault: frames keep their closed parts (drawers, shelves, fans) inert.
// The touch pass runs the target-size check once, under a coarse pointer at 390 wide in LIGHT only; dark is NOT covered there (the
// 44px rule does not depend on colour, so one mode is enough). It first fails if the touch emulation did not make the pointer coarse.
//
// Each check returns a list of problems; `run` turns a non-empty list (or a throw) into a failure. Each visit (a fresh context for
// one pack, width, mode and pointer) runs inside `visit`: a page that fails to load or a visit that throws is a failure named for
// that visit, and the run goes on to the next one. A visit opens the lab once and runs its checks on that page in turn; before
// each check `prepare` puts the page back as the visit opened it (see there for when that means a reload). All failures are
// printed at the end, then the elapsed seconds.
//
// Each unit of work (the lab probe with the classic self-test, the negative controls, then each pack) gets a browser of its own,
// closed afterwards: on some machines a headless Chrome is closed from outside about 30 seconds after it starts, and a pack is
// the most that must fit in that. Each unit prints its seconds, and a WARN line when it passes 24.
//
// FRAME_PACKS=<id,id> visits only those packs (unset: all). The runner kills a file after 90 s, so package.json runs the harness
// as six shards, frames.<shard>.browser.mjs, each setting FRAME_PACKS and importing this file; only the first keeps
// FRAME_SELFTEST's checks (the others set FRAME_SKIP_SELFTEST=1), so they run once. FRAME_SELFTEST=1 (exactly "1") also
// runs two checks on the classic shell, then negative controls that must each find a planted fault (a 3000px-wide element, a
// 10x10px button in the chrome, a selector matching no control, an inert chrome, focus lost when the window narrows); a control
// that finds nothing is a failure, one that finds it prints "ok". A frame's extra cases (`CASES['<frame> <what>']`, e.g. `lamp
// liquid`, which turns Liquid Glass on through the lab's `material` parameter) run in light only, at both widths.
import { existsSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const STARTED = Date.now();
const BASE = process.env.TEST_BASE_URL;
const PACKS = process.env.FRAME_PACKS ? process.env.FRAME_PACKS.split(',').map((p) => p.trim()).filter(Boolean) : null;
const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '../../../../..');
const WIDTHS = [1280, 390];
const HEIGHT = 800;
const SLOW_UNIT_SECONDS = 24;

/** One case per frame id, run on a freshly loaded lab page: `(page, width) => Promise<string[]>` (problems). A frame's task adds its own here. */
const CASES = {};

// ------------------------------------------------------------------ helpers a frame's case builds on

/** A box in viewport pixels, or null when nothing matches. Runs in the page. */
const boxOf = (page, selector) => page.evaluate((s) => {
  const el = document.querySelector(s);
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return { left: r.left, top: r.top, width: r.width, height: r.height };
}, selector);
/** The size of an element's ::after (a .frame-hit's drawn shape), or null when nothing matches. */
const afterSizeOf = (page, selector) => page.evaluate((s) => {
  const el = document.querySelector(s);
  if (!el) return null;
  const cs = getComputedStyle(el, '::after');
  const width = parseFloat(cs.width), height = parseFloat(cs.height);
  return Number.isFinite(width) && Number.isFinite(height) ? { width, height } : null;
}, selector);
const near = (a, b, tol = 1) => Math.abs(a - b) <= tol;
const isCoarse = async (page) => (await page.evaluate(() => document.documentElement.getAttribute('data-pointer'))) === 'coarse';

/**
 * The stage as a person sees it: a sheet of paper on the chrome, checked on a screenshot's pixels rather than on an element's
 * rectangle or computed radius (which can be right while a child paints square corners over it). The sheet is expected to start
 * `left` px from the window's left and sit `inset` px from the top, right and bottom with corners of `radius`. A point 4px inside
 * each of its four corners (outside the curve for any radius over 14px) and the middle of the strip below it must be `wall`; a
 * point 40px inside its bottom-left corner must be `paper`. `wall` and `paper` are CSS colours, resolved inside `.shell` so pack
 * tokens work (`var(--ground)`). Returns problems, empty when all hold.
 */
async function assertSheet(page, { left, inset, radius, wall, paper, tol = 6 }) {
  if (radius <= 14) throw new Error(`assertSheet: a ${radius}px radius does not clear a point 4px inside the corner`);
  const shot = (await page.screenshot({ animations: 'disabled', caret: 'hide' })).toString('base64');
  const probe = await page.evaluate(async ({ shot, left, inset, wall, paper }) => {
    const resolve = (c) => {
      const el = document.createElement('div');
      el.style.cssText = `position:absolute;width:0;height:0;background-color:${c}`;
      (document.querySelector('.shell') ?? document.body).append(el);
      const rgb = getComputedStyle(el).backgroundColor.match(/[\d.]+/g)?.slice(0, 3).map(Number) ?? [];
      el.remove();
      return rgb;
    };
    const bytes = Uint8Array.from(atob(shot), (ch) => ch.charCodeAt(0));
    const bmp = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
    const canvas = new OffscreenCanvas(bmp.width, bmp.height);
    const ctx = canvas.getContext('2d');
    ctx.drawImage(bmp, 0, 0);
    const scale = bmp.width / window.innerWidth;
    const px = (x, y) => [...ctx.getImageData(Math.round(x * scale), Math.round(y * scale), 1, 1).data.slice(0, 3)];
    const vw = window.innerWidth, vh = window.innerHeight;
    const top = inset, right = vw - inset, bottom = vh - inset;
    // A narrow stage showing one view of several puts the shared pane switcher at the sheet's top; the paper is sampled in the gap under it.
    const sw = document.querySelector('.pane-switch')?.getBoundingClientRect();
    const paperY = sw ? Math.max(top + 40, sw.bottom + 3) : top + 40;
    const w = resolve(wall), p = resolve(paper);
    return {
      wall: w,
      paper: p,
      points: [
        { name: 'top-left corner', want: 'wall', at: [left + 4, top + 4] },
        { name: 'top-right corner', want: 'wall', at: [right - 4, top + 4] },
        { name: 'bottom-left corner', want: 'wall', at: [left + 4, bottom - 4] },
        { name: 'bottom-right corner', want: 'wall', at: [right - 4, bottom - 4] },
        { name: 'strip below the sheet', want: 'wall', at: [(left + right) / 2, bottom + inset / 2] },
        { name: 'inside the sheet', want: 'paper', at: [left + 40, paperY] },
      ].map((pt) => ({ ...pt, got: px(...pt.at) })),
    };
  }, { shot, left, inset, wall, paper });
  const problems = [];
  if (probe.wall.length !== 3 || probe.paper.length !== 3) return [`assertSheet: could not resolve the colours ${wall} / ${paper}`];
  const same = (a, b) => a.every((v, i) => Math.abs(v - b[i]) <= tol);
  for (const pt of probe.points) {
    const want = pt.want === 'wall' ? probe.wall : probe.paper;
    if (!same(pt.got, want)) problems.push(`the ${pt.name} at (${pt.at.map(Math.round).join(',')}) shows rgb(${pt.got.join(',')}), not the ${pt.want}'s rgb(${want.join(',')})`);
  }
  return problems;
}

/**
 * The sliding mark (`markSel`: a light, an underline) spans the current item's label at load, and after a click on another
 * item it follows once the store's current has moved there. The press round-trips through the app (the lab's Browser
 * stand-in answers `sidebar.activate`), so the check waits for the clicked item to still be current after the optimistic
 * window (useCurrent's SETTLE_MS) has passed, not for a fixed glide. `itemSel` matches the items, `labelSel` (inside an
 * item) the part the mark spans; `markHeight`, when given, is the mark's thickness.
 */
async function assertIndicatorFollows(page, { markSel, itemSel, labelSel = '', markHeight }) {
  const problems = [];
  const currentLabel = `${itemSel}[aria-current="true"] ${labelSel}`.trim();
  const check = async (when) => {
    const lined = await page.waitForFunction(({ m, c }) => {
      const mark = document.querySelector(m), cur = document.querySelector(c);
      if (!mark || !cur) return false;
      const a = mark.getBoundingClientRect(), b = cur.getBoundingClientRect();
      return Math.abs(a.left - b.left) <= 1 && Math.abs(a.width - b.width) <= 1;
    }, { m: markSel, c: currentLabel }, { timeout: 3000 }).then(() => true, () => false);
    const mark = await boxOf(page, markSel), cur = await boxOf(page, currentLabel);
    if (!mark || !cur) { problems.push(`${when}: no mark or no current item`); return; }
    if (markHeight !== undefined && !near(mark.height, markHeight)) problems.push(`${when}: the mark is ${mark.height}px tall, not ${markHeight}`);
    if (!lined) problems.push(`${when}: the mark spans ${Math.round(mark.left)}+${Math.round(mark.width)}, the current item ${Math.round(cur.left)}+${Math.round(cur.width)}`);
  };
  await check('at load');
  const others = await page.$$(`${itemSel}:not([aria-current="true"])`);
  if (!others.length) { problems.push('only one item, so following cannot be checked'); return problems; }
  const target = others[others.length - 1];
  const name = (await target.textContent())?.trim().slice(0, 40);
  await target.click();
  await page.waitForTimeout(1700); // past SETTLE_MS (1.5s): what is current now is the store's, not the press
  if (!(await target.evaluate((el) => el.getAttribute('aria-current') === 'true'))) {
    problems.push(`the clicked item (${name}) did not become the store's current`);
    return problems;
  }
  await check('after switching');
  return problems;
}

/** Where two columns do not fit, the shared pane grid shows one view and its switcher holds a tab per view (no pane tags). */
const switcherTabs = (page) => page.evaluate(() => document.querySelectorAll('.pane-switch [role="tab"]').length);

/** A pane tag (`tagSel`) is drawn on each pane when two are open and on none when one is (the lab's `panes` parameter). */
async function assertTagSplit(page, tagSel) {
  const problems = [];
  const count = () => page.evaluate((s) => window.__chrome(s).length, tagSel);
  await reopen(page, { panes: 2 });
  const two = await count(), tabs = await switcherTabs(page);
  if (tabs ? tabs !== 2 || two !== 0 : two !== 2) problems.push(tabs ? `one view of two shows ${tabs} switcher tabs and ${two} pane tags, not 2 and 0` : `${two} pane tags with two panes open, not 2`);
  await reopen(page, { panes: 1 });
  const one = await count();
  if (one !== 0) problems.push(`${one} pane tags with one pane open, not 0`);
  return problems;
}

// Lamp (Night): a 44px rail, a 42px strip (52 under a finger), rail buttons whose drawn square is 32 (40 under a finger) in a
// hit box of at least 24 (44 under a finger: the mock's 40 is under the floor the shared check holds every frame to), a 2px
// light under the current title that follows it to another title, and the strip's "More actions".
CASES.lamp = async (page, width) => {
  const problems = [];
  const coarse = await isCoarse(page);
  const rail = await boxOf(page, '.lamp-rail');
  const strip = await boxOf(page, '.lamp-strip');
  if (!rail) problems.push('no .lamp-rail');
  else if (!near(rail.width, 44)) problems.push(`rail is ${rail.width}px wide, not 44`);
  const stripH = coarse ? 52 : 42;
  if (!strip) problems.push('no .lamp-strip');
  else if (!near(strip.height, stripH)) problems.push(`strip is ${strip.height}px tall, not ${stripH}`);
  const [hitMin, drawn] = coarse ? [44, 40] : [24, 32];
  const hit = await boxOf(page, '.lamp-rb');
  const shape = await afterSizeOf(page, '.lamp-rb');
  if (!hit || !shape) problems.push('no rail button');
  else {
    if (hit.width < hitMin - 0.5 || hit.height < hitMin - 0.5) problems.push(`a rail button's hit box is ${hit.width}x${hit.height}, under ${hitMin}`);
    if (!near(shape.width, drawn) || !near(shape.height, drawn)) problems.push(`a rail button's drawn square is ${shape.width}x${shape.height}, not ${drawn}`);
  }
  problems.push(...await assertIndicatorFollows(page, { markSel: '.lamp-light', itemSel: '.lamp-hit', labelSel: '> span', markHeight: 2 }));
  problems.push(...await assertMoreActions(page, width, '.lamp-strip'));
  // The focus rings on the strip's titles and close buttons, in the scheme this visit opened (the extra case below runs light only).
  problems.push(...await CASES['lamp title ring'](page));
  return problems;
};

/** The "More actions" inside `scope` (the default top bar's menu): one, drawn, enabled and wholly inside the window at every width. */
async function assertMoreActions(page, width, scope) {
  const found = await page.evaluate((sel) => window.__chrome(sel).map((b) => {
    const r = b.getBoundingClientRect();
    return { inView: r.left >= 0 && r.right <= window.innerWidth && r.top >= 0 && r.bottom <= window.innerHeight, live: !b.disabled && !b.closest('[inert]') };
  }), `${scope} button[aria-label="More actions"]`);
  if (found.length !== 1) return [`${found.length} "More actions" controls drawn in ${scope} at ${width}px, not 1`];
  if (!found[0].inView) return [`${scope}'s "More actions" is not wholly inside the window at ${width}px`];
  if (!found[0].live) return [`${scope}'s "More actions" is disabled or inert at ${width}px`];
  return assertMoreMenu(page, width, scope);
}

/** Open the "More actions" inside `scope`: its menu lists the lab Browser's declared actions (ui/shell/lab/frames/main.tsx); Escape closes it and returns focus to the button. */
async function assertMoreMenu(page, width, scope) {
  const button = page.locator(`${scope} button[aria-label="More actions"]`);
  await button.click();
  const menu = page.locator('[role="menu"]');
  try { await menu.waitFor({ state: 'visible', timeout: 3000 }); } catch { return [`${scope}'s "More actions" opened no menu at ${width}px`]; }
  const titles = await menu.locator('[role="menuitem"]').allTextContents();
  const problems = [];
  for (const declared of ['Reload', 'Share']) {
    if (!titles.some((t) => t.includes(declared))) problems.push(`the "More actions" menu at ${width}px does not list the declared "${declared}" (it lists: ${titles.join(' | ')})`);
  }
  await page.keyboard.press('Escape');
  try { await menu.waitFor({ state: 'detached', timeout: 3000 }); } catch { problems.push(`Escape did not close the "More actions" menu at ${width}px`); }
  const back = await page.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.getAttribute('aria-label') === 'More actions');
  if (!back) problems.push(`focus is not back on "More actions" after Escape at ${width}px`);
  return problems;
}

// Night: a keyboard-focused title is ringed round its text, clear of the light under it (the ring once ran through the last letter).
CASES['lamp title ring'] = async (page) => {
  const r = await page.evaluate(() => {
    const hit = document.querySelector('.lamp-hit[aria-current="true"]') ?? document.querySelector('.lamp-hit');
    if (!hit) return null;
    hit.focus({ focusVisible: true });
    const span = hit.querySelector('span'), cs = getComputedStyle(span);
    const t = span.getBoundingClientRect(), off = parseFloat(cs.outlineOffset), w = parseFloat(cs.outlineWidth);
    const light = document.querySelector('.lamp-light')?.getBoundingClientRect();
    return { style: cs.outlineStyle, off, right: t.right + off + w, hitRight: hit.getBoundingClientRect().right, bottom: t.bottom + off + w, lightTop: light ? light.top : null, hitOutline: getComputedStyle(hit).outlineStyle };
  });
  if (!r) return ['no .lamp-hit'];
  const problems = [];
  if (r.style === 'none' || r.hitOutline !== 'none') problems.push(`the focused title's ring is ${r.hitOutline !== 'none' ? 'on the whole hit box' : 'missing'}`);
  if (r.off < 1) problems.push(`the title's ring sits ${r.off}px from its text, not clear of it`);
  if (r.right > r.hitRight + 0.5) problems.push(`the title's ring runs ${Math.round(r.right - r.hitRight)}px past its hit box`);
  if (r.lightTop !== null && r.bottom > r.lightTop + 0.5) problems.push(`the title's ring (bottom ${Math.round(r.bottom)}) covers the light (top ${Math.round(r.lightTop)})`);
  // The close button's ring is its drawn square's (rounded, inside the hit box), not a square box round the hit box.
  const x = await page.evaluate(async () => {
    const b = document.querySelector('.lamp-x');
    if (!b) return null;
    b.focus({ focusVisible: true });
    await new Promise((done) => setTimeout(done, 300)); // the button fades in (.15s) when its title is focused
    const a = getComputedStyle(b, '::after'), h = b.getBoundingClientRect();
    return { box: getComputedStyle(b).outlineStyle, style: a.outlineStyle, radius: parseFloat(a.borderTopLeftRadius), drawn: parseFloat(a.width), hit: h.width, opacity: getComputedStyle(b).opacity };
  });
  if (!x) problems.push('no .lamp-x');
  else {
    if (x.box !== 'none') problems.push(`the focused close button's ring is a ${x.box} box round its whole hit box, not its drawn square`);
    if (x.style === 'none') problems.push("the focused close button's drawn square has no ring");
    if (!(x.radius > 0)) problems.push("the close button's ring is square");
    if (x.opacity !== '1') problems.push(`the focused close button is drawn at opacity ${x.opacity}, so its ring is not seen`);
  }
  return problems;
};

// Night: under a full-window page (Themes, which makes the shell .is-covered) the rail and the strip are out of the Tab order.
CASES['lamp covered'] = async (page) => {
  const r = await page.evaluate(() => {
    const shell = document.querySelector('.shell');
    shell.classList.add('is-covered');
    const reach = (sel) => [...document.querySelectorAll(`${sel} :is(button, [tabindex]:not([tabindex="-1"]))`)].filter((el) => !el.disabled && getComputedStyle(el).visibility !== 'hidden').length;
    const found = { rail: reach('.lamp-rail'), strip: reach('.lamp-strip') };
    shell.classList.remove('is-covered');
    return found;
  });
  return Object.entries(r).filter(([, n]) => n > 0).map(([part, n]) => `${n} controls in the ${part} stay reachable while a full-window page covers the shell`);
};

/** Lamp's pane tag: on each pane when two are open, on none when one is. */
CASES['lamp panes'] = (page) => assertTagSplit(page, '.lamp-tag');

// Lamp under Liquid Glass: the frame's own stage (inset by the rail and the strip) and flat panes, not the glass layout
// (frames.css neutralises liquid.css's stage and pane rules under any frame but Classic).
CASES['lamp liquid'] = async (page) => {
  const problems = [];
  await reopen(page, { material: 'liquid' });
  const material = await page.evaluate(() => document.documentElement.dataset.material);
  if (material !== 'liquid') return [`the lab did not turn Liquid Glass on (data-material is ${material ?? 'unset'})`];
  // Turning the look on animates the window in; measure once the stage's box has held still for a few frames.
  await page.waitForFunction(() => {
    const el = document.querySelector('.shell .main');
    if (!el) return false;
    const r = el.getBoundingClientRect(), key = `${r.left},${r.top},${r.width}`;
    const w = window;
    w.__stageSeen = w.__stageKey === key ? (w.__stageSeen ?? 0) + 1 : 0;
    w.__stageKey = key;
    return w.__stageSeen >= 5;
  }, null, { polling: 'raf', timeout: 3000 }).catch(() => {});
  const main = await boxOf(page, '.shell .main');
  if (!main) return ['no .main'];
  const top = (await isCoarse(page)) ? 52 : 42;
  if (!near(main.left, 44)) problems.push(`the stage starts ${main.left}px from the left, not 44 (the rail)`);
  if (!near(main.top, top)) problems.push(`the stage starts ${main.top}px from the top, not ${top} (the strip)`);
  const pane = await page.evaluate(() => {
    const p = document.querySelector('.shell .pane');
    if (!p) return null;
    const cs = getComputedStyle(p);
    return { radius: cs.borderTopLeftRadius, shadow: cs.boxShadow, blur: cs.backdropFilter || 'none' };
  });
  if (!pane) problems.push('no pane');
  else {
    if (pane.radius !== '0px') problems.push(`a pane has a ${pane.radius} radius under Liquid Glass`);
    if (pane.shadow !== 'none') problems.push(`a pane has a shadow under Liquid Glass: ${pane.shadow}`);
    if (pane.blur !== 'none') problems.push(`a pane blurs its backdrop under Liquid Glass: ${pane.blur}`);
  }
  return problems;
};

// Ruler (Spine): a 56px ruler that opens over the page to 300px (for the pointer with a mouse, for the disclosure button under
// a finger) while the stage stays at 56px; 28px rows (44 under a finger) with 2px marks (3px for the current row); the lens
// that swells the rows near the pointer; Escape closing it; a 56px pane head whose Browser field is a bare line.
const RULER = { closed: 56, open: 300, reach: 64 };
const rulerWidth = (page) => page.evaluate(() => document.querySelector('.ruler')?.getBoundingClientRect().width ?? 0);
const rulerSettled = (page, want) => page.waitForFunction((w) => {
  const el = document.querySelector('.ruler');
  return !!el && Math.abs(el.getBoundingClientRect().width - w) <= 1;
}, want, { timeout: 3000 }).then(() => true, () => false);
/** The height of a `.ruler-mark`'s drawn ::before inside `sel`, or null. */
const markHeightIn = (page, sel) => page.evaluate((s) => {
  const el = document.querySelector(`${s} .ruler-mark`);
  if (!el) return null;
  const h = parseFloat(getComputedStyle(el, '::before').height);
  return Number.isFinite(h) ? h : null;
}, sel);
/** The stage's left edge: it must stay at the closed ruler's width whether the ruler is open or not. */
async function rulerStage(page, when) {
  // The shell glides .main's left (0.28s) when the layout changes as the page loads; measure where it lands, not mid-glide.
  await page.evaluate(() => Promise.all((document.querySelector('.shell .main')?.getAnimations() ?? []).map((a) => a.finished.catch(() => {}))));
  const main = await boxOf(page, '.shell .main');
  if (!main) return ['no .main'];
  return near(main.left, RULER.closed) ? [] : [`${when}: the stage starts ${main.left}px from the left, not ${RULER.closed}`];
}

CASES.ruler = async (page, width) => {
  const problems = [];
  const coarse = await isCoarse(page);
  if (!(await boxOf(page, '.ruler'))) return ['no .ruler'];
  // Closed: 56px, the lists inert, the names hidden, rows 28px (44 under a finger) with 2px marks and 3px for the current one.
  const closed = await rulerWidth(page);
  if (!near(closed, RULER.closed)) problems.push(`the closed ruler is ${closed}px wide, not ${RULER.closed}`);
  problems.push(...await rulerStage(page, 'closed'));
  const shut = await page.evaluate(() => ({
    inert: document.querySelector('.ruler-in')?.hasAttribute('inert') ?? false,
    shown: [...document.querySelectorAll('.ruler-in .ruler-lb')].filter((l) => getComputedStyle(l).visibility !== 'hidden').length,
  }));
  if (!shut.inert) problems.push('the closed ruler\'s lists are not inert');
  if (shut.shown) problems.push(`${shut.shown} names are visible on the closed ruler`);
  const rowH = coarse ? 44 : 28;
  const row = await boxOf(page, '.ruler-row');
  if (!row) problems.push('no .ruler-row');
  else if (!near(row.height, rowH)) problems.push(`a row is ${row.height}px tall, not ${rowH}`);
  const rest = await markHeightIn(page, '.ruler-hit:not([aria-current="true"])');
  if (rest === null || !near(rest, 2, 0.1)) problems.push(`a row's mark is ${rest}px tall, not 2`);
  const cur = await markHeightIn(page, '.ruler-hit[aria-current="true"]');
  if (cur === null) problems.push('no current row on the ruler');
  else if (!near(cur, 3, 0.1)) problems.push(`the current row's mark is ${cur}px tall, not 3`);

  problems.push(...await spineClosedFoot(page)); // Spine: the closed rail, before it opens
  // Open it: the pointer over it with a mouse, the disclosure button under a finger.
  if (coarse) await page.locator('.ruler-cover').tap();
  else await page.mouse.move(RULER.closed / 2, 300);
  if (!(await rulerSettled(page, RULER.open))) problems.push(`the ruler did not open to ${RULER.open}px (it is ${await rulerWidth(page)}px)`);
  problems.push(...await rulerStage(page, 'open'));
  // ── Spine ── (round 2: states a press and a hover must tell apart; more Spine checks go in this block)
  problems.push(...await spinePressed(page, width));
  problems.push(...await spineAccentLabel(page, width));
  problems.push(...await spineKeyRoom(page));
  problems.push(...await spineRunBelowButtons(page));
  const live = await page.evaluate(() => {
    const b = document.querySelector('.ruler-in .ruler-hit');
    if (!b) return null;
    b.focus();
    const lb = b.querySelector('.ruler-lb');
    return { inert: !!b.closest('[inert]'), focused: document.activeElement === b, shown: !!lb && getComputedStyle(lb).visibility === 'visible' };
  });
  if (!live) problems.push('no row in the open ruler');
  else {
    if (live.inert) problems.push('the open ruler\'s rows are inert');
    if (!live.focused) problems.push('a row of the open ruler cannot take focus');
    if (!live.shown) problems.push('the open ruler does not show its names');
  }

  // The lens, with a mouse: the row under the pointer is at 1, a row 64px or more away is at rest.
  if (!coarse) {
    const rows = await page.evaluate(() => [...document.querySelectorAll('.ruler-row')].map((r) => {
      const b = r.getBoundingClientRect();
      return b.height ? b.top + b.height / 2 : null;
    }).filter((c) => c !== null && c > 0 && c < window.innerHeight));
    const under = rows[0];
    const far = rows.findIndex((c) => Math.abs(c - under) >= RULER.reach);
    if (under === undefined || far < 0) problems.push('not enough rows on screen to check the lens');
    else {
      await page.mouse.move(RULER.closed / 2, under);
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
      const m = await page.evaluate(([y, i]) => {
        const all = [...document.querySelectorAll('.ruler-row')].filter((r) => {
          const b = r.getBoundingClientRect();
          return b.height && b.top + b.height / 2 > 0 && b.top + b.height / 2 < window.innerHeight;
        });
        const read = (el) => parseFloat(el.style.getPropertyValue('--m') || '0');
        const hit = all.find((r) => { const b = r.getBoundingClientRect(); return Math.abs(b.top + b.height / 2 - y) < 1; });
        return { under: hit ? read(hit) : null, far: read(all[i]) };
      }, [under, far]);
      if (m.under === null || !near(m.under, 1, 0.01)) problems.push(`the row under the pointer has --m ${m.under}, not 1`);
      if (m.far !== 0) problems.push(`a row ${RULER.reach}px or more from the pointer has --m ${m.far}, not 0`);
    }
    // Leave, so the pointer no longer holds it open, then reopen it from the keyboard for the Escape check. The row focused
    // above would hold it open by itself (focus inside keeps the ruler open), so it lets go first.
    await page.evaluate(() => { if (document.activeElement instanceof HTMLElement) document.activeElement.blur(); });
    await page.mouse.move(width - 10, 10);
    if (!(await rulerSettled(page, RULER.closed))) problems.push('the ruler did not close when the pointer left it');
    await page.locator('.ruler-cover').focus();
    await page.keyboard.press('Enter');
    if (!(await rulerSettled(page, RULER.open))) problems.push('the disclosure button did not open the ruler');
  }

  // Escape closes it and puts focus on the disclosure button.
  await page.locator('.ruler-in .ruler-hit').first().focus();
  await page.keyboard.press('Escape');
  if (!(await rulerSettled(page, RULER.closed))) problems.push(`Escape did not close the ruler (it is ${await rulerWidth(page)}px)`);
  const back = await page.evaluate(() => document.activeElement?.classList.contains('ruler-cover') ?? false);
  if (!back) problems.push('focus is not on the disclosure button after Escape');

  // The pane head: 56px (its first row, when a narrow Browser pane puts the address on a second one), the field a bare line.
  const tools = await boxOf(page, '.ruler-head .ruler-tools');
  if (!tools) problems.push('no pane head tools');
  else if (!near(tools.height, 56)) problems.push(`the pane head's row is ${tools.height}px tall, not 56`);
  if (width >= 1280) {
    const head = await boxOf(page, '.ruler-head');
    if (head && !near(head.height, 56)) problems.push(`the pane head is ${head.height}px tall, not 56`);
  }
  const field = await page.evaluate(() => {
    const f = document.querySelector('.ruler-head[data-app="browser"] .ruler-field');
    if (!f) return null;
    const pill = f.querySelector('.bb-pill');
    const cs = pill ? getComputedStyle(pill) : null;
    return { width: f.getBoundingClientRect().width, bare: !!pill && pill.classList.contains('bare') && cs?.backgroundColor === 'rgba(0, 0, 0, 0)' && cs.boxShadow === 'none' };
  });
  if (!field) problems.push('no Browser field in the pane head');
  else {
    if (!field.bare) problems.push('the Browser\'s field draws a filled box, not a bare line');
    if (width >= 1280 && field.width > 620.5) problems.push(`the Browser's field is ${field.width}px wide at ${width}, over 620`);
  }
  problems.push(...await assertMoreActions(page, width, '.ruler-head[data-app="browser"]'));
  return problems;
};

/** Spine: the current app's name is the accent used as text, so it reads 4.5:1 on the ruler with every preset accent (it once used the raw accent). */
const SPINE_ACCENTS = ['#0a63d6', '#7c3fd6', '#c4246e', '#d0281f', '#b04a00', '#1a7a35', '#5c5f66', '#2a6fe3', '#8750e3', '#cc3579', '#d63a30', '#c2570a', '#23833c', '#6e7179', '#fff3a0', '#10104a'];
async function spineAccentLabel(page, width) {
  if (await isCoarse(page)) return [];
  if (!near(await rulerWidth(page), RULER.open)) return [`accent label: the ruler is not open at ${width}`];
  const problems = [];
  const lb = await page.evaluate(() => {
    const el = document.querySelector('.ruler-hit[aria-current="true"] .ruler-lb');
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { x: r.left, y: r.top, w: r.width, h: r.height };
  });
  if (!lb) return ['accent label: the ruler has no current row'];
  for (const accent of SPINE_ACCENTS) {
    await page.evaluate((a) => { document.documentElement.style.setProperty('--accent', a); document.documentElement.style.setProperty('--sys-accent', a); }, accent);
    await twoFrames(page);
    const colour = await page.evaluate(() => {
      const el = document.querySelector('.ruler-hit[aria-current="true"] .ruler-lb');
      const c = document.createElement('canvas'); c.width = c.height = 1;
      const x = c.getContext('2d', { willReadFrequently: true }); x.fillStyle = '#000'; x.fillStyle = getComputedStyle(el).color; x.fillRect(0, 0, 1, 1);
      return [...x.getImageData(0, 0, 1, 1).data].slice(0, 3);
    });
    // The ruler's own paint behind the word: the text hidden, one pixel read from the screenshot.
    const hide = await page.addStyleTag({ content: '.ruler-hit[aria-current="true"] .ruler-lb { color: transparent !important; -webkit-text-fill-color: transparent !important; }' });
    const bg = await page.evaluate(async (shot) => {
      const bmp = await createImageBitmap(new Blob([Uint8Array.from(atob(shot), (ch) => ch.charCodeAt(0))], { type: 'image/png' }));
      const c = new OffscreenCanvas(bmp.width, bmp.height); const x = c.getContext('2d'); x.drawImage(bmp, 0, 0);
      return shot && [...x.getImageData(0, 0, 1, 1).data].slice(0, 3);
    }, (await page.screenshot({ clip: { x: lb.x + 2, y: lb.y + lb.h / 2, width: 1, height: 1 }, animations: 'disabled' })).toString('base64'));
    await hide.evaluate((n) => n.remove());
    const lum = (rgb) => { const f = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(rgb[0]) + 0.7152 * f(rgb[1]) + 0.0722 * f(rgb[2]); };
    const [hi, lo] = [lum(colour), lum(bg)].sort((a, b) => b - a);
    const ratio = (hi + 0.05) / (lo + 0.05);
    if (ratio < 4.5) problems.push(`accent label: with accent ${accent} the current app's name is ${ratio.toFixed(2)}:1 on the ruler, under 4.5`);
  }
  await page.evaluate(() => { document.documentElement.style.removeProperty('--accent'); document.documentElement.style.removeProperty('--sys-accent'); });
  await twoFrames(page);
  return problems;
}

/** Spine: the scrolling list is clipped below the window buttons, so a scrolled row or heading never slides under them. */
async function spineRunBelowButtons(page) {
  await page.evaluate(() => document.querySelector('.shell').classList.add('traffic'));
  const r = await page.evaluate(() => {
    const run = document.querySelector('.ruler-run');
    const th = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--traffic-h'));
    return run ? { top: run.getBoundingClientRect().top, th } : null;
  });
  await page.evaluate(() => document.querySelector('.shell').classList.remove('traffic'));
  if (!r) return ['run: no .ruler-run'];
  if (!(r.th > 0)) return [`run: --traffic-h is not set (${r.th})`];
  return r.top >= r.th ? [] : [`run: the scrolling list starts at ${r.top}px, inside the window buttons (${r.th}px high)`];
}

/** Spine: the closed rail's account button is the rail wide (not as wide as its hidden name), and a list that scrolls fades its last row. */
async function spineClosedFoot(page) {
  const r = await page.evaluate(() => {
    const me = document.querySelector('.ruler-me'), nav = document.querySelector('.ruler');
    const run = document.querySelector('.ruler-run');
    return { open: nav?.hasAttribute('data-open'), me: me?.getBoundingClientRect().width, rail: nav?.getBoundingClientRect().width,
      scrolls: run ? run.scrollHeight > run.clientHeight + 1 : false, more: run?.hasAttribute('data-more') };
  });
  const out = [];
  if (!r.open && r.me > r.rail + 0.5) out.push(`foot: the closed account button is ${r.me}px wide on a ${r.rail}px rail`);
  if (r.scrolls && !r.more) out.push('run: the list scrolls but shows no fade (no data-more)');
  return out;
}

/** Spine: the text keys (Search, Layout) keep room round the word inside their box, so the focus ring is not a box clipped to the text. */
async function spineKeyRoom(page) {
  const keys = await page.evaluate(() => [...document.querySelectorAll('.ruler-key')].map((k) => {
    const b = k.getBoundingClientRect(), l = k.querySelector('.ruler-lb')?.getBoundingClientRect();
    return l ? { name: k.getAttribute('aria-label'), room: l.left - b.left, width: b.width } : null;
  }).filter(Boolean));
  if (!keys.length) return ['key room: no .ruler-key with a label'];
  return keys.filter((k) => k.room < 6).map((k) => `key room: "${k.name}" has ${k.room}px between its box edge and its word, under 6`);
}

/** Spine: a press on a row or a text key must look different from a hover on it (it once looked the same). */
async function spinePressed(page, width) {
  if (await isCoarse(page)) return [];
  const problems = [];
  if (!near(await rulerWidth(page), RULER.open)) return [`pressed: the ruler is not open at ${width}`];
  const probe = (sel, what) => page.evaluate(([s, w]) => {
    const el = document.querySelector(s); if (!el) return null;
    const t = el.querySelector(w === 'mark' ? '.ruler-mark' : '.ruler-lb');
    return w === 'mark' ? getComputedStyle(t, '::before').height : getComputedStyle(t).transform;
  }, [sel, what]);
  for (const [sel, what] of [['.ruler-hit:not([aria-current="true"])', 'mark', null], ['.ruler-key', 'lb', 'none']]) {
    const box = await boxOf(page, sel);
    if (!box) { problems.push(`pressed: no ${sel}`); continue; }
    await page.mouse.move(box.left + (what === 'mark' ? 40 : box.width / 2), box.top + box.height / 2);
    await page.waitForTimeout(350);
    const hover = await probe(sel, what);
    await page.mouse.down(); await page.waitForTimeout(250);
    const pressed = await probe(sel, what);
    await page.mouse.move(width - 30, 60); await page.mouse.up();
    if (pressed === hover) problems.push(`pressed: ${sel} looks the same pressed as hovered (${pressed})`);
    await page.mouse.move(RULER.closed / 2, 300); await page.waitForTimeout(300);
  }
  return problems;
}

// Leaf (Pencil): a 236px leaf that pushes the stage, with a red margin line at its right edge; rows are 32px (44 under a
// finger), the current one underlined by the wave. At 720 and below it folds into a 44px strip whose button opens it over the
// stage as a drawer; Escape closes it and puts focus back on the button. A pane head is at least 48px tall.
const LEAF = { width: 236, strip: 44 };
/** A chat whose title is far longer than the leaf is wide: its label must ellipsise (text-overflow applies to a block label, not to bare text in a flex one), and the wave drawn on the label must not run past the row. */
const assertLeafEllipsis = (page) => page.evaluate(() => {
  const lb = [...document.querySelectorAll('.leaf-row .leaf-lb')].find((l) => (l.textContent ?? '').startsWith('Plan the release of every'));
  if (!lb) return 'no row with the long chat title';
  const cs = getComputedStyle(lb);
  const hit = lb.closest('.leaf-hit');
  if (!(lb.scrollWidth > lb.clientWidth)) return `the long chat title is not clipped (scrollWidth ${lb.scrollWidth} <= clientWidth ${lb.clientWidth})`;
  if (cs.textOverflow !== 'ellipsis') return `the long chat title's text-overflow is ${cs.textOverflow}, not ellipsis`;
  if (hit && lb.getBoundingClientRect().right > hit.getBoundingClientRect().right + 0.5) return 'the long chat title runs past its row';
  return '';
});
/** A tick marks the focused pane's head only when there is more than one pane: none with one, on the focused head with two. */
async function assertLeafTick(page, width) {
  const problems = [];
  const ticks = () => page.evaluate(() => ({ all: document.querySelectorAll('.leaf-head .leaf-tick').length, browser: document.querySelectorAll('.leaf-head[data-app="browser"] .leaf-tick').length, heads: document.querySelectorAll('.leaf-head').length }));
  const settle = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  const saved = await page.evaluate(() => window.__lab.store.layout.value);
  await page.evaluate(() => { const l = window.__lab.store.layout.value; window.__lab.store.layout.value = { mode: 1, items: l.items.slice(0, 1) }; });
  await settle();
  const one = await ticks();
  if (one.heads !== 1) problems.push(`one pane draws ${one.heads} heads`);
  if (one.all !== 0) problems.push('a single pane head has a tick');
  await page.evaluate((l) => { window.__lab.store.layout.value = l; }, saved);
  await settle();
  const two = await ticks();
  // The narrow width fits one pane, so only the wide widths can show two.
  if (two.heads > 1) {
    if (two.all !== 1 || two.browser !== 1) problems.push(`with ${two.heads} panes ${two.all} heads have a tick (${two.browser} on the focused Browser), not just the focused one`);
  } else if (width > 720) problems.push(`the lab's two panes drew ${two.heads} head at ${width}`);
  return problems;
}

/** A tab's close "×": drawn at rest on the current row, on the others only under the pointer or the keyboard (a screen with no hover draws it on every row). */
async function assertLeafClose(page, narrow) {
  const problems = [];
  const settle = () => page.waitForFunction(() => [...document.querySelectorAll('.leaf-x')].every((x) => x.getAnimations().length === 0), null, { timeout: 2000 }).catch(() => {});
  await page.mouse.move(1, 1);
  await page.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
  await settle();
  const rest = await page.evaluate(() => {
    const rows = [...document.querySelectorAll('.leaf-sec[data-kind="tab"] .leaf-row')];
    const op = (r) => { const x = r.querySelector('.leaf-x'); return x ? Number(getComputedStyle(x).opacity) : null; };
    const cur = rows.find((r) => r.querySelector('.leaf-hit[aria-current="true"]'));
    const other = rows.find((r) => !r.querySelector('.leaf-hit[aria-current="true"]'));
    return { noHover: matchMedia('(hover: none)').matches, cur: cur ? op(cur) : undefined, other: other ? op(other) : undefined, otherIndex: other ? rows.indexOf(other) : -1 };
  });
  if (rest.cur === undefined || rest.cur === null) problems.push('the current tab row has no close mark');
  else if (rest.cur !== 1) problems.push(`the current tab's close mark is at opacity ${rest.cur} at rest, not 1`);
  if (rest.other === undefined || rest.other === null) problems.push('no other tab row with a close mark');
  else if (rest.other !== (rest.noHover ? 1 : 0)) problems.push(`another tab's close mark is at opacity ${rest.other} at rest, not ${rest.noHover ? 'drawn' : 'hidden'}`);
  if (!narrow && rest.otherIndex >= 0 && rest.other === 0) {
    const row = page.locator('.leaf-sec[data-kind="tab"] .leaf-row').nth(rest.otherIndex);
    await row.hover();
    await settle();
    const hovered = await row.locator('.leaf-x').evaluate((x) => Number(getComputedStyle(x).opacity));
    if (hovered !== 1) problems.push(`a hovered tab's close mark is at opacity ${hovered}, not 1`);
    await page.mouse.move(1, 1);
  }
  return problems;
}

/** Pencil: a menu that has closed leaves an inert, hidden copy of itself in the page for its exit fade (kit exit.ts: the component is gone at
 *  once, a ghost fades), and the ghost still has role="menu". A menu that is open is the one that is not inert. */
const LIVE_MENU = '[role="menu"]:not([inert])';

/** A menu is ready for the keyboard once its focus scope has mounted and taken focus (kit useFocusScope's effect, which also attaches its
 *  Escape listener); the node being in the page is not enough, and an Escape sent before that reaches the page behind it. */
async function menuTakesFocus(page) {
  return page.waitForFunction((sel) => { const m = document.querySelector(sel); return !!m && m.contains(document.activeElement); }, LIVE_MENU, { timeout: 2000 }).then(() => true).catch(() => false);
}

/** The open menu is gone (its ghost does not count). */
async function menuGone(page) {
  return page.waitForFunction((sel) => !document.querySelector(sel), LIVE_MENU, { timeout: 2000 }).then(() => true).catch(() => false);
}

/** Pencil: every control in the leaf and the pane heads, held by the keyboard, draws its ring inside the window and inside whatever scrolls or clips it. */
async function leafFocusRingsFit(page, sel = '.leaf button, .leaf-head button') {
  const n = await page.locator(sel).count();
  const bad = [];
  for (let i = 0; i < n; i++) {
    const loc = page.locator(sel).nth(i);
    if (!(await loc.isVisible().catch(() => false))) continue;
    await loc.evaluate((e) => { e.scrollIntoView({ block: 'nearest' }); e.focus({ focusVisible: true }); });
    const r = await page.evaluate(() => {
      const el = document.activeElement; if (!el || el === document.body) return null;
      const cs = getComputedStyle(el); const b = el.getBoundingClientRect();
      const ow = cs.outlineStyle !== 'none' ? parseFloat(cs.outlineWidth) + parseFloat(cs.outlineOffset) : 0;
      const ring = { l: b.left - ow, t: b.top - ow, r: b.right + ow, b: b.bottom + ow };
      let clipBy = null;
      for (let p = el.parentElement; p && p !== document.documentElement; p = p.parentElement) {
        const pc = getComputedStyle(p); if (pc.overflowX === 'visible' && pc.overflowY === 'visible') continue;
        const pb = p.getBoundingClientRect(); const ex = pc.overflowX !== 'visible'; const ey = pc.overflowY !== 'visible';
        if ((ex && (ring.l < pb.left - 0.5 || ring.r > pb.right + 0.5)) || (ey && (ring.t < pb.top - 0.5 || ring.b > pb.bottom + 0.5))) { clipBy = (p.className || p.tagName).toString().slice(0, 24); break; }
      }
      const inside = ring.l >= -0.5 && ring.t >= -0.5 && ring.r <= innerWidth + 0.5 && ring.b <= innerHeight + 0.5;
      return { id: (el.getAttribute('aria-label') || el.className || el.tagName).toString().slice(0, 40), clipBy, inside, ring: el.matches(':focus-visible') };
    });
    if (!r) continue;
    if (r.clipBy) bad.push(`"${r.id}": its focus ring is clipped by ${r.clipBy}`);
    else if (!r.inside) bad.push(`"${r.id}": its focus ring runs past the window edge`);
  }
  return bad;
}

/** Every frame: an app's button opens its context menu from the keyboard (the menu key or Shift+F10), and Escape puts focus back on
 *  the button. The handler lives in useAppButton (sidebar/appButton.tsx), which every pack's app buttons spread, so this runs on the
 *  first app button a person can reach (Pencil passes its own row). A frame whose app buttons sit behind a closed shelf or fan at
 *  rest has none to reach, and that is not a failure here: its own case opens the shelf. */
async function appRowMenuFromKeyboard(page, sel = 'button[data-app-id]') {
  const at = await page.evaluate((s) => [...document.querySelectorAll(s)].findIndex((b) => !b.closest('[inert]') && !b.disabled
    && b.checkVisibility({ opacityProperty: true, visibilityProperty: true })), sel);
  if (at < 0) return null;
  await page.locator(sel).nth(at).focus();
  await page.keyboard.press('Shift+F10');
  const menu = await page.waitForSelector(LIVE_MENU, { timeout: 2000 }).then(() => true).catch(() => false);
  if (!menu) return 'Shift+F10 on an app row did not open its menu';
  if (!(await menuTakesFocus(page))) return "an app row's menu did not take focus";
  const inView = await page.evaluate((m) => { const b = document.querySelector(m).getBoundingClientRect(); return b.left >= 0 && b.top >= 0 && b.right <= innerWidth && b.bottom <= innerHeight; }, LIVE_MENU);
  await page.keyboard.press('Escape');
  await menuGone(page);
  const back = await page.evaluate(([m, s, i]) => ({ menu: !!document.querySelector(m), row: document.activeElement === document.querySelectorAll(s)[i] }), [LIVE_MENU, sel, at]);
  if (!inView) return "an app row's menu runs past the window edge";
  if (back.menu) return "Escape did not close an app row's menu";
  if (!back.row) return "focus is not back on the app row after its menu closes";
  return null;
}

/** The shared form of appRowMenuFromKeyboard, for SHARED. */
async function appButtonMenuKeys(page) {
  const e = await appRowMenuFromKeyboard(page);
  return e ? [e] : [];
}

CASES.leaf = async (page, width) => {
  const problems = [];
  const coarse = await isCoarse(page);
  const narrow = width <= 720;
  const main = await boxOf(page, '.shell .main');
  const want = narrow ? LEAF.strip : LEAF.width;
  if (!main) problems.push('no .main');
  else if (!near(main.left, want)) problems.push(`the stage starts ${main.left}px from the left, not ${want}`);
  // The mock's line is `left: leaf - 1px; width: 1.5px`: from 1px inside the leaf's right edge to half a pixel past it, so the two device
  // pixels x=235 and 236 at 1x. Measured from the leaf's own box (the drawer is off screen while shut). At the narrow width it stays
  // inside the drawer's right edge.
  const line = await page.evaluate(() => {
    const el = document.querySelector('.leaf');
    if (!el) return null;
    const cs = getComputedStyle(el, '::after');
    const w = el.getBoundingClientRect().width;
    return { width: parseFloat(cs.width), right: parseFloat(cs.right), left: w - parseFloat(cs.right) - parseFloat(cs.width), edge: w - parseFloat(cs.right), leaf: w };
  });
  if (!line) problems.push('no .leaf');
  else if (narrow) {
    if (!near(line.width, 1.5, 0.5) || !near(line.edge, line.leaf, 0.5)) problems.push(`the drawer's margin line is ${line.width}px wide ending ${line.edge}px of ${line.leaf}px, not 1.5px at the edge`);
  } else if (!near(line.width, 1.5, 0.01) || !near(line.left, LEAF.width - 1, 0.5)) {
    problems.push(`the margin line is ${line.width}px wide from ${line.left}px, not 1.5px from ${LEAF.width - 1}px`);
  }
  // ── Pencil ── Under each sidebar colour's wash the leaf's faint text (the shortcut, the workspace) holds 4.5:1, and the pencil colour
  // holds 3:1 where it is drawn and 4.5:1 where it is read (a working chat's note), whatever accent the person chose.
  {
    const bad = await page.evaluate(() => {
      const cv = document.createElement('canvas'); cv.width = cv.height = 1; const cx = cv.getContext('2d', { willReadFrequently: true });
      const rgba = (c) => { cx.clearRect(0, 0, 1, 1); cx.fillStyle = '#000'; cx.fillStyle = c; cx.fillRect(0, 0, 1, 1); const d = cx.getImageData(0, 0, 1, 1).data; return [d[0], d[1], d[2], d[3] / 255]; };
      const over = (f, b) => [0, 1, 2].map((i) => f[i] * f[3] + b[i] * (1 - f[3])).concat(1);
      const f = (c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
      const lum = (p) => 0.2126 * f(p[0]) + 0.7152 * f(p[1]) + 0.0722 * f(p[2]);
      const ratio = (a, b) => { const x = lum(a); const y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
      const shell = document.querySelector('.shell'); const leaf = document.querySelector('.leaf');
      const probe = (v) => { const e = document.createElement('i'); e.style.color = `var(${v})`; leaf.appendChild(e); const c = getComputedStyle(e).color; e.remove(); return c; };
      const out = [];
      const was = shell.getAttribute('data-tint');
      for (const tint of ['orange', 'green', 'blue']) {
        shell.setAttribute('data-tint', tint);
        const cs = getComputedStyle(leaf); let bg = over(rgba(cs.backgroundColor), [255, 255, 255, 1]);
        const wash = cs.backgroundImage.match(/linear-gradient\(((?:rgba?|color)\([^)]*\))/); if (wash) bg = over(rgba(wash[1]), bg);
        for (const sel of ['.leaf-key kbd', '.leaf-ctx']) {
          const el = leaf.querySelector(sel); if (!el) continue;
          const r = ratio(over(rgba(getComputedStyle(el).color), bg), bg);
          if (r < 4.5) out.push(`${sel} is ${r.toFixed(2)}:1 under the ${tint} wash`);
        }
        const mark = ratio(over(rgba(probe('--leaf-mark')), bg), bg); if (mark < 3) out.push(`the pencil colour is ${mark.toFixed(2)}:1 under the ${tint} wash`);
        const text = ratio(over(rgba(probe('--leaf-accent-text')), bg), bg); if (text < 4.5) out.push(`the pencil as text is ${text.toFixed(2)}:1 under the ${tint} wash`);
      }
      if (was === null) shell.removeAttribute('data-tint'); else shell.setAttribute('data-tint', was);
      return out;
    });
    for (const b of bad) problems.push(b);
  }
  // ── Pencil ── A list taller than the leaf scrolls without a scrollbar, so its cut edge fades: at the end while more lies below, at
  // the start once scrolled, both between, and not at all when it fits.
  {
    const fade = await page.evaluate(async () => {
      const box = document.querySelector('.leaf-run'); if (!box) return { none: true };
      const tick = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      const read = () => ({ fade: box.dataset.fade ?? null, mask: getComputedStyle(box).maskImage });
      const fits = read();
      box.style.maxHeight = '120px'; await tick();
      const cut = read();
      box.scrollTop = 40; await tick(); const mid = read();
      box.scrollTop = box.scrollHeight; await tick(); const end = read();
      box.style.maxHeight = ''; box.scrollTop = 0; await tick();
      return { fits, cut, mid, end };
    });
    if (fade.none) problems.push('no .leaf-run');
    else {
      const masked = (x) => !!x.mask && x.mask !== 'none';
      if (fade.cut.fade !== 'end' || !masked(fade.cut)) problems.push(`a cut list does not fade at its end: ${JSON.stringify(fade.cut)}`);
      if (fade.mid.fade !== 'both' || !masked(fade.mid)) problems.push(`a list scrolled part-way does not fade at both edges: ${JSON.stringify(fade.mid)}`);
      if (fade.end.fade !== 'start' || !masked(fade.end)) problems.push(`a list scrolled to its end does not fade at its start: ${JSON.stringify(fade.end)}`);
      if (fade.fits.fade !== null && masked(fade.fits) && fade.fits.fade !== 'end') problems.push(`a list that fits fades: ${JSON.stringify(fade.fits)}`);
    }
  }
  // ── Pencil ── The page is flat: the panes' group and its empty slots have square corners and no ring (the Classic look's rounded cards
  // would show as a rounded box around an empty stage), and an empty slot is the page's ground.
  {
    const flat = await page.evaluate(() => {
      const root = getComputedStyle(document.querySelector('.shell')); const out = [];
      for (const v of ['--pane-r', '--slot-r', '--slot-ring-w']) if (parseFloat(root.getPropertyValue(v)) !== 0) out.push(`${v} is ${root.getPropertyValue(v).trim() || 'unset'}, not 0`);
      const panes = document.querySelector('.panes'); if (panes && parseFloat(getComputedStyle(panes).borderTopLeftRadius) > 0) out.push(`the panes' group has ${getComputedStyle(panes).borderTopLeftRadius} corners`);
      const probe = document.createElement('div'); probe.className = 'slot-empty'; probe.style.cssText = 'position:absolute;visibility:hidden;width:10px;height:10px';
      (panes ?? document.body).appendChild(probe); const cs = getComputedStyle(probe);
      if (parseFloat(cs.borderTopLeftRadius) > 0) out.push(`an empty slot has ${cs.borderTopLeftRadius} corners`);
      if (cs.boxShadow !== 'none' && !/0px 0px 0px 0px/.test(cs.boxShadow.split(/,(?![^(]*\))/)[0] ?? '')) { const ring = cs.boxShadow.split(/,(?![^(]*\))/).some((part) => /inset/.test(part) && !/ 0px 0px 0px 0px/.test(part) && /\d/.test(part.replace(/rgba?\([^)]*\)/g, '').replace(/ 0px/g, ''))); if (ring) out.push(`an empty slot has a ring: ${cs.boxShadow.slice(0, 80)}`); }
      probe.remove(); return out;
    });
    for (const f of flat) problems.push(f);
  }
  // ── Pencil ── A small control held by the keyboard reads apart from one under the pointer (the mock draws one ring for both; here the
  // keyboard's is doubled), and both read apart from the control at rest.
  {
    const ring = await page.evaluate(() => {
      const el = document.querySelector('.leaf-head .leaf-ib'); if (!el) return { none: true };
      const shadow = () => getComputedStyle(el, '::after').boxShadow;
      const rest = shadow(); el.focus({ focusVisible: true }); const focus = shadow(); el.blur();
      return { rest, focus, doubled: (focus.match(/inset/g) ?? []).length };
    });
    if (ring.none) problems.push('no small control in a pane head');
    else if (ring.focus === ring.rest || ring.focus === 'none') problems.push(`a pane head's control shows no ring under the keyboard: ${ring.focus}`);
    else if (ring.doubled < 3) problems.push(`the keyboard's ring is not doubled (${ring.doubled} inset layers): ${ring.focus}`);
  }
  const cover = await boxOf(page, '.leaf-cover');
  if (narrow) {
    if (!cover || !near(cover.width, 44) || !near(cover.height, 44)) problems.push(`the strip button is ${cover ? `${cover.width}x${cover.height}` : 'missing'}, not 44x44`);
    const shut = await page.evaluate(() => { const n = document.querySelector('.leaf'); return !!n && n.hasAttribute('inert') && getComputedStyle(n).visibility === 'hidden'; });
    if (!shut) problems.push('the closed drawer is not inert and hidden');
    { const shut2 = await page.evaluate(() => getComputedStyle(document.querySelector('.leaf')).boxShadow); if (shut2 && shut2 !== 'none') problems.push(`the closed drawer has an edge shadow: ${shut2}`); }
    await page.locator('.leaf-cover').click();
    await page.waitForFunction(() => { const n = document.querySelector('.leaf'); return !!n && n.hasAttribute('data-open') && n.getAnimations().every((a) => a.playState !== 'running'); }, null, { timeout: 3000 }).catch(() => {});
    const open = await page.evaluate(() => {
      const n = document.querySelector('.leaf'); const b = document.querySelector('.leaf-cover');
      return { open: !!n?.hasAttribute('data-open') && !n.hasAttribute('inert'), expanded: b?.getAttribute('aria-expanded') };
    });
    if (!open.open || open.expanded !== 'true') problems.push('the strip button did not open the drawer');
    { const e = await appRowMenuFromKeyboard(page, '.leaf-sec[data-kind="app"] .leaf-hit'); if (e) problems.push(e); }
    for (const e of await leafFocusRingsFit(page, '.leaf button')) problems.push(e);
    // ── Pencil ── The open drawer lies over the page and says so with a soft edge shadow to its right, dark in both schemes: the page
    // behind it must not read as a second column, and a shadow drawn in the ink would be a pale glow on the dark ground.
    {
      const sh = await page.evaluate(() => {
        const num = (c) => (c.match(/-?\d*\.?\d+/g) ?? []).map(Number);
        const lum = ([r, g, b]) => { const f = (c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4); return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
        const cs = getComputedStyle(document.querySelector('.leaf'));
        const shadow = cs.boxShadow; if (!shadow || shadow === 'none') return { none: true };
        const color = shadow.match(/(rgba?\([^)]*\)|color\([^)]*\))/)?.[0] ?? '';
        const rest = shadow.replace(color, '').trim().split(/\s+/).map((x) => parseFloat(x));
        const c = num(color.replace(/^color\(srgb/, '(')); const g = num(cs.backgroundColor);
        const scaled = color.startsWith('color(') ? c.slice(0, 3).map((x) => x * 255) : c.slice(0, 3);
        return { shade: lum(scaled.map((x) => x / 255)), ground: lum(g.slice(0, 3).map((x) => x / 255)), alpha: c.length > 3 ? c[3] : 1, x: rest[0], blur: rest[2] };
      });
      if (sh.none) problems.push('the open drawer has no edge shadow');
      else if (!(sh.x > 0 && sh.blur > 0) || !(sh.shade < sh.ground) || !(sh.alpha >= 0.3)) problems.push(`the open drawer's edge shadow is wrong: ${JSON.stringify(sh)} (wants an offset to the right, a blur, a colour darker than the drawer's ground, at least 30% opaque)`);
    }
    { const e = await assertLeafEllipsis(page); if (e) problems.push(e); }
    const main2 = await boxOf(page, '.shell .main');
    if (main2 && !near(main2.left, LEAF.strip)) problems.push(`the open drawer moved the stage to ${main2.left}px`);
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.querySelector('.leaf')?.hasAttribute('data-open'), null, { timeout: 2000 }).catch(() => {});
    const back = await page.evaluate(() => ({
      shut: !document.querySelector('.leaf')?.hasAttribute('data-open'),
      focus: document.activeElement?.classList.contains('leaf-cover') ?? false,
    }));
    if (!back.shut) problems.push('Escape did not close the drawer');
    if (!back.focus) problems.push('focus is not on the strip button after Escape');
    // Escape in a menu opened from inside the drawer closes the menu, not the drawer.
    await page.locator('.leaf-cover').click();
    await page.waitForFunction(() => document.querySelector('.leaf')?.hasAttribute('data-open'), null, { timeout: 3000 }).catch(() => {});
    // Opened from the keyboard: what is under test is Escape inside it, and a coarse-pointer tap here races the drawer's slide.
    await page.locator('.leaf-me').focus();
    await page.keyboard.press('Enter');
    const menu = await page.waitForSelector(LIVE_MENU, { timeout: 3000 }).then(() => true).catch(() => false);
    if (!menu) problems.push('the account menu did not open from the drawer');
    else {
      if (!(await menuTakesFocus(page))) problems.push('the account menu did not take focus');
      await page.keyboard.press('Escape');
      await menuGone(page);
      const after = await page.evaluate((sel) => ({ menu: !!document.querySelector(sel), open: !!document.querySelector('.leaf')?.hasAttribute('data-open') }), LIVE_MENU);
      if (after.menu) problems.push('Escape did not close the account menu');
      if (!after.open) problems.push('Escape in the account menu closed the drawer too');
      else {
        // With the menu gone, a second Escape closes the drawer and puts focus on the strip button.
        await page.keyboard.press('Escape');
        await page.waitForFunction(() => !document.querySelector('.leaf')?.hasAttribute('data-open'), null, { timeout: 2000 }).catch(() => {});
        const second = await page.evaluate(() => ({ shut: !document.querySelector('.leaf')?.hasAttribute('data-open'), focus: document.activeElement?.classList.contains('leaf-cover') ?? false }));
        if (!second.shut) problems.push('a second Escape did not close the drawer');
        if (!second.focus) problems.push('focus is not on the strip button after the second Escape');
        // The tab-out step below needs it open again.
        await page.locator('.leaf-cover').click();
        await page.waitForFunction(() => document.querySelector('.leaf')?.hasAttribute('data-open'), null, { timeout: 3000 }).catch(() => {});
      }
    }
    // Tabbing out of the drawer into the stage closes it.
    const tabbed = await page.evaluate(() => {
      document.querySelector('.leaf .leaf-key')?.focus();
      const from = document.activeElement?.className ?? '';
      const to = document.querySelector('.leaf-head .leaf-ib');
      to?.focus();
      return { from, to: document.activeElement === to };
    });
    // The drawer re-renders after the focus event, so wait for it rather than reading it in the same task.
    tabbed.shut = await page.waitForFunction(() => !document.querySelector('.leaf')?.hasAttribute('data-open'), null, { timeout: 2000 }).then(() => true).catch(() => false);
    if (!tabbed.to) problems.push(`could not move focus from "${tabbed.from}" to the pane head`);
    else if (!tabbed.shut) problems.push(`focus leaving the drawer ("${tabbed.from}") for the pane head did not close it`);
    for (const e of await leafFocusRingsFit(page, '.leaf-head button')) problems.push(e);
  } else {
    const leaf = await boxOf(page, '.leaf');
    if (!leaf || !near(leaf.width, LEAF.width)) problems.push(`the leaf is ${leaf?.width}px wide, not ${LEAF.width}`);
    // ── Pencil ── At the largest text size the leaf grows (12px for each tenth past 1) so the search key's words are not cut.
    {
      const big = await page.evaluate(async () => {
        const root = document.documentElement; root.style.setProperty('--text-scale', '1.3');
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        const key = document.querySelector('.leaf-key > span');
        const out = { width: document.querySelector('.leaf').getBoundingClientRect().width, cut: key ? key.scrollWidth - key.clientWidth : null };
        root.style.removeProperty('--text-scale'); return out;
      });
      if (big.cut === null) problems.push('no search key label');
      else if (big.cut > 0) problems.push(`at text size 1.3 the search key's label is cut by ${big.cut}px (the leaf is ${big.width}px wide)`);
      if (!near(big.width, LEAF.width + 36, 1)) problems.push(`at text size 1.3 the leaf is ${big.width}px wide, not ${LEAF.width + 36}`);
    }
    { const e = await appRowMenuFromKeyboard(page, '.leaf-sec[data-kind="app"] .leaf-hit'); if (e) problems.push(e); }
    for (const e of await leafFocusRingsFit(page)) problems.push(e);
    if (cover && cover.width > 0) problems.push('the strip button shows at a wide width');
    { const e = await assertLeafEllipsis(page); if (e) problems.push(e); }
    const rowH = coarse ? 44 : 32;
    const row = await boxOf(page, '.leaf-row');
    if (!row) problems.push('no .leaf-row');
    else if (!near(row.height, rowH)) problems.push(`a row is ${row.height}px tall, not ${rowH}`);
    const wave = await page.evaluate(() => {
      const lb = document.querySelector('.leaf-hit[aria-current="true"] .leaf-lb');
      if (!lb) return null;
      const cs = getComputedStyle(lb, '::after');
      return { height: parseFloat(cs.height), mask: (cs.maskImage || cs.webkitMaskImage || '').startsWith('url(') };
    });
    if (!wave) problems.push('no current row');
    else if (!near(wave.height, 6) || !wave.mask) problems.push(`the current row's wave is ${wave.height}px tall${wave.mask ? '' : ' with no mask'}, not a 6px wave`);
  }
  const head = await boxOf(page, '.leaf-head[data-app="browser"]');
  if (!head) problems.push('no pane head');
  else if (head.height < 47.5) problems.push(`the pane head is ${head.height}px tall, under 48`);
  const marks = await page.evaluate(() => ({
    crumb: document.querySelector('.leaf-head[data-app="browser"] .leaf-ttl')?.textContent?.replace(/\s+/g, ' ').trim() ?? '',
    add: !!document.querySelector('.leaf-sec[data-kind="tab"] .leaf-add'),
    addChat: !!document.querySelector('.leaf-sec[data-kind="chat"] .leaf-add'),
    foot: {
      glyph: !!document.querySelector('.leaf-me svg'),
      ring: !!document.querySelector('.leaf-av'),
      name: document.querySelector('.leaf-me .leaf-lb')?.textContent?.trim() ?? '',
      second: document.querySelector('.leaf-me .leaf-ctx')?.textContent?.trim() ?? '',
    },
    mark: document.querySelectorAll('.leaf-row .leaf-mk').length > 0,
    order: [...document.querySelectorAll('.leaf-sec')].map((s) => s.getAttribute('data-kind')).join(','),
  }));
  if (!/^Browser\s*\/\s*\S/.test(marks.crumb)) problems.push(`the Browser pane head reads "${marks.crumb}", not "Browser / page"`);
  if (!marks.add) problems.push('Tabs has no "+" for New tab');
  if (!marks.addChat) problems.push('Chats has no "+" for New chat');
  if (!marks.foot.glyph) problems.push('the foot has no person glyph');
  if (marks.foot.ring) problems.push('the foot still draws an avatar ring');
  if (!marks.foot.name) problems.push('the foot shows no name');
  if (!marks.foot.second) problems.push('the foot shows no second line (the workspace)');
  if (!marks.mark) problems.push('no hand-drawn list marks');
  if (!marks.order.startsWith('tab,chat,app')) problems.push(`the sections run ${marks.order}, not Tabs, Chats, Apps, then the app's own`);
  problems.push(...await assertLeafTick(page, width));
  problems.push(...await assertLeafClose(page, narrow));
  problems.push(...await assertMoreActions(page, width, '.leaf-head[data-app="browser"]'));
  return problems;
};

// Wall (Shapes): a 272px ultramarine wall (a 64px rail at 860 and under) with a six-column grid of 44px app cells, and the stage
// as a sheet of paper inset 10px from the top, right and bottom with a 28px radius. Rows are 40px pills (44 under a finger), pane
// heads 64px, and the Browser's field a 44px pill no wider than 560. Every app draws one of six shapes; the open-but-not-current
// app's is filled differently from a closed one's.
const WALL = { width: 272, rail: 64, inset: 10, radius: 28, cell: 44, head: 64, field: 44, fieldMax: 560 };
CASES.wall = async (page, width) => {
  const problems = [];
  const coarse = await isCoarse(page);
  const narrow = width <= 860;
  const g = await page.evaluate(() => {
    const q = (s) => document.querySelector(s);
    const box = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height }; };
    const shown = (el) => !!el && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
    const main = q('.shell .main');
    const cells = [...document.querySelectorAll('.wall-app')];
    const fill = (el) => (el ? getComputedStyle(el).fill : null);
    // The mock's well is the address pill alone; the field around it also holds Back, Forward and the band's tools.
    const field = q('.wall-head[data-app="browser"] .wall-field .bb-pill');
    return {
      vw: window.innerWidth, vh: window.innerHeight,
      scrolls: document.documentElement.scrollWidth > window.innerWidth,
      wall: box(q('.wall')),
      main: box(main), radius: main ? parseFloat(getComputedStyle(main).borderTopLeftRadius) : Number.NaN,
      cells: cells.map(box),
      columns: new Set(cells.map((c) => Math.round(c.getBoundingClientRect().left))).size,
      shapes: cells.slice(0, 6).map((c) => c.querySelector('.wall-sh')?.innerHTML ?? ''),
      current: { app: !!q('.wall-app[aria-current="true"]'), row: !!q('.wall-hit[aria-current="true"]') },
      fills: {
        current: fill(q('.wall-app[aria-current="true"] .wall-sh')),
        open: fill(q('.wall-app[data-open]:not([aria-current]) .wall-sh')),
        closed: fill(q('.wall-app:not([data-open]):not([aria-current]) .wall-sh')),
      },
      row: box(q('.wall-row')),
      rowText: [...document.querySelectorAll('.wall-hit .wall-lb')].some(shown),
      unnamed: [...document.querySelectorAll('.wall-hit')].filter((h) => !(h.getAttribute('aria-label') ?? '').trim()).length,
      titles: [...document.querySelectorAll('.wall-h > span')].some(shown),
      foot: { who: shown(q('.wall-me .wall-who')), key: shown(q('.wall-key')), av: shown(q('.wall-me .wall-av')) },
      head: box(q('.wall-head[data-app="browser"]')),
      band: box(q('.wall-head[data-app="browser"] .wall-field')),
      // the row's unused width: the room before its first drawn child plus the room after its last (the row centres what it holds)
      slack: (() => {
        const row = q('.wall-head[data-app="browser"] .wall-field');
        if (!row) return null;
        const kids = [...row.children].map((c) => c.getBoundingClientRect()).filter((r) => r.width > 0);
        if (kids.length === 0) return null;
        const r = row.getBoundingClientRect();
        return (Math.min(...kids.map((k) => k.left)) - r.left) + (r.right - Math.max(...kids.map((k) => k.right)));
      })(),
      field: field ? { ...box(field), radius: parseFloat(getComputedStyle(field).borderTopLeftRadius) } : null,
    };
  });
  const wallW = narrow ? WALL.rail : WALL.width;
  if (!g.wall) problems.push('no .wall');
  else if (!near(g.wall.width, wallW)) problems.push(`the wall is ${g.wall.width}px wide, not ${wallW}`);
  if (!g.main) problems.push('no .main');
  else {
    const off = { top: g.main.top, right: g.vw - g.main.right, bottom: g.vh - g.main.bottom };
    for (const [side, v] of Object.entries(off)) if (!near(v, WALL.inset)) problems.push(`the paper is inset ${v}px from the ${side}, not ${WALL.inset}`);
    if (!near(g.main.left, wallW)) problems.push(`the paper starts ${g.main.left}px from the left, not ${wallW}`);
    if (!near(g.radius, WALL.radius, 0.5)) problems.push(`the paper's radius is ${g.radius}px, not ${WALL.radius}`);
  }
  if (narrow) {
    // The mock's rail: a section with no add button is headed by a 1px rule at 20% white, never by an empty gap.
    const heads = await page.evaluate(() => [...document.querySelectorAll('.wall-sec')].map((s) => {
      const h = s.querySelector('.wall-h'), r = h.getBoundingClientRect();
      return { kind: s.dataset.kind, add: !!h.querySelector('.wall-add'), h: r.height, bg: getComputedStyle(h).backgroundColor };
    }));
    if (heads.length < 3) problems.push(`the rail shows ${heads.length} sections, not the tabs, the chats and the focused app's own lists`);
    for (const s of heads.filter((x) => !x.add)) if (s.h !== 1 || s.bg !== 'rgba(255, 255, 255, 0.2)') problems.push(`the ${s.kind} section is headed by a ${s.h}px ${s.bg} band, not a 1px rule at 20% white`);
  }
  problems.push(...await assertSheet(page, { left: wallW, inset: WALL.inset, radius: WALL.radius, wall: 'var(--wall-ultra)', paper: 'var(--ground)' }));
  if (g.cells.length < 6) problems.push(`${g.cells.length} app cells, fewer than six`);
  const cols = narrow ? 1 : 6;
  if (g.columns !== Math.min(cols, g.cells.length)) problems.push(`the apps run in ${g.columns} columns, not ${cols}`);
  // The mock's six columns share 244px, so a cell is about 40.7 wide under a mouse (over the 24px floor); a finger gets 44.
  const cellW = coarse ? WALL.cell : 40;
  const small = g.cells.find((c) => c && (c.width < cellW - 0.5 || c.height < WALL.cell - 0.5));
  if (small) problems.push(`an app cell is ${small.width}x${small.height}, under ${cellW}x${WALL.cell}`);
  if (new Set(g.shapes).size !== Math.min(6, g.shapes.length) || g.shapes.some((s) => !s)) problems.push('the first six apps do not each draw a different shape');
  if (!g.current.app) problems.push('no app cell carries aria-current');
  if (!g.current.row) problems.push('no row carries aria-current');
  if (!g.fills.open) problems.push('no open-but-not-current app');
  else if (g.fills.open === g.fills.closed || g.fills.open === g.fills.current) problems.push(`an open app's shape is filled ${g.fills.open}, as a closed (${g.fills.closed}) or the current (${g.fills.current}) one is`);
  const rowH = coarse ? 44 : 40;
  if (!g.row) problems.push('no .wall-row');
  else if (!near(g.row.height, rowH)) problems.push(`a row is ${g.row.height}px tall, not ${rowH}`);
  if (g.unnamed) problems.push(`${g.unnamed} rows have no accessible name`);
  // A pane 540 or narrower puts the well on a row of its own under the head's 64px row (the mock's "low" row).
  const wrapped = !!(g.head && g.field && g.field.top >= g.head.top + WALL.head - 0.5);
  if (!g.head) problems.push('no Browser pane head');
  else {
    const row = wrapped ? g.field.top - g.head.top : g.head.height;
    if (!near(row, WALL.head)) problems.push(`the pane head's row is ${row}px tall, not ${WALL.head}`);
    if (wrapped && !near(g.head.bottom - g.field.bottom, 8)) problems.push(`the wrapped well sits ${g.head.bottom - g.field.bottom}px above the head's foot, not 8`);
    // On its own row the address takes the full width: the pill fills what Back, Reload and the page tools leave.
    if (wrapped && g.slack !== null && g.slack > 12) problems.push(`the wrapped address row leaves ${Math.round(g.slack)}px unused instead of growing the pill`);
  }
  if (!g.field) problems.push('no Browser field in the pane head');
  else {
    if (!near(g.field.height, WALL.field)) problems.push(`the Browser's field is ${g.field.height}px tall, not ${WALL.field}`);
    if (g.field.radius < g.field.height / 2 - 0.5) problems.push(`the Browser's field has a ${g.field.radius}px radius, not a pill`);
    if (g.field.width > WALL.fieldMax + 0.5) problems.push(`the Browser's field is ${g.field.width}px wide, over ${WALL.fieldMax}`);
  }
  if (narrow) {
    if (g.rowText) problems.push('row text shows on the rail');
    if (g.titles) problems.push('section titles show on the rail');
    if (g.foot.who || g.foot.key || !g.foot.av) problems.push('the rail\'s foot shows more than the avatar');
    if (g.scrolls) problems.push('the page scrolls sideways');
  } else {
    if (!g.rowText) problems.push('no row text shows on the wall');
    if (!g.titles) problems.push('no section title shows on the wall');
    if (!g.foot.who || !g.foot.key) problems.push('the foot lacks the profile name or the search key');
  }
  problems.push(...await assertMoreActions(page, width, '.wall-head[data-app="browser"]'));
  return problems;
};

// A working app's shape turns (the Agent's clover on the wall, the title mark in its head), and stops when motion is reduced.
CASES['wall motion'] = async (page) => {
  const problems = [];
  await reopen(page, { working: true });
  const spin = (reduced) => page.evaluate((r) => {
    if (r) document.documentElement.setAttribute('data-motion', 'reduced');
    const sh = document.querySelector('.wall-app[data-working] .wall-sh');
    return sh ? getComputedStyle(sh).animationName : null;
  }, reduced);
  const moving = await spin(false);
  if (moving === null) problems.push('no working app cell with working=1');
  else if (moving === 'none') problems.push('a working app\'s shape does not turn');
  const still = await spin(true);
  if (still !== null && still !== 'none') problems.push(`with data-motion="reduced" a working shape still runs ${still}`);
  await reopen(page, { working: false });
  return problems;
};

// ── Shapes ──────────────────────────────────────────────────────────────────────────────────────────────────────────
// The restored-session strip is drawn above the stage by the shared styles, and the paper clips what overflows it: on the wall it
// was clipped away (bare wall above the paper, an invisible "Don't show this" button). It must be what is on top at its own
// centre and at its button, inside the paper, with the panes starting right under it.
CASES['wall resume strip'] = async (page) => {
  const problems = [];
  await openLab(page, { pack: 'shapes', mac: true, resume: true });
  const r = await page.evaluate(() => {
    const strip = document.querySelector('.resume-strip');
    if (!strip) return null;
    const b = strip.getBoundingClientRect(), btn = strip.querySelector('button').getBoundingClientRect(), main = document.querySelector('.shell > .main').getBoundingClientRect();
    const hit = (x, y) => document.elementFromPoint(x, y);
    const center = hit(b.x + b.width / 2, b.y + b.height / 2), onButton = hit(btn.x + btn.width / 2, btn.y + btn.height / 2);
    const below = document.querySelector('.pane-switch, .panes');
    return { strip: [b.top, b.bottom], main: main.top, center: !!center?.closest('.resume-strip'), button: !!onButton?.closest('button'), below: below.getBoundingClientRect().top };
  });
  if (!r) problems.push('resume=1 did not show the resume strip');
  else {
    if (!r.center) problems.push('the restored-session strip is not what is on top at its centre (clipped by the paper?)');
    if (!r.button) problems.push('the strip\'s dismiss button cannot be hit');
    if (Math.abs(r.strip[0] - r.main) > 0.5) problems.push(`the strip starts at ${r.strip[0]}px, not at the paper's top ${r.main}px`);
    if (Math.abs(r.below - r.strip[1]) > 0.5) problems.push(`the panes start at ${r.below}px, not under the strip's foot ${r.strip[1]}px`);
  }
  await openLab(page, { pack: 'shapes' });
  return problems;
};

// Many apps in the narrow rail (one 44px column): the apps scroll in their own box below the window buttons, and the lists and the
// footer (account, Inbox, palette) stay inside the window. They used to push the footer 400px past the bottom edge.
CASES['wall many apps rail'] = async (page, width) => {
  const problems = [];
  if (width > 860) return problems;
  await openLab(page, { pack: 'shapes', mac: true });
  await page.evaluate(() => {
    const { store } = window.__lab, base = store.apps.value[0];
    const more = Array.from({ length: 16 }, (_, i) => ({ ...base, id: `dev.mini.extra${i}`, manifest: { ...base.manifest, id: `dev.mini.extra${i}`, name: `Extra ${i}` } }));
    store.apps.value = [...store.apps.value, ...more];
  });
  await twoFrames(page);
  const r = await page.evaluate(() => {
    const nav = document.querySelector('nav.wall'), box = nav.querySelector('.wall-apps'), foot = nav.querySelector('.wall-foot'), run = nav.querySelector('.wall-run');
    const first = box.querySelector('.wall-app').getBoundingClientRect();
    return { navScroll: nav.scrollHeight - nav.clientHeight, footBottom: foot.getBoundingClientRect().bottom, vh: window.innerHeight, boxScrolls: box.scrollHeight > box.clientHeight, runTop: run.getBoundingClientRect().top, boxBottom: box.getBoundingClientRect().bottom - parseFloat(getComputedStyle(box).paddingBottom), firstTop: first.top };
  });
  if (r.navScroll > 0) problems.push(`the wall overflows by ${r.navScroll}px with many apps`);
  if (r.footBottom > r.vh + 0.5) problems.push(`the footer ends at ${r.footBottom}px, below the window's ${r.vh}px`);
  if (!r.boxScrolls) problems.push('the apps do not scroll in their own box');
  if (r.firstTop < 40) problems.push(`the first app starts at ${r.firstTop}px, inside the window buttons' 40px`);
  if (r.runTop < r.boxBottom - 0.5) problems.push('the lists start above the foot of the apps box');
  await openLab(page, { pack: 'shapes' });
  return problems;
};

// Poster: a flat field column in the focused app's colour (clamp(240px, 21vw, 340px), so 268.8px at 1280) with the stage flush
// beside it, a six-block dock, numbered rows with the current one inverted, a 72px band per pane in its app's colour (56px
// narrow), a 10px seam of ink and no rounded corner anywhere. At the narrow width the field is a strip whose lists open from a
// "Lists" button.
const POSTER = { band: 72, bandNarrow: 56, block: 64, blockNarrow: 40, seam: 10 };
/** The colours at viewport points of a screenshot, and `want` CSS colours resolved inside `.shell`, both as [r, g, b]. */
async function pixelsAt(page, points, want) {
  const shot = (await page.screenshot({ animations: 'disabled', caret: 'hide' })).toString('base64');
  return page.evaluate(async ({ shot, points, want }) => {
    const resolve = (c) => {
      const el = document.createElement('div');
      el.style.cssText = `position:absolute;width:0;height:0;background-color:${c}`;
      (document.querySelector('.shell') ?? document.body).append(el);
      const rgb = getComputedStyle(el).backgroundColor.match(/[\d.]+/g).slice(0, 3).map(Number);
      el.remove();
      return rgb;
    };
    const bytes = Uint8Array.from(atob(shot), (ch) => ch.charCodeAt(0));
    const bmp = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
    const scale = bmp.width / window.innerWidth;
    const ctx = new OffscreenCanvas(bmp.width, bmp.height).getContext('2d');
    ctx.drawImage(bmp, 0, 0);
    const at = (p) => [...ctx.getImageData(Math.round(p.x * scale), Math.round(p.y * scale), 1, 1).data.slice(0, 3)];
    return { got: points.map(at), want: want.map(resolve) };
  }, { shot, points, want });
}
const sameRgb = (a, b, tol = 6) => a.every((v, i) => Math.abs(v - b[i]) <= tol);
/** The horizontal rules drawn in a box of a screenshot: runs of rows (12px or thinner) that are `ink` at every sampled point
 *  across it. `blankBefore` says the rows since the previous rule are all `ground`, nothing drawn between the two. */
async function inkRules(page, box, ink, ground) {
  const shot = (await page.screenshot({ animations: 'disabled', caret: 'hide' })).toString('base64');
  return page.evaluate(async ({ shot, box, ink, ground }) => {
    const rgb = (c) => c.match(/[\d.]+/g).slice(0, 3).map(Number);
    const near = (a, b) => a.every((v, i) => Math.abs(v - b[i]) <= 24);
    const bytes = Uint8Array.from(atob(shot), (ch) => ch.charCodeAt(0));
    const bmp = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
    const scale = bmp.width / window.innerWidth;
    const ctx = new OffscreenCanvas(bmp.width, bmp.height).getContext('2d');
    ctx.drawImage(bmp, 0, 0);
    const xs = Array.from({ length: 9 }, (_, i) => box.left + ((box.right - box.left) * i) / 8);
    const kind = (y) => {
      const px = xs.map((x) => [...ctx.getImageData(Math.floor(x * scale), Math.floor(y * scale), 1, 1).data.slice(0, 3)]);
      return px.every((p) => near(p, rgb(ink))) ? 'ink' : px.every((p) => near(p, rgb(ground))) ? 'ground' : 'other';
    };
    const rules = [];
    let run = null, blank = false;
    for (let y = Math.ceil(box.top); y < box.bottom; y++) {
      const k = kind(y + 0.5);
      if (k === 'ink') { if (!run) run = { top: y, bottom: y + 1, blankBefore: blank && rules.length > 0 }; else run.bottom = y + 1; continue; }
      if (run) { if (run.bottom - run.top <= 12) rules.push(run); run = null; blank = true; }
      if (k === 'other') blank = false;
    }
    if (run && run.bottom - run.top <= 12) rules.push(run);
    return rules;
  }, { shot, box, ink, ground });
}
/** A focused control's outline (width + offset) must fit inside every scrolling/clipping ancestor: returns the px cut off. */
async function focusRingCut(page, selector) {
  return page.evaluate((sel) => {
    const out = [];
    for (const el of document.querySelectorAll(sel)) {
      if (el.getClientRects().length === 0) continue;
      el.focus({ preventScroll: false });
      if (document.activeElement !== el) continue;
      const cs = getComputedStyle(el);
      const ring = (parseFloat(cs.outlineWidth) || 0) + Math.max(0, parseFloat(cs.outlineOffset) || 0);
      const r = el.getBoundingClientRect();
      for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) {
        const o = getComputedStyle(a);
        if (!/(hidden|auto|scroll|clip)/.test(o.overflowX + o.overflowY)) continue;
        const b = a.getBoundingClientRect();
        const cut = Math.max(0, b.left - (r.left - ring), r.right + ring - b.right, b.top - (r.top - ring), r.bottom + ring - b.bottom);
        if (cut > 0.5) { out.push(`${(el.getAttribute('aria-label') || el.title || el.className).toString().slice(0, 24)} ring cut ${cut.toFixed(1)}px by ${a.className.toString().slice(0, 20)}`); break; }
      }
      el.blur();
    }
    return out;
  }, selector);
}

CASES.poster = async (page, width) => {
  const problems = [];
  const narrow = width <= 720;
  const coarse = await isCoarse(page);
  // The seam's pixels are only the mock's ink once the frame layer has placed and trimmed the app pages: wait until every page's box
  // stays clear of the seam's box for two animation frames running (a condition, not a sleep); a timeout is a named failure.
  const seamClear = await page.waitForFunction((wantSeam) => {
    const seam = [...document.querySelectorAll('.shell .grip.v')].find((el) => el.getClientRects().length > 0);
    if (!window.__seamClear) window.__seamClear = { frames: 0 };
    const state = window.__seamClear;
    if (!seam) { state.frames = 0; return !wantSeam; }
    // The seam is the bar drawn centred in the grip (its ::before), narrower than the grip's box.
    const g = seam.getBoundingClientRect();
    const bar = Number.parseFloat(getComputedStyle(seam, '::before').width) || g.width;
    const s = { left: (g.left + g.right - bar) / 2, right: (g.left + g.right + bar) / 2, top: g.top, bottom: g.bottom };
    // Each app page is a `.fl-host` in the layer, sized and placed by the layer (a host not yet placed is 0x0); a hidden one draws nothing.
    const placed = [...document.querySelectorAll('.frame-layer .fl-host:not([data-hidden]):not(.fl-covered)')]
      .map((el) => el.getBoundingClientRect()).filter((r) => r.width >= 2 && r.height >= 2);
    const over = placed.some((r) => r.left < s.right - 0.5 && r.right > s.left + 0.5 && r.top < s.bottom && r.bottom > s.top);
    state.frames = over || !placed.length ? 0 : state.frames + 1;
    return state.frames >= 2;
  }, !narrow, { polling: 'raf', timeout: 5000 }).then(() => true, () => false);
  if (!seamClear) {
    const seen = await page.evaluate(() => {
      const r = (el) => { const b = el.getBoundingClientRect(); return `${Math.round(b.left)},${Math.round(b.top)} ${Math.round(b.width)}x${Math.round(b.height)}`; };
      return { seam: [...document.querySelectorAll('.shell .grip.v')].map(r), hosts: [...document.querySelectorAll('.frame-layer .fl-host')].map((el) => `${r(el)}${el.hasAttribute('data-hidden') ? ' hidden' : ''}${el.classList.contains('fl-covered') ? ' covered' : ''}`) };
    });
    return [`the app pages never cleared the seam within 5s (the frame layer has not placed and trimmed them): seam ${seen.seam.join(' | ')}; pages ${seen.hosts.join(' | ')}`];
  }
  const g = await page.evaluate(() => {
    const q = (s) => document.querySelector(s);
    const box = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height }; };
    const field = q('.po-field'), main = q('.shell .main');
    const pick = q('.po-field .po-pick[aria-current="true"]');
    const blocks = [...document.querySelectorAll('.po-dock .po-blk')];
    const radii = [...document.querySelectorAll('.po-field, .po-row, .po-pick, .po-blk, .po-band, .po-band .bb-pill, .po-band button, .po-field button, .shell .panes, .shell .pane')]
      .filter((el) => el.getClientRects().length > 0)
      .map((el) => ({ el: `${el.className}`, r: getComputedStyle(el).borderTopLeftRadius }))
      .filter((x) => x.r !== '0px');
    const grips = [...document.querySelectorAll('.shell .grip.v')].filter((el) => el.getClientRects().length > 0).map((el) => parseFloat(getComputedStyle(el, '::before').width));
    const seams = [...document.querySelectorAll('.shell .grip.v')].filter((el) => el.getClientRects().length > 0).map(box);
    return {
      field: box(field), main: box(main), fieldPair: field?.dataset.pair ?? null,
      fieldBg: field && getComputedStyle(field).backgroundColor, fieldInk: field && getComputedStyle(field).color,
      pick: pick && { bg: getComputedStyle(pick).backgroundColor, ink: getComputedStyle(pick).color },
      focusedBlock: q('.po-blk[aria-current="true"]')?.dataset.pair ?? null,
      blocks: blocks.map((b) => ({ ...box(b), bg: getComputedStyle(b).backgroundColor })),
      // `line`: the band hosts a field line (Browser's address); the Agent's band has none.
      bands: [...document.querySelectorAll('.po-band')].map((b) => ({ ...box(b), pair: b.dataset.pair ?? null, line: (b.querySelector('.po-line')?.childElementCount ?? 0) > 0 })),
      firstHead: [...document.querySelectorAll('.po-field .po-grp .po-h')].find((el) => el.getClientRects().length > 0)?.textContent.trim() ?? null,
      // Browser's hosted field: the line and the address pill (the lock and the address text) inside it.
      address: (() => { const line = q('.po-band[data-app="browser"] .po-line'); const pill = line?.querySelector('.bb-pill'); return line && pill ? { line: box(line).width, pill: box(pill).width } : null; })(),
      groupTops: [...document.querySelectorAll('.po-field .po-grp')].filter((el) => el.getClientRects().length > 0).map((el) => getComputedStyle(el.querySelector('.po-h') ?? el).borderTopWidth),
      radii, grips, seams,
      lbtn: q('.po-lbtn') && { expanded: q('.po-lbtn').getAttribute('aria-expanded'), text: q('.po-lbtn').textContent.trim(), shown: q('.po-lbtn').getClientRects().length > 0 },
      bodyInert: q('.po-body')?.inert ?? null,
    };
  });
  if (!g.field) return ['no .po-field'];
  if (!g.main) return ['no .main'];
  if (g.radii.length) problems.push(`rounded corners in the chrome: ${g.radii.slice(0, 4).map((x) => `${x.el} ${x.r}`).join(', ')}`);
  if (g.fieldPair === null || g.fieldPair !== g.focusedBlock) problems.push(`the field wears pair ${g.fieldPair}, the focused app's block pair ${g.focusedBlock}`);
  if (!g.pick) problems.push('no current row in the field');
  else if (g.pick.bg !== g.fieldInk || g.pick.ink !== g.fieldBg) problems.push(`the current row is not inverted: ${g.pick.bg} on ${g.pick.ink}, the field ${g.fieldInk} on ${g.fieldBg}`);
  if (g.blocks.length !== 6) problems.push(`${g.blocks.length} dock blocks, not 6`);
  if (new Set(g.blocks.map((b) => b.bg)).size !== g.blocks.length) problems.push(`dock blocks share colours: ${g.blocks.map((b) => b.bg).join(', ')}`);
  const blockH = narrow ? POSTER.blockNarrow : POSTER.block;
  if (g.blocks.some((b) => !near(b.height, blockH) && !(coarse && b.height >= 44))) problems.push(`dock blocks are ${g.blocks.map((b) => Math.round(b.height)).join('/')}px tall, not ${blockH}`);
  const cols = new Set(g.blocks.map((b) => Math.round(b.left))).size;
  if (cols !== (narrow ? 6 : 2)) problems.push(`the dock has ${cols} columns, not ${narrow ? 6 : 2}`);
  const bandH = narrow ? POSTER.bandNarrow : POSTER.band;
  if (!g.bands.length) problems.push('no pane band');
  for (const b of g.bands) if (!near(b.height, bandH) && !(narrow && b.line && b.height > bandH)) problems.push(`a pane band ${b.line ? 'with' : 'without'} a field line is ${b.height}px tall, not ${bandH}`);
  // At the narrow width a field line is a second row: a band with one is taller than one without.
  if (narrow) for (const b of g.bands) if (b.line && b.height <= bandH + 1) problems.push(`a pane band with a field line is ${b.height}px tall, no taller than ${bandH}`);
  if (narrow) {
    if (g.main.top < g.field.bottom - 1) problems.push(`the stage starts at ${g.main.top}px, under the strip (ends ${g.field.bottom}px)`);
    if (!g.lbtn?.shown) problems.push('no "Lists" button at the narrow width');
    else {
      if (g.lbtn.expanded !== 'false' || g.lbtn.text !== 'Lists') problems.push(`the closed "Lists" button reads "${g.lbtn.text}" with aria-expanded=${g.lbtn.expanded}`);
      if (g.bodyInert !== true) problems.push('the closed lists are not inert');
      await page.locator('.po-lbtn').click();
      await twoFrames(page);
      const opened = await page.evaluate(() => ({
        e: document.querySelector('.po-lbtn').getAttribute('aria-expanded'), t: document.querySelector('.po-lbtn').textContent.trim(), inert: document.querySelector('.po-body').inert,
        rows: [...document.querySelectorAll('.po-field .po-pick')].filter((el) => el.getClientRects().length > 0).map((el) => el.getBoundingClientRect().height),
      }));
      if (opened.e !== 'true' || opened.t !== 'Close' || opened.inert) problems.push(`pressing "Lists" left it reading "${opened.t}", aria-expanded=${opened.e}, lists inert=${opened.inert}`);
      // A finger gets a 44px row (--po-row); the closed lists hide the rows from the shared target check, so it is made here.
      if (!opened.rows.length) problems.push('the opened lists show no rows');
      else if (coarse && opened.rows.some((h) => h < 44)) problems.push(`list rows are ${[...new Set(opened.rows.map(Math.round))].join('/')}px tall under a coarse pointer, not 44`);
      await page.keyboard.press('Escape');
      await twoFrames(page);
      const shut = await page.evaluate(() => ({ e: document.querySelector('.po-lbtn').getAttribute('aria-expanded'), back: document.activeElement?.classList.contains('po-lbtn') ?? false }));
      if (shut.e !== 'false') problems.push('Escape did not close the lists');
      if (!shut.back) problems.push('Escape did not return focus to the "Lists" button');
    }
  } else {
    if (!near(g.field.width, 268.8)) problems.push(`the field is ${g.field.width}px wide, not 268.8`);
    if (!near(g.main.left, g.field.right)) problems.push(`the stage starts at ${g.main.left}px, not where the field ends (${g.field.right}px)`);
    if (!g.groupTops.length || g.groupTops.some((w) => w !== '4px')) problems.push(`group heads' top borders are ${g.groupTops.join('/') || 'missing'}, not 4px`);
    if (g.firstHead !== 'Tabs') problems.push(`the first group is "${g.firstHead}", not "Tabs" (the mock lists Tabs and Chats before the app's own lists)`);
    if (!g.address) problems.push('no address in the Browser band');
    else if (g.address.pill < 0.6 * g.address.line) problems.push(`the address is ${Math.round(g.address.pill)}px of a ${Math.round(g.address.line)}px line, under 60%`);
    // Rules on screen, from the pixels: two ink rules with only the field between them, closer than 16px, read as one doubled rule.
    const dockTop = Math.min(...g.blocks.map((b) => b.top));
    // Sampled 24px inside each side, within the field's 20px padding where the rules are drawn.
    const rules = await inkRules(page, { left: g.field.left + 24, right: g.field.right - 24, top: g.field.top, bottom: dockTop }, g.fieldInk, g.fieldBg);
    for (let i = 1; i < rules.length; i++) {
      const gap = rules[i].top - rules[i - 1].bottom;
      if (gap < 16 && rules[i].blankBefore) problems.push(`two rules in the field ${Math.round(gap)}px apart with nothing between them (y=${Math.round(rules[i - 1].top)} and y=${Math.round(rules[i].top)})`);
    }
    if (!g.grips.length) problems.push('no seam between the two panes');
    else if (g.grips.some((w) => !near(w, POSTER.seam))) problems.push(`the seam is ${g.grips.join('/')}px wide, not ${POSTER.seam}`);
    // The seam is the mock's bar of ink for the full height of the pair, on screen: sampled inside the band row, at mid height and
    // 20px above the bottom, on the split and 4px either side. An app page that runs under the bar shows its own ground there.
    for (const s of g.seams) {
      const split = s.left + s.width / 2;
      const pts = [s.top + POSTER.band / 2, (s.top + s.bottom) / 2, s.bottom - 20].flatMap((y) => [-4, 0, 4].map((dx) => ({ x: split + dx, y })));
      const ink = await pixelsAt(page, pts, ['var(--ink)']);
      ink.got.forEach((rgb, i) => {
        if (!sameRgb(rgb, ink.want[0])) problems.push(`the seam shows rgb(${rgb}) at (${Math.round(pts[i].x)}, ${Math.round(pts[i].y)}), not ink rgb(${ink.want[0]})`);
      });
    }
  }
  // Pixels: the field and each band are their app's colour on screen, not just in the computed style.
  const points = [{ x: g.field.right - 6, y: g.field.top + 6 }, ...g.bands.map((b) => ({ x: b.left + b.width / 2, y: b.top + 2 }))];
  const want = [`var(--x-c${g.fieldPair})`, ...g.bands.map((b) => `var(--x-c${b.pair})`)];
  const px = await pixelsAt(page, points, want);
  px.got.forEach((rgb, i) => {
    if (!sameRgb(rgb, px.want[i])) problems.push(`${i === 0 ? 'the field' : `pane band ${i}`} shows rgb(${rgb}) at (${Math.round(points[i].x)}, ${Math.round(points[i].y)}), not its app colour rgb(${px.want[i]})`);
  });
  problems.push(...await assertMoreActions(page, width, '.po-band[data-app="browser"]'));
  // The palette is square, as the mock's popovers are.
  const key = page.locator('.po-field .po-key[aria-label="Search everything"]');
  if (await key.evaluate((el) => el.getClientRects().length > 0 && !el.closest('[inert]'))) await key.click();
  else await page.keyboard.press('ControlOrMeta+k');
  const pal = page.locator('.palette');
  try {
    await pal.waitFor({ state: 'visible', timeout: 3000 });
    const r = await pal.evaluate((el) => getComputedStyle(el).borderTopLeftRadius);
    if (r !== '0px') problems.push(`the palette has a ${r} radius at ${width}px`);
    await twoFrames(page); // the palette's Escape listener is attached by an effect after it first paints
    await page.keyboard.press('Escape');
    await pal.waitFor({ state: 'detached', timeout: 3000 }).catch(() => problems.push('Escape did not close the palette'));
  } catch { problems.push(`"Search everything" opened no palette at ${width}px`); }
  // The Tabs list never shows half a row: with rows hidden below, the last visible row ends on a row edge (the "More" block takes the rest).
  const half = await page.evaluate(() => {
    const run = document.querySelector('.po-run');
    if (!run || run.getClientRects().length === 0) return null;
    // The lab's lists are short: rows are cloned in until the list overflows, as it does with the real catalogue, and the frame is told (its scroll listener marks the list).
    const proto = run.querySelector('.po-pick');
    for (let i = 0; proto && i < 14; i++) { const c = proto.parentElement.cloneNode(true); c.setAttribute('data-lab-clone', ''); proto.closest('.po-grp, ul, div')?.parentElement === run ? run.append(c) : proto.parentElement.parentElement.append(c); }
    run.dispatchEvent(new Event('scroll'));
    const box = run.getBoundingClientRect();
    const more = run.hasAttribute('data-more') ? parseFloat(getComputedStyle(run, '::after').height) || 0 : 0;
    const limit = box.bottom - more;
    const cut = [...run.querySelectorAll('.po-pick')].filter((r) => { const b = r.getBoundingClientRect(); return b.top < limit - 1 && b.bottom > limit + 1 && b.bottom > box.top; });
    const shown = [...run.querySelectorAll('.po-pick')].filter((r) => { const b = r.getBoundingClientRect(); return b.top >= box.top - 1 && b.bottom <= limit + 1; }).length;
    return { cut: cut.length, shown, more: run.hasAttribute('data-more'), h: Math.round(box.height) };
  });
  if (half?.cut) problems.push(`${half.cut} Tabs row(s) cut through by the More block or the list's end at ${width}px`);
  await page.evaluate(() => { document.querySelectorAll('[data-lab-clone]').forEach((c) => { c.remove(); }); document.querySelector('.po-run')?.dispatchEvent(new Event('scroll')); });
  if (half?.more && half.shown === 0) problems.push(`Tabs shows no full row, only More, at ${width}px (list ${half.h}px tall)`);
  // ── Poster: the narrow band's name box is as tall as its content (the name or the Lists button), with no empty strip below it left
  // from the wide field's tall name box (a min-height in cqi that the band does not need).
  if (narrow) {
    const slack = await page.evaluate(() => {
      const head = document.querySelector('.po-field .po-head');
      if (!head || head.getClientRects().length === 0) return null;
      const content = Math.max(...[...head.children].map((c) => c.getBoundingClientRect().height));
      return Math.round(head.getBoundingClientRect().height - content);
    });
    if (slack !== null && slack > 2) problems.push(`Poster narrow band has ${slack}px of empty space under the name at ${width}px`);
    // The name is clipped to its box for the ellipsis; the tails of g, y and p (the text's own box, below the .86 line) must still be inside the clip.
    const tails = await page.evaluate(() => {
      const name = document.querySelector('.po-field .po-name');
      if (!name || name.getClientRects().length === 0) return null;
      // A probe copy, so the frame's own heading is never touched.
      const copy = name.cloneNode(true); copy.setAttribute('data-lab-clone', ''); copy.querySelector('.po-nm').textContent = 'Agent gypq'; name.after(copy);
      const range = document.createRange(); range.selectNodeContents(copy.querySelector('.po-nm'));
      const out = Math.round(range.getBoundingClientRect().bottom - copy.getBoundingClientRect().bottom);
      copy.remove();
      return out;
    });
    if (tails !== null && tails > 1) problems.push(`Poster narrow name clips the tails of g, y and p by ${tails}px at ${width}px`);
  }
  // ── Poster: an empty pane slot wears the band's height and an ink band with its tag, so it reads as a pane waiting for an app.
  const emptyBand = await page.evaluate(() => {
    const panes = document.querySelector('.panes');
    if (!panes || panes.getClientRects().length === 0) return null;
    const slot = document.createElement('div'); slot.className = 'slot-empty'; slot.setAttribute('data-lab-clone', ''); panes.append(slot);
    const cs = getComputedStyle(slot, '::before'); const band = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--po-band'));
    const out = { height: parseFloat(cs.height), band, content: cs.content, bg: cs.backgroundColor, text: cs.color };
    slot.remove();
    return out;
  });
  if (emptyBand && (emptyBand.content === 'none' || Math.abs(emptyBand.height - emptyBand.band) > 1)) problems.push(`Poster empty pane slot has no band (::before ${emptyBand.height}px, content ${emptyBand.content}, band is ${emptyBand.band}px)`);
  // ── Poster: hover is a mark of its own on a tile (a 6px rule of ink), not only the mock's underline, which is faint on a colour field.
  if (!narrow && !coarse) {
    const tile = page.locator('.po-field .po-blk:not([aria-current="true"])').first();
    if (await tile.count()) {
      await tile.hover();
      await twoFrames(page);
      const rule = await tile.evaluate((el) => parseFloat(getComputedStyle(el, '::before').height) || 0);
      await page.mouse.move(1, 1);
      if (rule < 4) problems.push(`Poster tile hover shows no rule (${rule}px) at ${width}px`);
    }
  }
  // ── Poster: a focus ring on a band key is never cut by the pane's edge (at 390 the keys sit 2px from the band's top).
  const ringCut = await page.evaluate(() => {
    const keys = [...document.querySelectorAll('.po-band .po-ib, .po-band .bb-btn')].filter((k) => k.getClientRects().length > 0 && !k.disabled);
    const worst = { cut: 0, name: '' };
    for (const k of keys) {
      k.focus({ focusVisible: true });
      const cs = getComputedStyle(k); const r = k.getBoundingClientRect(); const pane = k.closest('.pane')?.getBoundingClientRect();
      if (!pane || cs.outlineStyle === 'none') continue;
      const out = Math.max(0, (parseFloat(cs.outlineWidth) || 0) + (parseFloat(cs.outlineOffset) || 0));
      const cut = Math.max(0, pane.top - (r.top - out), (r.bottom + out) - pane.bottom, pane.left - (r.left - out), (r.right + out) - pane.right);
      if (cut > worst.cut) { worst.cut = Math.round(cut * 10) / 10; worst.name = k.getAttribute('aria-label') || k.className; }
      k.blur();
    }
    return worst;
  });
  if (ringCut.cut > 0.5) problems.push(`Poster band key "${ringCut.name}" has its focus ring cut by ${ringCut.cut}px at the pane's edge at ${width}px`);
  // ── Poster: a short window. At 1000x400 the list still shows a full row (the lab's dock is short, so only the headings stepping aside lets a row fit), never only "More".
  if (width >= 900) {
    const vp = page.viewportSize();
    for (const tall of [400, 300]) {
    await page.setViewportSize({ width: 1000, height: tall });
    await twoFrames(page);
    const short = await page.evaluate(() => {
      const run = document.querySelector('.po-run');
      if (!run || run.getClientRects().length === 0) return null;
      const proto = run.querySelector('.po-pick');
      for (let i = 0; proto && i < 14; i++) { const c = proto.parentElement.cloneNode(true); c.setAttribute('data-lab-clone', ''); proto.parentElement.parentElement.append(c); }
      run.dispatchEvent(new Event('scroll'));
      const box = run.getBoundingClientRect();
      const limit = box.bottom - (parseFloat(run.style.getPropertyValue('--po-more-h')) || 0);
      const shown = [...run.querySelectorAll('.po-pick')].filter((r) => { const b = r.getBoundingClientRect(); return b.top >= box.top - 1 && b.bottom <= limit + 1; }).length;
      document.querySelectorAll('[data-lab-clone]').forEach((c) => { c.remove(); });
      run.dispatchEvent(new Event('scroll'));
      const foot = document.querySelector('.po-foot')?.getBoundingClientRect();
      const dock = document.querySelector('.po-dock')?.getBoundingClientRect();
      return { shown, h: Math.round(box.height), overlap: foot && dock ? Math.round(foot.bottom - dock.top) : 0 };
    });
    if (short && short.shown < 1) problems.push(`Poster Tabs shows no full row at 1000x${tall} (list ${short.h}px tall)`);
    if (short && short.overlap > 1) problems.push(`Poster foot overlaps the app blocks by ${short.overlap}px at 1000x${tall}`);
    }
    if (vp) await page.setViewportSize(vp);
    await twoFrames(page);
  }
  return problems;
};

// Island (Pearl): no sidebar or top band; one glass island centred at the bottom, min(100% - 24px, 760px) wide, 56px tall, 16px
// up, radius 28 (at 390: 100% - 16px, 12px up, about 100px tall with the well on its own row). The pearl opens a shelf of pill
// rows upward; the well hosts the focused Browser's field or the focused view's title; a 28px tag on each pane when two are open.
const ISLAND = { width: 760, height: 56, gap: 16, radius: 28, gapNarrow: 12, heightNarrow: 100, clear: 12, tag: 28, tagTop: 12 };

/** Every app page's box (frames in the frame layer, else each pane cut to the stage) ends above the island, less its margin. */
async function islandOverlaps(page) {
  const m = await page.evaluate(() => {
    const vis = (el) => el.getClientRects().length > 0;
    const isle = document.querySelector('.is-isle')?.getBoundingClientRect();
    const main = document.querySelector('.shell .main')?.getBoundingClientRect();
    // The frame layer clips each page to the stage (`main`), and the stage scrolls stacked panes: both end at the stage's bottom.
    const cut = (el) => Math.min(el.getBoundingClientRect().bottom, main?.bottom ?? Infinity);
    const pages = [...document.querySelectorAll('.frame-layer iframe, .shell .pane')].filter(vis).map(cut);
    return { top: isle?.top ?? null, bottoms: pages };
  });
  if (m.top === null) return ['no island'];
  if (!m.bottoms.length) return ['no app page or pane to measure against the island'];
  const over = m.bottoms.filter((b) => b > m.top - ISLAND.clear + 1).map(Math.round);
  return over.length ? [`app pages end at ${over.join(', ')}px, below the island's top ${Math.round(m.top)}px less ${ISLAND.clear}px`] : [];
}

/** A control's hit box: its own box grown by an absolutely placed ::before or ::after with negative insets. */
const islandHitBoxes = (page) => page.evaluate((sel) => [...document.querySelectorAll(`.is-isle :is(${sel})`)]
  .filter((el) => el.getClientRects().length > 0 && !el.closest('[inert]')).map((el) => {
    const r = el.getBoundingClientRect();
    let w = r.width, h = r.height;
    for (const which of ['::before', '::after']) {
      const cs = getComputedStyle(el, which);
      if (cs.content === 'none' || cs.position !== 'absolute') continue;
      const grow = (v) => Math.max(0, -(parseFloat(v) || 0));
      w = Math.max(w, r.width + grow(cs.left) + grow(cs.right));
      h = Math.max(h, r.height + grow(cs.top) + grow(cs.bottom));
    }
    return { el: `${el.tagName.toLowerCase()}.${el.getAttribute('class') || ''}`.slice(0, 50), w: Math.round(w), h: Math.round(h) };
  }), CONTROLS);

const shelfState = (page) => page.evaluate(() => {
  const shelf = document.querySelector('.is-shelf');
  return {
    expanded: document.querySelector('.is-orb')?.getAttribute('aria-expanded'),
    height: shelf ? shelf.getBoundingClientRect().height : -1,
    inert: shelf ? shelf.inert : null,
    onOrb: document.activeElement?.classList.contains('is-orb') ?? false,
  };
});
// Open means grown AND settled: the shelf grows over .4s and a press made while its pills still move lands on another element on
// the way up than on the way down (pointerdown on one, pointerup on another: no click). Wait for its animations to end and its height to hold.
const shelfOpened = (page) => page.waitForFunction(() => {
  const s = document.querySelector('.is-shelf');
  if (!s || s.inert) return false;
  const h = s.getBoundingClientRect().height;
  const still = h > 40 && s.getAnimations({ subtree: true }).every((a) => a.playState !== 'running') && h === window.__shelfH;
  window.__shelfH = h;
  return still;
}, undefined, { timeout: 5000, polling: 'raf' }).then(() => true, () => false);
const shelfClosed = (page) => page.waitForFunction(() => document.querySelector('.is-shelf')?.inert === true, undefined, { timeout: 3000 }).then(() => true, () => false);

/** The shelf: closed and inert at rest; the pearl opens it; Escape, a press outside, a chosen pill and focus leaving close it. */
async function islandShelf(page, width) {
  const problems = [];
  const orb = page.locator('.is-orb');
  const rest = await shelfState(page);
  if (rest.expanded !== 'false') problems.push(`the pearl's aria-expanded is ${rest.expanded} at rest, not "false"`);
  if (rest.height > 1) problems.push(`the closed shelf is ${Math.round(rest.height)}px high, not 0`);
  if (rest.inert !== true) problems.push('the closed shelf is not inert');
  const open = async (how) => {
    if ((await shelfState(page)).inert === false) { problems.push(`the shelf was still open before the ${how} check`); return false; }
    await orb.click(); if (!(await shelfOpened(page))) { problems.push(`pressing the pearl did not open the shelf (${how}) at ${width}px`); return false; } return true; };
  if (await open('Escape')) {
    if ((await shelfState(page)).expanded !== 'true') problems.push('the open shelf\'s pearl does not say aria-expanded="true"');
    await page.keyboard.press('Escape');
    if (!(await shelfClosed(page))) problems.push('Escape did not close the shelf');
    else if (!(await shelfState(page)).onOrb) problems.push('focus is not on the pearl after Escape closed the shelf');
  }
  if (await open('a menu')) {
    const me = page.locator('.is-shelf .is-me');
    await me.click();
    const menu = page.locator('[role="menu"]');
    try {
      await menu.waitFor({ state: 'visible', timeout: 3000 });
      await twoFrames(page);
      await page.keyboard.press('Escape');
      await menu.waitFor({ state: 'detached', timeout: 3000 }).catch(() => problems.push('Escape did not close the menu opened from the shelf'));
      await twoFrames(page);
      if ((await shelfState(page)).inert !== false) problems.push('Escape in a menu opened from the shelf closed the shelf too');
      await page.keyboard.press('Escape');
      if (!(await shelfClosed(page))) problems.push('a second Escape after the menu closed did not close the shelf');
    } catch { problems.push(`the account button in the shelf opened no menu at ${width}px`); await page.keyboard.press('Escape'); }
  }
  if (await open('outside')) {
    // Left of the panes' centred tags, on a pane's page: a stage press, as a person makes it.
    const isle = await boxOf(page, '.is-isle');
    await page.mouse.click(20, Math.max(8, (isle?.top ?? 400) - 200));
    if (!(await shelfClosed(page))) problems.push('a press outside the island did not close the shelf');
  }
  if (await open('a pill')) {
    const pill = page.locator('.is-shelf .is-pl .is-hit').first();
    if (await pill.count()) { await pill.click(); if (!(await shelfClosed(page))) problems.push('choosing a pill did not close the shelf'); }
    else problems.push('the open shelf has no pill to choose');
  }
  if (await open('focus leaving')) {
    const moved = await page.evaluate(() => {
      const out = [...document.querySelectorAll('.shell button, .shell [tabindex="0"]')].find((el) => !el.closest('.is-isle') && el.getClientRects().length > 0 && !el.closest('[inert]'));
      out?.focus();
      return !!out && document.activeElement === out;
    });
    if (!moved) problems.push('no control outside the island to move focus to');
    else if (!(await shelfClosed(page))) problems.push('focus leaving the island did not close the shelf');
  }
  return problems;
}

/** A long shelf in a short window: the open shelf is capped so its top stays below every pane's tag (it used to ride up over the page header). */
CASES['island shelf cap'] = async (page, width) => {
  const problems = [];
  await page.setViewportSize({ width, height: 420 });
  await twoFrames(page);
  await page.evaluate(() => { const nav = document.querySelector('.is-shelf nav'); for (let i = 0; i < 14; i++) nav.appendChild(nav.firstElementChild.cloneNode(true)); });
  await page.locator('.is-orb').click();
  if (!(await shelfOpened(page))) problems.push('the pearl did not open the long shelf');
  await page.waitForTimeout(700);
  const m = await page.evaluate(() => {
    const rows = document.querySelector('.is-rows');
    return { top: document.querySelector('.is-isle').getBoundingClientRect().top,
      tags: [...document.querySelectorAll('.is-tag')].filter((t) => t.getClientRects().length).map((t) => t.getBoundingClientRect().bottom),
      scrolls: rows.scrollHeight > rows.clientHeight + 1, oy: getComputedStyle(rows).overflowY };
  });
  const tagBottom = Math.max(0, ...m.tags);
  if (m.top < tagBottom + 4) problems.push(`the open shelf's top is ${Math.round(m.top)}px, not below the pane tags' bottom ${Math.round(tagBottom)}px (+4) in a 420px window at ${width}`);
  if (!m.scrolls || m.oy !== 'auto') problems.push(`the long shelf does not scroll inside the island (scrollable ${m.scrolls}, overflow-y ${m.oy})`);
  await page.keyboard.press('Escape');
  await shelfClosed(page);
  await resize(page, width);
  return problems;
};

/** A very short window: the open shelf keeps a floor (about 120px) so its rows can be reached by scrolling, and its top stays on the screen. */
CASES['island short window'] = async (page, width) => {
  const problems = [];
  for (const height of [294, 220]) {
    await page.setViewportSize({ width, height });
    await twoFrames(page);
    await page.evaluate(() => { const nav = document.querySelector('.is-shelf nav'); for (let i = 0; i < 12; i++) nav.appendChild(nav.firstElementChild.cloneNode(true)); });
    await page.locator('.is-orb').click();
    if (!(await shelfOpened(page))) problems.push(`the pearl did not open the shelf at ${height}px`);
    await page.waitForTimeout(700);
    const m = await page.evaluate(() => {
      const rows = document.querySelector('.is-rows');
      const first = rows.querySelector('li, button');
      rows.scrollTop = 0;
      const rr = rows.getBoundingClientRect();
      return { h: rr.height, top: document.querySelector('.is-isle').getBoundingClientRect().top, scrolls: rows.scrollHeight > rows.clientHeight + 1,
        firstOk: !first || first.getBoundingClientRect().top >= rr.top - 1 };
    });
    if (m.h < (width < 600 ? 95 : 115)) problems.push(`the open shelf is ${Math.round(m.h)}px tall at ${height}px, under its floor`);
    if (m.top < 0) problems.push(`the island's top is off the screen (${Math.round(m.top)}px) at ${height}px`);
    if (!m.scrolls) problems.push(`the short shelf does not scroll at ${height}px`);
    if (!m.firstOk) problems.push(`the first row is clipped above the shelf at ${height}px`);
    await page.keyboard.press('Escape');
    await shelfClosed(page);
  }
  await resize(page, width);
  return problems;
};

// Pearl: Tab reaches every button in the open shelf and each focused one sits fully inside its scrolling row (clear of the fade).
CASES['island shelf keyboard reach'] = async (page, width) => {
  const problems = [];
  await page.setViewportSize({ width, height: 294 });
  await twoFrames(page);
  await page.evaluate(() => { const nav = document.querySelector('.is-shelf nav'); for (let i = 0; i < 8; i++) nav.appendChild(nav.firstElementChild.cloneNode(true)); });
  await page.locator('.is-orb').click();
  if (!(await shelfOpened(page))) problems.push('the pearl did not open the shelf at 294px');
  await page.waitForTimeout(500);
  const total = await page.evaluate(() => { const b = document.querySelectorAll('.is-shelf .is-row:first-child button'); b[0].focus(); return b.length; });
  const hidden = [];
  for (let i = 0; i < total; i++) {
    await page.waitForTimeout(60);
    const f = await page.evaluate(() => {
      const a = document.activeElement;
      if (!a?.closest('.is-shelf')) return null;
      const b = a.getBoundingClientRect(), box = (a.closest('ul') || document.querySelector('.is-rows')).getBoundingClientRect(), rows = document.querySelector('.is-rows').getBoundingClientRect();
      const cs = getComputedStyle(a), ring = cs.outlineStyle === 'none' ? 0 : Math.max(0, parseFloat(cs.outlineWidth) + parseFloat(cs.outlineOffset));
      return { ok: b.left >= box.left - 1 && b.right <= box.right + 1 && b.top - ring >= box.top - 1 && b.bottom + ring <= box.bottom + 1 && b.top >= rows.top - 1 && b.bottom <= rows.bottom + 1, name: a.getAttribute('aria-label') || a.textContent.trim() };
    });
    if (!f) { problems.push(`focus left the shelf after ${i} of ${total} buttons`); break; }
    if (!f.ok) hidden.push(f.name);
    await page.keyboard.press('Tab');
  }
  if (hidden.length) problems.push(`${hidden.length} focused shelf buttons were not fully in view at ${width}px: ${hidden.slice(0, 3).join(', ')}`);
  await page.keyboard.press('Escape');
  await shelfClosed(page);
  await resize(page, width);
  return problems;
};

// Pearl: pressing the selected pill keeps its ink readable (4.5:1 on its own fill).
CASES['island selected pill pressed'] = async (page, width) => {
  const problems = [];
  await twoFrames(page);
  await page.locator('.is-orb').click();
  if (!(await shelfOpened(page))) return ['the pearl did not open the shelf'];
  await page.waitForTimeout(500);
  const pill = page.locator('.is-pl[data-on] .is-hit').first();
  if (!(await pill.count())) return [];
  const box = await pill.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(300);
  const ratio = await pill.evaluate((hit) => {
    const pl = hit.closest('.is-pl'), cv = document.createElement('canvas').getContext('2d');
    const rgb = (c) => { cv.clearRect(0, 0, 1, 1); cv.fillStyle = '#000'; cv.fillStyle = c; cv.fillRect(0, 0, 1, 1); return [...cv.getImageData(0, 0, 1, 1).data]; };
    const lum = ([r, g, b]) => [r, g, b].map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }).reduce((a, v, i) => a + v * [0.2126, 0.7152, 0.0722][i], 0);
    const s = getComputedStyle(pl), bg = rgb(s.backgroundColor), fg = rgb(s.color);
    if (bg[3] < 250) return 0;
    const a = lum(bg), b = lum(fg);
    return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  });
  await page.mouse.up();
  if (ratio < 4.5) problems.push(`the pressed selected pill's ink is ${ratio.toFixed(2)}:1 on its fill at ${width}px (needs 4.5)`);
  await page.keyboard.press('Escape');
  await shelfClosed(page);
  return problems;
};

// Pearl: a pane seam (grip) must not draw across the open shelf; the island paints above the seam.
CASES['island shelf over seam'] = async (page) => {
  const problems = [];
  await reopen(page, { panes: 2 });
  await twoFrames(page);
  const grip = await page.evaluate(() => { const g = document.querySelector('.grip.v'); if (!g) return null; const b = g.getBoundingClientRect(); return { x: b.left + b.width / 2 }; });
  if (!grip) { await reopen(page, { panes: 1 }); return []; } // narrow windows drop to one pane: no seam to cross
  await page.locator('.is-orb').click();
  if (!(await shelfOpened(page))) problems.push('the pearl did not open the shelf');
  await page.waitForTimeout(700);
  const hit = await page.evaluate((x) => { const r = document.querySelector('.is-isle').getBoundingClientRect(); const y = r.top + 20; if (x < r.left || x > r.right) return 'outside'; const e = document.elementFromPoint(x, y); return e?.closest('.is-isle') ? 'island' : (e ? e.className : 'none'); }, grip.x);
  if (hit !== 'island' && hit !== 'outside') problems.push(`the pane seam draws over the open shelf (element at the seam inside the shelf: ${hit})`);
  await page.keyboard.press('Escape');
  await shelfClosed(page);
  await reopen(page, { panes: 1 });
  return problems;
};

CASES.island = async (page, width) => {
  const problems = [];
  const narrow = width <= 600;
  const coarse = await isCoarse(page);
  const m = await page.evaluate(() => {
    const vis = (s) => [...document.querySelectorAll(s)].filter((el) => el.getClientRects().length > 0).length;
    const isle = document.querySelector('.is-isle');
    const r = isle?.getBoundingClientRect();
    return {
      sidebar: vis('aside[data-mini-region="shell.sidebar"]'), topband: vis('.topband'),
      isle: r ? { left: r.left, width: r.width, height: r.height, bottom: window.innerHeight - r.bottom, radius: getComputedStyle(isle).borderTopLeftRadius } : null,
      inner: window.innerWidth,
    };
  });
  if (m.sidebar || m.topband) problems.push(`a default sidebar (${m.sidebar}) or top band (${m.topband}) is drawn`);
  if (!m.isle) return [...problems, 'no island'];
  const want = narrow ? { width: m.inner - 16, bottom: ISLAND.gapNarrow } : { width: Math.min(m.inner - 24, ISLAND.width), bottom: ISLAND.gap };
  if (!near(m.isle.width, want.width)) problems.push(`the island is ${Math.round(m.isle.width)}px wide, not ${want.width}`);
  if (!near(m.isle.left, (m.inner - m.isle.width) / 2)) problems.push(`the island is not centred: its left is ${Math.round(m.isle.left)}px`);
  if (!near(m.isle.bottom, want.bottom)) problems.push(`the island sits ${Math.round(m.isle.bottom)}px from the bottom, not ${want.bottom}`);
  if (narrow ? !near(m.isle.height, ISLAND.heightNarrow, 6) : !near(m.isle.height, ISLAND.height)) problems.push(`the island is ${Math.round(m.isle.height)}px tall at ${width}px`);
  if (!narrow && m.isle.radius !== `${ISLAND.radius}px`) problems.push(`the island's radius is ${m.isle.radius}, not ${ISLAND.radius}px`);
  if (narrow) {
    const rows = await page.evaluate(() => {
      const top = (s) => document.querySelector(s)?.getBoundingClientRect();
      const well = top('.is-isle .is-well'), orb = top('.is-isle .is-orb');
      return well && orb ? { wellBottom: well.bottom, orbTop: orb.top } : null;
    });
    if (!rows) problems.push('no well or pearl in the island');
    else if (rows.wellBottom > rows.orbTop + 1) problems.push('at the narrow width the well is not on its own row above the pearl');
  }

  // No app page under the island, and the check can fail: with --frame-bottom forced to 0 it must find an overlap.
  problems.push(...await islandOverlaps(page));
  await page.evaluate(() => document.documentElement.style.setProperty('--frame-bottom', '0px'));
  await twoFrames(page);
  const forced = await islandOverlaps(page);
  await page.evaluate(() => document.documentElement.style.removeProperty('--frame-bottom'));
  await twoFrames(page);
  if (!forced.length) problems.push('the overlap check found nothing with --frame-bottom forced to 0, so it cannot fail');

  // The well: the Browser's field (one in the chrome, none in a pane), kept there when the Agent takes focus.
  const well = () => page.evaluate(() => {
    const fields = [...document.querySelectorAll('[data-testid="frame-field"]')].filter((el) => el.getClientRects().length > 0);
    return { all: fields.length, inWell: fields.filter((f) => f.closest('.is-well')).length, inPane: fields.filter((f) => f.closest('.pane')).length, title: document.querySelector('.is-well .is-ttl')?.textContent?.trim() ?? '', nav: [...document.querySelectorAll('.is-nav button')].map((n) => n.getAttribute('aria-label')).join(', ') };
  });
  const b = await well();
  if (b.all !== 1 || b.inWell !== 1 || b.inPane !== 0) problems.push(`with the Browser focused: ${b.all} fields, ${b.inWell} in the well, ${b.inPane} in a pane (want 1, 1, 0)`);
  await page.evaluate(() => { window.__lab.store.focusedId.value = 'a1'; });
  await twoFrames(page);
  const a = await well();
  if (a.all !== 1 || a.inWell !== 1 || a.title) problems.push(`with the Agent focused the well holds ${a.inWell} of ${a.all} fields and the title "${a.title}" (want the Browser's field, no title)`);
  if (a.nav !== 'Back, Forward, Reload') problems.push(`with the Agent focused the island's navigation is "${a.nav}" (want Back, Forward, Reload)`);
  // Pressing the hosted field or its navigation focuses the Browser pane they belong to, and the press still does its own job.
  for (const [what, sel] of [['the address', '.is-field [data-testid="band-pill"]'], ['the navigation', '.is-nav button[aria-label="Reload"]']]) {
    await page.evaluate(() => { window.__lab.store.focusedId.value = 'a1'; });
    await twoFrames(page);
    const at = await page.evaluate((s) => { const r = document.querySelector(s)?.getBoundingClientRect(); return r ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null; }, sel);
    if (!at) { problems.push(`no ${what} to press in the island with the Agent focused`); continue; }
    await page.mouse.click(at.x, at.y);
    await twoFrames(page);
    const now = await page.evaluate(() => window.__lab.store.focusedId.value);
    if (now !== 'b1') problems.push(`pressing ${what} in the island with the Agent focused left "${now}" focused, not the Browser pane (b1)`);
  }
  await page.evaluate(() => { window.__lab.store.focusedId.value = 'b1'; });
  await twoFrames(page);
  // The well's fill holds the address and the star; back, forward and reload sit left of it, outside the fill, and the fill runs
  // from just after reload to just before the tools.
  const geo = await page.evaluate(() => {
    const box = (el) => { const r = el?.getBoundingClientRect(); return r ? { l: r.left, r: r.right, t: r.top, b: r.bottom } : null; };
    const fill = document.querySelector('.is-field');
    const nav = [...document.querySelectorAll('.is-nav button')].map((b) => ({ label: b.getAttribute('aria-label'), ...box(b) }));
    return {
      fill: box(fill), bg: fill ? getComputedStyle(fill).backgroundColor : '', h: fill?.getBoundingClientRect().height ?? 0,
      input: box(fill?.querySelector('[data-testid="band-pill"]')), star: box(fill?.querySelector('[data-testid="band-items"] [aria-label*="bookmark" i]')),
      nav, tools: box(document.querySelector('.is-tools')), orb: box(document.querySelector('.is-orb')), chip: !!document.querySelector('.is-isle [data-testid="band-tabs"]'),
    };
  });
  const inside = (o, f) => o && f && o.l >= f.l - 0.5 && o.r <= f.r + 0.5 && o.t >= f.t - 0.5 && o.b <= f.b + 0.5;
  if (!geo.fill || Math.round(geo.h) !== 44 || /rgba\(0, 0, 0, 0\)|transparent/.test(geo.bg)) problems.push(`the well is not one 44px filled pill (${Math.round(geo.h)}px, ${geo.bg})`);
  else {
    if (!inside(geo.input, geo.fill)) problems.push('the address is not inside the well\'s fill');
    if (!geo.star) problems.push(`no star (the bookmark button) in the well at ${width}px`);
    else if (!inside(geo.star, geo.fill)) problems.push('the star is not inside the well\'s fill');
    const labels = geo.nav.map((n) => n.label).join(', ');
    if (labels !== 'Back, Forward, Reload') problems.push(`the navigation beside the well is "${labels}" (want Back, Forward, Reload)`);
    // Wide: one row, the navigation left of the fill. Narrow (the well alone on top): the navigation on the row under it, after the pearl.
    const below = geo.nav.length > 0 && geo.nav.every((n) => n.t >= geo.fill.b - 0.5);
    if (below) {
      if (geo.orb && geo.nav.some((n) => n.l < geo.orb.r - 0.5)) problems.push('at a narrow width the navigation is not after the pearl');
    } else {
      if (geo.nav.some((n) => n.r > geo.fill.l + 0.5)) problems.push('a navigation button is inside or right of the well\'s fill');
      const last = geo.nav.at(-1);
      if (last && geo.fill.l - last.r > 8) problems.push(`the well starts ${Math.round(geo.fill.l - last.r)}px after reload (want within 8px)`);
      if (geo.tools && geo.tools.l - geo.fill.r > 8) problems.push(`the well ends ${Math.round(geo.tools.l - geo.fill.r)}px before the tools (want within 8px)`);
    }
  }
  if (geo.chip) problems.push('the island carries the band\'s tab chip; the shelf lists the tabs');

  // The tag: 28px, centred, 12px below each pane's top with two panes.
  const tags = await page.evaluate(() => [...document.querySelectorAll('.is-tag')].filter((el) => el.getClientRects().length > 0).map((el) => {
    const r = el.getBoundingClientRect(), p = el.closest('.pane')?.getBoundingClientRect();
    return { h: r.height, mid: r.left + r.width / 2, top: r.top, paneMid: p ? p.left + p.width / 2 : null, paneTop: p?.top ?? null };
  }));
  const tabs = await switcherTabs(page);
  if (tabs ? tabs !== 2 || tags.length !== 0 : tags.length !== 2) problems.push(tabs ? `one view of two shows ${tabs} switcher tabs and ${tags.length} pane tags, not 2 and 0` : `${tags.length} pane tags with two panes, not 2`);
  for (const t of coarse ? [] : tags) {
    if (!near(t.h, ISLAND.tag)) problems.push(`a pane tag is ${Math.round(t.h)}px tall, not ${ISLAND.tag}`);
    if (t.paneMid === null || !near(t.mid, t.paneMid)) problems.push('a pane tag is not centred on its pane');
    else if (!near(t.top - t.paneTop, ISLAND.tagTop)) problems.push(`a pane tag is ${Math.round(t.top - t.paneTop)}px below its pane's top, not ${ISLAND.tagTop}`);
  }

  if (coarse) {
    await page.locator('.is-orb').click();
    if (!(await shelfOpened(page))) problems.push('the pearl did not open the shelf under a coarse pointer');
    const small = (await islandHitBoxes(page)).filter((s) => s.w < 44 || s.h < 44);
    if (small.length) problems.push(`island or shelf hit boxes under 44x44: ${JSON.stringify(small)}`);
    await page.keyboard.press('Escape');
    await shelfClosed(page);
  } else {
    problems.push(...await islandShelf(page, width));
    // A chosen pill opens its entry, which may focus another app: the Browser's declared actions need the Browser focused.
    await page.evaluate(() => { window.__lab.store.focusedId.value = 'b1'; });
    await twoFrames(page);
    problems.push(...await assertMoreActions(page, width, '.is-isle'));
  }

  // Pixels: a point inside the island (left of the pearl, clear of the curve) differs from the same point with the island hidden;
  // with glass off its fill is --raised.
  const box = await boxOf(page, '.is-isle');
  // The bar's 6px bottom padding at the centre: inside the 1.5px rim, below every control (the pearl sits at the left end).
  const point = { x: box.left + box.width / 2, y: box.top + box.height - 3 };
  const at = async () => {
    const r = await pixelsAt(page, [point], ['var(--raised)']);
    return { inside: r.got[0], raised: r.want[0] };
  };
  const glass = await at();
  await page.evaluate(() => { document.querySelector('.is-isle').style.visibility = 'hidden'; });
  await twoFrames(page);
  glass.behind = (await at()).inside;
  await page.evaluate(() => { document.querySelector('.is-isle').style.removeProperty('visibility'); });
  await twoFrames(page);
  if (sameRgb(glass.inside, glass.behind, 2)) problems.push(`the island's fill ${glass.inside} at (${Math.round(point.x)}, ${Math.round(point.y)}) equals the page behind it`);
  await page.evaluate(() => document.documentElement.setAttribute('data-fo-glass', 'false'));
  await twoFrames(page);
  const flat = await at();
  await page.evaluate(() => document.documentElement.removeAttribute('data-fo-glass'));
  await twoFrames(page);
  if (!sameRgb(flat.inside, flat.raised)) problems.push(`with glass off the island's fill is ${flat.inside}, not --raised ${flat.raised}`);

  // A single Browser pane draws no tag.
  await reopen(page, { panes: 1 });
  const one = await page.evaluate(() => [...document.querySelectorAll('.is-tag')].filter((el) => el.getClientRects().length > 0).length);
  if (one !== 0) problems.push(`${one} pane tags with a single Browser pane`);

  // Reduced motion: while working, the pearl turns; with data-motion="reduced" neither it nor the rim animates.
  await reopen(page, { panes: 2, working: true });
  const anim = (reduced) => page.evaluate((r) => {
    if (r) document.documentElement.setAttribute('data-motion', 'reduced');
    const isle = document.querySelector('.is-isle[data-working]');
    const orb = isle?.querySelector('.is-orb i');
    if (!isle || !orb) return null;
    return [getComputedStyle(orb, '::before').animationName, getComputedStyle(isle, '::before').animationName, getComputedStyle(isle, '::after').animationName];
  }, reduced);
  const moving = await anim(false);
  if (moving === null) problems.push('no working island with working=1');
  else if (moving[0] === 'none') problems.push('the pearl does not turn while working');
  const still = await anim(true);
  if (still?.some((n) => n !== 'none')) problems.push(`with data-motion="reduced" the pearl and rim still run ${still.join(', ')}`);
  await reopen(page, { panes: undefined, working: false });
  return problems;
};

// ------------------------------------------------------------------ Dial (frames/dial/DialFrame.tsx): no sidebar, no band; a hub in the bottom-left corner

const DIAL = { c: 50, hub: 46, ring: 68, inner: 148, outer: 212, innerNarrow: 128, outerNarrow: 184, card: 248, cardWidth: 300, b: 36, bNarrow: 32, head: 48, well: 34, wellRadius: 17, wellMax: 680 };

/** The dial's geometry in viewport pixels: the hub's centre, each item's centre as radius and angle (0 is to the right, 90 straight up), and the card. */
const dialGeometry = (page) => page.evaluate(() => {
  const hub = document.querySelector('.dl-hub')?.getBoundingClientRect();
  if (!hub) return null;
  const cx = hub.left + hub.width / 2, cy = hub.top + hub.height / 2;
  const arcs = [...document.querySelectorAll('.dl-arc')];
  const spots = (arc) => [...(arc?.querySelectorAll('.dl-it') ?? [])].map((it) => {
    const r = (it.querySelector('.frame-hit') ?? it).getBoundingClientRect();
    const x = r.left + r.width / 2 - cx, y = cy - (r.top + r.height / 2);
    return { radius: Math.hypot(x, y), angle: (Math.atan2(y, x) * 180) / Math.PI, size: r.width };
  });
  const card = document.querySelector('.dl-card')?.getBoundingClientRect();
  return {
    hub: { cx, cy: window.innerHeight - cy, size: hub.width }, inner: spots(arcs[0]), outer: spots(arcs[1]),
    card: card ? { left: card.left - cx, width: card.width, bottom: card.bottom, top: card.top } : null,
    ring: document.querySelector('.dl-ring')?.getBoundingClientRect().width ?? 0, inner_w: window.innerWidth,
  };
});
const dialState = (page) => page.evaluate(() => {
  const dl = document.querySelector('.dl'), hub = document.querySelector('.dl-hub');
  return { open: dl?.hasAttribute('data-open') ?? false, expanded: hub?.getAttribute('aria-expanded'), fanInert: !!document.querySelector('.dl-fan')?.closest('[inert]'), onHub: document.activeElement === hub, active: document.activeElement?.closest('.dl-arc, .dl-card') ? document.activeElement.getAttribute('aria-label') ?? document.activeElement.className : null };
});
/**
 * Wait out the opening stagger (the last item is delayed 11 × 28ms and moves for .26s): two frames for the transitions to start,
 * then until the dial has none running. The ring's endless turn is an animation, not a transition, so it does not hold this up.
 */
const dialSettle = (page) => page.evaluate(() => new Promise((done) => {
  const dl = document.querySelector('.dl');
  const stop = performance.now() + 2000;
  const idle = () => !dl?.getAnimations({ subtree: true }).some((a) => a instanceof CSSTransition && a.playState === 'running');
  const poll = () => (idle() || performance.now() > stop ? done() : requestAnimationFrame(poll));
  requestAnimationFrame(() => requestAnimationFrame(poll));
}));

/** Where focus is on the open dial: the Apps arc, the Actions arc, the card, the hub, or somewhere else. */
const dialFocusIn = (page) => page.evaluate(() => {
  const el = document.activeElement;
  if (el === document.querySelector('.dl-hub')) return 'hub';
  if (el?.closest('.dl-card')) return 'card';
  const arc = el?.closest('.dl-arc');
  return arc ? (arc.getAttribute('aria-label') ?? 'an arc') : 'elsewhere';
});

/** Open the dial by its hub; `settle` waits out the stagger, needed only where positions are measured (Playwright's clicks wait for a moving item). */
async function dialOpen(page, problems, why, settle = false) {
  if ((await dialState(page)).open) { problems.push(`the dial was still open before the ${why} check`); return false; }
  await page.locator('.dl-hub').click();
  await (settle ? dialSettle(page) : twoFrames(page));
  if (!(await dialState(page)).open) { problems.push(`pressing the hub did not open the dial (${why})`); return false; }
  return true;
}

/** What a control of the dial draws: its disc's ring and fill (the ::after), its scale and its outline. */
const dialLook = (page, sel) => page.evaluate((s) => {
  const el = document.querySelector(s);
  if (!el) return null;
  const a = getComputedStyle(el, '::after'), b = getComputedStyle(el);
  return { ring: a.boxShadow, fill: a.backgroundColor, scale: b.scale, outline: `${b.outlineStyle} ${b.outlineWidth}`, radius: b.borderTopLeftRadius };
}, sel);
const dialLookKey = (l) => `${l.ring}|${l.fill}|${l.scale}`;

/** Rest, hover, press and keyboard focus of the dial's controls, and the round shape of the card's small buttons. */
async function dialControlStates(page, width) {
  const problems = [];
  if ((await dialState(page)).open) { await page.keyboard.press('Escape'); await twoFrames(page); }
  await page.locator('.dl-hub').click();
  await dialSettle(page);
  const away = async () => { await page.mouse.move(width * 0.6, 2); await twoFrames(page); };
  const ink = await page.evaluate(() => { const p = document.createElement('i'); p.style.color = 'var(--ink)'; document.body.append(p); const c = getComputedStyle(p).color; p.remove(); return c; });
  const targets = [
    ['the hub', '.dl-hub', false],
    ['an app that is not current', '.dl-arc[aria-label="Apps"] button:not([aria-current])', false],
    ['an action', '.dl-arc[aria-label="Actions"] button', false],
    ['the current app', '.dl-arc[aria-label="Apps"] button[aria-current="true"]', true],
  ];
  for (const [what, sel, withFocus] of targets) {
    const loc = page.locator(sel).first();
    if (!(await loc.count())) { if (what !== 'an app that is not current') problems.push(`no ${what} to check the states of`); continue; }
    await away();
    await page.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
    const rest = await dialLook(page, sel);
    await loc.hover(); await twoFrames(page);
    const hover = await dialLook(page, sel);
    if (dialLookKey(hover) === dialLookKey(rest)) problems.push(`${what} looks the same hovered as at rest`);
    await page.mouse.down(); await twoFrames(page);
    const press = await dialLook(page, sel);
    if (dialLookKey(press) === dialLookKey(hover)) problems.push(`${what} looks the same pressed as hovered`);
    await page.mouse.move(width * 0.6, 2); await page.mouse.up(); await twoFrames(page);
    if (!withFocus) continue;
    await page.keyboard.down('Shift'); await page.keyboard.up('Shift');
    await loc.evaluate((el) => el.focus());
    await twoFrames(page);
    const focus = await dialLook(page, sel);
    if (dialLookKey(focus) === dialLookKey(rest) || !focus.ring.includes(ink)) problems.push(`${what} shows no ink focus ring when focused from the keyboard (${focus.ring})`);
    await page.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
  }
  // The card's small buttons are round, so their focus outline follows the hover disc instead of boxing it.
  for (const sel of ['.dl-add', '.dl-x']) {
    const l = await dialLook(page, sel);
    if (l && (parseFloat(l.radius) < 12 || l.radius.includes('%') && parseFloat(l.radius) < 50)) problems.push(`${sel}'s box has a ${l.radius} radius, so its focus outline is square round a round button`);
  }
  await page.keyboard.press('Escape');
  await twoFrames(page);
  // A disabled tool in a pane head (Back and Reload on a new tab) takes no hover fill.
  const dead = page.locator('.dl-head button:disabled').first();
  if (await dead.count()) {
    await dead.hover({ force: true }); await twoFrames(page);
    const bg = await dead.evaluate((el) => getComputedStyle(el).backgroundColor);
    if (!/rgba\(0, 0, 0, 0\)|transparent/.test(bg)) problems.push(`a disabled tool in a pane head fills ${bg} under the pointer`);
    await away();
  }
  return problems;
}

/**
 * Dial: each control of the dial answers the pointer and the keyboard in a way the eye can tell apart (a ring, a fill, a press);
 * the current app, whose accent ring used to hide both its hover and its focus, answers them too; a dead tool lights up for neither.
 * A case of its own (run in light only, like the other extras: the states are tokens, not colours) to keep each browser's unit short.
 */
CASES['dial control states'] = async (page, width) => {
  const problems = await dialControlStates(page, width);
  await reopen(page, {}); // the shared checks after it measure a page nothing has touched
  return problems;
};

/**
 * Dial, reduced motion: while an app works the ring turns and its tick and the card's dot pulse; asked for reduced motion (the OS
 * setting, or Settings > Motion > Reduced) none of them may run, with the dial shut or open. The lab's `working` parameter
 * makes an app work. The first step proves the animations do run without it, so a pass is not an empty measurement.
 */
CASES['dial reduced motion'] = async (page) => {
  const problems = [];
  const running = () => page.evaluate(() => document.getAnimations().filter((a) => a.playState === 'running' && a.effect?.target?.closest?.('.dl')).map((a) => a.animationName || a.transitionProperty || '?'));
  await reopen(page, { working: true });
  const live = await running();
  if (!live.some((n) => n === 'dl-turn')) problems.push(`the ring does not turn while an app works at full motion (running: ${live.join(', ') || 'nothing'}), so reduced motion cannot be measured`);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await twoFrames(page);
  const shut = await running();
  if (shut.length) problems.push(`with the OS asking for reduced motion and the dial shut, ${shut.join(', ')} still run`);
  await page.locator('.dl-hub').click();
  await dialSettle(page);
  const open = (await running()).filter((n) => n.startsWith('dl-'));
  if (open.length) problems.push(`with the OS asking for reduced motion and the dial open, ${open.join(', ')} still run`);
  await page.keyboard.press('Escape');
  await page.emulateMedia({ reducedMotion: null });
  await page.evaluate(() => { document.documentElement.dataset.motion = 'reduced'; });
  await twoFrames(page);
  const setting = await running();
  if (setting.length) problems.push(`with Settings > Motion on Reduced, ${setting.join(', ')} still run`);
  await reopen(page, {});
  return problems;
};

/**
 * Dial, tinted card: Settings > Appearance > Sidebar color washes the card (orange, green, blue). The labels drawn in --faint (the
 * section names, the + and x marks, the times) must keep 4.5:1 on the washed card in dark, where the wash lifts the ground most.
 */
CASES['dial tinted card'] = async (page) => {
  const problems = [];
  await reopen(page, { dark: true });
  await page.locator('.dl-hub').click();
  await dialSettle(page);
  for (const tint of ['orange', 'green', 'blue']) {
    await page.evaluate((t) => document.querySelector('.shell').setAttribute('data-tint', t), tint);
    await twoFrames(page);
    // The card's marks fade to their new colour (--dl-fade); a reading taken mid-fade is neither the old ink nor the new one.
    await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => {}))));
    const r = await page.evaluate(() => {
      // Any CSS colour (rgb, color(srgb ...), oklab from a color-mix) read back as 0-255 channels and alpha, by painting one pixel.
      const cx = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true });
      const rgba = (s) => {
        cx.clearRect(0, 0, 1, 1); cx.fillStyle = '#000'; cx.fillStyle = s; cx.fillRect(0, 0, 1, 1);
        const [r, g, b, a] = cx.getImageData(0, 0, 1, 1).data;
        return { c: [r, g, b], a: a / 255 };
      };
      const over = (top, under) => top.c.map((v, i) => v * top.a + under[i] * (1 - top.a));
      const lum = (c) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]); };
      const card = document.querySelector('.dl-card');
      const cs = getComputedStyle(card);
      const base = rgba(cs.backgroundColor).c;
      const wash = rgba(cs.backgroundImage.match(/(?:rgba?|oklab|oklch|color)\([^)]*\)/)?.[0] ?? 'rgba(0,0,0,0)');
      const ground = over(wash, base);
      const out = [];
      for (const el of card.querySelectorAll('.dl-sec > header, .dl-sec h2, .dl-sec h3, .dl-add, .dl-x, .dl-sec time, .dl-sec i')) {
        const r = el.getBoundingClientRect();
        if (!r.width) continue;
        const fg = rgba(getComputedStyle(el).color);
        const c = over(fg, ground);
        const [hi, lo] = [lum(c), lum(ground)].sort((a, b) => b - a);
        out.push({ el: `${el.tagName.toLowerCase()}.${String(el.className).slice(0, 12)}`, ratio: (hi + 0.05) / (lo + 0.05) });
      }
      return out;
    });
    if (!r.length) { problems.push('no faint label found on the card to measure'); break; }
    for (const x of r) if (x.ratio < 4.5) problems.push(`${x.el} is ${x.ratio.toFixed(2)}:1 on the ${tint}-tinted card in dark, under 4.5`);
  }
  await reopen(page, {});
  return problems;
};

CASES.dial = async (page, width) => {
  const problems = [];
  const narrow = width <= 560;
  const coarse = await isCoarse(page);
  const chrome = await page.evaluate(() => {
    const vis = (s) => [...document.querySelectorAll(s)].filter((el) => el.getClientRects().length > 0).length;
    return { sidebar: vis('aside[data-mini-region="shell.sidebar"]'), topband: vis('.topband'), dial: vis('.dl') };
  });
  if (chrome.sidebar || chrome.topband) problems.push(`a default sidebar (${chrome.sidebar}) or top band (${chrome.topband}) is drawn`);
  if (chrome.dial !== 1) return [...problems, `${chrome.dial} dials drawn, not 1`];

  // At rest: the hub in the corner, the ring round it with one tick per tab and chat, the current ones in the accent; the fan and card closed.
  const g = await dialGeometry(page);
  if (!g) return [...problems, 'no hub'];
  if (!near(g.hub.cx, DIAL.c) || !near(g.hub.cy, DIAL.c)) problems.push(`the hub's centre is ${Math.round(g.hub.cx)}px from the left and ${Math.round(g.hub.cy)}px from the bottom, not ${DIAL.c}`);
  if (!coarse && !near(g.hub.size, DIAL.hub)) problems.push(`the hub is ${Math.round(g.hub.size)}px, not ${DIAL.hub}`);
  if (!near(g.ring, DIAL.ring)) problems.push(`the ring is ${Math.round(g.ring)}px, not ${DIAL.ring}`);
  const ticks = await page.evaluate(() => {
    const accent = (() => { const p = document.createElement('i'); p.style.color = 'var(--sys-accent)'; document.body.append(p); const c = getComputedStyle(p).color; p.remove(); return c; })();
    const all = [...document.querySelectorAll('.dl-ring .dl-tk')];
    const on = all.filter((t) => t.hasAttribute('data-on'));
    const rows = [...document.querySelectorAll('.dl-card .dl-row')].length;
    return { n: all.length, on: on.length, onAccent: on.every((t) => getComputedStyle(t).stroke === accent), offAccent: all.filter((t) => !t.hasAttribute('data-on')).some((t) => getComputedStyle(t).stroke === accent), rows };
  });
  if (!ticks.n) problems.push('the ring has no ticks');
  if (ticks.n > 36) problems.push(`the ring has ${ticks.n} ticks, more than the 36 it can hold`);
  if (!ticks.on) problems.push('no tick is marked current');
  if (!ticks.onAccent) problems.push('a current tick is not drawn in the accent');
  if (ticks.offAccent) problems.push('a tick that is not current is drawn in the accent');
  const rest = await dialState(page);
  if (rest.open || rest.expanded !== 'false' || !rest.fanInert) problems.push(`at rest the dial is open=${rest.open}, aria-expanded=${rest.expanded}, fan inert=${rest.fanInert} (want false, "false", true)`);

  // Open: the apps on the inner arc from 3° to 87°, the actions on the outer arc, the card beside them (above them when narrow).
  if (await dialOpen(page, problems, 'geometry', true)) {
    const st = await dialState(page);
    if (st.expanded !== 'true' || st.fanInert) problems.push(`the open dial says aria-expanded=${st.expanded}, fan inert=${st.fanInert}`);
    // Dial: nothing of the open dial may reach past the window edge into .shell's scrollable overflow. A guide circle clipped to a
    // quarter did (162px below the hub), and the hub's focus then scrolled the whole shell, pushing the pane heads out of the window.
    const reach = await page.evaluate(() => { const s = document.querySelector('.shell'); return s ? { y: s.scrollHeight - s.clientHeight, x: s.scrollWidth - s.clientWidth, top: s.scrollTop } : null; });
    if (reach && (reach.y > 0 || reach.x > 0)) problems.push(`the open dial adds ${reach.y}px below and ${reach.x}px beside the window to the shell's scrollable area (it is scrolled ${reach.top}px)`);
    const o = await dialGeometry(page);
    const rIn = narrow ? DIAL.innerNarrow : DIAL.inner, rOut = narrow ? DIAL.outerNarrow : DIAL.outer;
    if (!o.inner.length) problems.push('the inner arc holds no apps');
    for (const s of o.inner) if (!near(s.radius, rIn, 1.5)) { problems.push(`an app on the inner arc sits ${s.radius.toFixed(1)}px from the hub, not ${rIn}`); break; }
    for (const s of o.outer) if (!near(s.radius, rOut, 1.5)) { problems.push(`an action on the outer arc sits ${s.radius.toFixed(1)}px from the hub, not ${rOut}`); break; }
    if (o.inner.length > 1) {
      const first = o.inner[0].angle, last = o.inner[o.inner.length - 1].angle;
      if (!near(Math.min(first, last), 3) || !near(Math.max(first, last), 87)) problems.push(`the inner arc runs ${first.toFixed(1)}° to ${last.toFixed(1)}°, not 3° to 87°`);
    }
    if (o.outer.length < 4) problems.push(`the outer arc holds ${o.outer.length} actions (want New tab, New chat, Search and the profile)`);
    const size = narrow ? DIAL.bNarrow : DIAL.b;
    if (!coarse && [...o.inner, ...o.outer].some((s) => !near(s.size, size))) problems.push(`an arc button is not ${size}px at ${width}px`);
    if (!o.card) problems.push('no card');
    else if (narrow) {
      if (!near(o.card.width, o.inner_w - 24, 2)) problems.push(`the narrow card is ${Math.round(o.card.width)}px wide, not ${o.inner_w - 24}`);
      const outerTop = await page.evaluate(() => Math.min(...[...document.querySelectorAll('.dl-arc .dl-it')].map((it) => it.getBoundingClientRect().top)));
      if (o.card.bottom > outerTop + 1) problems.push(`the narrow card's bottom (${Math.round(o.card.bottom)}) is below the top of the arcs (${Math.round(outerTop)})`);
    } else {
      if (!near(o.card.left, DIAL.card, 2)) problems.push(`the card's left edge is ${Math.round(o.card.left)}px from the hub's centre, not ${DIAL.card}`);
      if (!near(o.card.width, DIAL.cardWidth)) problems.push(`the card is ${Math.round(o.card.width)}px wide, not ${DIAL.cardWidth}`);
    }
    if (o.card && o.card.top < 0) problems.push('the card runs above the window');
    const current = await page.evaluate(() => document.querySelectorAll('.dl-arc .dl-b[aria-current="true"]').length);
    if (current !== 1) problems.push(`${current} apps on the arc are marked current, not 1`);
    // Arrow keys move along an arc, Home and End go to its ends.
    const labels = await page.evaluate(() => [...document.querySelectorAll('.dl-arc')[0].querySelectorAll('.dl-b')].map((b) => b.getAttribute('aria-label')));
    if (labels.length > 1) {
      await page.evaluate(() => document.querySelector('.dl-arc .dl-b')?.focus());
      await page.keyboard.press('ArrowRight');
      if ((await dialState(page)).active !== labels[1]) problems.push('ArrowRight on the first app did not move to the second');
      await page.keyboard.press('End');
      if ((await dialState(page)).active !== labels[labels.length - 1]) problems.push('End did not move to the last app on the arc');
      await page.keyboard.press('Home');
      if ((await dialState(page)).active !== labels[0]) problems.push('Home did not move to the first app on the arc');
    }
    // Tab goes hub, apps, actions, card and stays inside the dial; Shift+Tab goes back one arc. The DOM order is the same when mirrored.
    for (const corner of [null, 'bottom-right']) {
      const how = corner ? ' with the dial in the bottom-right corner' : '';
      if (corner) await page.evaluate((c) => document.documentElement.setAttribute('data-fo-corner', c), corner);
      await page.evaluate(() => document.querySelector('.dl-hub')?.focus());
      const seen = [await dialFocusIn(page)];
      for (let n = 0; n < 3; n++) { await page.keyboard.press('Tab'); seen.push(await dialFocusIn(page)); }
      if (seen.join(' > ') !== 'hub > Apps > Actions > card') problems.push(`Tab from the hub went ${seen.join(' > ')}, not hub > Apps > Actions > card${how}`);
      if (!(await dialState(page)).open) problems.push(`Tab through the dial closed it${how}`);
      await page.keyboard.press('Shift+Tab');
      const back = await dialFocusIn(page);
      if (back !== 'Actions') problems.push(`Shift+Tab from the card went to ${back}, not Actions${how}`);
      if ((await dialState(page)).expanded !== 'true') problems.push(`the hub no longer says aria-expanded="true" after Tab${how}`);
    }
    await page.evaluate(() => document.documentElement.removeAttribute('data-fo-corner'));
    await page.keyboard.press('Escape');
    await twoFrames(page);
    const esc = await dialState(page);
    if (esc.open) problems.push('Escape did not close the dial');
    else if (!esc.onHub) problems.push('focus is not on the hub after Escape closed the dial');
  }

  // A menu opened from the dial closes alone on Escape.
  if (await dialOpen(page, problems, 'a menu')) {
    await page.locator('.dl-me').click();
    const menu = page.locator('[role="menu"]');
    try {
      await menu.waitFor({ state: 'visible', timeout: 3000 });
      await twoFrames(page);
      await page.keyboard.press('Escape');
      await menu.waitFor({ state: 'detached', timeout: 3000 }).catch(() => problems.push('Escape did not close the profile menu'));
      await twoFrames(page);
      if (!(await dialState(page)).open) problems.push('Escape in the profile menu closed the dial too');
    } catch { problems.push(`the profile on the dial opened no menu at ${width}px`); }
    await page.keyboard.press('Escape');
    await twoFrames(page);
    if ((await dialState(page)).open) problems.push('a second Escape after the menu closed did not close the dial');
  }

  // A press on the stage closes it.
  if (await dialOpen(page, problems, 'outside')) {
    // Beyond the outer arc at the hub's height, clear of the card (which spans the width above the arcs when narrow).
    await page.mouse.click(width - 20, HEIGHT - 50);
    await twoFrames(page);
    if ((await dialState(page)).open) problems.push('a press on the stage did not close the dial');
  }

  // More actions lists the lab Browser's actions.
  problems.push(...await assertMoreActions(page, width, '.dl-head[data-app="browser"]'));

  // The pane head: a slim line with the field in a well; the side buttons and focus bar only when split.
  const head = () => page.evaluate(() => {
    const heads = [...document.querySelectorAll('.dl-head')].filter((h) => h.getClientRects().length > 0);
    const b = heads.find((h) => h.dataset.app === 'browser');
    const well = b?.querySelector('.dl-well[data-testid="frame-field"]') ?? b?.querySelector('[data-testid="frame-field"]');
    const wr = well?.getBoundingClientRect();
    const bar = (h) => { const s = getComputedStyle(h, '::before'); return s.content !== 'none' && s.display !== 'none' && parseFloat(s.height) >= 2 ? parseFloat(s.height) : 0; };
    return {
      n: heads.length, height: b?.getBoundingClientRect().height ?? 0, well: wr ? { height: wr.height, width: wr.width, radius: getComputedStyle(well).borderTopLeftRadius } : null,
      sides: heads.filter((h) => h.querySelector('.dl-side')).length, currentSides: document.querySelectorAll('.dl-side[aria-current="true"]').length,
      bars: heads.map(bar).filter((x) => x > 0).length,
    };
  });
  const h2 = await head();
  if (!coarse && !narrow && !near(h2.height, DIAL.head, 2)) problems.push(`the Browser's pane head is ${Math.round(h2.height)}px tall, not about ${DIAL.head}`);
  if (!h2.well) problems.push('no field in the Browser pane head');
  else {
    if (!coarse && !near(h2.well.height, DIAL.well)) problems.push(`the well is ${Math.round(h2.well.height)}px tall, not ${DIAL.well}`);
    if (h2.well.radius !== `${DIAL.wellRadius}px`) problems.push(`the well's radius is ${h2.well.radius}, not ${DIAL.wellRadius}px`);
    if (h2.well.width > DIAL.wellMax + 1) problems.push(`the well is ${Math.round(h2.well.width)}px wide, more than ${DIAL.wellMax}`);
  }
  if (h2.n > 1) {
    if (h2.sides !== h2.n) problems.push(`with ${h2.n} panes only ${h2.sides} heads have a side button`);
    if (h2.currentSides !== 1) problems.push(`${h2.currentSides} side buttons are aria-current, not 1`);
    if (h2.bars !== 1) problems.push(`${h2.bars} pane heads draw the focus bar, not 1`);
  }
  // Every head is one height, however many panes and however narrow; its well and its tools lie inside it (well clear of the
  // tools, both caps inside the head's own padding); the head's own top is the window's (no band above the stage).
  const fit = await page.evaluate(() => {
    const heads = [...document.querySelectorAll('.dl-head')].filter((h) => h.getClientRects().length > 0);
    return heads.map((h) => {
      const hb = h.getBoundingClientRect();
      const well = h.querySelector('.dl-well')?.getBoundingClientRect();
      const tools = h.querySelector('.dl-tools')?.getBoundingClientRect();
      const out = [...h.querySelectorAll('.dl-side, .dl-nav button, .dl-well, .dl-tools > *')].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && (r.left < hb.left - 0.5 || r.right > hb.right + 0.5); }).length;
      return { h: hb.height, top: hb.top, out, wellPastTools: !!(well && tools && well.right > tools.left + 0.5), wellPastEdge: !!(well && well.right > hb.right - 4) };
    });
  });
  if (new Set(fit.map((f) => Math.round(f.h))).size > 1) problems.push(`pane heads differ in height: ${fit.map((f) => Math.round(f.h)).join(', ')}px`);
  for (const f of fit) {
    if (f.out) problems.push(`${f.out} head control(s) lie outside their pane head`);
    if (f.wellPastTools) problems.push("a head's well runs under its tools");
    if (f.wellPastEdge) problems.push("a head's well reaches the head's edge, its cap is not inside the padding");
  }
  await reopen(page, { panes: 1 });
  const h1 = await head();
  if (h1.sides || h1.currentSides || h1.bars) problems.push(`a single pane draws ${h1.sides} side buttons and ${h1.bars} focus bars`);

  // Reduced motion: while working, the ring turns; with data-motion="reduced" it does not and the items have no stagger.
  await reopen(page, { panes: undefined, working: true });
  const anim = (reduced) => page.evaluate((r) => {
    if (r) document.documentElement.setAttribute('data-motion', 'reduced');
    const dl = document.querySelector('.dl[data-working][data-open]');
    const ring = dl?.querySelector('.dl-ring');
    const it = [...(dl?.querySelectorAll('.dl-it') ?? [])].at(-1); // the first waits 0ms; the last waits longest
    if (!ring || !it) return null;
    return { ring: getComputedStyle(ring).animationName, delay: getComputedStyle(it).transitionDelay };
  }, reduced);
  await page.locator('.dl-hub').click();
  await dialSettle(page);
  const moving = await anim(false);
  if (moving === null) problems.push('no open working dial with working=1');
  else {
    if (moving.ring === 'none') problems.push('the ring does not turn while working');
    if (moving.delay.split(',').every((d) => parseFloat(d) === 0)) problems.push('the items have no stagger without reduced motion, so the reduced-motion check cannot fail');
  }
  const still = await anim(true);
  if (still && still.ring !== 'none') problems.push(`with data-motion="reduced" the ring still runs ${still.ring}`);
  if (still?.delay.split(',').some((d) => parseFloat(d) !== 0)) problems.push(`with data-motion="reduced" the items still wait ${still.delay}`);
  // Choosing an app closes the dial and makes it current (last, on the working page: it changes the panes, and the lab reopens after).
  await page.evaluate(() => document.documentElement.removeAttribute('data-motion'));
  await page.keyboard.press('Escape');
  await twoFrames(page);
  if (await dialOpen(page, problems, 'an app')) {
    const k = await page.evaluate(() => [...document.querySelectorAll('.dl-arc')[0].querySelectorAll('.dl-b')].findIndex((b) => b.getAttribute('aria-current') !== 'true'));
    if (k < 0) problems.push('no app on the arc other than the current one to choose');
    else {
      await page.locator('.dl-arc').first().locator('.dl-b').nth(k).click();
      await twoFrames(page);
      if ((await dialState(page)).open) problems.push('choosing an app did not close the dial');
      else if (await dialOpen(page, problems, 'the chosen app')) {
        const now = await page.evaluate((i) => document.querySelectorAll('.dl-arc')[0].querySelectorAll('.dl-b')[i]?.getAttribute('aria-current'), k);
        if (now !== 'true') problems.push('the chosen app is not current after choosing it');
        await page.keyboard.press('Escape');
        await twoFrames(page);
      }
    }
  }

  await reopen(page, { panes: undefined, working: false });
  return problems;
};

// ------------------------------------------------------------------ sheet (the Matte pack)

const SHEET = { strip: 60, inset: 8, radius: 26, bar: 64, barWidth: 780, barBottom: 18, pull: 268, peek: 140, listWidth: 268 };

/** The bar's geometry against the sheet's, in viewport pixels. */
const sheetBar = (page) => page.evaluate(() => {
  const r = (s) => document.querySelector(s)?.getBoundingClientRect();
  const sheet = r('.mt-sheet'), bar = r('.mt-bar'), body = r('.mt-body'), tray = r('.mt-tray');
  if (!sheet || !bar || !body || !tray) return null;
  return {
    width: bar.width, height: bar.height, centre: bar.left + bar.width / 2 - (sheet.left + sheet.width / 2), left: bar.left, sheetWidth: sheet.width, sheetLeft: sheet.left,
    top: bar.top, bottom: window.innerHeight - bar.bottom, trayGap: body.left - tray.left, inner: window.innerWidth,
  };
});
const sheetLeft = (page) => page.evaluate(() => document.querySelector('.mt-sheet')?.getBoundingClientRect().left ?? -1);
const stageLeft = (page) => page.evaluate(() => document.querySelector('.shell .main')?.getBoundingClientRect().left ?? -1);
/** The bar geometry check, kept apart so a negative control can run it on a bar planted off its place. */
function barProblems(b, narrow) {
  const problems = [];
  const want = narrow ? b.sheetWidth - 76 : Math.min(SHEET.barWidth, b.sheetWidth - 132);
  if (!near(b.width, want)) problems.push(`the bar is ${Math.round(b.width)}px wide, not ${Math.round(want)}`);
  if (!near(b.height, SHEET.bar)) problems.push(`the bar is ${Math.round(b.height)}px tall, not ${SHEET.bar}`);
  if (!narrow && !near(b.centre, 0)) problems.push(`the bar is ${Math.round(b.centre)}px off the sheet's centre`);
  if (!near(b.bottom, SHEET.inset + SHEET.barBottom)) problems.push(`the bar's bottom is ${Math.round(b.bottom)}px from the window's bottom, not ${SHEET.inset + SHEET.barBottom}`);
  if (!near(b.trayGap, 38)) problems.push(`the tray's left is ${Math.round(b.trayGap)}px left of the body, not 38`);
  return problems;
}
/** The bar and its tray sit fully inside the sheet, and nothing in the bar runs past the bar's right edge (a clipped address pill, a key under the strip). */
const sheetFit = (page) => page.evaluate(() => {
  const r = (s) => document.querySelector(s)?.getBoundingClientRect();
  const sheet = r('.mt-sheet'), bar = r('.mt-bar'), tray = r('.mt-tray');
  if (!sheet || !bar || !tray) return ['no sheet, bar or tray to fit'];
  const problems = [];
  const inside = (name, b) => {
    if (b.left < sheet.left - 0.5 || b.right > sheet.right + 0.5) problems.push(`the ${name} runs ${Math.round(b.left)}-${Math.round(b.right)}, outside the sheet's ${Math.round(sheet.left)}-${Math.round(sheet.right)}`);
  };
  inside('bar', bar);
  inside('tray', tray);
  for (const el of document.querySelectorAll('.mt-bar .mt-body *')) {
    const b = el.getBoundingClientRect();
    if (b.width === 0 || b.height === 0) continue;
    if (b.right > bar.right + 0.5) problems.push(`${el.className || el.tagName} in the bar ends at ${Math.round(b.right)}, past the bar's ${Math.round(bar.right)}`);
  }
  return problems.slice(0, 4);
});

CASES.sheet = async (page, width) => {
  const problems = [];
  // The open screenshot left the pointer on the strip, which peeks the list: park it away before measuring.
  await page.mouse.move(Math.round(width / 2), 400);
  // The open screenshot also pressed the pin key: release it so the case starts from the plain sheet.
  const wasPinned = await page.evaluate(() => document.querySelector('.mt-pin')?.getAttribute('aria-pressed') === 'true');
  if (wasPinned) await page.locator('.mt-pin').click();
  await page.mouse.move(Math.round(width / 2), 400);
  if (wasPinned) await page.waitForTimeout(650);
  else await twoFrames(page);
  const narrow = width <= 760;
  const coarse = await isCoarse(page);
  const light = await page.evaluate(() => !document.documentElement.classList.contains('dark'));
  const m = await page.evaluate(() => {
    const under = document.querySelector('.mt-under');
    return {
      under: under ? { width: under.querySelector('.mt-strip').getBoundingClientRect().width, fill: getComputedStyle(under).backgroundColor } : null,
      sidebar: [...document.querySelectorAll('aside[data-mini-region="shell.sidebar"]')].filter((el) => !el.classList.contains('mt-under') && el.getClientRects().length > 0).length,
    };
  });
  if (!m.under) return ['no under-layer'];
  if (m.sidebar) problems.push(`a default sidebar (${m.sidebar}) is drawn`);
  if (!near(m.under.width, SHEET.strip)) problems.push(`the strip is ${Math.round(m.under.width)}px wide, not ${SHEET.strip}`);
  const desk = await page.evaluate(() => { const el = document.createElement('div'); el.style.cssText = 'background-color:var(--desk)'; document.querySelector('.shell').append(el); const c = getComputedStyle(el).backgroundColor; el.remove(); return c; });
  if (m.under.fill !== desk) problems.push(`the under-layer is ${m.under.fill}, not --desk (${desk})`);
  problems.push(...(await assertSheet(page, { left: SHEET.strip, inset: SHEET.inset, radius: SHEET.radius, wall: 'var(--desk)', paper: 'var(--ground)' })));

  const bar = await sheetBar(page);
  if (!bar) return [...problems, 'no bar'];
  problems.push(...barProblems(bar, narrow));
  problems.push(...(await sheetFit(page)));
  // Matte: the tray (the drag handle peeking out of the bar's left end) is a button whose box never overlaps a control in the bar.
  const trayOver = await page.evaluate(() => {
    const t = document.querySelector('.mt-tray')?.getBoundingClientRect();
    if (!t?.width) return [];
    return [...document.querySelectorAll('.mt-body button, .mt-body input, .mt-body a')].filter((el) => el.getClientRects().length > 0).filter((el) => {
      const b = el.getBoundingClientRect();
      return b.left < t.right - 0.5 && b.right > t.left + 0.5 && b.top < t.bottom - 0.5 && b.bottom > t.top + 0.5;
    }).map((el) => el.getAttribute('aria-label') || el.title || el.className);
  });
  if (trayOver.length) problems.push(`the tray's box overlaps ${trayOver.join(', ')}`);
  // Matte: the list cannot be pinned in a narrow window. The pin key stays in the strip but is disabled, unpressed and says why; wide, it is live.
  const pin = await page.evaluate(() => { const e = document.querySelector('.mt-pin'); return e ? { disabled: e.disabled, pressed: e.getAttribute('aria-pressed'), title: e.title } : null; });
  if (!pin) problems.push('no pin key');
  else if (narrow && (!pin.disabled || pin.pressed === 'true' || !/too narrow/.test(pin.title))) problems.push(`the pin key is not disabled and unpressed with a reason when narrow (${JSON.stringify(pin)})`);
  else if (!narrow && pin.disabled) problems.push('the pin key is disabled in a wide window');
  // Every key and row in the app list shows its whole focus ring (no ancestor clips it), and the restored-session strip follows the sheet's corners.
  // The lab holds few apps, so twelve more keys are cloned in to make the list scroll, as it does with the real catalogue; the first and last must show their whole ring.
  await page.evaluate(() => {
    const list = document.querySelector('.mt-apps');
    const proto = list?.querySelector('.mt-key');
    if (!list || !proto) return;
    for (let i = 0; i < 12; i++) { const c = proto.cloneNode(true); c.setAttribute('data-lab-clone', ''); proto.parentElement.append(c); }
  });
  problems.push(...(await focusRingCut(page, '.mt-apps .mt-key, .mt-apps .mt-row, .mt-apps button')).map((m) => `focus ${m}`));
  await page.evaluate(() => document.querySelectorAll('[data-lab-clone]').forEach((c) => { c.remove(); }));
  // Matte: the open list's rows, close keys and add keys keep their whole focus ring inside the list's scroll box (the close key's outer ring was cut 7px at 390).
  await page.evaluate(() => document.querySelector('.mt-under')?.setAttribute('data-open', ''));
  problems.push(...(await focusRingCut(page, '.mt-list .mt-x, .mt-list .mt-row, .mt-list .mt-add')).map((m) => `list focus ${m}`));
  // Matte: in a short window the account button keeps its 34px circle (it was squeezed to 13px high at 400px tall); only the app list gives way.
  const tallBefore = page.viewportSize();
  await page.setViewportSize({ width: tallBefore.width, height: 400 });
  await twoFrames(page);
  const me = await page.evaluate(() => { const r = document.querySelector('.mt-me')?.getBoundingClientRect(); return r ? { w: Math.round(r.width), h: Math.round(r.height) } : null; });
  await page.setViewportSize(tallBefore);
  await twoFrames(page);
  if (me && me.h < 34) problems.push(`the account button is ${me.w}x${me.h}px in a 400px tall window, not a 34px circle`);
  // A switch that is on is lit, and its thumb stays white on it. The probe is the kit's own markup: the kit paints "on" with the
  // success green through a class rule (tokens.css), never inline, and the sheet's plain class rule has to outrank that one.
  const sw = await page.evaluate(() => {
    const b = document.createElement('button');
    b.className = 'mini-switch'; b.setAttribute('role', 'switch'); b.setAttribute('aria-checked', 'true'); b.setAttribute('style', 'position:absolute;left:0;top:0;width:30px;height:18px');
    document.body.append(b);
    const lit = getComputedStyle(document.querySelector('.mt-key[aria-current="true"]') || document.body).getPropertyValue('--x-lit').trim();
    const probe = document.createElement('i'); probe.style.background = lit; document.body.append(probe);
    const out = { on: getComputedStyle(b).backgroundColor, lit: getComputedStyle(probe).backgroundColor };
    b.remove(); probe.remove();
    return out;
  });
  if (sw.on !== sw.lit) problems.push(`a switch that is on is ${sw.on}, not the lit ${sw.lit}`);
  // The list is as wide as the mock's 268px, padding included: its rows end inside the under-layer instead of 12px past it (under the sheet).
  const listFit = await page.evaluate(() => {
    const under = document.querySelector('.mt-under')?.getBoundingClientRect();
    const list = document.querySelector('.mt-list')?.getBoundingClientRect();
    const nav = document.querySelector('.mt-list nav')?.getBoundingClientRect();
    return under && list && nav ? { under: under.right, list: list.right, nav: nav.right } : null;
  });
  if (listFit && (listFit.list > listFit.under + 0.5 || listFit.nav > listFit.under - 8)) problems.push(`the open list runs to ${Math.round(listFit.list)} (rows to ${Math.round(listFit.nav)}) in an under-layer ending at ${Math.round(listFit.under)}`);
  await page.evaluate(() => document.querySelector('.mt-under')?.removeAttribute('data-open'));
  // Matte: the lit square answers hover and press (the current app's key has no fill of its own to change).
  if (!coarse && (await page.locator('.mt-app[aria-current="true"]').count()) > 0) {
    const litBg = () => page.evaluate(() => getComputedStyle(document.querySelector('.mt-lit')).backgroundColor);
    const key = page.locator('.mt-app[aria-current="true"]');
    await page.mouse.move(700, 742);
    await page.waitForTimeout(350);
    const litRest = await litBg();
    await key.hover();
    await page.waitForTimeout(350);
    const litHover = await litBg();
    await page.mouse.down();
    await page.waitForTimeout(350);
    const litPress = await litBg();
    await page.mouse.move(700, 742);
    await page.mouse.up();
    await page.waitForTimeout(350);
    if (litHover === litRest) problems.push(`hovering the current app's key leaves the lit square at ${litRest}`);
    if (litPress === litHover || litPress === litRest) problems.push(`pressing the current app's key leaves the lit square at ${litPress} (hover ${litHover})`);
  }
  const strip = await page.evaluate(() => {
    // Raise the restored-session strip as the shell does (a has-resume stage with a strip in it) when the lab has none.
    const main = document.querySelector('.shell .main');
    let made = null;
    if (main && !main.querySelector('.resume-strip')) { made = document.createElement('div'); made.className = 'resume-strip'; main.classList.add('has-resume'); main.append(made); }
    const r = document.querySelector('.resume-strip');
    if (!r) return null;
    setTimeout(() => { made?.remove(); main?.classList.remove('has-resume'); }, 0);
    const cs = getComputedStyle(r);
    return { tl: parseFloat(cs.borderTopLeftRadius), tr: parseFloat(cs.borderTopRightRadius), want: parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--frame-radius')) || 0 };
  });
  if (strip && (strip.tl < strip.want - 0.5 || strip.tr < strip.want - 0.5)) problems.push(`the restored-session strip's top corners (${strip.tl}/${strip.tr}px) are squarer than the sheet's ${strip.want}px`);
  // Below the mock's breakpoint the bar shows no address pill: the hosted field is hidden (it is reachable at the sheet's wider widths).
  if (narrow) {
    const shown = await page.evaluate(() => [...document.querySelectorAll('.mt-bar .mt-field, .mt-bar .mt-well')].filter((el) => el.getClientRects().length > 0).length);
    if (shown) problems.push(`the bar shows the address field (${shown}) at ${width}px`);
  }

  // The lit squircle follows the current app. (Geometry does not change with colour, so these run in light only, which keeps the pack cheap.)
  if (light) problems.push(...(await assertIndicatorFollows(page, { markSel: '.mt-lit', itemSel: '.mt-app', labelSel: '' })));
  if (!narrow) {
    const well = await page.evaluate(() => {
      const f = document.querySelector('.mt-field [data-testid="band-pill"], .mt-field .bb-pill');
      const t = document.querySelector('.mt-ttl');
      return { field: f?.textContent?.trim() ?? null, title: t?.textContent?.trim() ?? null };
    });
    if (!well.field && !well.title) problems.push('the well shows neither the hosted address nor the view title');
  }
  // Two panes: the seam is a dashed gradient, 1.5px wide.
  if (light) {
    await reopen(page, { panes: 2 });
    const grip = await page.evaluate(() => {
      const g = document.querySelector('.grip');
      if (!g) return null;
      const cs = getComputedStyle(g, '::before');
      return { image: cs.backgroundImage, width: parseFloat(cs.width) };
    });
    if (grip) {
      if (!grip.image.includes('repeating-linear-gradient')) problems.push(`the seam is not dashed: ${grip.image.slice(0, 60)}`);
      if (!near(grip.width, 1.5, 0.2)) problems.push(`the seam is ${grip.width}px wide, not 1.5`);
    }
    // Where the two columns do not fit, the stage shows one view and the shared switcher holds one tab per view instead of two heads.
    const two = await page.evaluate(() => ({
      heads: [...document.querySelectorAll('.mt-head')].filter((el) => el.getClientRects().length > 0).length,
      tabs: document.querySelectorAll('.pane-switch [role="tab"]').length,
      sw: (() => { const e = document.querySelector('.pane-switch'); if (!e) return null; const r = e.getBoundingClientRect(), s = document.querySelector('.mt-sheet')?.getBoundingClientRect(); return s ? { dx: r.left - s.left, dy: r.top - s.top, dr: s.right - r.right } : null; })(),
    }));
    if (two.tabs) {
      if (two.tabs !== 2 || two.heads !== 0) problems.push(`one view of two shows ${two.tabs} switcher tabs and ${two.heads} heads, not 2 and 0`);
      if (!two.sw || [two.sw.dx, two.sw.dy, two.sw.dr].some((d) => !near(d, 10, 1))) problems.push(`the pane switcher is not inset 10px in the sheet: ${JSON.stringify(two.sw)}`);
    } else if (two.heads !== 2) problems.push(`${two.heads} pane heads with two panes, not 2`);
    await reopen(page, { panes: undefined });
  }

  if (narrow && light) {
    const pin = await page.evaluate(() => { const k = document.querySelector('.mt-pin'); return k ? { disabled: k.disabled, title: k.title } : null; });
    if (!pin?.disabled) problems.push('the pin key is not disabled at the narrow width');
    // Hovering the strip opens the list as an overlay; the stage's left stays 60. Escape closes it and focus returns to the strip.
    await page.locator('.mt-pal').focus();
    await page.mouse.move(30, 300);
    await page.waitForFunction(() => document.querySelector('.mt-under')?.hasAttribute('data-open'), undefined, { timeout: 3000 }).catch(() => {});
    const open = await page.evaluate(() => ({ open: document.querySelector('.mt-under')?.hasAttribute('data-open'), overlay: document.querySelector('.mt-under')?.hasAttribute('data-overlay') }));
    if (!coarse) {
      if (!open.open) problems.push('hovering the strip did not open the list');
      else if (!open.overlay) problems.push('the list at the narrow width is not an overlay');
      if (!near(await stageLeft(page), SHEET.strip, 1)) problems.push(`the stage moved to ${Math.round(await stageLeft(page))} under the overlay`);
      await page.keyboard.press('Escape');
      await twoFrames(page);
      const closed = await page.evaluate(() => ({ open: document.querySelector('.mt-under')?.hasAttribute('data-open'), inStrip: !!document.activeElement?.closest('.mt-strip') }));
      if (closed.open) problems.push('Escape did not close the overlay');
      if (!closed.inStrip) problems.push('focus did not return to the strip after Escape');
    }
  } else if (light && !coarse) {
    // Pin, hover, dock and grain are checked at 1280 light only, so the case stays cheap.
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const pin = page.locator('.mt-pin');
    await pin.click();
    await twoFrames(page);
    const pinned = await page.evaluate(() => document.querySelector('.mt-pin').getAttribute('aria-pressed'));
    if (pinned !== 'true') problems.push(`pressing the pin key left aria-pressed at ${pinned}`);
    // A toggle keeps one name; aria-pressed carries the state, so the name must not flip with it.
    const pinName = await page.evaluate(() => document.querySelector('.mt-pin').getAttribute('aria-label'));
    if (pinName !== 'Keep the list open') problems.push(`the pressed pin key is named "${pinName}", not "Keep the list open"`);
    if (!near(await sheetLeft(page), SHEET.strip + SHEET.pull, 2)) problems.push(`pinned, the sheet's left is ${Math.round(await sheetLeft(page))}, not ${SHEET.strip + SHEET.pull}`);
    await pin.click();
    await twoFrames(page);
    if (!near(await sheetLeft(page), SHEET.strip, 2)) problems.push(`unpinned, the sheet's left is ${Math.round(await sheetLeft(page))}, not ${SHEET.strip}`);

    // The pointer is still on the pin key, so it leaves the strip first: a peek starts from the pointer entering. Both moves go to
    // the bar, outside the under-layer whether the list is shown or not; the page's own box is an iframe, which swallows the crossing.
    await page.mouse.move(700, 742);
    await twoFrames(page);
    await page.mouse.move(30, 400);
    await page.waitForFunction(() => document.querySelector('.mt-under')?.hasAttribute('data-open'), undefined, { timeout: SHEET.peek + 1500 }).catch(() => {});
    await twoFrames(page);
    const peeked = await page.evaluate(() => document.querySelector('.mt-under')?.hasAttribute('data-open'));
    if (!peeked) problems.push('hovering the strip did not show the list');
    else if (!near(await sheetLeft(page), SHEET.strip + SHEET.pull, 2)) problems.push(`peeking, the sheet's left is ${Math.round(await sheetLeft(page))}, not ${SHEET.strip + SHEET.pull}`);
    await page.mouse.move(700, 742);
    await page.waitForFunction(() => !document.querySelector('.mt-under')?.hasAttribute('data-open'), undefined, { timeout: 280 + 700 }).catch(() => {});
    await twoFrames(page);
    if (await page.evaluate(() => document.querySelector('.mt-under')?.hasAttribute('data-open'))) problems.push('moving away did not close the list');

    const tray = page.locator('.mt-tray');
    await tray.focus();
    await page.keyboard.press('Enter');
    await twoFrames(page);
    const top = await sheetBar(page);
    if (!top || !near(top.top, SHEET.inset + SHEET.barBottom, 1)) problems.push(`docked top, the bar's top is ${top ? Math.round(top.top) : 'missing'}, not ${SHEET.inset + SHEET.barBottom}`);
    await page.keyboard.press('Enter');
    await twoFrames(page);
    const back = await sheetBar(page);
    if (!back || !near(back.bottom, SHEET.inset + SHEET.barBottom, 1)) problems.push('pressing the tray again did not restore the bottom dock');

    await page.evaluate(() => document.documentElement.setAttribute('data-fo-grain', 'false'));
    await twoFrames(page);
    const grain = await page.evaluate(() => [...document.querySelectorAll('.mt-under, .mt-sheet')].map((el) => getComputedStyle(el, '::before').content));
    if (grain.some((c) => c !== 'none')) problems.push('the grain is drawn with data-fo-grain="false"');
    await page.evaluate(() => document.documentElement.removeAttribute('data-fo-grain'));
    await page.emulateMedia({ reducedMotion: null });
  }

  if (coarse) {
    const small = await page.evaluate((sel) => [...document.querySelectorAll(sel)]
      .filter((el) => el.getClientRects().length > 0 && !el.closest('[inert]') && !el.disabled).map((el) => {
        const r = (el.classList.contains('frame-hit') ? el : el).getBoundingClientRect();
        let w = r.width, h = r.height;
        const cs = getComputedStyle(el, '::after');
        if (cs.content !== 'none' && cs.position === 'absolute') {
          const grow = (v) => Math.max(0, -(parseFloat(v) || 0));
          w = Math.max(w, r.width + grow(cs.left) + grow(cs.right)); h = Math.max(h, r.height + grow(cs.top) + grow(cs.bottom));
        }
        return { el: `${el.tagName.toLowerCase()}.${(el.getAttribute('class') || '').slice(0, 30)}`, w: Math.round(w), h: Math.round(h) };
      }).filter((b) => b.w < 44 || b.h < 44), '.mt-under :is(button, a), .mt-bar :is(button, a)');
    if (small.length) problems.push(`controls under 44px on a coarse pointer: ${JSON.stringify(small).slice(0, 200)}`);
  }
  return problems;
};

// ------------------------------------------------------------------ Tint (the mock's ui/mock/index.html in its default look)

/** The Tint frame's measurements. Sizes are the mock's: strip 44, card radius 14, a narrow card 18, a sidebar 256, tiles 34. */
const TINT = { strip: 44, radius: 14, cardRadius: 18, side: 256, tile: 34, inset: 8, topLeft: 76 };

/** The tabbable elements of the Tint chrome grouped by region, in DOM order, with each one's box: the sidebar (or the hidden card), then each pane's strip left to right. */
const tintTabbables = (page) => page.evaluate(() => {
  const strips = [...document.querySelectorAll('.shell .tint-strip')].filter((el) => el.getClientRects().length > 0);
  // The shell draws panes sorted by id, whatever their place on the stage, so the strips' own DOM order is the order to hold.
  const order = strips;
  const side = document.querySelector('.shell .tint-side');
  const all = [...document.querySelectorAll('.shell button, .shell a[href], .shell input, .shell select, .shell textarea, .shell [tabindex]')]
    .filter((el) => !el.classList.contains('tint-x') && el.tabIndex >= 0 && !el.disabled && !el.closest('[inert]') && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden');
  const out = [];
  all.forEach((el, dom) => {
    const region = side?.contains(el) ? 0 : (() => { const i = order.findIndex((s) => s.contains(el)); return i < 0 ? -1 : i + 1; })();
    if (region < 0) return;
    const r = el.getBoundingClientRect();
    out.push({ dom, region, top: r.top + r.height / 2, left: r.left, name: `${el.tagName.toLowerCase()}[${(el.getAttribute('aria-label') || el.textContent || '').trim().slice(0, 24)}]` });
  });
  return out;
});

/** Regions must come in order with no interleaving; within one region each element sits at or after the one before (vertical centre, then left, ±2;
 * centres, because a row centres controls of different heights, such as the 30px strip buttons and the smaller padlock). */
const tintOrderProblems = (list) => {
  const problems = [];
  let seen = -1;
  const closed = new Set();
  for (let i = 0; i < list.length; i++) {
    const e = list[i];
    if (e.region !== seen) {
      if (closed.has(e.region)) problems.push(`${e.name} is in region ${e.region}, which already ended (the regions interleave)`);
      if (seen >= 0) closed.add(seen);
      if (e.region < seen) problems.push(`${e.name} (region ${e.region}) comes after region ${seen} in the DOM`);
      seen = e.region;
    } else if (i > 0) {
      const p = list[i - 1];
      const after = e.top > p.top + 2 || (Math.abs(e.top - p.top) <= 2 && e.left >= p.left - 2);
      if (!after) problems.push(`${e.name} (${Math.round(e.left)},${Math.round(e.top)}) reads before ${p.name} (${Math.round(p.left)},${Math.round(p.top)})`);
    }
  }
  return problems;
};

/** The colour a custom property paints, as the browser computes it (a probe element, not the property's text). */
const tintPaint = (page, prop) => page.evaluate((p) => { const el = document.createElement('div'); el.style.cssText = `background-color:var(${p})`; document.querySelector('.shell').append(el); const c = getComputedStyle(el).backgroundColor; el.remove(); return c; }, prop);

/** One pane: a 44px strip directly above a card with the card's radius and the paper fill. */
const tintPaneProblems = (p, i, ground) => {
  const problems = [];
  if (!p.strip || !p.body) return [`pane ${i + 1} has no strip or no card`];
  if (!near(p.strip.height, TINT.strip)) problems.push(`pane ${i + 1}'s strip is ${Math.round(p.strip.height)} tall, not ${TINT.strip}`);
  if (!near(p.strip.bottom, p.body.top) || !near(p.strip.left, p.body.left, 2)) problems.push(`pane ${i + 1}'s strip does not sit directly above its card (strip bottom ${Math.round(p.strip.bottom)}, card top ${Math.round(p.body.top)})`);
  if (p.radius !== TINT.radius) problems.push(`pane ${i + 1}'s card has radius ${p.radius}, not ${TINT.radius}`);
  if (p.fill !== ground) problems.push(`pane ${i + 1}'s card is ${p.fill}, not --ground (${ground})`);
  return problems;
};

/** The pill's centre against the strip's, one entry per drawn strip, and whether the lead's group runs into the nav. The pill
 *  is centred while the lead's group fits its half; when the group needs more (a finger's 44px lead and sidebar button in a
 *  narrow pane), it keeps its content's width as the mock's .bar-l does and the field gives way to the right: `full` says so. */
const tintPillsOff = (page) => page.evaluate(() => [...document.querySelectorAll('.shell .tint-strip')].filter((el) => el.getClientRects().length > 0).map((s) => {
  const f = s.querySelector('.tint-field .bb-pill');
  if (!f) return null;
  const a = s.getBoundingClientRect(); const b = f.getBoundingClientRect();
  const start = s.querySelector('.tint-start'); const nav = s.querySelector('.tint-nav button, .tint-nav .ib');
  const sr = start?.getBoundingClientRect();
  const full = !!sr && sr.width <= start.scrollWidth + 0.5;
  const ends = start ? Math.max(...[...start.querySelectorAll('*')].map((e) => e.getBoundingClientRect()).filter((r) => r.width > 0).map((r) => r.right)) : -Infinity;
  const spill = nav ? ends - nav.getBoundingClientRect().left : 0;
  return { off: (b.left + b.right) / 2 - (a.left + a.right) / 2, w: b.width, strip: Math.round(a.width), full, spill };
}).filter(Boolean));
const tintPillProblems = (pills, where) => {
  if (!pills.length) return [`no strip has an address pill (${where})`];
  const spills = pills.filter((f) => f.spill > 0.5).map((f) => `a strip's lead group runs ${Math.round(f.spill)} px under the nav (${where}; strip ${f.strip})`);
  return [...spills, ...pills.filter((f) => Math.abs(f.off) > 2 && !(f.full && f.off > 0)).map((f) => `a strip's address pill is ${Math.round(f.off)} px off the strip's centre (${where}; pill ${Math.round(f.w)} wide, strip ${f.strip})`)];
};
/** The nav's width is its buttons' own (three, with their gaps and the band's 2 px margin), so the padding that balances the right group is exact:
 *  measured from the first button's left to the last one's right, because the band's own box shrinks to the nav and would hide a spill. */
const tintNavProblems = async (page) => {
  const nav = await page.evaluate(() => {
    const n = document.querySelector('.shell .tint-nav');
    const bs = n ? [...n.querySelectorAll('button')] : [];
    if (!n || bs.length < 2) return null;
    return { box: n.getBoundingClientRect().width, own: bs[bs.length - 1].getBoundingClientRect().right - bs[0].getBoundingClientRect().left + parseFloat(getComputedStyle(n.firstElementChild).marginLeft) };
  });
  if (!nav) return ['no nav box in the strip'];
  return Math.abs(nav.box - nav.own) > 1 ? [`the nav box is ${nav.box.toFixed(1)} wide, its buttons take ${nav.own.toFixed(1)}`] : [];
};

CASES.tint = async (page, width) => {
  const problems = [];
  const narrow = width <= 760;
  const coarse = await isCoarse(page);
  const light = await page.evaluate(() => !document.documentElement.classList.contains('dark'));
  // Motion stops here so a transition never has to be waited for.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await twoFrames(page);
  await page.mouse.move(Math.round(width / 2), 400);

  const m = await page.evaluate(() => {
    const box = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height }; };
    const shell = document.querySelector('.shell');
    return {
      bg: shell ? getComputedStyle(shell).backgroundImage : '',
      stage: box(document.querySelector('.shell .main')),
      win: { w: window.innerWidth, h: window.innerHeight },
      side: box(document.querySelector('.shell .tint-side')),
      sideShown: !!document.querySelector('.shell .tint-side') && document.querySelector('.shell .tint-side').getClientRects().length > 0 && !document.querySelector('.shell .tint-side').closest('[inert]') && !document.querySelector('.shell .tint-side').hasAttribute('inert'),
      panes: [...document.querySelectorAll('.shell .pane')].filter((el) => el.getClientRects().length > 0).map((p) => {
        const body = p.querySelector('.pbody');
        return { strip: box(p.querySelector('.tint-strip')), body: box(body), radius: body ? parseFloat(getComputedStyle(body).borderTopLeftRadius) : null, fill: body ? getComputedStyle(body).backgroundColor : null };
      }),
    };
  });

  // ---- both widths
  const gradients = (m.bg.match(/radial-gradient\(/g) || []).length;
  if (gradients !== 3 || !m.bg.includes('url(')) problems.push(`the frame root's background-image has ${gradients} radial-gradients${m.bg.includes('url(') ? '' : ' and no url('}, wanted 3 and a url(`);
  const ground = await tintPaint(page, '--ground');
  if (!m.panes.length) problems.push('no pane is drawn');
  for (const [i, p] of m.panes.entries()) problems.push(...tintPaneProblems(p, i, ground));
  if (!m.stage) return [...problems, 'no stage (.main)'];
  if (!near(m.win.h - m.stage.bottom, TINT.inset)) problems.push(`the stage's bottom is ${Math.round(m.win.h - m.stage.bottom)} from the window's, not ${TINT.inset}`);
  if (!near(m.win.w - m.stage.right, TINT.inset)) problems.push(`the stage's right is ${Math.round(m.win.w - m.stage.right)} from the window's, not ${TINT.inset}`);

  // DOM order equals visual order, then Tab goes through the first eight in that order. The list is taken once the chrome
  // has stopped changing (two snapshots a frame apart agree), so a row or a strip still being drawn cannot change it.
  const frameApart = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  let list = await tintTabbables(page);
  for (let i = 0; i < 50; i++) {
    await frameApart();
    const again = await tintTabbables(page);
    const same = JSON.stringify(again) === JSON.stringify(list);
    list = again;
    if (same) break;
  }
  // A finger-sized strip in a pane under 460px has no tab chip (the sidebar lists the tabs), so seven is the least there can be.
  if (list.length < 7) problems.push(`only ${list.length} tabbable controls in the sidebar and strips`);
  const orderProblems = tintOrderProblems(list);
  if (orderProblems.length) problems.push(...orderProblems, `(DOM order: ${list.map((e) => `${e.region}:${e.name}@${Math.round(e.left)},${Math.round(e.top)}`).join(' ')})`);
  const want = list.slice(0, 8).map((e) => e.name);
  // A fixed starting point (a throwaway element first in the body, focused), and the panes' app frames made inert for the walk so
  // a press cannot land in one and use up the budget. Both are undone after.
  await page.evaluate(() => {
    window.scrollTo(0, 0);
    for (const el of document.querySelectorAll('.shell iframe, .shell .pbody, .frame-layer iframe')) {
      if (!el.hasAttribute('inert')) { el.setAttribute('inert', ''); el.setAttribute('data-tint-walk', ''); }
    }
    const start = document.createElement('div');
    start.id = 'tint-walk-start';
    start.tabIndex = -1;
    document.body.prepend(start);
    start.focus();
  });
  const tabbed = [];
  for (let i = 0; i < 24 && tabbed.length < want.length; i++) {
    await page.evaluate(() => { window.tintWalkPrev = document.activeElement; });
    await page.keyboard.press('Tab');
    const moved = await page.waitForFunction(() => document.activeElement !== window.tintWalkPrev, undefined, { timeout: 2000 }).then(() => true, () => false);
    if (!moved) break;
    const name = await page.evaluate(() => {
      const el = document.activeElement;
      if (!el?.closest('.shell')) return null;
      const n = `${el.tagName.toLowerCase()}[${(el.getAttribute('aria-label') || el.textContent || '').trim().slice(0, 24)}]`;
      // A row's close button appears once its row has focus, so it is not in the list taken before.
      return !el.classList.contains('tint-x') && (el.closest('.tint-side') || el.closest('.tint-strip')) ? n : null;
    });
    if (name) tabbed.push(name);
  }
  if (JSON.stringify(tabbed) !== JSON.stringify(want)) problems.push(`Tab visits ${JSON.stringify(tabbed)}, the order is ${JSON.stringify(want)}`);
  await page.evaluate(() => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    document.getElementById('tint-walk-start')?.remove();
    for (const el of document.querySelectorAll('[data-tint-walk]')) { el.removeAttribute('inert'); el.removeAttribute('data-tint-walk'); }
    delete window.tintWalkPrev;
  });

  if (!narrow) {
    // ---- 1280
    if (!m.side || !near(m.side.width, TINT.side)) problems.push(`the sidebar is ${m.side ? Math.round(m.side.width) : 'missing'} wide, not ${TINT.side}`);
    if (!near(m.stage.left, TINT.side)) problems.push(`the stage's left is ${Math.round(m.stage.left)}, not ${TINT.side}`);
    const r = await page.evaluate(() => {
      const top = document.querySelector('.shell .tint-top');
      const tiles = [...document.querySelectorAll('.shell .tint-tile')].filter((el) => el.getClientRects().length > 0).map((el) => { const b = el.getBoundingClientRect(); return [Math.round(b.width), Math.round(b.height)]; });
      const cur = document.querySelector('.shell .tint-row:has([aria-current="true"])');
      return { top: top ? top.getBoundingClientRect().left : null, tiles, cur: cur ? getComputedStyle(cur).backgroundColor : null };
    });
    // The lab draws no window buttons, so the shell's own `.traffic` mark is put on for a moment: the top row then clears them.
    await page.evaluate(() => document.querySelector('.shell').classList.add('traffic'));
    await twoFrames(page);
    const clear = await page.evaluate(() => document.querySelector('.shell .tint-top')?.getBoundingClientRect().left ?? null);
    await page.evaluate(() => document.querySelector('.shell').classList.remove('traffic'));
    if (clear === null || clear < TINT.topLeft - 1) problems.push(`the top row starts at x ${clear === null ? 'none' : Math.round(clear)} under the window buttons (wanted ${TINT.topLeft} or more)`);
    if (r.top === null) problems.push('no top row');
    // The top row holds only the sidebar button, at the row's right end; the workspace row is the column's first row, below the 44 px top row.
    const rows = await page.evaluate(() => {
      const side = document.querySelector('.shell .tint-side');
      const btn = document.querySelector('.shell .tint-top [data-tint-side-btn]');
      const ws = document.querySelector('.shell .tint-ws');
      return { side: side ? side.getBoundingClientRect().right : null, btn: btn ? btn.getBoundingClientRect().right : null, ws: ws ? ws.getBoundingClientRect().top : null, inTop: !!document.querySelector('.shell .tint-top .tint-ws') };
    });
    if (rows.btn === null || rows.side === null) problems.push('no sidebar button in the top row');
    else if (rows.side - rows.btn > 8) problems.push(`the sidebar button's right edge is ${Math.round(rows.side - rows.btn)} from the sidebar's right edge, wanted 8 or less`);
    if (rows.ws === null) problems.push('no workspace row');
    else if (rows.inTop || rows.ws < TINT.strip) problems.push(`the workspace row's top is ${Math.round(rows.ws)}${rows.inTop ? ' inside the top row' : ''}, wanted ${TINT.strip} or more and in the column`);
    // The address pill is centred in the strip, as the mock's two flexible side groups centre it. The field's box also holds the page items
    // (the star, the more mark) unless the frame draws them apart, so the pill itself is measured: here with the lab's two panes, and again with one.
    problems.push(...tintPillProblems(await tintPillsOff(page), 'two panes'));
    if (!r.tiles.length) problems.push('no tiles');
    else if (r.tiles.some(([w, h]) => w !== TINT.tile || h !== TINT.tile)) problems.push(`tiles are not ${TINT.tile}x${TINT.tile}: ${JSON.stringify(r.tiles.slice(0, 4))}`);
    const on = await tintPaint(page, '--tint-strip-on');
    if (r.cur === null) problems.push('no current row in the lists');
    else if (r.cur !== on) problems.push(`the current row is ${r.cur}, not --strip-on (${on})`);

    // Two panes: the gap is the grip's width, the unfocused strip is at full opacity, and its lead icon is pressed while the focused one is lit.
    const two = await page.evaluate(() => {
      const panes = [...document.querySelectorAll('.shell .pane')].filter((el) => el.getClientRects().length > 0);
      const grip = document.querySelector('.shell .grip');
      const lead = (p) => { const g = p.querySelector('.tint-strip .tint-glyph'); return g ? getComputedStyle(g).backgroundColor : null; };
      const strip = (p) => p.querySelector('.tint-strip');
      const bodies = panes.map((p) => p.querySelector('.pbody').getBoundingClientRect()).sort((a, b) => a.left - b.left);
      const aside = panes.findIndex((p) => strip(p)?.hasAttribute('data-aside'));
      return { n: panes.length, gap: bodies.length > 1 ? bodies[1].left - bodies[0].right : null, grip: grip ? grip.getBoundingClientRect().width : null, aside, opacity: aside >= 0 ? getComputedStyle(strip(panes[aside])).opacity : null, leads: panes.map(lead) };
    });
    const press = await tintPaint(page, '--tint-press');
    const accent = await tintPaint(page, '--accent');
    if (two.n !== 2) problems.push(`${two.n} panes, wanted 2`);
    else {
      if (two.grip === null || !near(two.gap, two.grip)) problems.push(`the gap between cards is ${two.gap === null ? 'none' : Math.round(two.gap)}, the grip is ${two.grip === null ? 'missing' : Math.round(two.grip)}`);
      if (two.aside < 0) problems.push('neither strip is marked as the unfocused one');
      else {
        if (two.opacity !== '1') problems.push(`the unfocused strip's opacity is ${two.opacity}, not 1`);
        if (two.leads[two.aside] !== press) problems.push(`the unfocused lead icon is ${two.leads[two.aside]}, not --tint-press (${press})`);
        if (two.leads[1 - two.aside] !== accent) problems.push(`the focused lead icon is ${two.leads[1 - two.aside]}, not --accent (${accent})`);
      }
    }
    // The current row's fill follows the current app's rows: press another row and the fill moves to it (the mock has no sliding mark).
    const follows = await page.evaluate(() => {
      const rows = [...document.querySelectorAll('.shell .tint-row')].filter((el) => el.getClientRects().length > 0);
      const cur = rows.find((r) => r.querySelector('[aria-current="true"]'));
      const other = rows.find((r) => r !== cur && r.querySelector('.tint-hit'));
      return { found: !!cur && !!other, name: other?.textContent?.trim().slice(0, 30) };
    });
    if (!follows.found) problems.push('no second row to press');
    else {
      await page.locator('.shell .tint-row:not(:has([aria-current="true"])) .tint-hit').first().click();
      const moved = await page.waitForFunction((fill) => { const cur = document.querySelector('.shell .tint-row:has([aria-current="true"])'); return !!cur && getComputedStyle(cur).backgroundColor === fill; }, on, { timeout: 2000 }).then(() => true, () => false);
      await page.mouse.move(Math.round(width / 2), 400);
      await twoFrames(page);
      const rowsOn = await page.evaluate((fill) => [...document.querySelectorAll('.shell .tint-row')].filter((r) => getComputedStyle(r).backgroundColor === fill).length, on);
      if (!moved) problems.push(`after pressing ${follows.name} the current row did not take the --strip-on fill`);
      else if (rowsOn !== 1) problems.push(`${rowsOn} rows have the --strip-on fill after pressing ${follows.name}, not 1`);
    }

    if (light) {
      // A preset sets the three colours and the desk.
      await page.evaluate(() => document.documentElement.setAttribute('data-fo-preset', 'mint'));
      await twoFrames(page);
      const mint = await page.evaluate(() => { const cs = getComputedStyle(document.documentElement); return [cs.getPropertyValue('--x-tint-a').trim().toLowerCase(), cs.getPropertyValue('--x-desk').trim().toLowerCase()]; });
      if (mint[0] !== '#d9f2e4' || mint[1] !== '#e0f1e6') problems.push(`preset mint gives --x-tint-a ${mint[0]} and --x-desk ${mint[1]}, not #d9f2e4 and #e0f1e6`);
      await page.evaluate(() => document.documentElement.setAttribute('data-fo-preset', 'lilac'));
      await twoFrames(page);

      // The sidebar button hides the sidebar: the stage grows to the left edge and the first strip clears the button.
      const btn = page.locator('[data-tint-side-btn]');
      const state = () => page.evaluate(() => { const b = document.querySelector('[data-tint-side-btn]'); const s = b?.closest('.tint-strip'); const st = document.querySelector('.shell .main').getBoundingClientRect(); return { label: b?.getAttribute('aria-label'), pressed: b?.getAttribute('aria-pressed'), left: st.left, pad: s ? parseFloat(getComputedStyle(s).paddingLeft) : null }; });
      const before = await state();
      await btn.click();
      await twoFrames(page);
      const hidden = await state();
      if (hidden.label !== 'Sidebar') problems.push(`the sidebar button is labelled "${hidden.label}", not "Sidebar"`);
      if (hidden.pressed === before.pressed) problems.push('aria-pressed did not flip when the sidebar button was pressed');
      if (!near(hidden.left, TINT.inset)) problems.push(`with the sidebar hidden the stage's left is ${Math.round(hidden.left)}, not ${TINT.inset}`);
      if (hidden.pad === null || hidden.pad < 66) problems.push(`with the sidebar hidden the first strip's padding-left is ${hidden.pad}, under 66`);
      await btn.click();
      await twoFrames(page);
      const back = await state();
      if (back.pressed !== before.pressed || !near(back.left, TINT.side)) problems.push(`pressing the sidebar button again did not restore the sidebar (stage left ${Math.round(back.left)})`);
    }
    // One Browser pane: the address field's width, then focused.
    await reopen(page, { panes: 1 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await twoFrames(page);
    problems.push(...tintPillProblems(await tintPillsOff(page), 'one pane'));
    // The nav's width is its buttons' own (three, with their gaps and the band's 2 px margin), so the padding that balances the right group is exact.
    problems.push(...(await tintNavProblems(page)));
    const field = () => page.evaluate(() => {
      const pane = [...document.querySelectorAll('.shell .pane')].find((p) => p.getClientRects().length > 0);
      const f = pane?.querySelector('.tint-field');
      return pane && f ? { pane: pane.getBoundingClientRect().width, field: f.getBoundingClientRect().width } : null;
    });
    const clamp = (lo, pct, hi, w) => Math.min(hi, Math.max(lo, w * pct));
    const f0 = await field();
    if (!f0) problems.push('no address field in the single Browser pane');
    else {
      const want0 = clamp(200, 0.4, 460, f0.pane);
      if (!near(f0.field, want0)) problems.push(`the address field is ${Math.round(f0.field)} wide, wanted clamp(200, 40%, 460) = ${Math.round(want0)}`);
      const pill = page.locator('.shell .tint-field [data-testid="band-pill"]').first();
      if (await pill.count()) {
        await pill.click();
        await twoFrames(page);
        const f1 = await field();
        if (!f1 || !near(f1.field, f0.field)) problems.push('the address field changed width on focus');
      } else problems.push('no address pill in the field');
    }
  } else {
    // ---- 390
    if (m.sideShown) problems.push('the sidebar is visible at rest on a narrow window');
    if (!near(m.stage.left, TINT.inset)) problems.push(`the stage's left is ${Math.round(m.stage.left)}, not ${TINT.inset}`);
    const first = await page.evaluate(() => { const b = document.querySelector('[data-tint-side-btn]'); const s = document.querySelector('.shell .tint-strip'); const t = [...(s ? s.querySelectorAll('button, a[href], input') : [])].find((el) => el.tabIndex >= 0 && el.getClientRects().length > 0); return { inStrip: !!(b && s?.contains(b)), first: t === b }; });
    if (!first.inStrip) problems.push('the sidebar button is not in the first strip');
    else if (!first.first) problems.push('the sidebar button is not the first tabbable element in the first strip');
    const btn = page.locator('[data-tint-side-btn]');
    await btn.focus();
    await btn.click();
    await twoFrames(page);
    const open = await page.evaluate(() => { const c = document.querySelector('.shell .tint-side'); const r = c.getBoundingClientRect(); return { left: r.left, top: r.top, radius: parseFloat(getComputedStyle(c).borderTopLeftRadius), expanded: document.querySelector('[data-tint-side-btn]').getAttribute('aria-expanded') }; });
    if (!near(open.left, 6) || !near(open.top, 6)) problems.push(`the open card is at ${Math.round(open.left)},${Math.round(open.top)}, not 6,6`);
    if (open.radius !== TINT.cardRadius) problems.push(`the open card has radius ${open.radius}, not ${TINT.cardRadius}`);
    if (open.expanded !== 'true') problems.push(`the sidebar button's aria-expanded is ${open.expanded} with the card open`);
    await page.keyboard.press('Escape');
    await twoFrames(page);
    const closed = await page.evaluate(() => ({ expanded: document.querySelector('[data-tint-side-btn]').getAttribute('aria-expanded'), focus: document.activeElement === document.querySelector('[data-tint-side-btn]'), inert: document.querySelector('.shell .tint-side').hasAttribute('inert') }));
    if (closed.expanded !== 'false' || !closed.inert) problems.push('Escape did not close the card');
    if (!closed.focus) problems.push('focus did not return to the sidebar button after Escape');
    // Tint: the palette opened from the card's search row hands focus back to the sidebar button on Escape (the row is inert once the card shuts).
    await btn.click();
    await twoFrames(page);
    await page.locator('.shell .tint-search').click();
    await page.waitForSelector('[role="listbox"][aria-label="Results"], [role="dialog"][aria-label*="alette" i]', { timeout: 3000 }).catch(() => {});
    await page.keyboard.press('Escape');
    await twoFrames(page);
    const afterPalette = await page.evaluate(() => document.activeElement?.hasAttribute('data-tint-side-btn') === true);
    if (!afterPalette) problems.push('focus did not return to the sidebar button after the palette opened from the card closed with Escape');
    const cardLeft = await page.evaluate(() => document.querySelector('[data-tint-side-btn]').getAttribute('aria-expanded'));
    if (cardLeft === 'true') { await page.keyboard.press('Escape'); await twoFrames(page); } // the card is still open under the palette's scrim: close it for the checks that follow
    // A press that starts and is cancelled on the edge zone does not open the card.
    const edge = await page.evaluate(() => { const e = document.querySelector('.shell .tint-edge'); if (!e) return false; for (const type of ['pointerdown', 'pointercancel']) e.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerType: 'touch', pointerId: 9 })); return true; });
    await twoFrames(page);
    const still = await page.evaluate(() => document.querySelector('[data-tint-side-btn]').getAttribute('aria-expanded'));
    if (!edge) problems.push('no edge zone to press');
    else if (still !== 'false') problems.push('a cancelled press on the edge zone opened the card');
  }

  // Tint: a strip never runs wider than its pane, at rest or with the pointer on it (the lead's name slides in on hover, and in a narrow pane
  // that pushed More and More actions out past the card). Every drawn strip is measured, the pointer parked off it and then on it.
  {
    const strips = await page.evaluate(() => [...document.querySelectorAll('.shell .tint-strip')].filter((s) => s.getClientRects().length > 0).length);
    for (let i = 0; i < strips; i++) {
      const strip = page.locator('.shell .tint-strip').locator('visible=true').nth(i);
      const over = () => strip.evaluate((s) => ({ extra: s.scrollWidth - s.clientWidth, app: s.getAttribute('data-app') }));
      await page.mouse.move(2, 400);
      await twoFrames(page);
      const rest = await over();
      if (rest.extra > 0) problems.push(`strip ${i} (${rest.app}) is ${rest.extra}px wider than its pane at rest`);
      const box = await strip.boundingBox();
      if (box) { await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2); await page.waitForTimeout(450); }
      const hover = await over();
      if (hover.extra > 0) problems.push(`strip ${i} (${hover.app}) is ${hover.extra}px wider than its pane with the pointer on it`);
    }
    await page.mouse.move(2, 400);
  }

  if (coarse) {
    const small = await page.evaluate(() => [...document.querySelectorAll('.shell .tint-side :is(button, a), .shell .tint-strip :is(button, a), .shell .tint-tile')]
      .filter((el) => el.getClientRects().length > 0 && !el.closest('[inert]') && !el.disabled).map((el) => {
        const r = el.getBoundingClientRect();
        let w = r.width, h = r.height;
        const cs = getComputedStyle(el, '::after');
        if (cs.content !== 'none' && cs.position === 'absolute') {
          const grow = (v) => Math.max(0, -(parseFloat(v) || 0));
          w = Math.max(w, r.width + grow(cs.left) + grow(cs.right)); h = Math.max(h, r.height + grow(cs.top) + grow(cs.bottom));
        }
        return { el: `${el.tagName.toLowerCase()}.${(el.getAttribute('class') || '').slice(0, 30)}`, w: Math.round(w), h: Math.round(h) };
      }).filter((b) => b.w < 44 || b.h < 44));
    if (small.length) problems.push(`controls under 44px on a coarse pointer: ${JSON.stringify(small).slice(0, 200)}`);
  }
  await page.emulateMedia({ reducedMotion: null });
  return problems;
};

/** A frame's extra cases, registered as `CASES['<frame> <what>']`: run in light only, at both widths. */
const extraCasesOf = (frame) => Object.keys(CASES).filter((k) => k.startsWith(`${frame} `));

// "Chrome" is everything in the shell outside the app iframes: every element inside `.shell` except an `iframe`, anything inside
// `.pbody` (the pane body that holds an app's view) and the screen-reader-only and skip-link helpers. A frame's switcher, lists,
// pane heads and bands all satisfy this without knowing about the harness.
const CHROME = { root: '.shell', appContent: 'iframe, .pbody', helpers: '.sr-only, .skip' };
const CONTROLS = '[data-do], button, a';
const FOCUSABLE = 'button, a[href], input, select, textarea, [tabindex]:not([tabindex="-1"])';

/** Installs `window.__chrome(selector)` in every page: the chrome's elements matching `selector` that are drawn on screen. */
const installChromeFinder = (chrome) => {
  window.__chrome = (selector) => [...document.querySelectorAll(`${chrome.root} ${selector}`)].filter((el) => {
    if (el.matches(chrome.appContent) || el.closest(chrome.appContent) || el.closest(chrome.helpers)) return false;
    const box = el.getBoundingClientRect();
    return box.width > 0 && box.height > 0 && getComputedStyle(el).visibility !== 'hidden';
  });
};

const labUrl = ({ pack, dark = false, panes, working = false, material, mac = false, resume = false }) => {
  const q = new URLSearchParams();
  if (pack) q.set('pack', pack);
  if (mac) q.set('mac', '1');
  if (resume) q.set('resume', '1');
  if (dark) q.set('dark', '1');
  if (panes !== undefined) q.set('panes', String(panes));
  if (working) q.set('working', '1');
  if (material) q.set('material', material);
  return `${BASE}/lab/frames/index.html?${q}`;
};

/** Resolves after two animation frames, so styles and layout that follow a change have been applied. */
const twoFrames = (page) => page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));

async function resize(page, width) {
  await page.setViewportSize({ width, height: HEIGHT });
  await page.waitForFunction((w) => window.innerWidth === w, width);
  await twoFrames(page);
}

async function openLab(page, opts) {
  const url = labUrl(opts);
  await page.goto(url);
  await page.waitForFunction(() => window.__lab, undefined, { timeout: 15000 }).catch(() => {
    throw new Error(`the lab page did not load (window.__lab was never set): ${url}`);
  });
  // A chrome with no control is a finding for the checks to report, so a timeout here is not an error of its own.
  await page.waitForFunction((sel) => window.__chrome(sel).length > 0, CONTROLS, { timeout: 5000 }).catch(() => {});
  // The stage settles into place around its centre (magnet.css stage-magnet-in); measured before it ends, its edges are off by a
  // few pixels. A stage that never settles is left for the checks to report.
  await page.waitForFunction(() => (document.querySelector('.shell > .main')?.getAnimations() ?? []).every((a) => a.playState === 'finished'), undefined, { timeout: 3000 }).catch(() => {});
  await twoFrames(page);
}

/** The lab's own URL again with some parameters replaced. */
const reopen = (page, change) => {
  const q = new URL(page.url()).searchParams;
  return openLab(page, { pack: q.get('pack') ?? undefined, dark: q.get('dark') === '1', panes: q.has('panes') ? Number(q.get('panes')) : undefined, working: q.get('working') === '1', material: q.get('material') ?? undefined, ...change });
};

// ------------------------------------------------------------------ the checks every frame passes: (page, width) => problems[]

/** The chrome must have at least one control matching `selector`; a check that measures nothing proves nothing. */
async function chromeHasControls(page, width, selector = CONTROLS) {
  const count = await page.evaluate((sel) => window.__chrome(sel).length, selector);
  return count > 0 ? [] : [`the chrome has no control matching "${selector}" at ${width}px`];
}

async function noHorizontalScroll(page, width) {
  const m = await page.evaluate(() => ({ doc: document.documentElement.scrollWidth, body: document.body.scrollWidth, inner: window.innerWidth }));
  return m.doc <= m.inner && m.body <= m.inner ? [] : [`the page scrolls sideways at ${width}px: ${JSON.stringify(m)}`];
}

// 24px for a mouse and 44px when the page runs under a coarse pointer (the kit sets html[data-pointer] from `(pointer: coarse)`).
async function targetsBigEnough(page, width, selector = CONTROLS) {
  const empty = await chromeHasControls(page, width, selector);
  if (empty.length) return empty;
  const r = await page.evaluate((sel) => {
    const min = document.documentElement.getAttribute('data-pointer') === 'coarse' ? 44 : 24;
    return { min, small: window.__chrome(sel).map((el) => ({ el: `${el.tagName.toLowerCase()}.${el.getAttribute('class') || ''}`.slice(0, 60), w: Math.round(el.getBoundingClientRect().width), h: Math.round(el.getBoundingClientRect().height) })).filter((s) => s.w < min || s.h < min) };
  }, selector);
  return r.small.length ? [`targets under ${r.min}px at ${width}px: ${JSON.stringify(r.small)}`] : [];
}

async function zeroViewsRender(page, width) {
  await reopen(page, { panes: 0 });
  const empty = await chromeHasControls(page, width);
  if (empty.length) return empty.map((p) => `${p} with zero open views`);
  const headings = await page.evaluate(() => window.__chrome('h1, h2, h3, h4, h5, h6, [role="heading"]').filter((h) => !(h.textContent || '').trim() && !h.getAttribute('aria-label')).map((h) => h.outerHTML.slice(0, 80)));
  return headings.length ? [`an empty heading with zero open views: ${JSON.stringify(headings)}`] : [];
}

/** At least one control a person can use: drawn, enabled and outside [inert]. A frame whose whole chrome is inert or hidden fails. */
async function chromeIsLive(page, width) {
  const live = await page.evaluate((sel) => window.__chrome(sel).filter((c) => !c.disabled && c.getAttribute('aria-disabled') !== 'true' && !c.closest('[inert]')).length, CONTROLS);
  return live > 0 ? [] : [`no visible, enabled control outside [inert] in the chrome at ${width}px`];
}

// After narrowing the window, focus must end up on something a person can see and use: not <body>, not inside [inert], connected
// and drawn. Other inert chrome is allowed (a frame's closed drawer, shelf or fan stays inert).
async function narrowingKeepsChromeLive(page, width) {
  await resize(page, 1280);
  const none = await chromeHasControls(page, 1280, FOCUSABLE);
  if (none.length) return none;
  const before = await page.evaluate((sel) => {
    const el = window.__chrome(sel).find((c) => !c.disabled && c.getAttribute('aria-disabled') !== 'true' && !c.closest('[inert]'));
    if (!el) return { found: false };
    el.focus();
    return { found: true, landed: document.activeElement === el, desc: `${el.tagName.toLowerCase()}.${el.getAttribute('class') || ''}`.slice(0, 60) };
  }, FOCUSABLE);
  if (!before.found) return ['no enabled control to focus in the chrome at 1280px'];
  if (!before.landed) return [`focus did not land on ${before.desc} at 1280px`];
  try {
    await resize(page, 390);
    const after = await page.evaluate(() => {
      const a = document.activeElement;
      const desc = a ? `${a.tagName.toLowerCase()}.${a.getAttribute('class') || ''}`.slice(0, 60) : 'nothing';
      let state = 'ok';
      if (!a || a === document.body || a === document.documentElement) state = 'body';
      else if (!a.isConnected) state = 'detached';
      else if (a.closest('[inert]')) state = 'inert';
      else {
        const box = a.getBoundingClientRect();
        if (box.width === 0 || box.height === 0 || getComputedStyle(a).visibility === 'hidden') state = 'hidden';
      }
      return { state, desc };
    });
    const problems = [];
    if (after.state === 'body') problems.push('focus dropped to <body> after narrowing from 1280 to 390');
    else if (after.state === 'detached') problems.push(`focus is on a detached element (${after.desc}) after narrowing from 1280 to 390`);
    else if (after.state === 'inert') problems.push(`focus is inside inert content (${after.desc}) after narrowing from 1280 to 390`);
    else if (after.state === 'hidden') problems.push(`focus is on a hidden element (${after.desc}) after narrowing from 1280 to 390`);
    problems.push(...await noHorizontalScroll(page, 390));
    return problems;
  } finally {
    await resize(page, width);
  }
}

/**
 * Frames whose top-left column is narrower than macOS's window buttons at the narrow width (Leaf's 44px strip, Wall's 64px
 * rail, Tint's hidden side at 8px): with the shell's `.traffic` mark on, no visible content of the stage may sit in the
 * buttons' box (--traffic-w × --traffic-h from the window's top-left). The lab draws no buttons, so the mark is put on for
 * the measurement and taken off after.
 */
const NARROW_TOP_LEFT = { dial: 720, leaf: 720, wall: 860, tint: 720 };
async function clearsWindowButtons(page, width) {
  const frame = await page.evaluate(() => document.documentElement.dataset.frame);
  if (!(frame in NARROW_TOP_LEFT) || width > NARROW_TOP_LEFT[frame]) return [];
  await page.evaluate(() => document.querySelector('.shell').classList.add('traffic'));
  await twoFrames(page);
  try {
    const r = await page.evaluate(() => {
      const root = getComputedStyle(document.documentElement);
      const tw = parseFloat(root.getPropertyValue('--traffic-w')), th = parseFloat(root.getPropertyValue('--traffic-h'));
      const hits = [];
      for (const el of document.querySelectorAll('.shell .main *')) {
        if (el.closest('svg') && el.tagName.toLowerCase() !== 'svg') continue;
        const leaf = el.tagName.toLowerCase() === 'svg' || el.children.length === 0;
        if (!leaf || !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
        const b = el.getBoundingClientRect();
        if (b.width < 1 || b.height < 1) continue;
        // An empty overlay that paints nothing (the cable layer with no cables: inset 0, no ink) is not content under the buttons.
        const cs = getComputedStyle(el), clearInk = (c) => c === 'transparent' || /,\s*0\)$|\/\s*0\)$/.test(c);
        const paintsNothing = el.tagName.toLowerCase() === 'div' && !el.textContent.trim() && clearInk(cs.backgroundColor) && cs.backgroundImage === 'none'
          && cs.boxShadow === 'none' && parseFloat(cs.borderTopWidth) + parseFloat(cs.borderLeftWidth) + parseFloat(cs.borderRightWidth) + parseFloat(cs.borderBottomWidth) === 0
          && cs.backdropFilter === 'none' && getComputedStyle(el, '::before').content === 'none' && getComputedStyle(el, '::after').content === 'none';
        if (paintsNothing) continue;
        if (b.left < tw - 0.5 && b.top < th - 0.5 && b.right > 0.5 && b.bottom > 0.5) hits.push(`${el.tagName.toLowerCase()}${el.className && typeof el.className === 'string' ? `.${el.className.split(' ')[0]}` : ''} at ${Math.round(b.left)},${Math.round(b.top)}`);
      }
      return { tw, th, hits: hits.slice(0, 4) };
    });
    if (!(r.tw > 0 && r.th > 0)) return [`--traffic-w/--traffic-h are not set (${r.tw}, ${r.th})`];
    return r.hits.length ? [`under the window buttons (${r.tw}×${r.th}) at ${width}: ${r.hits.join(', ')}`] : [];
  } finally {
    await page.evaluate(() => document.querySelector('.shell').classList.remove('traffic'));
    await twoFrames(page);
  }
}

/** Off macOS (the lab: no window buttons, so WindowBand is 0px tall) a frame still needs a visible `data-window-drag` area for Windows. */
async function dragAreaOffMac(page) {
  const sizes = await page.evaluate(() => [...document.querySelectorAll('.shell [data-window-drag]')].map((el) => { const b = el.getBoundingClientRect(); return b.width >= 8 && b.height >= 8; }));
  return sizes.some(Boolean) ? [] : [`no visible [data-window-drag] area without the window buttons (${sizes.length} marked, all empty)`];
}

// "zero open views renders" goes last: it reopens the lab with no panes, so anything after it would cost a reload.
const SHARED = [['a drag area off macOS', dragAreaOffMac], ['the chrome is live', chromeIsLive], ['no horizontal page scroll', noHorizontalScroll], ['targets big enough', targetsBigEnough], ['narrowing keeps the chrome live', narrowingKeepsChromeLive], ['clears the window buttons', clearsWindowButtons], ['zero open views renders', zeroViewsRender], ['app buttons open their menu from the keyboard', appButtonMenuKeys]];

// ------------------------------------------------------------------ running

const failures = [];

/** Runs one check; a non-empty problem list or a throw is a failure, collected and printed with the rest at the end. True when it passed. */
async function run(where, name, check, page, width) {
  try {
    const problems = await check(page, width);
    if (Array.isArray(problems) && problems.length) throw new Error(problems.join('; '));
    console.log(`ok   ${where} ${name}`);
    return true;
  } catch (e) { failures.push(`${where} ${name}: ${e.message.split('\n')[0]}`); console.log(`FAIL ${where} ${name}`); return false; }
}

const sameUrl = (a, b) => new URL(a).href === new URL(b).href;

/**
 * Runs a visit's checks one after another on its one page. Before each, the page is put back as the visit opened it:
 * - reloaded with the visit's parameters when the last check failed (it may have left anything behind, and one failure must
 *   not poison the next check) or left the lab on another URL (the pane-tag and Liquid Glass cases and "zero open views
 *   renders" reopen it with other parameters, which only a new page load can undo);
 * - otherwise focus is let go, every scrolled box goes back to the start, and the viewport returns to the visit's width
 *   ("narrowing keeps the chrome live" resizes and focuses). No shared check sets an attribute; a frame case that changes
 *   something a later check could read must reopen the lab, which then counts as another URL.
 * A passing run does not reset open menus and popovers, the viewport height or hash-only URL changes; that is safe only because
 * each frame's own case reopens the lab.
 */
function checksOn(where, page, lab, width) {
  let dirty = false;
  const prepare = async () => {
    if (dirty || !sameUrl(page.url(), labUrl(lab))) { await openLab(page, lab); return; }
    await page.evaluate(() => {
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      for (const el of [document.scrollingElement, ...document.querySelectorAll('*')].filter(Boolean)) {
        if (el.scrollLeft) el.scrollLeft = 0;
        if (el.scrollTop) el.scrollTop = 0;
      }
    });
    if ((await page.evaluate(() => window.innerWidth)) !== width) await resize(page, width);
    else await twoFrames(page);
  };
  return async (name, check) => {
    const ok = await run(where, name, async (p, w) => { await prepare(); return check(p, w); }, page, width);
    dirty = !ok;
  };
}

/** A negative control: `check` must find a problem. Finding one is `ok`; finding none is a real failure. */
async function runNegative(name, check) {
  try {
    const problems = await check();
    if (problems.length) { console.log(`ok   selftest negative ${name}`); return; }
    failures.push(`selftest negative ${name}: the check passed on a planted fault`);
  } catch (e) { failures.push(`selftest negative ${name}: ${e.message.split('\n')[0]}`); }
  console.log(`FAIL selftest negative ${name}`);
}

async function newPage(browser, { width, coarse = false, dark = false }) {
  const context = await browser.newContext({ viewport: { width, height: HEIGHT }, hasTouch: coarse, isMobile: false, colorScheme: dark ? 'dark' : 'light' });
  const page = await context.newPage();
  page.on('pageerror', (e) => failures.push(`${page.url()} threw: ${e.message}`));
  await page.addInitScript(installChromeFinder, CHROME);
  await page.routeWebSocket('**/*', (ws) => ws.close());
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== BASE) return route.abort();
    // The lab's apps are the real ones (dev.mini.<dir>), so their icons are the ones their manifests declare, as the host serves them.
    const icon = url.pathname.match(/^\/api\/v1\/apps\/dev\.mini\.([a-z-]+)\/icon$/);
    if (icon && existsSync(`${REPO}/apps/${icon[1]}/icon.svg`)) return route.fulfill({ status: 200, contentType: 'image/svg+xml', path: `${REPO}/apps/${icon[1]}/icon.svg` });
    if (url.pathname.startsWith('/api/')) return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(url.pathname === '/api/v1/relay' ? { status: { state: 'stopped', sessions: 0 } } : []) });
    return route.continue();
  });
  return page;
}

/** Frames whose chrome folds away at rest, also shot open (light only) as <pack>-<width>-light-open.png beside the mock's: what to press in each. */
const OPEN_SHOTS = { dial: { lab: '.dl-hub', mock: '.hub', settle: 650 }, sheet: { lab: '.mt-pin', mock: '[data-do=pin]', settle: 600 } };

/** Mocks that are not ui/mock/designs/<pack>.html on core.js: their page and the localStorage entries that set the mode. */
const MOCK_PAGES = {
  matte: { file: 'ui/mock/matte/index.html', storage: (mode) => ({ 'matte.theme': mode }) },
  // The Tint mock is the plain page; its prefs are JSON under `mini-mock:prefs`, and `look: 2` stops its reset (shell.js).
  tint: { file: 'ui/mock/index.html', storage: (mode) => ({ 'mini-mock:prefs': JSON.stringify({ theme: mode, tint: 'lilac', look: 2, side: 'full', material: 'classic', motion: false }) }) },
};
const mockPage = (pack) => MOCK_PAGES[pack] ?? { file: `ui/mock/designs/${pack}.html`, storage: (mode) => ({ 'mini.core.theme': mode }) };

/** The design mock at the same size; it switches light and dark through localStorage (see mockPage). `open` presses a control first. */
async function shootMock(browser, pack, width, mode, dir, open = null) {
  const page = await browser.newPage({ viewport: { width, height: HEIGHT } });
  try {
    await page.addInitScript((entries) => { try { for (const [k, v] of Object.entries(entries)) localStorage.setItem(k, v); } catch { /* no storage */ } }, mockPage(pack).storage(mode));
    await page.goto(`file://${REPO}/${mockPage(pack).file}`);
    await page.evaluate(() => document.fonts.ready);
    await twoFrames(page);
    if (open) { await page.locator(open.mock).click(); await page.waitForTimeout(open.settle); }
    await page.screenshot({ path: `${dir}/${pack}-${width}-${mode}${open ? '-open' : ''}.mock.png` });
  } finally { await page.close(); }
}

/**
 * One visit: a fresh context and page, closed afterwards. Anything that throws while it is made, while the lab page opens or
 * outside a `run` (a page that never sets `window.__lab`, say) is a failure named `where`, and the run goes on to the next visit.
 */
async function visit(where, browser, opts, body) {
  let page = null;
  try {
    page = await newPage(browser, opts);
    await body(page);
  } catch (e) {
    failures.push(`${where}: ${e.message.split('\n')[0]}`);
    console.log(`FAIL ${where} visit`);
  } finally {
    if (page) await page.context().close().catch(() => {});
  }
}

/** The negative controls: each plants a fault in a fresh classic page and runs the real check on it. */
async function negativeControls(browser) {
  const control = (name, body) => visit(`selftest negative ${name}`, browser, { width: 1280 }, async (page) => {
    await openLab(page, {});
    await body(page);
  });

  await control('3000px element makes the page scroll sideways', async (page) => {
    await page.evaluate(() => {
      const wide = document.createElement('div');
      wide.style.cssText = 'position:absolute;top:0;left:0;width:3000px;height:10px';
      document.body.append(wide);
    });
    await runNegative('3000px element makes the page scroll sideways', () => noHorizontalScroll(page, 1280));
  });

  await control('10x10px button in the chrome fails the target size', async (page) => {
    await page.evaluate((root) => {
      const tiny = document.createElement('button');
      tiny.className = 'selftest-tiny';
      tiny.style.cssText = 'display:block;width:10px;height:10px;padding:0;border:0;background:red';
      document.querySelector(root).append(tiny);
    }, CHROME.root);
    await runNegative('10x10px button in the chrome fails the target size', async () => {
      const problems = await targetsBigEnough(page, 1280);
      return problems.filter((p) => p.includes('selftest-tiny'));
    });
  });

  // A square sheet flush with the window's bottom, painted over the page: its corners and the strip below it are paper, not wall.
  await control('a square sheet with no bottom gap fails the sheet check', async (page) => {
    await page.evaluate(() => {
      const wall = document.createElement('div');
      wall.style.cssText = 'position:fixed;inset:0;z-index:2147483646;background:rgb(40,50,200)';
      const sheet = document.createElement('div');
      sheet.style.cssText = 'position:fixed;left:100px;top:10px;right:10px;bottom:0;z-index:2147483647;background:rgb(250,250,245)';
      document.body.append(wall, sheet);
    });
    await runNegative('a square sheet with no bottom gap fails the sheet check', async () => {
      const problems = await assertSheet(page, { left: 100, inset: 10, radius: 28, wall: 'rgb(40,50,200)', paper: 'rgb(250,250,245)' });
      return problems.some((p) => p.includes('bottom-right corner')) && problems.some((p) => p.includes('strip below')) && !problems.some((p) => p.includes('inside the sheet')) ? problems : [];
    });
  });

  // A bar planted 20px off its place fails the bar geometry check (pure: the sheet's own check on a made-up measurement).
  await runNegative('a bar 20px off its place fails the bar geometry check', async () => {
    const problems = barProblems({ width: 780, height: 64, centre: 0, bottom: SHEET.inset + SHEET.barBottom + 20, trayGap: 38, sheetWidth: 1212 }, false);
    return problems.some((p) => p.includes("bar's bottom")) ? problems : [];
  });

  // Tint: a card with radius 0 fails the card check, and a list with its DOM order swapped fails the order check (both pure).
  await runNegative('a Tint card with radius 0 fails the card check', async () => {
    const box = { left: 256, top: 44, right: 700, bottom: 700, width: 444, height: 656 };
    const strip = { ...box, top: 0, bottom: 44, height: 44 };
    const problems = tintPaneProblems({ strip, body: box, radius: 0, fill: 'rgb(255, 255, 255)' }, 0, 'rgb(255, 255, 255)');
    return problems.some((p) => p.includes('radius')) ? problems : [];
  });
  await runNegative('a Tint list with its DOM order swapped fails the order check', async () => {
    const at = (name, region, top, left) => ({ name, region, top, left });
    const ok = [at('a', 0, 10, 10), at('b', 0, 50, 10), at('c', 1, 0, 300), at('d', 1, 0, 340)];
    if (tintOrderProblems(ok).length) return [];
    const swapped = [ok[1], ok[0], ok[2], ok[3]];
    const interleaved = [ok[0], ok[2], ok[1], ok[3]];
    return [...tintOrderProblems(swapped), ...tintOrderProblems(interleaved)].length >= 2 ? ['planted'] : [];
  });

  await control('a selector matching no control fails the non-empty guard', (page) =>
    runNegative('a selector matching no control fails the non-empty guard', () => chromeHasControls(page, 1280, '.selftest-no-such-control')));

  // The page drops focus to <body> whenever the window is narrower than 800px; only the focus findings count, so a classic shell
  // that is otherwise imperfect at 390 cannot make this control pass for the wrong reason.
  await control('an inert chrome fails the live check', async (page) => {
    await page.evaluate(() => document.querySelector('.shell')?.setAttribute('inert', ''));
    await runNegative('an inert chrome fails the live check', () => chromeIsLive(page, 390));
  });
  await control('focus lost on narrowing fails the narrowing check', async (page) => {
    await page.evaluate(() => {
      window.addEventListener('resize', () => {
        if (window.innerWidth < 800 && document.activeElement instanceof HTMLElement) document.activeElement.blur();
      });
    });
    await runNegative('focus lost on narrowing fails the narrowing check', async () => {
      const problems = await narrowingKeepsChromeLive(page, 1280);
      return problems.filter((p) => p.startsWith('focus ') && p.includes('after narrowing'));
    });
  });
}

/**
 * One unit of work in a browser of its own, closed afterwards whatever happens. A unit that throws, or whose browser was closed
 * under it, is a failure named `label` with the unit's elapsed seconds, and the run goes on to the next unit. Every unit prints its
 * seconds; one over SLOW_UNIT_SECONDS also prints a WARN line, so a frame growing too slow is seen before the browser dies on it.
 */
async function withBrowser(label, unit) {
  const started = Date.now();
  const seconds = () => ((Date.now() - started) / 1000).toFixed(1);
  let browser = null;
  try {
    browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true });
    await unit(browser);
    if (!browser.isConnected()) throw new Error('the browser closed during the unit');
  } catch (e) {
    failures.push(`${label}: unit failed after ${seconds()} seconds: ${e.message.split('\n')[0]}`);
    console.log(`FAIL ${label} unit after ${seconds()} seconds`);
  } finally {
    if (browser) await browser.close().catch(() => {});
    console.log(`unit ${label}: ${seconds()} seconds`);
    if (Date.now() - started > SLOW_UNIT_SECONDS * 1000) console.log(`WARN ${label} took ${seconds()} seconds; a browser here may be closed from outside at about 30`);
  }
}

/** Frames whose mock draws the narrow width with one pane; they get a single-pane visit at 390 (see visitPack). */
const SOLO = new Set(['poster', 'island']);

/**
 * One pack's visits, in two parts so each runs in its own browser well under the ~30 s at which one may be closed from outside:
 * 'wide' is full screen and 1280 light and dark; 'narrow' is 390 light and dark, a single pane at 390 for SOLO frames, then the
 * touch pass.
 */
async function visitPack(browser, { pack, frame }, part) {
  const shots = process.env.FRAME_SHOTS;
  const extras = extraCasesOf(frame);
  if (!CASES[frame]) {
    failures.push(`${pack} ${frame}: no case registered for frame ${frame}`);
    console.log(`FAIL ${pack} ${frame} no case registered for frame ${frame}`);
  }
  const wide = part.startsWith('wide');
  // Dial's wide unit ran about 30 s, so it is split by colour ('wide-light', 'wide-dark'); the other frames keep one 'wide' unit.
  const onlyMode = part === 'wide-light' ? 'light' : part === 'wide-dark' ? 'dark' : null;
  const fsWhere = `${pack} 1280 light`;
  if (wide && onlyMode !== 'dark') await visit(fsWhere, browser, { width: 1280 }, async (page) => {
    await checksOn(fsWhere, page, { pack }, 1280)('full screen releases the window buttons\' room', (p) => fullScreenReleasesRoom(p, pack));
  });
  for (const width of WIDTHS.filter((w) => (w >= 1000) === wide)) {
    for (const mode of ['light', 'dark']) {
      if (onlyMode && mode !== onlyMode) continue;
      const where = `${pack} ${width} ${mode}`;
      const lab = { pack, dark: mode === 'dark' };
      await visit(where, browser, { width, dark: mode === 'dark' }, async (page) => {
        await openLab(page, lab);
        const check = checksOn(where, page, lab, width);
        // Screenshots first, of the page as it opened.
        if (shots) {
          await check('screenshot', async (p) => { await p.screenshot({ path: `${shots}/${pack}-${width}-${mode}.png` }); });
          await check('mock screenshot', () => shootMock(browser, pack, width, mode, shots));
          const open = mode === 'light' ? OPEN_SHOTS[frame] : undefined;
          if (open) {
            await check('open screenshot', async (p) => {
              // A control that is disabled here (the sheet's pin at 390) is not forced: the shot shows the closed state.
              if (await p.locator(open.lab).isEnabled()) await p.locator(open.lab).click();
              await p.waitForTimeout(open.settle);
              await p.screenshot({ path: `${shots}/${pack}-${width}-${mode}-open.png` });
              await p.keyboard.press('Escape');
              await twoFrames(p);
            });
            await check('open mock screenshot', () => shootMock(browser, pack, width, mode, shots, open));
          }
        }
        if (CASES[frame]) await check(`${frame} case`, CASES[frame]);
        // Extra cases test what colour does not change, so they run in light only, at both widths.
        if (mode === 'light') for (const c of extras) await check(`${c} case`, CASES[c]);
        for (const [name, fn] of SHARED) await check(name, fn);
      });
    }
  }
  if (wide) {
    // Tint's strip under a finger at the wide width: see tintWideCoarse.
    if (frame === 'tint' && onlyMode !== 'dark') { await tintWideCoarse(browser, pack); await tintStripWidths(browser, pack); await tintMenuClearOfButtons(browser, pack); }
    return;
  }
  // One pane at 390, light and dark, for frames whose mock draws the narrow width with a single pane (SOLO): the lab's default of
  // two stacked panes cannot be held against that mock. Its screenshots are <pack>-390-light-solo.png and <pack>-390-dark-solo.png.
  if (SOLO.has(frame)) {
    for (const mode of ['light', 'dark']) {
      const solo = `${pack} 390 ${mode} solo`;
      await visit(solo, browser, { width: 390, dark: mode === 'dark' }, async (page) => {
        const lab = { pack, panes: 1, dark: mode === 'dark' };
        await openLab(page, lab);
        const check = checksOn(solo, page, lab, 390);
        if (shots) await check('screenshot', async (p) => { await p.screenshot({ path: `${shots}/${pack}-390-${mode}-solo.png` }); });
        await check('one pane', async (p) => {
          const n = await p.evaluate(() => [...document.querySelectorAll('.shell .pane')].filter((el) => el.getClientRects().length > 0).length);
          return n === 1 ? [] : [`${n} panes with panes=1`];
        });
      });
    }
  }
  // A finger, light at 390 only (see the header): the touch emulation must flip the shell's own reading (html[data-pointer])
  // before the 44px rule means anything.
  const where = `${pack} 390 coarse`;
  await visit(where, browser, { width: 390, coarse: true }, async (touch) => {
    await openLab(touch, { pack });
    const check = checksOn(where, touch, { pack }, 390);
    const coarsePointer = async () => (await isCoarse(touch)) ? [] : ['touch emulation did not make the pointer coarse'];
    await check('pointer is coarse', coarsePointer);
    await check('targets big enough', async (p, w) => (await coarsePointer()).length ? ['skipped: the pointer is not coarse'] : targetsBigEnough(p, w));
    if (CASES[frame]) await check(`${frame} case`, CASES[frame]);
  });
}

/** Tint's strip under a finger at the wide width: its buttons grow to 44px, and the nav box and the pill's balance must grow with them. */
async function tintWideCoarse(browser, pack) {
  {
    const wide = `${pack} 1280 coarse`;
    await visit(wide, browser, { width: 1280, coarse: true }, async (touch) => {
      await openLab(touch, { pack });
      const check = checksOn(wide, touch, { pack }, 1280);
      await check('pointer is coarse', async () => (await isCoarse(touch)) ? [] : ['touch emulation did not make the pointer coarse']);
      await touch.emulateMedia({ reducedMotion: 'reduce' });
      await check('strip, two panes', async (p) => { await twoFrames(p); return [...tintPillProblems(await tintPillsOff(p), 'two panes, coarse'), ...(await tintNavProblems(p))]; });
      await check('strip, one pane', async (p) => { await reopen(p, { panes: 1 }); await p.emulateMedia({ reducedMotion: 'reduce' }); await twoFrames(p); return [...tintPillProblems(await tintPillsOff(p), 'one pane, coarse'), ...(await tintNavProblems(p))]; });
    });
  }
}

/**
 * Tint's browser strip in the narrow panes its CSS has container rules for (tint.css: the name that slides in only from 520px, the
 * address field's floor of 80px under 460px and 36px under 340px, no tab chip under a finger below 460px). A strip never runs wider
 * than its pane and each of its buttons lies inside it, at rest and with the pointer on it, with Back and either Forward and Reload
 * or the More menu that holds them. Without those rules More and More actions sat 44-78px past the card.
 */
async function tintStripWidths(browser, pack) {
  const cases = [
    { name: '390 one pane, finger', width: 390, panes: 1, coarse: true },
    { name: '460 one pane, finger', width: 460, panes: 1, coarse: true },
    { name: '600 two panes', width: 600, panes: 2, coarse: false },
    { name: '600 two panes, finger', width: 600, panes: 2, coarse: true },
  ];
  for (const c of cases) {
    const where = `${pack} strip ${c.name}`;
    await visit(where, browser, { width: c.width, coarse: c.coarse }, async (page) => {
      await openLab(page, { pack, panes: c.panes });
      const check = checksOn(where, page, { pack, panes: c.panes }, c.width);
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await check('strips stay inside their panes', async (p) => {
        await twoFrames(p);
        const problems = [];
        const count = await p.evaluate(() => [...document.querySelectorAll('.shell .tint-strip')].filter((s) => s.getClientRects().length > 0).length);
        let withField = 0;
        for (let i = 0; i < count; i++) {
          const strip = p.locator('.shell .tint-strip').locator('visible=true').nth(i);
          const read = () => strip.evaluate((s) => {
            const box = s.getBoundingClientRect();
            const buttons = [...s.querySelectorAll('button')].filter((b) => b.getClientRects().length > 0).map((b) => ({ name: b.getAttribute('aria-label') || b.getAttribute('data-testid') || b.textContent.trim(), r: b.getBoundingClientRect() }));
            return {
              extra: s.scrollWidth - s.clientWidth,
              out: buttons.filter((b) => b.r.left < box.left - 0.5 || b.r.right > box.right + 0.5).map((b) => `${b.name} ${Math.round(b.r.left)}-${Math.round(b.r.right)} in ${Math.round(box.left)}-${Math.round(box.right)}`),
              field: !!s.querySelector('.tint-field'),
              named: buttons.map((b) => b.name),
            };
          });
          await p.mouse.move(2, 700);
          await twoFrames(p);
          const rest = await read();
          if (rest.field) withField++;
          if (rest.extra > 0) problems.push(`${c.name}: strip ${i} is ${rest.extra}px wider than its pane at rest`);
          for (const o of rest.out) problems.push(`${c.name}: strip ${i} at rest, ${o}`);
          const box = await strip.boundingBox();
          if (box) { await p.mouse.move(box.x + box.width / 2, box.y + box.height / 2); await p.waitForTimeout(450); }
          const hover = await read();
          if (hover.extra > 0) problems.push(`${c.name}: strip ${i} is ${hover.extra}px wider than its pane with the pointer on it`);
          for (const o of hover.out) problems.push(`${c.name}: strip ${i} with the pointer on it, ${o}`);
          if (rest.field) {
            const has = (re) => rest.named.some((n) => re.test(n));
            if (!has(/^Back/)) problems.push(`${c.name}: strip ${i} has no Back button`);
            if (!(has(/^Forward/) && has(/^Reload/)) && !rest.named.includes('band-more') && !has(/^More$/)) problems.push(`${c.name}: strip ${i} lost Forward and Reload and has no More menu for them`);
          }
        }
        if (!withField) problems.push(`${c.name}: no browser strip (address field) was drawn to measure`);
        await p.mouse.move(2, 700);
        return problems;
      });
    });
  }
}

/**
 * Tint's browser More menu in a window about as tall as the menu, beside the macOS window buttons (the lab's mac=1): the kit places a menu at
 * max(8px, ...) of its own height, so a menu as tall as the window sat at y=8 and, opened in the left pane, under the buttons' 80x40.
 * tint.css caps its height, so it scrolls and its top stays below them.
 */
async function tintMenuClearOfButtons(browser, pack) {
  const where = `${pack} 600 menu beside the window buttons`;
  await visit(where, browser, { width: 600 }, async (page) => {
    await openLab(page, { pack, panes: 2, mac: true });
    const check = checksOn(where, page, { pack, panes: 2, mac: true }, 600);
    await check('a More menu as tall as the window stays out from under the window buttons', async (p) => {
      await p.setViewportSize({ width: 600, height: 150 }); // shorter than the lab's 148px More menu plus its margins
      await twoFrames(p);
      const more = p.locator('.shell .tint-strip [data-testid="band-more"]').locator('visible=true').first();
      if (!(await more.count())) return ['no More button in a strip'];
      await more.click();
      await p.waitForTimeout(500);
      const m = await p.evaluate(() => {
        const el = document.querySelector('.mini-menu[role="menu"]');
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return { left: Math.round(r.left), top: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height), scrolls: el.scrollHeight > el.clientHeight, traffic: !!document.querySelector('.shell.traffic') };
      });
      await p.keyboard.press('Escape');
      if (!m) return ['the More menu did not open'];
      const problems = [];
      if (!m.traffic) problems.push('the lab has no window buttons (.shell.traffic) to keep clear of');
      if (m.left < 80 && m.top < 40) problems.push(`the menu at ${m.left},${m.top} ${m.w}x${m.h} lies under the window buttons (80x40)`);
      if (m.top + m.h > 150) problems.push(`the menu at ${m.left},${m.top} ${m.w}x${m.h} runs past the window's bottom edge`);
      return problems;
    });
  });
}

// ------------------------------------------------------------------ full screen
/**
 * macOS hides its window buttons in full screen, so the room kept for them is released there. The lab's `mac=1` makes the shell
 * believe it runs in the macOS desktop (it keeps the room: `.shell.traffic`, `[data-traffic]`); `__lab.fullScreen(on)` is the
 * receiver the desktop calls (`__MINI_SHELL__.fullScreen`, state/fullScreen.ts). Fails when, in full screen, the shell is not
 * laid out exactly as with no window buttons at all (the lab without mac=1): a `.traffic` or `[data-traffic]` mark left, a
 * non-zero --frame-traffic-left/top, or the stage or any part in the shell's top two levels in another box or with another
 * padding; when a frame kept no room to begin with (no mark, both insets 0px: the check would prove nothing); or when leaving
 * full screen does not take the room back. Motion is reduced so no transition is caught half-way.
 */
async function layoutSnapshot(page) {
  // The stage still settles for a few hundred ms after the lab loads (measured: 49px to 44px under Night, even with motion
  // reduced), so a reading counts only once a second one 120ms later agrees; after 3s the last one is used and a diff will show.
  let last = await layoutReading(page);
  for (const end = Date.now() + 3000; Date.now() < end;) {
    await page.waitForTimeout(120);
    const next = await layoutReading(page);
    if (JSON.stringify(next) === JSON.stringify(last)) return next;
    last = next;
  }
  return last;
}

async function layoutReading(page) {
  await twoFrames(page);
  return page.evaluate(() => {
    const shell = document.querySelector('.shell');
    const cs = getComputedStyle(shell);
    const box = (el) => { const b = el.getBoundingClientRect(); const s = getComputedStyle(el); return `${Math.round(b.left)},${Math.round(b.top)} ${Math.round(b.width)}x${Math.round(b.height)} pad ${s.paddingTop} ${s.paddingLeft}`; };
    const parts = {};
    const walk = (el, path, depth) => {
      [...el.children].forEach((c, i) => {
        const key = `${path}>${c.tagName.toLowerCase()}${typeof c.className === 'string' && c.className ? `.${c.className.trim().split(/\s+/)[0]}` : ''}[${i}]`;
        parts[key] = box(c);
        if (depth < 2) walk(c, key, depth + 1);
      });
    };
    walk(shell, '.shell', 1);
    const main = shell.querySelector('.main');
    return {
      traffic: shell.classList.contains('traffic'),
      marks: document.querySelectorAll('[data-traffic]').length,
      left: cs.getPropertyValue('--frame-traffic-left').trim() || '0px',
      top: cs.getPropertyValue('--frame-traffic-top').trim() || '0px',
      main: main ? box(main) : '',
      parts,
    };
  });
}

/**
 * Box strings compared number by number, allowing 1px: two panes splitting an odd stage width round their halves either way
 * (513.5px reads 513 or 514 from one layout to the next). The room the window buttons take is 40px or more, so this cannot
 * hide a release that did not happen.
 */
const sameBox = (a, b) => {
  if (a === b) return true;
  if (a === undefined || b === undefined) return false;
  const na = a.match(/-?\d+(\.\d+)?/g) ?? [], nb = b.match(/-?\d+(\.\d+)?/g) ?? [];
  return na.length === nb.length && na.every((v, i) => Math.abs(Number(v) - Number(nb[i])) <= 1);
};

function layoutDiff(a, b) {
  const out = [];
  if (!sameBox(a.main, b.main)) out.push(`stage ${a.main} vs ${b.main}`);
  for (const k of new Set([...Object.keys(a.parts), ...Object.keys(b.parts)])) if (!sameBox(a.parts[k], b.parts[k])) out.push(`${k}: ${a.parts[k]} vs ${b.parts[k]}`);
  return out;
}

async function fullScreenReleasesRoom(page, pack) {
  const problems = [];
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openLab(page, { pack });
  const plain = await layoutSnapshot(page);
  await openLab(page, { pack, mac: true });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const mac = await layoutSnapshot(page);
  if (!mac.traffic) problems.push('mac=1 did not mark the shell .traffic (the lab did not simulate macOS)');
  if (pack && mac.marks === 0 && mac.left === '0px' && mac.top === '0px') problems.push('on macOS the frame keeps no room for the window buttons, so releasing it proves nothing');
  await page.evaluate(() => window.__lab.fullScreen(true));
  const full = await layoutSnapshot(page);
  if (full.traffic) problems.push('full screen: the shell is still marked .traffic');
  if (full.marks) problems.push(`full screen: ${full.marks} element(s) still carry data-traffic`);
  if (full.left !== '0px' || full.top !== '0px') problems.push(`full screen: --frame-traffic-left/top are ${full.left}/${full.top}, not 0px`);
  const off = layoutDiff(full, plain);
  if (off.length) problems.push(`full screen is not laid out as with no window buttons: ${off.slice(0, 4).join('; ')}`);
  await page.evaluate(() => window.__lab.fullScreen(false));
  const back = await layoutSnapshot(page);
  const lost = layoutDiff(back, mac);
  if (!back.traffic || back.marks !== mac.marks || lost.length) problems.push(`leaving full screen did not take the room back: ${[`traffic ${back.traffic}`, `marks ${back.marks}/${mac.marks}`, ...lost].slice(0, 4).join('; ')}`);
  return problems;
}

/**
 * Where macOS draws the window buttons (crates/mini-desktop/src/macos.rs place_traffic_lights: three 14px buttons from x 20,
 * 20px apart, centred 25px down), so the rect 20..74 × 18..32 at the window's top-left. Under the lab's mac=1, in each state
 * that moves the stage or the chrome next to that corner (the window wide and narrow, Tint's side panel hidden, the
 * "Restored N panes" strip shown), nothing the page paints may meet it: no visible text, and no pixel that differs from the
 * ground the corner shows (a rule, an icon, a field), which catches lines drawn by pseudo-elements and box-shadows. And the
 * strip left of the buttons (x 6, y 25) must be bare: chrome that drags the window, or the window's own ground; never a
 * control (Ruler's disclosure once covered its whole column, so the column could not drag the window).
 */
const LIGHTS = { x: 20, y: 18, w: 54, h: 14 };
async function cornerProblems(page, label) {
  const problems = [];
  await twoFrames(page);
  const words = await page.evaluate(({ x, y, w, h }) => {
    const hit = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (!n.textContent.trim() || n.parentElement?.closest('.lab-bar, [hidden], [inert], .vh, .sr-only')) continue;
      const cs = getComputedStyle(n.parentElement);
      if (cs.visibility !== 'visible' || Number(cs.opacity) === 0 || cs.color === 'rgba(0, 0, 0, 0)') continue;
      const range = document.createRange(); range.selectNodeContents(n);
      for (const r of range.getClientRects()) {
        if (r.width && r.height && r.left < x + w && r.right > x && r.top < y + h && r.bottom > y) { hit.push(`"${n.textContent.trim().slice(0, 30)}" at ${Math.round(r.left)},${Math.round(r.top)}`); break; }
      }
    }
    return hit;
  }, LIGHTS);
  if (words.length) problems.push(`${label}: text under the window buttons: ${words.slice(0, 3).join('; ')}`);
  const png = await page.screenshot({ clip: { x: LIGHTS.x, y: LIGHTS.y, width: LIGHTS.w, height: LIGHTS.h }, animations: 'disabled', caret: 'hide' });
  const odd = await page.evaluate(async (b64) => {
    const img = new Image(); img.src = `data:image/png;base64,${b64}`; await img.decode();
    const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
    const g = c.getContext('2d'); g.drawImage(img, 0, 0);
    const d = g.getImageData(0, 0, c.width, c.height).data;
    const count = new Map();
    for (let i = 0; i < d.length; i += 4) { const k = `${d[i]},${d[i + 1]},${d[i + 2]}`; count.set(k, (count.get(k) ?? 0) + 1); }
    const ground = [...count.entries()].sort((a, b) => b[1] - a[1])[0][0].split(',').map(Number);
    let off = 0, first = null;
    for (let i = 0; i < d.length; i += 4) {
      if (Math.abs(d[i] - ground[0]) + Math.abs(d[i + 1] - ground[1]) + Math.abs(d[i + 2] - ground[2]) > 24) {
        off++; if (!first) { const p = i / 4; first = `${p % c.width},${Math.floor(p / c.width)} rgb(${d[i]},${d[i + 1]},${d[i + 2]}) on rgb(${ground})`; }
      }
    }
    return off ? `${off} px, first ${first}` : '';
  }, png.toString('base64'));
  if (odd) problems.push(`${label}: something is painted under the window buttons (${odd}, offsets inside the button rect)`);
  const grip = await page.evaluate(() => {
    const el = document.elementFromPoint(6, 25);
    if (!el) return 'nothing at 6,25';
    const ctl = el.closest('button, input, select, textarea, a, [role], [tabindex], [contenteditable], .nodrag');
    // The stage's own group role (`.panes`) is not a control: a pane head under the buttons (Dial) is bare drag ground inside it.
    if (ctl && !ctl.matches('.shell, .main, .panes')) return `${ctl.tagName.toLowerCase()}.${String(ctl.className).split(' ')[0]} sits at 6,25, beside the window buttons, where the chrome should be bare`;
    // Bare window ground (the shell or the stage itself, e.g. Tint's 8px margin) neither drags nor takes a press; anything else must drag.
    if (el.matches('.shell, .main, .panes')) return '';
    return el.closest('[data-window-drag], .frame-band, .pop-bar, .tb') ? '' : `${el.tagName.toLowerCase()}.${String(el.className).split(' ')[0]} at 6,25 does not drag the window`;
  });
  if (grip) problems.push(`${label}: ${grip}`);
  return problems;
}

async function nothingUnderWindowButtons(page, pack, frame) {
  const problems = [];
  await page.emulateMedia({ reducedMotion: 'reduce' });
  for (const resume of [false, true]) {
    await openLab(page, { pack, mac: true, resume });
    if (resume && !(await page.evaluate(() => !!document.querySelector('.resume-strip')))) { problems.push('resume=1 did not show the resume strip'); continue; }
    const tag = resume ? 'restored strip, ' : '';
    for (const width of [1280, 640]) {
      await resize(page, width);
      problems.push(...await cornerProblems(page, `${tag}${width}`));
      if (frame === 'tint' && width === 1280) {
        const btn = page.locator('[data-tint-side-btn]').first();
        if (await btn.count()) {
          await btn.click();
          await twoFrames(page);
          if (await page.evaluate(() => document.documentElement.getAttribute('data-tint-side') !== 'hidden')) problems.push(`${tag}the Sidebar button did not hide Tint's side panel`);
          else problems.push(...await cornerProblems(page, `${tag}${width} side panel hidden`));
          await btn.click();
          await twoFrames(page);
        } else problems.push('no Tint Sidebar button ([data-tint-side-btn])');
      }
    }
  }
  return problems;
}

const selftest = process.env.FRAME_SELFTEST === '1' && process.env.FRAME_SKIP_SELFTEST !== '1';
let frames = [];
await withBrowser(selftest ? 'lab probe and classic self-test' : 'lab probe', async (browser) => {
  await visit('lab probe (listing the frames)', browser, { width: 1280 }, async (probe) => {
    await openLab(probe, {});
    frames = await probe.evaluate(() => window.__lab.frames);
  });
  if (selftest) {
    await visit('selftest classic 1280', browser, { width: 1280 }, async (page) => {
      await openLab(page, {});
      const check = checksOn('selftest classic 1280', page, {}, 1280);
      for (const [name, fn] of SHARED.filter(([n]) => n === 'no horizontal page scroll' || n === 'zero open views renders')) await check(name, fn);
    });
    await visit('selftest classic 1280 light', browser, { width: 1280 }, async (page) => {
      await checksOn('selftest classic 1280 light', page, {}, 1280)('full screen releases the window buttons\' room', (p) => fullScreenReleasesRoom(p, undefined));
    });
  }
});
if (PACKS) frames = frames.filter((f) => PACKS.includes(f.pack));
if (selftest) await withBrowser('negative controls', negativeControls);

console.log(`${frames.length} frames`);
if (process.env.FRAME_SHOTS) mkdirSync(process.env.FRAME_SHOTS, { recursive: true });
for (const entry of frames) {
  for (const part of entry.frame === 'dial' ? ['wide-light', 'wide-dark'] : ['wide']) {
    await withBrowser(`pack ${entry.pack} ${part.replace('-', ' ')}`, (browser) => visitPack(browser, entry, part));
  }
  await withBrowser(`pack ${entry.pack} narrow`, (browser) => visitPack(browser, entry, 'narrow'));
  // Its own browser: the corner pass loads the lab four to six times, and a browser here may be closed from outside at about 30 s.
  await withBrowser(`corner ${entry.pack}`, (browser) => visit(`${entry.pack} 1280 light`, browser, { width: 1280 }, async (page) => {
    await checksOn(`${entry.pack} 1280 light`, page, { pack: entry.pack }, 1280)('nothing under the window buttons', (p) => nothingUnderWindowButtons(p, entry.pack, entry.frame));
  }));
}
console.log(`frames shard ${PACKS ? PACKS.join(',') : 'all packs'}: ${((Date.now() - STARTED) / 1000).toFixed(1)} seconds`);
if (failures.length) { console.error(`\n${failures.length} failed:\n${failures.join('\n')}`); process.exit(1); }
