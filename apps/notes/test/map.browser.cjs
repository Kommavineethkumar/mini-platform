// The map of all notes in a real browser: it is drawn, moved, zoomed, kept to a tag, and a note is opened from it.
//   CHROME_PATH=… node ../editor/test/run-browser.mjs test/map.browser.cjs
const { chromium } = require('playwright-core');
const assert = require('node:assert/strict');
const SHOTS = process.env.SHOTS;
const MOCK = `
 const topics = ['Kitchen refit','Tiles','Plumber','Budget','Garden','Roses','Compost','Holiday in Lisbon','Packing list','Reading list','Piano','Book club','Recipes for spring','Sourdough','Neighbours','Insurance','Car service','Birthday plans','School','Doctor'];
 const notes = Array.from({ length: 64 }, (_, i) => { const t = topics[i % 20] + (i < 20 ? '' : ' ' + (Math.floor(i / 20) + 1)); const links = i > 52 ? '' : ' See [[' + topics[(i * 7 + 3) % 9] + ']]' + (i % 3 ? '' : ' and [[' + topics[(i * 3) % 20] + ']]') + '.'; return { id: 'n_' + String(i).padStart(3, '0'), text: '# ' + t + '\\n\\nWhat we said about it, and what is still open.' + links + (i % 4 ? '' : ' #home') + (i % 7 ? '' : ' #family'), title: t, pinned: false, createdAt: 1, updatedAt: Date.now() - i * 3600000 }; });
 export const mini = { context: { workspace: 'local:ws_1' }, settings: { labsConnections: true }, view: { slot: 'pane', params: {} }, ready: async () => {}, on: () => () => {}, handle: () => () => {}, sidebar: { on: () => () => {} }, links: { of: async () => [] }, ui: { setTitle() {}, toast() {}, toastError() {}, openView() {} }, cap: async () => ({}),
   kv: { get: async () => undefined, getMany: async () => ({}), set: async () => {}, setMany: async () => {}, delete: async () => {}, list: async () => [] },
   typed: () => ({ call: async (name, a) => (name === 'notes.list.v1' ? { notes } : name === 'notes.get.v1' ? { note: notes.find((n) => n.id === a.id) } : { notes: [] }) }) };`;
(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true, args: ['--no-sandbox'] });
  const page = await browser.newPage({ viewport: { width: 1180, height: 780 } }), errors = [];
  page.setDefaultTimeout(8000);
  page.on('pageerror', (e) => errors.push(e.stack || e.message));
  const base = process.env.TEST_BASE_URL;
  try {
    await page.route('**/*', (route) => (new URL(route.request().url()).origin === base ? route.continue() : route.abort()));
    await page.routeWebSocket('**/*', (ws) => ws.close());
    await page.route('**/sdk/js/src/index.ts', (r) => r.fulfill({ contentType: 'text/javascript', body: `export * from ${JSON.stringify(`${new URL(r.request().url()).pathname}?real`)};${MOCK}` }));
    const shot = async (name) => { if (SHOTS) { await page.waitForTimeout(300); await page.screenshot({ path: `${SHOTS}/${name}.png` }); } };
    await page.goto(base);
    await page.getByRole('button', { name: /^Connections/ }).click();
    await page.getByRole('tab', { name: 'Map' }).click();
    const map = page.locator('.map-stage[aria-busy="false"]'), percent = page.locator('.map-percent');
    await map.waitFor(); await shot('m1-all');
    assert.match(await map.getAttribute('aria-label'), /^Map of 64 notes and \d+ links$/);
    // From the keyboard: the note with most links first, then the one beside it.
    await map.focus(); await page.keyboard.press('ArrowRight'); const first = await page.locator('.map-card h3').innerText();
    await page.keyboard.press('ArrowRight'); assert.notEqual(await page.locator('.map-card h3').innerText(), first); await shot('m2-chosen');
    const was = await percent.innerText(); await page.keyboard.press('+'); assert.notEqual(await percent.innerText(), was);
    const box = await map.boundingBox(); await page.mouse.move(box.x + 700, box.y + 80); await page.mouse.down(); await page.mouse.move(box.x + 600, box.y + 200, { steps: 6 }); await page.mouse.up();
    assert.equal(await page.locator('.map-card').count(), 1, 'moving the map chooses nothing'); await shot('m3-moved');
    await page.getByLabel('Show notes with this tag').selectOption('home');
    assert.match(await map.getAttribute('aria-label'), /^Map of 16 notes with #home/); await shot('m4-tag');
    await page.getByLabel('Go to a note').fill('Pian'); await page.keyboard.press('Enter');
    assert.equal(await page.locator('.map-card h3').innerText(), 'Piano');
    await page.getByRole('button', { name: 'Show its links' }).click(); await page.locator('.links-middle').waitFor(); await page.keyboard.press('Escape'); await map.waitFor();
    assert.equal(await page.locator('.map-card h3').innerText(), 'Piano', 'back on the map as it was left');
    await page.evaluate(() => document.documentElement.classList.add('dark')); await percent.click(); await shot('m5-dark');
    await page.setViewportSize({ width: 390, height: 780 }); await shot('m6-narrow');
    await page.setViewportSize({ width: 1180, height: 780 });
    await page.getByRole('button', { name: 'Open note' }).click();
    await page.waitForFunction(() => document.querySelector('textarea.body')?.value.startsWith('# Piano'));
    assert.deepEqual(errors, []);
    console.log('Map checks passed');
  } catch (e) { if (SHOTS) await page.screenshot({ path: `${SHOTS}/failed.png` }); console.error(errors); throw e; } finally { await browser.close(); }
})().catch((e) => { console.error(e); process.exit(1); });
