// Drawings in a real browser: every tool, by mouse, finger and pen, Undo, into the note, opened again, left and gone on with after
// the window was closed. With SHOTS set to a folder, it takes pictures of each state there.
//   CHROME_PATH=… node ../editor/test/run-browser.mjs test/drawing.browser.cjs
const { chromium } = require('playwright-core');
const assert = require('node:assert/strict');
const SHOTS = process.env.SHOTS;
const FAILED = {};
const MOCK = `
 const kept = (k, v) => { if (v !== undefined) localStorage.setItem(k, JSON.stringify(v)); return JSON.parse(localStorage.getItem(k) || 'null'); };
 const notes = () => kept('notes') || kept('notes', [{id:'n_a',text:'# Kitchen refit\\n\\nThe tiler comes on Tuesday. The sink stays under the window.\\n\\nAsk about the sockets.',title:'Kitchen refit',pinned:false,createdAt:1,updatedAt:1},{id:'n_b',text:'Beta\\nSecond',title:'Beta',pinned:false,createdAt:1,updatedAt:2}]);
 const kv = () => kept('kv') || {}, disk = () => kept('disk') || {};
 window.mock = { fail: false, notes, kv, disk };
 const files = ({ action, input }) => {
   if (window.mock.fail) throw Object.assign(new Error('Files is busy.'), { code: 'upstream_error' });
   const d = disk();
   if (action === 'files.picture.keep.v1') { let path = 'Pictures/' + input.name + '.png'; for (let n = 2; d[path]; n++) path = 'Pictures/' + input.name + ' ' + n + '.png'; d[path] = input.data; kept('disk', d); return { path }; }
   if (!d[input.path]) throw Object.assign(new Error('gone'), { code: 'not_found' });
   return { path: input.path, mediaType: 'image/png', data: d[input.path] };
 };
 const params = new URLSearchParams(location.search);
 export const mini = {
   context: { workspace: 'local:ws_1' }, settings: params.has('labs') ? { labsQuickInsert: true, labsPictures: true, labsConnections: true } : {}, view: { slot: 'pane', params: { noteId: 'n_a' } }, ready: async () => {}, on: () => () => {}, handle: () => () => {}, sidebar: { on: () => () => {} },
   links: { of: async () => [] }, ui: { setTitle() {}, toast() {}, toastError() {}, openView() {} },
   cap: async (cap, op, input) => { if (cap === 'actions.invoke') return { status: 'ok', output: files(input) }; throw new Error(cap); },
   kv: { get: async (k) => kv()[k], getMany: async (ks) => Object.fromEntries(ks.filter((k) => k in kv()).map((k) => [k, kv()[k]])), set: async (k, v) => { kept('kv', { ...kv(), [k]: v }); }, setMany: async (e) => { kept('kv', { ...kv(), ...e }); }, delete: async (k) => { const all = kv(); delete all[k]; kept('kv', all); }, list: async (p) => Object.keys(kv()).filter((k) => k.startsWith(p)) },
   typed: () => ({ call: async (name, a) => {
     const all = notes(), n = all.find((x) => x.id === a?.id);
     if (name === 'notes.list.v1') return { notes: all };
     if (name === 'notes.get.v1') return { note: n };
     if (name === 'notes.update.v1') { Object.assign(n, a, { title: (a.text ?? n.text).split('\\n')[0].replace(/^# /, ''), updatedAt: Date.now() }); kept('notes', all); return { note: { ...n } }; }
     if (name === 'notes.search.v1') return { notes: [] };
     return {};
   } }),
 };`;
(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true, args: ['--no-sandbox'] });
  const context = await browser.newContext({ viewport: { width: 1180, height: 780 }, deviceScaleFactor: 1, hasTouch: true });
  const page = await context.newPage(), errors = [];
  Object.assign(FAILED, { page, errors });
  page.setDefaultTimeout(8000);
  page.on('pageerror', (e) => errors.push(e.stack || e.message));
  const base = process.env.TEST_BASE_URL;
  await context.route('**/*', (route) => (new URL(route.request().url()).origin === base || /^(data|blob):/.test(route.request().url()) ? route.continue() : route.abort()));
  await context.routeWebSocket('**/*', (ws) => ws.close());
  await context.route('**/sdk/js/src/index.ts', (r) => r.fulfill({ contentType: 'text/javascript', body: `export * from ${JSON.stringify(`${new URL(r.request().url()).pathname}?real`)};${MOCK}` }));
  const shot = async (name) => { if (SHOTS) { await page.waitForTimeout(350); await page.screenshot({ path: `${SHOTS}/${name}.png` }); } };
  const text = () => page.evaluate(() => window.mock.notes()[0].text);
  const tool = (name) => page.locator('.draw-bar').getByRole('button', { name, exact: true }).click();
  const stage = page.locator('.draw-stage');
  const says = async () => (await stage.getAttribute('aria-label'));
  let at;
  const drag = async (...points) => { await page.mouse.move(at.x + points[0][0], at.y + points[0][1]); await page.mouse.down(); for (const [x, y] of points.slice(1)) await page.mouse.move(at.x + x, at.y + y, { steps: 8 }); await page.mouse.up(); };
  const wave = (x, y, w, h) => Array.from({ length: 30 }, (_, i) => [x + (w * i) / 29, y + h * Math.sin(i / 2.4)]);
  const openMenu = async (row) => { await page.locator('.editor-actions').getByRole('button', { name: 'More', exact: true }).click(); await page.getByRole('menuitem', { name: row }).click(); };

  await page.goto(base);
  await page.getByRole('textbox', { name: 'Note text' }).waitFor();
  await page.evaluate(() => { const ta = document.querySelector('textarea.body'); ta.focus(); ta.setSelectionRange(77, 77); });
  await openMenu(/Add a drawing/);
  await stage.waitFor();
  at = await stage.boundingBox();
  await shot('01-empty');

  // Every tool, with the mouse.
  await drag(...wave(120, 120, 220, 26));
  await tool('Highlighter'); await drag([120, 150], [340, 150]);
  await page.keyboard.press('r'); await drag([420, 80], [620, 200]);
  await tool('Fill'); await page.keyboard.press('o'); await page.locator('.draw-bar').getByRole('button', { name: 'Green' }).click(); await drag([700, 80], [860, 200]);
  await page.keyboard.press('a'); await page.locator('.draw-bar').getByRole('button', { name: 'Red', exact: true }).click(); await drag([625, 140], [695, 140]);
  await tool('Text'); await page.mouse.click(at.x + 440, at.y + 250); await page.keyboard.type('Sink here'); await page.keyboard.press('Enter'); await page.keyboard.type('by May'); await page.keyboard.press('Escape');
  assert.equal(await says(), 'Page. 1 pen line, 1 highlight, 1 arrow, 1 rectangle, 1 ellipse and 1 text.');
  await shot('02-tools');

  // The eraser takes out the middle of a line; Undo brings it back.
  await tool('Eraser'); await drag([225, 60], [225, 200]);
  assert.match(await says(), /2 pen lines, 2 highlights/);
  await shot('03-rubbed');
  await page.keyboard.press('Control+z'); assert.match(await says(), /1 pen line, 1 highlight/);
  await page.keyboard.press('Control+Shift+z'); assert.match(await says(), /2 pen lines/);
  await page.keyboard.press('Control+z');

  // Choose and move, then take another colour.
  await tool('Select and move'); await drag([420, 140], [470, 180]);
  assert.equal(await page.getByRole('button', { name: 'Remove', exact: true }).count(), 1);
  await page.locator('.draw-bar').getByRole('button', { name: 'Purple' }).click();
  await shot('04-chosen');
  await page.keyboard.press('Escape'); assert.equal(await stage.count(), 1, 'Escape lets go of what is chosen first');

  // Zoom by wheel at the pointer, move by wheel, and all of it again.
  await page.mouse.move(at.x + 300, at.y + 200); await page.keyboard.down('Control'); await page.mouse.wheel(0, -100); await page.keyboard.up('Control');
  assert.notEqual(await page.locator('.draw-percent').innerText(), '100%'); await page.mouse.wheel(60, 90);
  await page.locator('.draw-percent').click();

  // A finger draws, two move and zoom the page and draw nothing; after a pen, one finger moves the page.
  const cdp = await context.newCDPSession(page), touch = (type, points) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, y], id) => ({ x: at.x + x, y: at.y + y, id })) });
  await tool('Pen');
  await touch('touchStart', [[150, 300]]); await touch('touchMove', [[200, 330]]); await touch('touchMove', [[260, 300]]); await touch('touchEnd', []);
  assert.match(await says(), /2 pen lines/);
  await touch('touchStart', [[300, 300]]); await touch('touchStart', [[300, 300], [500, 300]]); await touch('touchMove', [[250, 300], [560, 320]]); await touch('touchEnd', []);
  assert.match(await says(), /2 pen lines/); assert.notEqual(await page.locator('.draw-percent').innerText(), '100%');
  await page.locator('.draw-percent').click();
  const pen = (type, x, y, force, buttons = 1) => cdp.send('Input.dispatchMouseEvent', { type, x: at.x + x, y: at.y + y, button: 'left', buttons, pointerType: 'pen', force, clickCount: 1 });
  await pen('mousePressed', 600, 320, 0.1); for (let i = 1; i <= 20; i++) await pen('mouseMoved', 600 + i * 10, 320 + 20 * Math.sin(i / 2), i / 20); await pen('mouseReleased', 800, 320, 0, 0);
  assert.match(await says(), /3 pen lines/);
  await touch('touchStart', [[150, 330]]); await touch('touchMove', [[250, 360]]); await touch('touchEnd', []);
  assert.match(await says(), /3 pen lines/, 'the hand that rests beside the pen draws nothing');
  await page.locator('.draw-percent').click();

  // The page, and into the note.
  await page.getByRole('button', { name: 'Page and more' }).click(); await shot('05-menu'); await page.getByRole('menuitem', { name: 'Squared page' }).click();
  await page.locator('.draw-name input').fill('Floor plan');
  await shot('06-squared');
  await page.evaluate(() => { window.mock.fail = true; });
  await page.getByRole('button', { name: 'Add to note' }).click(); await page.getByText('Files is busy.').waitFor(); assert.match(await says(), /3 pen lines/, 'nothing is lost when it is not kept');
  await page.evaluate(() => { window.mock.fail = false; });
  await page.getByRole('button', { name: 'Add to note' }).click();
  await stage.waitFor({ state: 'detached' });
  await page.waitForFunction(() => window.mock.notes()[0].text.includes('![Floor plan](Pictures/Drawing%20-%20Floor%20plan.png)'));
  assert.match(await text(), /under the window\.\n\n!\[Floor plan\]/);
  await page.waitForFunction(() => !Object.keys(window.mock.kv()).some((k) => k.startsWith('drawing')));
  await shot('07-note-write');
  await page.keyboard.press('Control+z'); assert.ok(!(await page.locator('textarea.body').inputValue()).includes('![Floor'), 'the text box can undo it');
  await page.keyboard.press('Control+Shift+z');
  await page.getByRole('tab', { name: 'Preview' }).click();
  await page.locator('.md-pic-open img').waitFor(); await shot('08-note-light');
  await page.evaluate(() => document.documentElement.classList.add('dark')); await page.waitForTimeout(500); await shot('09-note-dark');

  // Opened again: everything is there to change. It becomes another picture, and the first stays.
  await page.getByRole('button', { name: 'Open the drawing Floor plan' }).click(); await stage.waitFor(); at = await stage.boundingBox();
  assert.match(await says(), /3 pen lines, 1 highlight, 1 arrow, 1 rectangle, 1 ellipse and 1 text/);
  await shot('10-again-dark');
  await tool('Pen'); await drag([100, 60], [300, 60]);
  await page.keyboard.press('Control+Enter'); await stage.waitFor({ state: 'detached' });
  await page.waitForFunction(() => window.mock.notes()[0].text.includes('Floor%20plan%202.png'));
  assert.equal(((await text()).match(/!\[/g) || []).length, 1); assert.equal(await page.evaluate(() => Object.keys(window.mock.disk()).length), 2);
  await page.evaluate(() => document.documentElement.classList.remove('dark'));

  // Left in the middle: the window goes, and it is offered again.
  await openMenu(/Add a drawing/); await stage.waitFor(); at = await stage.boundingBox();
  await drag(...wave(200, 200, 300, 40)); await page.waitForFunction(() => Object.keys(window.mock.kv()).some((k) => k.startsWith('drawing:n_a')));
  await page.reload();
  await page.getByText('A drawing here is not finished.').waitFor(); await shot('11-unfinished');
  await page.getByRole('button', { name: 'Go on' }).click(); await stage.waitFor(); assert.match(await says(), /1 pen line/);
  await page.getByRole('button', { name: 'Finish later' }).click(); await stage.waitFor({ state: 'detached' });
  await page.getByRole('button', { name: 'Remove' }).click(); await page.getByRole('button', { name: 'Put it back' }).click(); await page.getByText('A drawing here is not finished.').waitFor();

  // From "/", and from the keyboard alone, in a narrow pane.
  await page.goto(`${base}/?labs`); await page.setViewportSize({ width: 390, height: 780 });
  if (!(await page.locator('textarea.body').count())) await page.getByRole('button', { name: /Kitchen refit/ }).first().click();
  await page.locator('textarea.body').waitFor();
  await page.evaluate(() => { const ta = document.querySelector('textarea.body'); ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); });
  await page.keyboard.type('\n/dra'); await page.getByRole('option', { name: 'Drawing' }).waitFor(); await page.keyboard.press('Enter'); await stage.waitFor();
  await page.keyboard.press('o'); await page.keyboard.press('Enter'); await page.keyboard.press('ArrowRight');
  assert.match(await says(), /1 ellipse/);
  await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => {}))));
  const wide = await page.evaluate(() => { const d = document.querySelector('.draw-page').getBoundingClientRect(); return { left: d.left, right: d.right, out: [...document.querySelectorAll('.draw-page button')].filter((b) => { const r = b.getBoundingClientRect(); return r.left < 0 || r.right > innerWidth; }).map((b) => b.ariaLabel || b.textContent) }; });
  assert.deepEqual(wide, { left: 0, right: 390, out: [] }, 'all of it is in sight in a narrow pane'); await shot('12-narrow');
  await page.getByRole('button', { name: 'Add to note' }).click(); await stage.waitFor({ state: 'detached' });
  await page.waitForFunction(() => window.mock.notes()[0].text.includes('![Drawing](Pictures/Drawing.png)'));
  assert.ok(!(await text()).includes('/dra'));
  await shot('13-narrow-note');
  assert.deepEqual(errors, []);
  console.log('Drawing checks passed');
  await browser.close();
})().catch(async (e) => { console.error(e, FAILED.errors); if (SHOTS) await FAILED.page?.screenshot({ path: `${SHOTS}/failed.png` }).catch(() => {}); process.exit(1); });
