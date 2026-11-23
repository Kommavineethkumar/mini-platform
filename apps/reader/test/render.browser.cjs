// Real Chrome, real pdf.js, real Reader UI; only the Mini shell (@mini/sdk) is mocked.
// Run from the app directory with `pnpm test:browser` (set CHROME_PATH if needed). SHOTS=<dir> also saves screenshots.
const { chromium } = require('playwright-core');
const assert = require('node:assert/strict');
const { readFileSync, mkdirSync } = require('node:fs');
const { join } = require('node:path');

(async () => {
  if (!process.env.TEST_BASE_URL) throw new Error('Run via pnpm test:browser');
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true });
  const page = await browser.newPage({ viewport: { width: 1000, height: 760 } });
  const shots = process.env.SHOTS; if (shots) mkdirSync(shots, { recursive: true });
  const shot = async (name) => { if (shots) await page.screenshot({ path: join(shots, `${name}.png`) }); };
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !m.text().startsWith('[vite]')) errors.push(m.text()); }); // the dev server's HMR socket is blocked on purpose
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url());
    if (url.origin === process.env.TEST_BASE_URL) return route.continue();
    return route.abort();
  });
  await page.routeWebSocket('**/*', (ws) => ws.close());
  const fixtures = { 'docs/structured.pdf': 'structured-fixture.pdf', 'docs/columns.pdf': 'two-column-fixture.pdf' };
  await page.exposeFunction('__fixture', (path) => readFileSync(join(__dirname, 'fixtures', fixtures[path] ?? 'missing')).toString('base64'));
  await page.addInitScript(() => { window.__workers = 0; const W = window.Worker; window.Worker = function (...a) { window.__workers++; return new W(...a); }; });
  await page.route('**/sdk/js/src/index.ts', (r) => r.fulfill({ contentType: 'text/javascript', body: `
    const events = {}; window.__handlers = {}; window.__sent = []; window.__saved = []; window.__title = [];
    window.__emit = (name, v) => (events[name] || []).forEach((f) => f(v));
    let prefs = { mode: 'auto', hdr: false, view: 'auto', fontPx: 19, lineHeight: 1.7, zoom: 1 };
    const clean = (p) => { prefs = { ...prefs, ...p }; return prefs; };
    export const mini = {
      theme: 'light', view: { params: {}, slot: 'full-page' }, ready: async () => {},
      on: (n, f) => { (events[n] ||= []).push(f); return () => { events[n] = events[n].filter((x) => x !== f); }; },
      handle: (id, f) => { window.__handlers[id] = f; return () => { delete window.__handlers[id]; }; },
      ui: { setTitle: (t, s) => window.__title.push([t, s]), toast: (t) => window.__sent.push(['toast', t]) },
      intents: { initial: () => null, send: async (r) => { window.__sent.push([r.intent, r.data]); return { ok: true, handler: 'x' }; } },
      fs: {
        stat: async (p) => ({ kind: 'file', size: (await window.__fixture(p.replace('\${workspace}/', ''))).length * 3 / 4 | 0, mtime: 1 }),
        read: async (p) => window.__fixture(p.replace('\${workspace}/', '')),
      },
      typed: () => ({ call: async (name, a) => {
        if (name === 'reader.library.list.v1') return { documents: [] };
        if (name === 'reader.prefs.get.v1') return { prefs };
        if (name === 'reader.prefs.save.v1') return { prefs: clean(a) };
        if (name === 'reader.progress.save.v1') { window.__saved.push(a); return { saved: a }; }
        throw new Error('unexpected ' + name);
      } }),
    };` }));

  await page.goto(`${process.env.TEST_BASE_URL}/`);
  await page.getByRole('heading', { name: 'Reader' }).waitFor();

  // ---- open a workspace PDF -------------------------------------------------------------------------------
  await page.getByLabel('Workspace PDF path').fill('docs/structured.pdf');
  await page.getByLabel('Workspace PDF path').press('Enter');
  await page.waitForSelector('.page.drawn', { timeout: 20000 });
  assert.equal(await page.evaluate(() => window.__workers), 1, 'pdf.js parses in one blob worker');
  const ink = await page.$eval('.page canvas', (c) => { const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i] < 128) n++; return n; });
  assert.ok(ink > 500, `the canvas has drawn text (${ink} dark pixels)`);
  await page.waitForFunction(() => document.querySelectorAll('.textLayer span').length > 3);
  assert.match(await page.locator('.textLayer').first().innerText(), /Structured Reflow Fixture/, 'selectable text layer');
  assert.equal(await page.locator('.reader').getAttribute('data-view'), 'page');
  await shot('01-page-light');

  // ---- glass toolbar -------------------------------------------------------------------------------------
  const glass = await page.evaluate(() => {
    const bar = document.querySelector('[role=toolbar]'); const f = bar.querySelector('.lg-filter');
    const cs = getComputedStyle(f);
    return { layers: ['.lg-filter', '.lg-overlay', '.lg-specular'].every((s) => bar.querySelector(s)), blur: cs.backdropFilter || cs.webkitBackdropFilter, top: bar.getBoundingClientRect().top, ctl: [...bar.querySelectorAll('button')].every((b) => b.getAttribute('aria-label')) };
  });
  assert.ok(glass.layers && /blur\(7px\)/.test(glass.blur) && glass.top > 0 && glass.ctl, JSON.stringify(glass));
  await page.evaluate(() => { document.documentElement.dataset.material = 'liquid'; document.documentElement.dataset.contrast = 'more'; });
  const accessibleGlass = await page.evaluate(() => {
    const overlay = getComputedStyle(document.querySelector('.lg-overlay'));
    const ctx = document.createElement('canvas').getContext('2d');
    ctx.fillStyle = overlay.backgroundColor; ctx.fillRect(0, 0, 1, 1);
    return { filter: getComputedStyle(document.querySelector('.lg-filter')).display, alpha: ctx.getImageData(0, 0, 1, 1).data[3], opacity: overlay.opacity };
  });
  assert.equal(accessibleGlass.filter, 'none', 'increased contrast disables the toolbar blur');
  assert.equal(accessibleGlass.alpha, 255, 'increased contrast uses an opaque reading surface');
  assert.equal(accessibleGlass.opacity, '1');
  await page.evaluate(() => { document.querySelector('.lg-overlay').style.forcedColorAdjust = 'none'; });
  await page.emulateMedia({ forcedColors: 'active' });
  const forcedGlass = await page.evaluate(() => {
    const probe = document.createElement('div'); probe.style.background = 'Canvas'; document.body.appendChild(probe);
    const result = [getComputedStyle(document.querySelector('.lg-overlay')).backgroundColor, getComputedStyle(probe).backgroundColor];
    probe.remove(); return result;
  });
  assert.equal(forcedGlass[0], forcedGlass[1], 'forced colors override the increased-contrast tint');
  await page.emulateMedia({ forcedColors: 'none' });
  await page.evaluate(() => { delete document.documentElement.dataset.contrast; });

  // ---- the agent's actions run against the real parsed PDF ----------------------------------------------
  const text = await page.evaluate(() => window.__handlers['reader.text.v1']({}));
  assert.equal(text.pageCount, 1);
  assert.match(text.pages[0].text, /def add\(a, b\):\n {2}return a \+ b/);
  assert.match(text.pages[0].text, /E = mc\^2/);
  const search = await page.evaluate(() => window.__handlers['reader.search.v1']({ query: 'monospace' }));
  assert.ok(search.total >= 1 && search.hits[0].page === 1);
  const cite = await page.evaluate(() => window.__handlers['reader.cite.v1']({ page: 1, quote: 'Small caption text' }));
  assert.match(cite.text, /^\[Structured Reflow Fixture, p\. 1\] “Small caption text”$/);
  const info = await page.evaluate(() => window.__handlers['reader.info.v1']({}));
  assert.equal(info.hasText, true); assert.equal(info.view, 'page');
  assert.equal((await page.evaluate(() => window.__title.at(-1)))[0], 'Structured Reflow Fixture');

  // ---- reflow --------------------------------------------------------------------------------------------
  await page.keyboard.press('r');
  await page.waitForSelector('article.reflow');
  assert.equal(await page.locator('.reader').getAttribute('data-view'), 'reflow');
  assert.equal(await page.locator('article.reflow').getAttribute('aria-label'), 'Structured Reflow Fixture, reading view');
  assert.equal(await page.locator('article h1').textContent(), 'Structured Reflow Fixture', 'the document retains its h1');
  await page.waitForFunction(() => document.querySelector('article h3.rh')?.innerText === 'Structured Reflow Fixture');
  const titleHeadings = page.locator('article :is(h1,h2,h3,h4):not(.sr)').filter({ hasText: /^Structured Reflow Fixture$/ });
  assert.equal(await titleHeadings.count(), 1, 'a title already in the document is not visually repeated');
  assert.match(await page.locator('article pre code').innerText(), /def add\(a, b\):\n {2}return a \+ b/);
  assert.equal(await page.locator('article [role=region][aria-label=Table] table tr:first-child td').count(), 3, 'a table keeps its three columns (this fixture has no bold header row)');
  assert.equal(await page.locator('article ul li, article ol li').count() > 0, true);
  assert.equal(await page.locator('article section[aria-label="Page 1"]').count(), 1);
  await shot('02-reflow-light');

  // A- / A+ and line spacing
  const fs = () => page.$eval('article.reflow', (a) => parseFloat(getComputedStyle(a).fontSize));
  assert.equal(await fs(), 19);
  await page.getByRole('button', { name: 'Larger text' }).click();
  assert.equal(await fs(), 21);
  await page.keyboard.press('-'); await page.keyboard.press('-');
  assert.equal(await fs(), 17);
  const lh = () => page.$eval('article.reflow', (a) => parseFloat(getComputedStyle(a).lineHeight) / parseFloat(getComputedStyle(a).fontSize));
  assert.ok(Math.abs(await lh() - 1.7) < 0.01);
  await page.keyboard.press('l'); assert.ok(Math.abs(await lh() - 2.0) < 0.01);
  await page.keyboard.press('l'); assert.ok(Math.abs(await lh() - 1.45) < 0.01);
  await page.waitForFunction(() => window.__announce !== 0, null, { timeout: 100 }).catch(() => {});

  // ---- modes: Light / Dark / Sepia / HDR, and Mini theme sync ------------------------------------------
  const read = () => page.evaluate(() => { const r = document.querySelector('.reader'); const a = document.querySelector('article.reflow'); return { mode: r.dataset.reading, hdr: r.dataset.hdr, bg: getComputedStyle(a).backgroundColor, ink: getComputedStyle(a).color }; });
  assert.deepEqual((await read()).mode, 'light');
  await page.evaluate(() => window.__emit('theme', 'dark'));
  assert.equal((await read()).mode, 'dark', 'auto follows the Mini theme');
  await page.evaluate(() => window.__emit('theme', 'light'));
  await page.getByRole('button', { name: 'Appearance' }).click();
  const dialog = page.getByRole('dialog', { name: 'Appearance' });
  await dialog.getByRole('radio', { name: 'Sepia' }).click();
  let s = await read(); assert.equal(s.mode, 'sepia'); assert.equal(s.bg, 'rgb(244, 236, 216)'); assert.equal(s.ink, 'rgb(62, 47, 30)');
  await page.evaluate(() => window.__emit('theme', 'dark'));
  assert.equal((await read()).mode, 'sepia', 'an explicit mode beats the Mini theme');
  const geom = await page.evaluate(() => ({ vh: innerHeight, html: document.documentElement.getBoundingClientRect().top, reader: document.querySelector('.reader').getBoundingClientRect().height, bar: document.querySelector('[role=toolbar]').getBoundingClientRect().top }));
  assert.equal(geom.html, 0, 'jumping to a page must not scroll the document root');
  assert.equal(geom.reader, geom.vh); assert.ok(geom.bar >= 8, `the glass bar stays put while a popover is open (${geom.bar})`);
  await shot('03-reflow-sepia-appearance');
  await dialog.getByRole('radio', { name: 'Dark' }).click();
  s = await read(); assert.equal(s.mode, 'dark'); assert.equal(s.bg, 'rgb(26, 26, 26)'); assert.equal(s.ink, 'rgb(230, 230, 230)');
  await dialog.getByRole('switch', { name: 'HDR contrast' }).click();
  assert.equal((await read()).hdr, 'on');
  await page.waitForTimeout(250); // let the switch finish sliding
  await shot('04-reflow-dark-hdr');
  await page.keyboard.press('Escape');
  assert.equal(await page.getByRole('dialog', { name: 'Appearance' }).count(), 0);
  await page.getByRole('button', { name: 'Reading view (reflow)' }).click(); // back to pages
  await page.waitForSelector('.page.drawn');
  const filters = await page.$eval('.page canvas', (c) => getComputedStyle(c).filter);
  assert.match(filters, /invert\(0\.85\)/, 'dark is a filter on the drawn canvas'); assert.match(filters, /contrast/, 'HDR layers on top');
  await shot('05-page-dark-hdr');
  await page.keyboard.press('h');
  await page.getByRole('button', { name: 'Appearance' }).click();
  await page.getByRole('dialog', { name: 'Appearance' }).getByRole('radio', { name: 'Light' }).click();
  assert.equal(await page.$eval('.page canvas', (c) => getComputedStyle(c).filter), 'none', 'Light leaves the canvas untouched');
  await page.keyboard.press('Escape');

  // ---- find + sidebar ------------------------------------------------------------------------------------
  await page.keyboard.press('Control+f');
  await page.getByRole('textbox', { name: 'Find in PDF' }).fill('quoted');
  await page.getByRole('tab', { name: /Results/ }).waitFor();
  await page.waitForFunction(() => /1 of 1/.test(document.querySelector('.findbar .count')?.textContent ?? '')); // find is debounced
  assert.equal(await page.locator('.results li button').count(), 1);
  await page.keyboard.press('Escape'); await page.keyboard.press('Escape'); await page.keyboard.press('Escape');

  // ---- narrow pane auto-reflows (an explicit Pages/Reflow choice would win, so go back to Auto) -----------------
  await page.getByRole('button', { name: 'Appearance' }).click();
  await page.getByRole('radiogroup', { name: 'View' }).getByRole('radio', { name: 'Auto' }).click();
  await page.keyboard.press('Escape');
  await page.setViewportSize({ width: 390, height: 760 });
  await page.waitForSelector('article.reflow');
  assert.equal(await page.locator('.reader').getAttribute('data-view'), 'reflow', 'auto view reflows when the pane is narrow');
  const overflow = await page.evaluate(() => { const s = document.querySelector('.stage'); return s.scrollWidth - s.clientWidth; });
  assert.ok(overflow <= 1, `no horizontal scroll at phone width (${overflow})`);
  await shot('06-phone-reflow');
  await page.setViewportSize({ width: 1000, height: 760 });
  await page.waitForSelector('.page.drawn');

  // ---- two columns, and sending to the Agent / Notes -----------------------------------------------------
  await page.evaluate(() => window.__handlers['reader.open.v1']({ path: 'docs/columns.pdf' }));
  const cols = await page.evaluate(() => window.__handlers['reader.text.v1']({ path: 'docs/columns.pdf' }));
  assert.ok(cols.pages[0].text.indexOf('Left column sentence 8') < cols.pages[0].text.indexOf('Right column sentence 1'));
  await page.waitForSelector('.page.drawn');
  await page.getByRole('button', { name: 'More' }).click();
  await page.getByRole('menuitem', { name: /Ask the Agent/ }).click();
  await page.getByRole('button', { name: 'More' }).click();
  await page.getByRole('menuitem', { name: /to Notes/ }).click();
  const sent = await page.evaluate(() => window.__sent);
  assert.equal(sent.find(([i]) => i === 'ask.agent')[1].attachments[0].text.includes('Left column sentence 1'), true);
  assert.match(sent.find(([i]) => i === 'create.note')[1].text, /^\[Generic Two Column Reading Order Fixture With A Spanning Title, p\. 1\]/);
  assert.ok((await page.evaluate(() => window.__saved)).some((s) => s.path === 'docs/columns.pdf' && s.page === 1 && s.pages === 1), 'reading position is saved');

  // ---- a bad path and a non-PDF are explained, not thrown into the void ------------------------------------
  const bad = await page.evaluate(() => window.__handlers['reader.text.v1']({ path: '../x.pdf' }).catch((e) => e.message));
  assert.match(bad, /leaves the active workspace/);
  assert.deepEqual(errors, [], 'no console or page errors');
  console.log('Reader browser checks passed');
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
