// Visits every theme frame in the frames lab (lab/frames) and runs the checks every frame must pass, then that frame's own case.
// A frame is visited when a built-in pack names it and it is registered in FRAMES; the lab lists them in `window.__lab.frames`.
// With no frame registered this prints "0 frames" and passes. FRAME_SHOTS=<dir> writes <pack>-<width>-<mode>.png and, from the
// design mock, <pack>-<width>-<mode>.mock.png.
//
// Every frame is visited at 1280 and 390 wide, light and dark. A frame with no entry in CASES fails once ("no case registered").
// The shared checks, and what each one fails on:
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
// Each check returns a list of problems; `run` turns a non-empty list (or a throw) into a failure. Each visit (a fresh context and
// lab page for one pack, width and mode) runs inside `visit`: a page that fails to load or a visit that throws is a failure named
// for that visit, and the run goes on to the next one. All failures are printed at the end. FRAME_SELFTEST=1 (exactly "1") also
// runs two checks on the classic shell, then negative controls that must each find a planted fault (a 3000px-wide element, a
// 10x10px button in the chrome, a selector matching no control, focus lost when the window narrows); a control that finds nothing
// is a failure, one that finds it prints "ok".
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const BASE = process.env.TEST_BASE_URL;
const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '../../../../..');
const WIDTHS = [1280, 390];
const HEIGHT = 800;

/** One case per frame id, run on a freshly loaded lab page: `(page, width) => Promise<string[]>` (problems). A frame's task adds its own here. */
const CASES = {};

/** A box in viewport pixels, or null when nothing matches. Runs in the page. */
const boxOf = (page, selector) => page.evaluate((s) => {
  const el = document.querySelector(s);
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return { left: r.left, top: r.top, width: r.width, height: r.height };
}, selector);
const near = (a, b, tol = 1) => Math.abs(a - b) <= tol;

// Lamp (Night): a 44px rail, a 42px strip (52 under a finger), 32px rail buttons (44 under a finger: the mock's 40 is under the
// 44px floor the shared check holds every frame to), and a 2px light under the current title that follows it to another title.
CASES.lamp = async (page) => {
  const problems = [];
  const coarse = (await page.evaluate(() => document.documentElement.getAttribute('data-pointer'))) === 'coarse';
  const rail = await boxOf(page, '.lamp-rail');
  const strip = await boxOf(page, '.lamp-strip');
  if (!rail) problems.push('no .lamp-rail');
  else if (!near(rail.width, 44)) problems.push(`rail is ${rail.width}px wide, not 44`);
  const stripH = coarse ? 52 : 42;
  if (!strip) problems.push('no .lamp-strip');
  else if (!near(strip.height, stripH)) problems.push(`strip is ${strip.height}px tall, not ${stripH}`);
  const btn = coarse ? 44 : 32;
  const sizes = await page.$$eval('.lamp-rb', (els) => els.map((e) => { const r = e.getBoundingClientRect(); return [r.width, r.height]; }));
  if (!sizes.length) problems.push('no rail buttons');
  for (const [w, h] of sizes) if (!near(w, btn) || !near(h, btn)) { problems.push(`a rail button is ${w}x${h}, not ${btn}`); break; }

  const lampMatchesTitle = async (when) => {
    const light = await boxOf(page, '.lamp-light');
    const title = await boxOf(page, '.lamp-hit[aria-current="true"] > span');
    if (!light || !title) { problems.push(`${when}: no lamp or no current title`); return; }
    if (!near(light.height, 2)) problems.push(`${when}: lamp is ${light.height}px tall, not 2`);
    if (!near(light.left, title.left)) problems.push(`${when}: lamp starts at ${light.left}, the current title at ${title.left}`);
  };
  await page.waitForTimeout(700); // the lamp's glide (.5s) has settled
  await lampMatchesTitle('at load');
  const other = await page.$('.lamp-hit:not([aria-current="true"])');
  if (!other) problems.push('only one title in the strip, so switching cannot be checked');
  else {
    await other.click();
    await page.waitForTimeout(700);
    await lampMatchesTitle('after switching tabs');
  }
  return problems;
};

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

const labUrl = ({ pack, dark = false, panes, working = false }) => {
  const q = new URLSearchParams();
  if (pack) q.set('pack', pack);
  if (dark) q.set('dark', '1');
  if (panes !== undefined) q.set('panes', String(panes));
  if (working) q.set('working', '1');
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
  return openLab(page, { pack: q.get('pack') ?? undefined, dark: q.get('dark') === '1', panes: q.has('panes') ? Number(q.get('panes')) : undefined, working: q.get('working') === '1', ...change });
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

const SHARED = [['no horizontal page scroll', noHorizontalScroll], ['targets big enough', targetsBigEnough], ['zero open views renders', zeroViewsRender], ['narrowing keeps the chrome live', narrowingKeepsChromeLive]];

// ------------------------------------------------------------------ running

const failures = [];

/** Runs one check; a non-empty problem list or a throw is a failure, collected and printed with the rest at the end. */
async function run(where, name, check, page, width) {
  try {
    const problems = await check(page, width);
    if (Array.isArray(problems) && problems.length) throw new Error(problems.join('; '));
    console.log(`ok   ${where} ${name}`);
  } catch (e) { failures.push(`${where} ${name}: ${e.message.split('\n')[0]}`); console.log(`FAIL ${where} ${name}`); }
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

  if (process.env.FRAME_SELFTEST === '1') {
    await visit('selftest classic 1280', browser, { width: 1280 }, async (page) => {
      await openLab(page, {});
      for (const [name, check] of SHARED.filter(([n]) => n === 'no horizontal page scroll' || n === 'zero open views renders')) await run('selftest classic 1280', name, check, page, 1280);
    });
    await negativeControls(browser);
  }

  console.log(`${frames.length} frames`);
  const shots = process.env.FRAME_SHOTS;
  if (shots) mkdirSync(shots, { recursive: true });
  for (const { pack, frame } of frames) {
    if (!CASES[frame]) {
      failures.push(`${pack} ${frame}: no case registered for frame ${frame}`);
      console.log(`FAIL ${pack} ${frame} no case registered for frame ${frame}`);
    }
    for (const width of WIDTHS) {
      for (const mode of ['light', 'dark']) {
        const where = `${pack} ${width} ${mode}`;
        const lab = { pack, dark: mode === 'dark' };
        // Each check opens the lab page afresh inside its own `run`, so a page that fails to load fails that check by name.
        const fresh = (check) => async (page, w) => { await openLab(page, lab); return check(page, w); };
        await visit(where, browser, { width, dark: mode === 'dark' }, async (page) => {
          if (CASES[frame]) await run(where, `${frame} case`, fresh(CASES[frame]), page, width);
          for (const [name, check] of SHARED) await run(where, name, fresh(check), page, width);
          if (shots) {
            await run(where, 'screenshot', fresh(async (p) => { await p.screenshot({ path: `${shots}/${pack}-${width}-${mode}.png` }); }), page, width);
            await run(where, 'mock screenshot', () => shootMock(browser, pack, width, mode, shots), page, width);
          }
        });
      }
    }
    // A finger, light at 390 only (see the header): the touch emulation must flip the shell's own reading (html[data-pointer])
    // before the 44px rule means anything.
    const where = `${pack} 390 coarse`;
    await visit(where, browser, { width: 390, coarse: true }, async (touch) => {
      await openLab(touch, { pack });
      const coarsePointer = async () => (await touch.evaluate(() => document.documentElement.getAttribute('data-pointer'))) === 'coarse' ? [] : ['touch emulation did not make the pointer coarse'];
      await run(where, 'pointer is coarse', coarsePointer, touch, 390);
      await run(where, 'targets big enough', async (p, w) => (await coarsePointer()).length ? ['skipped: the pointer is not coarse'] : targetsBigEnough(p, w), touch, 390);
      if (CASES[frame]) await run(where, `${frame} case`, async (p, w) => { await openLab(p, { pack }); return CASES[frame](p, w); }, touch, 390);
    });
  }
} finally {
  await browser.close();
}
if (failures.length) { console.error(`\n${failures.length} failed:\n${failures.join('\n')}`); process.exit(1); }
