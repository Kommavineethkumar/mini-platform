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
  const fixtures = { 'docs/structured.pdf': 'structured-fixture.pdf', 'docs/columns.pdf': 'two-column-fixture.pdf', 'docs/viewer.pdf': 'viewer-fixture.pdf', 'docs/long.pdf': 'long-fixture.pdf' };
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
  assert.equal(await page.locator('article h1').innerText(), 'Structured Reflow Fixture', 'the document title is the one h1');
  await page.waitForFunction(() => document.querySelector('article h3.rh')?.innerText === 'Structured Reflow Fixture'); // first frame: content-visibility sections lay out lazily
  assert.equal(await page.locator('article h3.rh').count(), 1, 'a level-2 heading is an h3 under the title');
  assert.match(await page.locator('article pre code').innerText(), /def add\(a, b\):\n {2}return a \+ b/);
  const table = page.locator('article [role=region][aria-label=Table] table');
  assert.equal(await table.locator('tr:first-child > *').count(), 3, 'a table keeps its three columns');
  assert.equal(await table.locator('tr:first-child th[scope=col]').count(), 3, 'the bold (Helvetica-Bold) first row is a header row');
  assert.equal(await table.locator('tr:first-child td').count(), 0, 'no body cells in the header row');
  assert.deepEqual(await table.locator('tr:first-child th').allInnerTexts(), ['Feature', 'Status', 'Notes']);
  assert.equal(await table.locator('tr:nth-child(2) td').count(), 3, 'body rows keep their three columns');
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

  // ---- page geometry: mixed sizes, a rotated page, a broken page and a long document -----------------------
  // Read from the source this suite runs against (plain CommonJS cannot import the TypeScript), so the two cannot drift.
  const LIVE_PAGES = Number(/^export const LIVE_PAGES = (\d+);$/m.exec(readFileSync(join(__dirname, '../src/view/renderQueue.ts'), 'utf8'))?.[1]);
  assert.ok(LIVE_PAGES > 0, 'LIVE_PAGES is read from src/view/renderQueue.ts');
  // The pages `nearestPages` (PageScroller.tsx) keeps live around `centre`: it takes centre - d before centre + d, so with
  // an even count one more page below than above (12: centre - 6 .. centre + 5), shifted inwards at either end of the
  // document so the window keeps its size.
  const liveWindow = (centre, pages) => {
    const lo = Math.max(1, Math.min(centre - Math.ceil((LIVE_PAGES - 1) / 2), pages - LIVE_PAGES + 1));
    return [lo, Math.min(pages, lo + LIVE_PAGES - 1)];
  };
  const openDoc = (path, pg) => page.evaluate(([p, n]) => window.__handlers['reader.open.v1']({ path: p, ...(n ? { page: n } : {}) }), [path, pg]);
  const goto = (pg) => page.evaluate((n) => window.__handlers['reader.goto.v1']({ page: n }), pg);
  const readerInfo = () => page.evaluate(() => window.__handlers['reader.info.v1']({}));
  const frames = (n) => page.evaluate((k) => new Promise((done) => { let i = 0; const f = () => (++i >= k ? done() : requestAnimationFrame(f)); f(); }), n);
  const scrollTop = () => page.evaluate(() => document.querySelector('.stage').scrollTop);
  const paneHeight = () => page.evaluate(() => document.querySelector('.stage').clientHeight);
  // The page under the top of the pane (below its chrome inset): the first page whose box ends below that line.
  const topPage = () => page.evaluate(() => {
    const s = document.querySelector('.stage');
    const y = s.getBoundingClientRect().top + (parseFloat(getComputedStyle(s).scrollPaddingTop) || 0) + 2;
    const hit = [...document.querySelectorAll('.page[data-page]')].find((p) => p.getBoundingClientRect().bottom > y);
    return hit ? Number(hit.dataset.page) : null;
  });
  const rectOf = (n) => page.evaluate((k) => { const r = document.querySelector(`.page[data-page="${k}"]`)?.getBoundingClientRect(); return r ? { w: r.width, h: r.height, x: r.x, y: r.y } : null; }, n);
  const inkOf = (n) => page.evaluate((k) => {
    const c = document.querySelector(`.page[data-page="${k}"] canvas`);
    if (!c || !c.width) return 0;
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let ink = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i] < 128) ink++;
    return ink;
  }, n);
  const mounted = () => page.evaluate(() => [...document.querySelectorAll('.page[data-page]')].filter((p) => p.childElementCount > 0).length);
  const pictures = () => page.evaluate(() => ({
    canvases: [...document.querySelectorAll('.page canvas')].filter((c) => c.width > 0).length,
    drawn: document.querySelectorAll('.page.drawn').length,
    maxPage: Math.max(0, ...[...document.querySelectorAll('.page[data-page]')].map((p) => Number(p.dataset.page))),
  }));
  const pagesOutside = (lo, hi) => page.evaluate(([a, b]) => [...document.querySelectorAll('.page[data-page]')].filter((p) => Number(p.dataset.page) < a || Number(p.dataset.page) > b).filter((p) => (p.querySelector('canvas')?.width ?? 0) > 0 || p.classList.contains('drawn')).map((p) => p.dataset.page), [lo, hi]);
  const topOf = (pgNo) => page.waitForFunction(async (n) => {
    const s = document.querySelector('.stage');
    if (!s) return false;
    const y = s.getBoundingClientRect().top + (parseFloat(getComputedStyle(s).scrollPaddingTop) || 0) + 2;
    const hit = [...document.querySelectorAll('.page[data-page]')].find((p) => p.getBoundingClientRect().bottom > y);
    return !!hit && Number(hit.dataset.page) === n;
  }, pgNo, { timeout: 20000 });

  // mixed sizes: equal width, different heights; a rotated page is laid out landscape
  await openDoc('docs/viewer.pdf');
  await page.waitForSelector('.page[data-page="1"].drawn', { timeout: 20000 });
  assert.equal(await page.locator('.page[data-page]').count(), 5, 'the viewer fixture has five page boxes');
  await page.waitForFunction(() => { const a = document.querySelector('.page[data-page="1"]').getBoundingClientRect(), b = document.querySelector('.page[data-page="2"]').getBoundingClientRect(); return b.height < a.height - 20; }, null, { timeout: 20000 });
  const [r1, r2, r3] = [await rectOf(1), await rectOf(2), await rectOf(3)];
  assert.ok(Math.abs(r1.w - r2.w) < 1.5, `p1 and p2 have equal CSS width (${r1.w} vs ${r2.w})`);
  assert.ok(r1.h > r2.h + 20, `p1 (portrait) is taller than p2 (landscape): ${r1.h} vs ${r2.h}`);
  assert.ok(Math.abs(r3.w - r2.w) < 1.5 && Math.abs(r3.h - r2.h) < 1.5, `the /Rotate 90 page is laid out like the landscape one (${r3.w}x${r3.h} vs ${r2.w}x${r2.h})`);

  // the rotated page: its text layer lines up with its canvas
  await goto(3);
  await page.waitForSelector('.page[data-page="3"].drawn', { timeout: 20000 });
  await page.waitForFunction(() => [...document.querySelectorAll('.page[data-page="3"] .textLayer span')].some((s) => /needle three/.test(s.textContent)), null, { timeout: 20000 });
  const rot = await page.evaluate(() => {
    const box = document.querySelector('.page[data-page="3"]').getBoundingClientRect();
    const c = document.querySelector('.page[data-page="3"] canvas'), cr = c.getBoundingClientRect();
    const span = [...document.querySelectorAll('.page[data-page="3"] .textLayer span')].find((s) => /needle three/.test(s.textContent)).getBoundingClientRect();
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    let x0 = Infinity, y0 = Infinity, x1 = -1, y1 = -1;
    for (let y = 0; y < c.height; y++) for (let x = 0; x < c.width; x++) if (d[(y * c.width + x) * 4] < 128) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    const k = cr.width / c.width;
    return { box: { l: box.left, t: box.top, r: box.right, b: box.bottom }, span: { l: span.left, t: span.top, r: span.right, b: span.bottom, w: span.width, h: span.height },
      ink: x1 < 0 ? null : { l: cr.left + x0 * k, t: cr.top + y0 * k, r: cr.left + (x1 + 1) * k, b: cr.top + (y1 + 1) * k } };
  });
  assert.ok(rot.span.l >= rot.box.l - 1 && rot.span.r <= rot.box.r + 1 && rot.span.t >= rot.box.t - 1 && rot.span.b <= rot.box.b + 1, `"needle three" lies inside the page box ${JSON.stringify(rot)}`);
  assert.ok(rot.span.h > rot.span.w * 3, `its long side runs down the page, along the rotated direction (${rot.span.w}x${rot.span.h})`);
  assert.ok(rot.ink, 'the rotated page is drawn');
  const cx = (b) => (b.l + b.r) / 2, cy = (b) => (b.t + b.b) / 2;
  assert.ok(Math.abs(cx(rot.span) - cx(rot.ink)) < 12 && Math.abs(cy(rot.span) - cy(rot.ink)) < 24, `the text layer sits on the drawn text ${JSON.stringify(rot)}`);

  // a broken page shows the error with a Retry; the page after it still draws
  const warned = []; page.on('console', (m) => { if (m.type() === 'warning' && /page 4 failed/.test(m.text())) warned.push(m.text()); });
  await goto(4);
  await page.waitForSelector('.page[data-page="4"] .page-error', { timeout: 20000 });
  assert.match(await page.locator('.page[data-page="4"] .page-error').innerText(), /This page could not be shown/);
  assert.equal(await page.locator('.page[data-page="4"].drawn').count(), 0, 'the broken page is not drawn');
  await goto(5);
  await page.waitForSelector('.page[data-page="5"].drawn', { timeout: 20000 });
  assert.ok((await inkOf(5)) > 50, 'the page after the broken one has a painted canvas');
  assert.equal(await page.locator('.page[data-page="4"] .page-error').count(), 1, 'the broken page keeps its error');

  // Retry clears the error before the new attempt, which fails again for the same reason
  await goto(4);
  await page.waitForSelector('.page[data-page="4"] .page-error');
  const before = warned.length;
  await page.evaluate(() => {
    window.__errorStates = [];
    const root = document.querySelector('.pages');
    new MutationObserver(() => window.__errorStates.push(!!document.querySelector('.page[data-page="4"] .page-error'))).observe(root, { childList: true, subtree: true });
  });
  await page.locator('.page[data-page="4"] .page-error').getByRole('button', { name: 'Retry' }).click();
  await page.waitForFunction(() => window.__errorStates.includes(false) && window.__errorStates.at(-1) === true, null, { timeout: 20000 });
  assert.ok(warned.length > before, 'Retry made a new attempt');
  assert.ok((await page.evaluate(() => window.__errorStates)).includes(false), 'the error was cleared while retrying');

  // after a resize the current page is unchanged
  await goto(3);
  await topOf(3);
  await page.setViewportSize({ width: 700, height: 600 });
  await frames(10); await page.waitForTimeout(300);
  assert.equal((await readerInfo()).page, 3, 'the current page survives a resize');
  assert.equal(await topPage(), 3, 'and so is the page under the top of the pane');
  await page.setViewportSize({ width: 1000, height: 760 });
  await frames(10); await page.waitForTimeout(300);
  assert.equal(await topPage(), 3, 'also after growing back');

  // in an ordinary window the reported page follows the reader's rule, one check per part of it: long.pdf at 700 x 2000
  // fits two whole pages in the pane, never three
  await page.setViewportSize({ width: 700, height: 2000 });
  await openDoc('docs/long.pdf', 1);
  await topOf(1);
  await frames(10); await page.waitForTimeout(300);
  assert.equal((await readerInfo()).page, 1, 'the long document opens on page 1');
  // The pages wholly inside the pane's visible area (within a pixel), from the DOM.
  const wholePages = () => page.evaluate(() => {
    const s = document.querySelector('.stage'), cs = getComputedStyle(s), r = s.getBoundingClientRect();
    const top = r.top + s.clientTop + (parseFloat(cs.scrollPaddingTop) || 0);
    const bottom = r.top + s.clientTop + s.clientHeight - (parseFloat(cs.scrollPaddingBottom) || 0);
    return [...document.querySelectorAll('.page[data-page]')].filter((p) => { const b = p.getBoundingClientRect(); return b.height > 0 && b.top >= top - 1 && b.bottom <= bottom + 1; }).map((p) => Number(p.dataset.page));
  });
  // A user scroll, in steps of at most 40 px, that leaves page `n`'s top `dy` px below the top of the visible area.
  const placeTop = async (n, dy) => {
    for (let i = 0; i < 100; i++) {
      const left = await page.evaluate(([k, d]) => {
        const s = document.querySelector('.stage');
        const y = s.getBoundingClientRect().top + s.clientTop + (parseFloat(getComputedStyle(s).scrollPaddingTop) || 0) + d;
        const off = Math.round(document.querySelector(`.page[data-page="${k}"]`).getBoundingClientRect().top - y);
        s.scrollTop += Math.max(-40, Math.min(40, off));
        return off;
      }, [n, dy]);
      await frames(2);
      if (Math.abs(left) <= 40) break;
    }
    await frames(10); await page.waitForTimeout(300);
  };
  // (a) a jump moves the reported page: from page 1 to page 3, with page 4 also whole
  await goto(3);
  await topOf(3);
  await frames(10); await page.waitForTimeout(300);
  assert.equal((await readerInfo()).page, 3, 'a jump from page 1 to page 3 reports page 3 with more than one page in view');
  for (let i = 0; i < 4; i++) {
    await page.evaluate(() => { document.querySelector('.stage').scrollTop += 3; });
    await frames(3);
  }
  await page.waitForTimeout(300);
  assert.equal((await readerInfo()).page, 3, 'scrolling down a few pixels after the jump still reports page 3');
  // (b) pins "most visible": page 3 is cut, so it cannot be kept, and page 4 is the only whole page
  await placeTop(3, -100);
  assert.deepEqual(await wholePages(), [4], 'with page 3 cut only page 4 is whole');
  assert.equal((await readerInfo()).page, 4, 'once page 3 is cut the reader reports the most visible page, 4');
  // (c) pins "keep the current page while it is fully visible": pages 3 and 4 are both whole, and the tie rule alone would
  // report the lower one, 3; the reader keeps 4
  await placeTop(3, 4);
  assert.deepEqual(await wholePages(), [3, 4], 'pages 3 and 4 are both whole');
  assert.equal((await readerInfo()).page, 4, 'the current page 4 is kept while it is fully visible, though page 3 is whole too');

  // the last pages: a target that cannot reach the top of the pane is still the page reported, also after the pages
  // around it have reported their sizes
  for (const last of [300, 299]) {
    await goto(last);
    await page.waitForSelector(`.page[data-page="${last}"].drawn`, { timeout: 20000 });
    await page.waitForFunction(() => { const s = document.querySelector('.stage'); return s.scrollTop >= s.scrollHeight - s.clientHeight - 1; }, null, { timeout: 20000 });
    await frames(10);
    assert.deepEqual(await wholePages(), [299, 300], `at the end of the document pages 299 and 300 are both whole (going to ${last})`);
    assert.equal(await topPage(), 298, `page ${last} cannot reach the top of the pane`);
    assert.equal((await readerInfo()).page, last, `a jump to page ${last} at the end of the document reports page ${last}`);
    await page.waitForSelector('.page[data-page="299"].drawn', { timeout: 20000 });
    await page.waitForSelector('.page[data-page="300"].drawn', { timeout: 20000 });
    await frames(20); await page.waitForTimeout(500);
    assert.equal((await readerInfo()).page, last, `page ${last} is still reported once the pages around it are drawn`);
  }
  await page.setViewportSize({ width: 1000, height: 760 });
  await frames(10); await page.waitForTimeout(300);

  // pages reporting their real sizes keep the reading position (page 2 is landscape, 3 is the one being read)
  await openDoc('docs/viewer.pdf', 3);
  await topOf(3);
  const seen = await page.evaluate(() => new Promise((done) => {
    const seen = new Set(); const until = performance.now() + 1500;
    const s = document.querySelector('.stage');
    const f = () => {
      const y = s.getBoundingClientRect().top + (parseFloat(getComputedStyle(s).scrollPaddingTop) || 0) + 2;
      const hit = [...document.querySelectorAll('.page[data-page]')].find((p) => p.getBoundingClientRect().bottom > y);
      seen.add(hit ? Number(hit.dataset.page) : null);
      if (performance.now() < until) requestAnimationFrame(f); else done([...seen]);
    };
    f();
  }));
  assert.deepEqual(seen, [3], 'the page under the top of the pane stays the same as the neighbours report their sizes');

  // The page box under the middle of the pane's visible area (inside its scroll padding, as the scroller measures it),
  // or the nearest box when the middle is in a gap: what the live window and the draw order follow.
  const centreOf = () => page.evaluate(() => {
    const s = document.querySelector('.stage'), cs = getComputedStyle(s), r = s.getBoundingClientRect();
    const pt = parseFloat(cs.scrollPaddingTop) || 0, pb = parseFloat(cs.scrollPaddingBottom) || 0;
    const y = r.top + s.clientTop + pt + Math.max(0, s.clientHeight - pt - pb) / 2;
    let best = null, bestD = Infinity;
    for (const p of document.querySelectorAll('.page[data-page]')) {
      const b = p.getBoundingClientRect(), d = Math.max(b.top - y, 0, y - b.bottom);
      if (d < bestD) { best = Number(p.dataset.page); bestD = d; }
    }
    return best;
  });
  // Waits (bounded) until the centre page is drawn and the pictures have settled; returns that page.
  const centreDrawn = async () => {
    const until = Date.now() + 20000;
    let centre = await centreOf();
    while ((await page.locator(`.page[data-page="${centre}"].drawn`).count()) !== 1) {
      if (Date.now() > until) throw new Error(`the centre page ${centre} was not drawn within 20 s`);
      await frames(3);
      centre = await centreOf();
    }
    await frames(20); await page.waitForTimeout(800);
    return centreOf();
  };

  // long document: a jump to a page the layout does not have yet lands on it
  await openDoc('docs/long.pdf', 250);
  await topOf(250);
  await page.waitForSelector('.page[data-page="250"].drawn', { timeout: 20000 });
  await frames(30); await page.waitForTimeout(500);
  assert.equal(await topPage(), 250, 'opening at page 250 lands on page 250');
  assert.equal((await readerInfo()).page, 250);
  assert.ok((await inkOf(250)) > 50, 'page 250 is drawn');
  const live = await pictures();
  assert.ok(live.canvases <= LIVE_PAGES, `at most ${LIVE_PAGES} canvases hold a picture (${live.canvases})`);
  assert.ok((await mounted()) < 30, `fewer than 30 mounted pages (${await mounted()})`);
  assert.equal(await page.locator('.page[data-page]').count(), 300, 'every page keeps its box');
  const near250 = liveWindow(await centreOf(), 300);
  assert.deepEqual(await pagesOutside(...near250), [], `no page outside the live window ${near250.join('..')} holds a picture`);

  // a page that stops being live releases its canvas and loses its drawn state, also when it stays mounted:
  // a very tall window (the page view needs at least 640 px of width) mounts far more pages than are live
  await page.setViewportSize({ width: 640, height: 16000 });
  await openDoc('docs/long.pdf', 150);
  await topOf(150);
  // the reported page is the jump target (fully visible, so it is kept); the live window follows the page box under the
  // middle of the pane, measured from the DOM, which in this window is about ten pages further down
  const tallCentre = await centreDrawn();
  assert.ok(tallCentre > 150, `the pane centre is below the jump target (${tallCentre})`);
  assert.equal((await readerInfo()).page, 150, 'a jump to page 150 in a tall window reports page 150');
  assert.ok(await page.locator(`.page[data-page="${tallCentre}"].drawn`).count() === 1, `the centre page ${tallCentre} keeps a picture`);
  const tall = await pictures();
  assert.ok((await mounted()) > LIVE_PAGES + 6, `the tall window mounts more pages than are live (${await mounted()})`);
  assert.ok(tall.canvases <= LIVE_PAGES && tall.drawn <= LIVE_PAGES, `only the live pages keep a picture (${JSON.stringify(tall)})`);
  const tallLive = liveWindow(tallCentre, 300);
  assert.deepEqual(await pagesOutside(...tallLive), [], `no page outside the live window ${tallLive.join('..')} holds a picture`);
  // jump on quickly: the old window's pages lose their picture; none that was given up paints late
  await goto(165); await goto(180);
  await topOf(180);
  const movedCentre = await centreDrawn();
  assert.ok(movedCentre > 180, `the pane centre is below the new target (${movedCentre})`);
  assert.equal(await page.locator(`.page[data-page="${movedCentre}"].drawn`).count(), 1, `the new centre page ${movedCentre} is drawn`);
  assert.equal((await readerInfo()).page, 180, 'after quick jumps the reader reports the last target, page 180');
  const moved = await pictures();
  assert.ok(moved.canvases <= LIVE_PAGES && moved.drawn <= LIVE_PAGES, `after a quick jump only the live pages keep a picture (${JSON.stringify(moved)})`);
  const movedLive = liveWindow(movedCentre, 300);
  assert.deepEqual(await pagesOutside(...movedLive), [], `pages given up (outside ${movedLive.join('..')}) hold no picture`);
  await page.setViewportSize({ width: 1000, height: 760 });
  await frames(10);

  // scrolling up through a long document moves up on every step (it once jumped back every other step)
  await openDoc('docs/long.pdf', 1);
  await topOf(1);
  await page.waitForSelector('.page[data-page="1"].drawn', { timeout: 20000 });
  const pane = await paneHeight();
  await page.evaluate((h) => { document.querySelector('.stage').scrollTop = h * 10; }, pane);
  await frames(10); await page.waitForTimeout(500);
  let last = await scrollTop();
  assert.ok(last >= pane * 8, `scrolled down by at least 8 panes (${last} / ${pane})`);
  const stepsUp = [];
  for (let i = 0; i < 40 && last > 0; i++) {
    await page.evaluate((d) => { const s = document.querySelector('.stage'); s.scrollTop = Math.max(0, s.scrollTop - d); }, Math.round(pane / 3));
    await frames(2);
    const now = await scrollTop();
    stepsUp.push(now);
    assert.ok(now < last, `scrolling up moved up at step ${i + 1}: ${last} -> ${now} (steps: ${stepsUp.join(', ')})`);
    last = now;
  }
  assert.ok(stepsUp.length >= 20 && last === 0, `reached the top in ${stepsUp.length} steps (at ${last})`);

  // opening another document returns the pane to the top and leaves nothing of the old one
  await page.evaluate((h) => { document.querySelector('.stage').scrollTop = h * 40; }, pane);
  await frames(10); await page.waitForTimeout(500);
  assert.ok((await scrollTop()) > pane * 30, 'the long document is scrolled far down');
  await openDoc('docs/viewer.pdf');
  await page.waitForSelector('.page[data-page="1"].drawn', { timeout: 20000 });
  await frames(10); await page.waitForTimeout(500);
  assert.ok((await scrollTop()) <= 1, `another document starts at the top (${await scrollTop()})`);
  assert.equal(await topPage(), 1);
  assert.equal((await pictures()).maxPage, 5, 'no page of the old document remains');

  // opening one document straight after starting another leaves only the second one's pages
  await page.evaluate(() => {
    window.__handlers['reader.open.v1']({ path: 'docs/long.pdf', page: 250 }).catch(() => {});
    return window.__handlers['reader.open.v1']({ path: 'docs/viewer.pdf' });
  });
  await page.waitForSelector('.page[data-page="1"].drawn', { timeout: 20000 });
  await frames(10); await page.waitForTimeout(1000);
  assert.equal((await pictures()).maxPage, 5, 'no page element above 5 after switching straight back');
  assert.equal(await page.locator('.page[data-page]').count(), 5);
  assert.ok((await scrollTop()) <= 1, 'back at the top');

  // ---- a bad path and a non-PDF are explained, not thrown into the void ------------------------------------
  const bad = await page.evaluate(() => window.__handlers['reader.text.v1']({ path: '../x.pdf' }).catch((e) => e.message));
  assert.match(bad, /leaves the active workspace/);
  assert.deepEqual(errors, [], 'no console or page errors');
  console.log('Reader browser checks passed');
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
