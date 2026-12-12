// Switching theme with options set, in a real browser (run through apps/editor/test/run-browser.mjs like the other frame tests).
// With a picked accent, Increase contrast and Compact density on, in dark, every theme is switched to from every other theme
// through the Theme pack control in Settings (all 90 ordered pairs, walked as one closed tour so each switch starts where the
// last one ended). After each switch the window must be what a fresh load of the target theme with the same options is: the
// root's attributes and inline style, the body's attributes, the stylesheets the shell adds, the tokens as they resolve, the
// shell's classes and the parts it draws. Anything a theme leaves behind (an attribute, an inline measure, a stylesheet, a
// class) shows up as a difference and is printed with both values.
//
// One thing is meant to stay: a pack's sidebar placement is applied once, when the pack is chosen, and is the person's from
// then on (state/packLayout.ts), so Mini's own look keeps the rail a rail pack set. The fresh load a switch is compared with
// therefore starts with the sidebar as the switch left it.
//
// The tour is cut into legs, each in a browser of its own: on some machines a headless Chrome is closed from outside about
// 30 seconds after it starts. The runner kills this file after 90 s.
import { chromium } from 'playwright-core';

const STARTED = Date.now();
const BASE = process.env.TEST_BASE_URL;
const PACKS = ['classic', 'night', 'shapes', 'spine', 'pearl', 'dial', 'pencil', 'poster', 'matte', 'tint'];
/** Non-default options, as the shell keeps them on this device. */
const OPTIONS = { 'mini.accent': '"pink"', 'mini.contrast': '"more"', 'mini.density': '"compact"' };
const WANT = { 'data-accent': 'pink', 'data-contrast': 'more', 'data-density': 'compact' };
const LEG = 30;
const failures = [];
const fail = (name, why) => { failures.push(`${name}: ${why}`); console.log(`FAIL ${name}: ${why}`); };

/** A closed walk over every ordered pair of packs once (Hierholzer on the complete directed graph). */
function tour(nodes) {
  const out = new Map(nodes.map((n) => [n, nodes.filter((m) => m !== n)]));
  const stack = [nodes[0]], walk = [];
  while (stack.length) {
    const at = stack[stack.length - 1], next = out.get(at);
    if (next.length) stack.push(next.pop()); else walk.push(stack.pop());
  }
  return walk.reverse();
}

async function newPage(browser, pack, collapsed = false) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, colorScheme: 'dark', reducedMotion: 'reduce' });
  await context.addInitScript(({ entries, pack, collapsed }) => {
    try {
      if (sessionStorage.getItem('__seeded')) return; // a switch made on this page must survive its own reloads
      localStorage.setItem('mini.onboarded', '1'); localStorage.setItem('mini.firstRunSeen', 'true');
      for (const [k, v] of Object.entries(entries)) localStorage.setItem(k, v);
      if (pack !== 'classic') localStorage.setItem('mini.themePack', JSON.stringify(pack));
      localStorage.setItem('mini.sidebarCollapsed', JSON.stringify(collapsed));
      sessionStorage.setItem('__seeded', '1');
    } catch { /* no storage */ }
  }, { entries: OPTIONS, pack, collapsed });
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  page.on('pageerror', (e) => failures.push(`${pack} threw: ${e.message}`));
  await page.routeWebSocket('**/*', (ws) => ws.close());
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== BASE || url.pathname.startsWith('/apps/')) return route.abort(); // no host behind this server: an app's page is not part of the check
    if (url.pathname.startsWith('/api/')) return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(url.pathname === '/api/v1/relay' ? { status: { state: 'stopped', sessions: 0 } } : url.pathname === '/api/v1/settings' ? {} : []) });
    return route.continue();
  });
  // No `pack` in the address: the lab would set it over what storage holds.
  await page.goto(`${BASE}/lab/frames/index.html?panes=1&dark=1`, { timeout: 45000 });
  await page.waitForFunction(() => window.__lab, undefined, { timeout: 20000 });
  await page.evaluate(() => document.fonts.ready);
  await page.evaluate(() => window.__lab.store.navigate('settings'));
  await page.getByRole('button', { name: 'Appearance', exact: true }).first().click();
  await page.waitForSelector('select[aria-label="Theme pack"]');
  return { context, page };
}

/** What a theme can leave behind, read off the page. */
const snap = (page) => page.evaluate(() => {
  const de = document.documentElement;
  const attrs = {}; for (const a of de.attributes) if (a.name !== 'style') attrs[a.name] = a.name === 'class' ? [...de.classList].sort().join(' ') : a.value;
  const inline = {}; for (let i = 0; i < de.style.length; i++) { const p = de.style[i]; inline[p] = de.style.getPropertyValue(p); }
  const body = {}; for (const a of document.body.attributes) body[a.name] = a.value;
  const sheets = [...document.querySelectorAll('head style[id], head link[rel=stylesheet][id]')].map((s) => s.id).sort();
  const cs = getComputedStyle(de), tokens = {};
  for (const t of ['sys-accent', 'accent-fill', 'on-accent', 'focus-ring', 'ground', 'raised', 'side', 'desk', 'wash', 'field', 'ink', 'muted', 'faint', 'hair', 'r-md', 'row', 'hit']) tokens[t] = cs.getPropertyValue(`--${t}`).trim();
  const shell = document.querySelector('.shell');
  const parts = shell ? [...shell.children].map((c) => `${c.tagName.toLowerCase()}.${String(c.className).split(' ')[0]}`).sort() : [];
  return { attrs, inline, body, sheets, tokens, shellClass: shell ? [...shell.classList].sort().join(' ') : null, parts, packCss: document.getElementById('mini-theme-pack')?.textContent.length ?? 0 };
});
const diff = (a, b, path = '') => {
  if (typeof a !== 'object' || a === null || typeof b !== 'object' || b === null) return a === b ? [] : [`${path}: ${JSON.stringify(a)} after the switch, ${JSON.stringify(b)} on a fresh load`];
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].flatMap((k) => diff(a[k], b[k], path ? `${path}.${k}` : k));
};
/** The page settles over a frame or two (a pack's file and its frame's code load, measures are written): wait until it matches, or give up. */
async function settled(page, to) {
  let last = [];
  for (const until = Date.now() + 2500; Date.now() < until;) {
    const collapsed = await page.evaluate(() => localStorage.getItem('mini.sidebarCollapsed') === 'true');
    last = diff(await snap(page), fresh[key(to, collapsed)]);
    if (!last.length) return last;
    await page.waitForTimeout(60);
  }
  return last;
}

if (!BASE) throw new Error('TEST_BASE_URL is not set: run this through apps/editor/test/run-browser.mjs');
const launch = () => chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true });

// 1. A fresh load of each theme with the options on, the sidebar expanded and collapsed: what every switch to it must equal.
const fresh = {};
const key = (pack, collapsed) => `${pack} ${collapsed ? 'collapsed' : 'expanded'}`;
{
  // The first load of a just-started server builds the page's modules; the loads after it are side by side.
  const browser = await launch();
  try { const { context } = await newPage(browser, 'classic'); await context.close(); } finally { await browser.close(); }
  console.log(`unit first load: ${((Date.now() - STARTED) / 1000).toFixed(1)} seconds`);
}
for (const collapsed of [false, true]) {
  const started = Date.now();
  const browser = await launch();
  try {
    await Promise.all(PACKS.map(async (pack) => {
      const { context, page } = await newPage(browser, pack, collapsed);
      const want = { ...WANT, ...(pack === 'classic' ? {} : { 'data-theme-pack': pack }) };
      await page.waitForFunction((want) => Object.entries(want).every(([k, v]) => document.documentElement.getAttribute(k) === v), want).catch(() => fail(`fresh ${key(pack, collapsed)}`, `the options are not on the root: wanted ${JSON.stringify(want)}`));
      let a = await snap(page);
      for (let i = 0; i < 20; i++) { await page.waitForTimeout(100); const b = await snap(page); if (!diff(a, b).length) break; a = b; }
      fresh[key(pack, collapsed)] = a;
      await context.close();
    }));
  } finally { await browser.close(); }
  console.log(`unit fresh loads, sidebar ${collapsed ? 'collapsed' : 'expanded'}: ${((Date.now() - started) / 1000).toFixed(1)} seconds`);
}

// 2. The tour, a leg at a time.
const walk = tour(PACKS);
let done = 0;
for (let start = 0; start < walk.length - 1; start += LEG) {
  const legStarted = Date.now();
  const browser = await launch();
  try {
    const { page } = await newPage(browser, walk[start]);
    let bad = 0;
    for (let i = start; i < Math.min(start + LEG, walk.length - 1); i++) {
      const from = walk[i], to = walk[i + 1];
      await page.locator('select[aria-label="Theme pack"]').first().selectOption(to === 'classic' ? '' : to);
      const left = await settled(page, to);
      if (!left.length) { done++; continue; }
      fail(`${from} -> ${to}`, left.join(' | '));
      // What one theme leaves behind stays through the switches after it: three are enough to name it, and the file has 90 s.
      if (++bad === 3) { console.log(`leg stopped after ${bad} failures; the switches after step ${i + 1} of this leg were not made`); break; }
    }
  } catch (e) { fail(`leg from step ${start}`, e.message.split('\n')[0]); }
  finally { await browser.close(); }
  console.log(`unit switches ${start + 1} to ${Math.min(start + LEG, walk.length - 1)}: ${((Date.now() - legStarted) / 1000).toFixed(1)} seconds`);
}
console.log(`${done} of ${walk.length - 1} theme switches equal a fresh load`);
console.log(`${((Date.now() - STARTED) / 1000).toFixed(1)} seconds`);
if (failures.length) { console.error(`\n${failures.length} failed:\n${failures.join('\n')}`); process.exit(1); }
console.log('theme switches: no FAIL');
