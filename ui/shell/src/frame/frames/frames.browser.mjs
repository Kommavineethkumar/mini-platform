// Visits every theme frame in the frames lab (lab/frames) and runs the checks every frame must pass, then that frame's own case.
// A frame is visited when a built-in pack names it and it is registered in FRAMES; the lab lists them in `window.__lab.frames`.
// With no frame registered this prints "0 frames" and passes. FRAME_SHOTS=<dir> writes <pack>-<width>-<mode>.png and, from the
// design mock, <pack>-<width>-<mode>.mock.png.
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
// FRAME_PACKS=<id,id> visits only those packs (unset: all). The runner kills a file after 90 s, so package.json runs the harness
// as three shards, frames.<shard>.browser.mjs, each setting FRAME_PACKS and importing this file; only the first keeps
// FRAME_SELFTEST's checks (the others set FRAME_SKIP_SELFTEST=1), so they run once. FRAME_SELFTEST=1 (exactly "1") also
// runs two checks on the classic shell, then negative controls that must each find a planted fault (a 3000px-wide element, a
// 10x10px button in the chrome, a selector matching no control, an inert chrome, focus lost when the window narrows); a control
// that finds nothing is a failure, one that finds it prints "ok". A frame's extra cases (`CASES['<frame> <what>']`, e.g. `lamp
// liquid`, which turns Liquid Glass on through the lab's `material` parameter) run in light only, at both widths.
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const STARTED = Date.now();
const BASE = process.env.TEST_BASE_URL;
const PACKS = process.env.FRAME_PACKS ? process.env.FRAME_PACKS.split(',').map((p) => p.trim()).filter(Boolean) : null;
const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '../../../../..');
const WIDTHS = [1280, 390];
const HEIGHT = 800;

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

/** A pane tag (`tagSel`) is drawn on each pane when two are open and on none when one is (the lab's `panes` parameter). */
async function assertTagSplit(page, tagSel) {
  const problems = [];
  const count = () => page.evaluate((s) => window.__chrome(s).length, tagSel);
  await reopen(page, { panes: 2 });
  const two = await count();
  if (two !== 2) problems.push(`${two} pane tags with two panes open, not 2`);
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
  problems.push(...await assertMoreActions(page, width));
  return problems;
};

/** The strip's "More actions" (the default top bar's menu): one, drawn, enabled and wholly inside the window at every width. */
async function assertMoreActions(page, width) {
  const found = await page.evaluate(() => window.__chrome('.lamp-strip button[aria-label="More actions"]').map((b) => {
    const r = b.getBoundingClientRect();
    return { inView: r.left >= 0 && r.right <= window.innerWidth && r.top >= 0 && r.bottom <= window.innerHeight, live: !b.disabled && !b.closest('[inert]') };
  }));
  if (found.length !== 1) return [`${found.length} "More actions" controls drawn in the strip at ${width}px, not 1`];
  if (!found[0].inView) return [`the strip's "More actions" is not wholly inside the window at ${width}px`];
  if (!found[0].live) return [`the strip's "More actions" is disabled or inert at ${width}px`];
  return assertMoreMenu(page, width);
}

/** Open the strip's "More actions": its menu lists the lab Browser's declared actions (ui/shell/lab/frames/main.tsx); Escape closes it and returns focus to the button. */
async function assertMoreMenu(page, width) {
  const button = page.locator('.lamp-strip button[aria-label="More actions"]');
  await button.click();
  const menu = page.locator('[role="menu"]');
  try { await menu.waitFor({ state: 'visible', timeout: 3000 }); } catch { return [`the strip's "More actions" opened no menu at ${width}px`]; }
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

const labUrl = ({ pack, dark = false, panes, working = false, material }) => {
  const q = new URLSearchParams();
  if (pack) q.set('pack', pack);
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

// "zero open views renders" goes last: it reopens the lab with no panes, so anything after it would cost a reload.
const SHARED = [['the chrome is live', chromeIsLive], ['no horizontal page scroll', noHorizontalScroll], ['targets big enough', targetsBigEnough], ['narrowing keeps the chrome live', narrowingKeepsChromeLive], ['zero open views renders', zeroViewsRender]];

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
    if (url.pathname.startsWith('/api/')) return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(url.pathname === '/api/v1/relay' ? { status: { state: 'stopped', sessions: 0 } } : []) });
    return route.continue();
  });
  return page;
}

/** The design mock at the same size; it switches light and dark through localStorage "mini.core.theme" (ui/mock/core/core.js). */
async function shootMock(browser, pack, width, mode, dir) {
  const page = await browser.newPage({ viewport: { width, height: HEIGHT } });
  try {
    await page.addInitScript((theme) => { try { localStorage.setItem('mini.core.theme', theme); } catch { /* no storage */ } }, mode);
    await page.goto(`file://${REPO}/ui/mock/designs/${pack}.html`);
    await page.evaluate(() => document.fonts.ready);
    await twoFrames(page);
    await page.screenshot({ path: `${dir}/${pack}-${width}-${mode}.mock.png` });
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

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true });
try {
  let frames = [];
  await visit('lab probe (listing the frames)', browser, { width: 1280 }, async (probe) => {
    await openLab(probe, {});
    frames = await probe.evaluate(() => window.__lab.frames);
  });
  if (PACKS) frames = frames.filter((f) => PACKS.includes(f.pack));

  if (process.env.FRAME_SELFTEST === '1' && process.env.FRAME_SKIP_SELFTEST !== '1') {
    await visit('selftest classic 1280', browser, { width: 1280 }, async (page) => {
      await openLab(page, {});
      const check = checksOn('selftest classic 1280', page, {}, 1280);
      for (const [name, fn] of SHARED.filter(([n]) => n === 'no horizontal page scroll' || n === 'zero open views renders')) await check(name, fn);
    });
    await negativeControls(browser);
  }

  console.log(`${frames.length} frames`);
  const shots = process.env.FRAME_SHOTS;
  if (shots) mkdirSync(shots, { recursive: true });
  for (const { pack, frame } of frames) {
    const extras = extraCasesOf(frame);
    if (!CASES[frame]) {
      failures.push(`${pack} ${frame}: no case registered for frame ${frame}`);
      console.log(`FAIL ${pack} ${frame} no case registered for frame ${frame}`);
    }
    for (const width of WIDTHS) {
      for (const mode of ['light', 'dark']) {
        const where = `${pack} ${width} ${mode}`;
        const lab = { pack, dark: mode === 'dark' };
        await visit(where, browser, { width, dark: mode === 'dark' }, async (page) => {
          await openLab(page, lab);
          const check = checksOn(where, page, lab, width);
          // Screenshots first, of the page as it opened.
          if (shots) {
            await check('screenshot', async (p) => { await p.screenshot({ path: `${shots}/${pack}-${width}-${mode}.png` }); });
            await check('mock screenshot', () => shootMock(browser, pack, width, mode, shots));
          }
          if (CASES[frame]) await check(`${frame} case`, CASES[frame]);
          // Extra cases test what colour does not change, so they run in light only, at both widths.
          if (mode === 'light') for (const c of extras) await check(`${c} case`, CASES[c]);
          for (const [name, fn] of SHARED) await check(name, fn);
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
} finally {
  await browser.close();
}
console.log(`frames shard ${PACKS ? PACKS.join(',') : 'all packs'}: ${((Date.now() - STARTED) / 1000).toFixed(1)} seconds`);
if (failures.length) { console.error(`\n${failures.length} failed:\n${failures.join('\n')}`); process.exit(1); }
