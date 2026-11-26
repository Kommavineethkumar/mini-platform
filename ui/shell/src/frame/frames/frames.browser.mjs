// Visits every theme frame in the frames lab (lab/frames) and runs the checks every frame must pass, then that frame's own case.
// A frame is visited when a built-in pack names it and it is registered in FRAMES; the lab lists them in `window.__lab.frames`.
// With no frame registered this prints "0 frames" and passes. FRAME_SELFTEST=1 runs two shared checks on the classic shell instead,
// to prove the checks work. FRAME_SHOTS=<dir> writes <pack>-<width>-<mode>.png and, from the design mock, <pack>-<width>-<mode>.mock.png.
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const BASE = process.env.TEST_BASE_URL;
const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '../../../../..');
const WIDTHS = [1280, 390];
const HEIGHT = 800;

/** One case per frame id, run after the shared checks' page is loaded: `(page, width) => Promise<void>`. A frame's task adds its own here. */
const CASES = {};

// "Chrome" is everything in the shell outside the app iframes: every element inside `.shell` except an `iframe`, anything inside
// `.pbody` (the pane body that holds an app's view) and the screen-reader-only and skip-link helpers. A frame's switcher, lists,
// pane heads and bands all satisfy this without knowing about the harness.
const CHROME = { root: '.shell', appContent: 'iframe, .pbody', helpers: '.sr-only, .skip' };

/** Installs `window.__chrome(selector)` in every page: the chrome's elements matching `selector` that are drawn on screen. */
const installChromeFinder = (chrome) => {
  window.__chrome = (selector) => [...document.querySelectorAll(`${chrome.root} ${selector}`)].filter((el) => {
    if (el.matches(chrome.appContent) || el.closest(chrome.appContent) || el.closest(chrome.helpers)) return false;
    const box = el.getBoundingClientRect();
    return box.width > 0 && box.height > 0 && getComputedStyle(el).visibility !== 'hidden';
  });
};

const labUrl = ({ pack, dark = false, panes, working = false }) => {
  const q = new URLSearchParams();
  if (pack) q.set('pack', pack);
  if (dark) q.set('dark', '1');
  if (panes !== undefined) q.set('panes', String(panes));
  if (working) q.set('working', '1');
  return `${BASE}/lab/frames/index.html?${q}`;
};

async function openLab(page, opts) {
  await page.goto(labUrl(opts));
  await page.waitForFunction(() => window.__lab);
  await page.waitForTimeout(250);
}

/** The lab's own URL again with some parameters replaced. */
const reopen = (page, change) => {
  const q = new URL(page.url()).searchParams;
  return openLab(page, { pack: q.get('pack') ?? undefined, dark: q.get('dark') === '1', panes: q.has('panes') ? Number(q.get('panes')) : undefined, working: q.get('working') === '1', ...change });
};

// ------------------------------------------------------------------ the checks every frame passes: (page, width)

async function noHorizontalScroll(page, width) {
  const m = await page.evaluate(() => ({ doc: document.documentElement.scrollWidth, body: document.body.scrollWidth, inner: window.innerWidth }));
  assert.ok(m.doc <= m.inner && m.body <= m.inner, `the page scrolls sideways at ${width}px: ${JSON.stringify(m)}`);
}

// 24px for a mouse and 44px when the page runs under a coarse pointer (the kit sets html[data-pointer] from `(pointer: coarse)`).
async function targetsBigEnough(page, width) {
  const small = await page.evaluate(() => {
    const min = document.documentElement.getAttribute('data-pointer') === 'coarse' ? 44 : 24;
    return { min, small: window.__chrome('[data-do], button, a').map((el) => ({ el: `${el.tagName.toLowerCase()}.${el.className}`.slice(0, 60), w: Math.round(el.getBoundingClientRect().width), h: Math.round(el.getBoundingClientRect().height) })).filter((s) => s.w < min || s.h < min) };
  });
  assert.deepEqual(small.small, [], `targets under ${small.min}px at ${width}px`);
}

async function zeroViewsRender(page, width) {
  await reopen(page, { panes: 0 });
  const m = await page.evaluate(() => {
    const empty = window.__chrome('h1, h2, h3, h4, h5, h6, [role="heading"]').filter((h) => !(h.textContent || '').trim() && !h.getAttribute('aria-label'));
    return { controls: window.__chrome('[data-do], button, a').length, empty: empty.map((h) => h.outerHTML.slice(0, 80)) };
  });
  assert.ok(m.controls > 0, `no chrome with zero open views at ${width}px`);
  assert.deepEqual(m.empty, [], 'an empty heading with zero open views');
}

// Narrowing the window must not leave chrome inert or focus outside the document.
async function narrowingKeepsChromeLive(page, width) {
  await page.setViewportSize({ width: 1280, height: HEIGHT });
  await page.waitForTimeout(150);
  await page.evaluate(() => window.__chrome('button, a')[0]?.focus());
  try {
    await page.setViewportSize({ width: 390, height: HEIGHT });
    await page.waitForTimeout(250);
    const m = await page.evaluate((root) => ({
      inert: [...document.querySelectorAll(`${root} *`)].filter((el) => el.inert || el.closest('[inert]')).length,
      focusInBody: document.body.contains(document.activeElement),
    }), CHROME.root);
    assert.equal(m.inert, 0, 'chrome left inert after narrowing from 1280 to 390');
    assert.ok(m.focusInBody, 'focus left the document after narrowing from 1280 to 390');
  } finally {
    await page.setViewportSize({ width, height: HEIGHT });
  }
}

const SHARED = [['no horizontal page scroll', noHorizontalScroll], ['targets big enough', targetsBigEnough], ['zero open views renders', zeroViewsRender], ['narrowing keeps the chrome live', narrowingKeepsChromeLive]];

// ------------------------------------------------------------------ running

const failures = [];
async function run(where, name, check, page, width) {
  try { await check(page, width); console.log(`ok   ${where} ${name}`); } catch (e) { failures.push(`${where} ${name}: ${e.message.split('\n')[0]}`); console.log(`FAIL ${where} ${name}`); }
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
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${dir}/${pack}-${width}-${mode}.mock.png` });
  } finally { await page.close(); }
}

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true });
try {
  const probe = await newPage(browser, { width: 1280 });
  await openLab(probe, {});
  const frames = await probe.evaluate(() => window.__lab.frames);
  await probe.close();

  if (process.env.FRAME_SELFTEST) {
    const page = await newPage(browser, { width: 1280 });
    await openLab(page, {});
    for (const [name, check] of SHARED.filter(([n]) => n === 'no horizontal page scroll' || n === 'zero open views renders')) await run('selftest classic 1280', name, check, page, 1280);
    await page.close();
  }

  console.log(`${frames.length} frames`);
  const shots = process.env.FRAME_SHOTS;
  if (shots) mkdirSync(shots, { recursive: true });
  for (const { pack, frame } of frames) {
    for (const width of WIDTHS) {
      for (const mode of ['light', 'dark']) {
        const where = `${pack} ${width} ${mode}`;
        const page = await newPage(browser, { width, dark: mode === 'dark' });
        try {
          await openLab(page, { pack, dark: mode === 'dark' });
          if (CASES[frame]) await run(where, `${frame} case`, CASES[frame], page, width);
          for (const [name, check] of SHARED) { await openLab(page, { pack, dark: mode === 'dark' }); await run(where, name, check, page, width); }
          if (shots) {
            await openLab(page, { pack, dark: mode === 'dark' });
            await page.screenshot({ path: `${shots}/${pack}-${width}-${mode}.png` });
            await shootMock(browser, pack, width, mode, shots);
          }
        } finally { await page.context().close(); }
      }
    }
    // A finger: the touch emulation must flip the shell's own reading (html[data-pointer]) before the 44px rule means anything.
    const touch = await newPage(browser, { width: 390, coarse: true });
    try {
      await openLab(touch, { pack });
      assert.equal(await touch.evaluate(() => document.documentElement.getAttribute('data-pointer')), 'coarse', 'touch emulation did not make the pointer coarse');
      await run(`${pack} 390 coarse`, 'targets big enough', targetsBigEnough, touch, 390);
    } finally { await touch.context().close(); }
  }
} finally {
  await browser.close();
}
if (failures.length) { console.error(`\n${failures.length} failed:\n${failures.join('\n')}`); process.exit(1); }
