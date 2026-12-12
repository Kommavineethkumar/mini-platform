// First paint with a theme pack (index.html's inline script, bootPacks.ts, applyThemePack): with the shell's bundle held back, the
// page that is on screen must already be the page the bundle settles on. For every built-in pack, light and dark, and the
// "system" scheme under a dark OS:
//   - the root carries the pack's marks (data-theme-pack, data-frame, ...), the dark class and the pack's stylesheet;
//   - every token the pack sets resolves to what it resolves to once the bundle has run;
//   - the painted centre of the first frame (a screenshot) is not Classic's (242,242,243 light, 17,17,18 dark).
// It fails against a shell that only applies the pack from the bundle (the first frame is then Classic's colours).
// It builds the shell and serves the build (the dev server paints no styles until the entry module has run, so it cannot show
// a first frame): run by the browser-test runner, pnpm --filter @mini/shell test:browser. Needs no host: the shell ends on its
// "cannot reach its host" panel, which is drawn in the pack's ground.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { build, preview } from 'vite';
import { decodePng, px } from '../../../tools/visual-gate/lib/png.mjs';

const OUT = mkdtempSync(join(tmpdir(), 'mini-first-paint-'));
await build({ root: process.cwd(), logLevel: 'silent', build: { outDir: OUT, emptyOutDir: true } });
const server = await preview({ root: process.cwd(), logLevel: 'silent', build: { outDir: OUT }, preview: { host: '127.0.0.1', port: 0 } });
const BASE = `http://127.0.0.1:${server.httpServer.address().port}`;
const PACKS = ['night', 'shapes', 'spine', 'pearl', 'dial', 'pencil', 'poster', 'matte', 'tint'];
const CLASSIC = { light: [242, 242, 243], dark: [17, 17, 18] };
const TOKENS = ['--ground', '--raised', '--raised2', '--desk', '--side', '--wash', '--field', '--ink', '--muted', '--faint', '--hair', '--r-md'];
const failures = [];

/** What the page says about itself right now. Runs in the page. */
const read = () => {
  const h = document.documentElement, cs = getComputedStyle(h);
  const probe = document.createElement('i'); probe.style.cssText = 'position:fixed;width:0;height:0;background:var(--ground)'; document.body.appendChild(probe);
  const ground = getComputedStyle(probe).backgroundColor; probe.remove();
  return {
    pack: h.getAttribute('data-theme-pack'), frame: h.getAttribute('data-frame'), dark: h.classList.contains('dark'), scheme: h.style.colorScheme,
    marks: [...h.attributes].map((a) => a.name).filter((n) => /^data-(pack|fo)-/.test(n)).sort().join(','),
    sheet: !!document.getElementById('mini-theme-pack'), ground,
    tokens: Object.fromEntries(window.__TOKENS.map((t) => [t, cs.getPropertyValue(t).trim()])),
  };
};
const near = (a, b, tol = 2) => a.length === 3 && b.length === 3 && a.every((v, i) => Math.abs(v - b[i]) <= tol);

async function visit(browser, pack, theme, os) {
  const label = `${pack} ${theme}${theme === 'system' ? ` (OS ${os})` : ''}`;
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, colorScheme: os });
  try {
    const page = await ctx.newPage();
    await page.addInitScript(({ pack, theme, tokens }) => {
      window.__TOKENS = tokens;
      try {
        if (!sessionStorage.getItem('__seeded')) {
          sessionStorage.setItem('__seeded', '1');
          localStorage.setItem('mini.onboarded', 'true');
          localStorage.setItem('mini.themePack', JSON.stringify(pack));
          localStorage.setItem('mini.theme', JSON.stringify(theme));
        }
      } catch { /* a sandboxed frame has no storage */ }
    }, { pack, theme, tokens: TOKENS });
    // Hold the entry module back: the page on screen is what the HTML alone paints.
    let release; const held = new Promise((r) => { release = r; });
    await page.route('**/assets/index-*.js', async (route) => { await held; await route.continue(); });
    await page.routeWebSocket('**/*', (ws) => ws.close());
    await page.goto(`${BASE}/`, { waitUntil: 'commit' });
    // The stylesheet blocks the first paint: once the body has its colour the page has been painted without the bundle.
    await page.waitForFunction(() => !!document.body && getComputedStyle(document.body).backgroundColor !== 'rgba(0, 0, 0, 0)', null, { timeout: 8000 });
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    const early = await page.evaluate(read);
    const shot = decodePng(await page.screenshot());
    const earlyPx = px(shot, 640, 400);
    release();
    await page.waitForFunction(() => !!window.__MINI_SHELL__ && !document.getElementById('boot-shell'), null, { timeout: 8000 });
    await page.waitForTimeout(150);
    const settled = await page.evaluate(read);

    const dark = theme === 'dark' || (theme === 'system' && os === 'dark');
    const bad = [];
    if (early.pack !== pack) bad.push(`first frame has data-theme-pack=${early.pack}, expected ${pack}`);
    if (!early.sheet) bad.push('first frame has no pack stylesheet');
    if (early.dark !== dark) bad.push(`first frame dark=${early.dark}, expected ${dark}`);
    for (const k of ['pack', 'frame', 'dark', 'scheme', 'marks', 'ground']) if (early[k] !== settled[k]) bad.push(`${k}: first frame ${JSON.stringify(early[k])}, settled ${JSON.stringify(settled[k])}`);
    for (const t of TOKENS) if (early.tokens[t] !== settled.tokens[t]) bad.push(`${t}: first frame "${early.tokens[t]}", settled "${settled.tokens[t]}"`);
    const classic = CLASSIC[dark ? 'dark' : 'light'];
    if (near(earlyPx, classic, 1)) bad.push(`first painted frame is Classic's ${earlyPx.join(',')}`);
    if (bad.length) failures.push(`${label}: ${bad.join('; ')}`); else console.log(`ok  ${label}  first frame ${earlyPx.join(',')}`);
  } catch (e) {
    failures.push(`${label}: ${e.message.split('\n')[0]}`);
  } finally {
    await ctx.close().catch(() => {});
  }
}

// A headless Chrome can be closed from outside soon after it starts (see frames.browser.mjs): one browser per pack.
for (const pack of PACKS) {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true });
  try {
    await visit(browser, pack, 'light', 'light');
    await visit(browser, pack, 'dark', 'light');
    await visit(browser, pack, 'system', 'dark');
  } finally { await browser.close(); }
}
await server.close();
rmSync(OUT, { recursive: true, force: true });
if (failures.length) { console.error(`\n${failures.length} failure(s):\n${failures.map((f) => `  - ${f}`).join('\n')}`); process.exit(1); }
console.log(`first paint: ${PACKS.length * 3} cases ok`);
