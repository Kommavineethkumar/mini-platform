// Presentation mode in the real browser (Task 18): one page fitted to the pane on a dark backdrop, the bar and sidebar gone,
// keys and a click turning the pages, Escape or Exit leaving with the reader's view as it was.
const assert = require('node:assert/strict');
const { run } = require('./browser-kit.cjs');

run('present', async ({ page, openDoc, until, zoomMenu, viewMenu, rectOf, goto, reports }) => {
  const PRESENT = '.present';
  const INDICATOR = '.present-page-no';
  const CONTROLS = '.present-controls';
  const BAR = '[role="toolbar"][aria-label="Reader controls"]';
  const SIDEBAR = 'aside.side[aria-label="Document navigation"]';
  const PAGE_FIELD = 'input[aria-label^="Page, of"]';
  const MORE = 'button[aria-label="More"]';

  const presenting = () => page.evaluate((s) => !!document.querySelector(s), PRESENT);
  const shown = () => page.evaluate((s) => document.querySelector(s)?.textContent.trim() ?? null, INDICATOR);
  /** Wait for the indicator to read `n / total`; returns the total. */
  const at = async (what, n) => {
    await until(`${what}: the indicator to read ${n} / N`, ([s, k]) => new RegExp(`^${k} / \\d+$`).test(document.querySelector(s)?.textContent.trim() ?? ''), [INDICATOR, n]);
    return Number((await shown()).split(' / ')[1]);
  };
  const enter = async (what) => {
    await page.evaluate(() => document.activeElement?.blur());
    await page.keyboard.press('Shift+P');
    await until(`${what}: the presentation to open`, (s) => !!document.querySelector(s), PRESENT);
  };
  const leave = async (what) => {
    await page.keyboard.press('Escape');
    await until(`${what}: the presentation to close`, (s) => !document.querySelector(s), PRESENT);
  };
  const gone = (what, sel) => page.evaluate((s) => !document.querySelector(s), sel).then((ok) => assert.ok(ok, what));
  /** The reader's view as the person set it: the zoom label, and how pages 1 and 2 lie to each other. */
  const snapshot = async () => {
    await goto(1);
    await reports('snapshot: page 1', 1);
    await until('snapshot: pages 1 and 2 laid out', () => !!document.querySelector('.page[data-page="1"]') && !!document.querySelector('.page[data-page="2"]'));
    const a = await rectOf(1), b = await rectOf(2);
    const zoom = await page.evaluate(() => document.querySelector('button[aria-label^="Zoom "]').getAttribute('aria-label'));
    return { zoom, w: Math.round(a.w), h: Math.round(a.h), dx: Math.round(b.x - a.x), stacked: b.y > a.y + a.h / 2 };
  };
  /** Wait on the page's own clock, not a fixed sleep: `ms` of animation-frame time have passed. */
  const clock = (what, ms) => page.evaluate((t) => new Promise((done) => { const t0 = performance.now(); const f = () => (performance.now() - t0 >= t ? done() : requestAnimationFrame(f)); f(); }), ms).catch((e) => { throw new Error(`${what}: ${e.message}`); });
  const opacity = () => page.evaluate((s) => getComputedStyle(document.querySelector(s)).opacity, CONTROLS);
  const stops = () => page.evaluate(() => [...document.querySelectorAll('[role="menu"][aria-label="More"] [role^="menuitem"]')].filter((e) => !e.disabled).map((e) => e.textContent.trim()));
  const openMore = async () => {
    await page.click(MORE);
    await until('the More menu to open with focus inside it', () => !!document.querySelector('[role="menu"][aria-label="More"]')?.contains(document.activeElement));
  };

  // ---- setup: fit width, continuous scroll, 150 % zoom, sidebar open -----------------------------------------------------
  await openDoc('docs/viewer.pdf', 1);
  await reports('opened at page 1', 1);
  // Pin the page view as the person's choice, so a narrow window keeps showing pages. viewer.pdf has no reading model, so
  // the key flips the view's setting and the page view's own button flips it back.
  const viewIs = (v) => until(`the ${v} view`, (k) => document.querySelector('.reader')?.dataset.view === k, v);
  await page.evaluate(() => document.activeElement?.blur());
  await page.keyboard.press('r');
  await viewIs('reflow');
  await page.keyboard.press('r');
  await viewIs('page');
  await viewMenu('Vertical');
  await zoomMenu('150%');
  await zoomMenu('Fit width');
  const before = await snapshot();
  await page.evaluate(() => document.activeElement?.blur());
  await page.keyboard.press('s');
  await until('the sidebar to open', (s) => !!document.querySelector(s), SIDEBAR);
  assert.match(before.zoom, /%/, `the chosen zoom is shown on the bar (${before.zoom})`);
  assert.ok(before.stacked, 'pages scroll continuously down the pane before entering');

  // ---- 1. Shift+P ------------------------------------------------------------------------------------------------------
  await enter('1');
  await gone('1: no toolbar is drawn', BAR);
  await gone('1: no sidebar is drawn', SIDEBAR);
  const total = await at('1', 1);
  assert.ok(total >= 3, `the fixture has pages to turn (${total})`);
  await until('1: exactly one page drawn inside the presentation', (s) => {
    const box = document.querySelector(s).getBoundingClientRect();
    const hit = [...document.querySelectorAll('.page[data-page]')].filter((p) => { const r = p.getBoundingClientRect(); return r.right > box.left + 1 && r.left < box.right - 1 && r.bottom > box.top + 1 && r.top < box.bottom - 1; });
    return hit.length === 1 && hit.every((p) => { const r = p.getBoundingClientRect(); return r.left >= box.left - 1 && r.right <= box.right + 1 && r.top >= box.top - 1 && r.bottom <= box.bottom + 1; });
  }, PRESENT);
  const back = await page.evaluate((s) => getComputedStyle(document.querySelector(s)).backgroundColor, PRESENT);
  assert.equal(back, 'rgb(0, 0, 0)', '1: the backdrop is black');

  // ---- 2. turning pages -------------------------------------------------------------------------------------------------
  await page.keyboard.press('ArrowRight');
  assert.equal(await at('2: ArrowRight', 2), total);
  assert.equal(await page.evaluate((s) => document.querySelector(s).getAttribute('aria-hidden'), INDICATOR), 'true', '2: the visible indicator is hidden from a screen reader');
  assert.equal(await page.evaluate(() => document.querySelector('.present [role="status"]').textContent.trim()), `Page 2 of ${total}`, '2: the spoken indicator');
  for (const [key, n] of [['Space', 3], ['PageDown', 4]]) {
    await page.keyboard.press(key);
    await at(`2: ${key}`, n);
  }
  const box = await page.evaluate((s) => { const r = document.querySelector(s).getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; }, PRESENT);
  await page.mouse.click(box.x + 8, box.y + box.h / 2);
  await at('2: a click', 5);
  for (const [key, n] of [['ArrowLeft', 4], ['PageUp', 3], ['Shift+Space', 2], ['Enter', 3]]) {
    await page.keyboard.press(key);
    await at(`2: ${key}`, n);
  }
  await page.keyboard.press('End');
  await at('2: End', total);
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Space');
  await at('2: forward on the last page stays', total);
  await page.keyboard.press('Home');
  await at('2: Home', 1);
  await page.keyboard.press('ArrowLeft');
  await at('2: back on the first page stays', 1);
  await page.keyboard.press('End');
  await at('2: to the last page, the one Escape will leave on', total);

  // A pinch or Ctrl+wheel zoom is the scroller's to report and the presentation's to ignore: no preference is written.
  await page.mouse.move(box.x + box.w / 2, box.y + box.h / 2);
  await page.keyboard.down('Control');
  await page.mouse.wheel(0, -400);
  await page.keyboard.up('Control');
  // Outlasts ZOOM_SETTLE_MS (150 ms) in PageScroller.tsx: the wait is to see that no zoom is written.
  await clock('2: the zoom gesture has had time to settle', 1500);
  await until('2: the page still fitted inside the presentation', (s) => {
    const b = document.querySelector(s).getBoundingClientRect(), p = document.querySelector('.present .page[data-page]')?.getBoundingClientRect();
    return !!p && p.left >= b.left - 1 && p.right <= b.right + 1 && p.top >= b.top - 1 && p.bottom <= b.bottom + 1;
  }, PRESENT);

  // ---- 4. keys that do nothing while presenting ----------------------------------------------------------------------------
  for (const key of ['r', 's', 'Shift+?', 'Control+f']) {
    await page.keyboard.press(key);
    await at(`4: ${key} leaves the page alone`, total);
    assert.ok(await presenting(), `4: ${key} does not leave`);
  }
  await gone('4: no reading view', 'article.reflow');
  await gone('4: no sidebar', SIDEBAR);
  await gone('4: no shortcuts sheet', '[role="dialog"]');
  await gone('4: no find bar', '[role="search"]');

  // ---- 3. Escape ---------------------------------------------------------------------------------------------------------
  await leave('3');
  await until('3: the toolbar back', (s) => !!document.querySelector(s), BAR);
  await until('3: the sidebar back', (s) => !!document.querySelector(s), SIDEBAR);
  await until('3: the page field shows the page reached', ([s, n]) => document.querySelector(s)?.value === String(n), [PAGE_FIELD, total]);
  assert.ok(await page.evaluate(() => document.activeElement?.matches('.stage') === true), '3: focus is on the stage after a key-opened presentation');
  await page.keyboard.press('s');
  await until('3: the sidebar closed again', (s) => !document.querySelector(s), SIDEBAR);
  const after = await snapshot();
  assert.deepEqual(after, before, '3: zoom, fit and scroll mode are as before entering');

  // ---- 5. the More menu ------------------------------------------------------------------------------------------------------
  await page.evaluate(() => document.activeElement?.blur());
  await openMore();
  await page.click('[role="menu"][aria-label="More"] [role="menuitem"]:text-is("More…")');
  const list = await stops();
  assert.equal(list[0], 'Open file…', '5: the first stop is unchanged');
  assert.equal(list.at(-1), 'Close PDF', '5: the last stop is unchanged');
  assert.equal(list[list.indexOf('Present') - 1], 'Print', '5: Present sits directly after Print, behind More…');
  assert.equal(await page.evaluate(() => [...document.querySelectorAll('[role="menuitem"]')].find((e) => e.textContent.trim() === 'Present').getAttribute('aria-keyshortcuts')), 'Shift+P', '5: Present names its key');
  await page.evaluate(() => [...document.querySelectorAll('[role="menuitem"]')].find((e) => e.textContent.trim() === 'Present').click());
  await until('5: the presentation to open from the menu', (s) => !!document.querySelector(s), PRESENT);
  await gone('5: the menu closed', '[role="menu"]');
  await page.click('.present-controls button');
  await until('5: Exit to leave', (s) => !document.querySelector(s), PRESENT);
  await until('5: focus back on the More button', (s) => document.activeElement?.matches(s), MORE);

  // ---- 6. fullscreen refused or missing -----------------------------------------------------------------------------------------
  await page.evaluate(() => {
    window.__fs = 0;
    HTMLElement.prototype.requestFullscreen = function () { window.__fs++; return window.__fsResult(); };
    window.__fsResult = () => Promise.resolve();
    Object.defineProperty(document, 'fullscreenEnabled', { value: false, configurable: true });
  });
  await enter('6, fullscreen disabled');
  const t1 = await at('6, disabled', 1);
  await page.keyboard.press('ArrowRight');
  await at('6, disabled: it works', 2);
  assert.equal(await page.evaluate(() => window.__fs), 0, '6: nothing is requested while fullscreen is not enabled');
  await leave('6, disabled');
  await page.evaluate(() => {
    Object.defineProperty(document, 'fullscreenEnabled', { value: true, configurable: true });
    window.__fsResult = () => Promise.reject(new Error('denied'));
  });
  await goto(1);
  await enter('6, rejecting');
  await until('6, rejecting: one request made', () => window.__fs === 1);
  await page.evaluate(() => window.__v.frame());
  await page.evaluate(() => window.__v.frame());
  assert.ok(await presenting(), '6: a refused request leaves the presentation up');
  await page.keyboard.press('ArrowRight');
  await at('6, rejecting: it works', 2);
  assert.ok(t1 >= 2);
  await leave('6, rejecting');

  // ---- 8. the controls fade ---------------------------------------------------------------------------------------------------
  await page.evaluate(() => { HTMLElement.prototype.requestFullscreen = undefined; });
  await goto(1);
  await enter('8');
  const away = { x: box.x + 8, y: box.y + box.h - 8 };
  await page.mouse.move(away.x, away.y);
  await until('8: the controls to fade after the pointer stops', (s) => getComputedStyle(document.querySelector(s)).opacity === '0', CONTROLS);
  assert.equal(await page.evaluate((s) => getComputedStyle(document.querySelector(s)).pointerEvents, CONTROLS), 'none', '8: faded controls take no pointer events');
  await page.mouse.move(away.x + 20, away.y - 20);
  await until('8: the controls to come back on a pointer move', (s) => getComputedStyle(document.querySelector(s)).opacity === '1', CONTROLS);
  await until('8: the controls to fade again', (s) => getComputedStyle(document.querySelector(s)).opacity === '0', CONTROLS);
  await leave('8');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await enter('8, reduced motion');
  await page.mouse.move(away.x, away.y);
  // Outlasts the 2.5 s controls fade (FADE_MS in Presentation.tsx), three times over.
  await clock('8: three fade periods pass', 3000 + 2500);
  assert.equal(await opacity(), '1', '8: under reduced motion the controls never fade');
  await leave('8, reduced motion');
  await page.emulateMedia({ reducedMotion: 'no-preference' });

  // ---- 7. a phone-sized window ------------------------------------------------------------------------------------------------
  await goto(1);
  await enter('7');
  await page.setViewportSize({ width: 360, height: 640 });
  await until('7: the presentation to refit to the 360 × 640 window', (s) => { const r = document.querySelector(s)?.getBoundingClientRect(); return !!r && innerWidth === 360 && r.width <= 360 && r.height <= 640 && r.height > 300; }, PRESENT);
  await page.mouse.move(away.x, 300);
  await until('7: the page drawn inside the window', () => {
    const p = document.querySelector('.present .page[data-page]')?.getBoundingClientRect();
    return !!p && p.width > 50 && p.left >= -1 && p.right <= innerWidth + 1 && p.top >= -1 && p.bottom <= innerHeight + 1;
  });
  const fit = await page.evaluate(() => {
    const inside = (r) => r.left >= -1 && r.right <= innerWidth + 1 && r.top >= -1 && r.bottom <= innerHeight + 1;
    const c = document.querySelector('.present-controls');
    return {
      controls: inside(c.getBoundingClientRect()), indicator: inside(document.querySelector('.present-page-no').getBoundingClientRect()),
      exit: inside(c.querySelector('button').getBoundingClientRect()),
      sideways: document.scrollingElement.scrollWidth > innerWidth || document.querySelector('.present').scrollWidth > document.querySelector('.present').clientWidth,
    };
  });
  assert.deepEqual(fit, { controls: true, indicator: true, exit: true, sideways: false }, '7: the controls lie inside the window and nothing scrolls sideways');
  await leave('7');
  await page.setViewportSize({ width: 1000, height: 768 });
  await until('7: the window back to 1000 wide', () => innerWidth === 1000 && !!document.querySelector('[role="toolbar"]'));

  // ---- 9. another document ------------------------------------------------------------------------------------------------------
  await goto(1);
  await enter('9');
  await openDoc('docs/long.pdf', 1);
  await until('9: the presentation to end when another document opens', (s) => !document.querySelector(s), PRESENT);
  await until('9: the toolbar for the new document', (s) => !!document.querySelector(s), BAR);

  // ---- 4b. Shift+P in the reading view (long.pdf, which has one) ------------------------------------------------------------------
  await page.evaluate(() => document.activeElement?.blur());
  await page.keyboard.press('r');
  await page.waitForSelector('article.reflow', { timeout: 10000 });
  await page.keyboard.press('Shift+P');
  await page.evaluate(() => window.__v.frame());
  await page.evaluate(() => window.__v.frame());
  assert.equal(await presenting(), false, '4b: Shift+P does nothing in the reading view');
  // The reading view draws no frame, so the check above cannot see a stray presenting state; the keys can: while presenting,
  // every key but Escape is skipped.
  await page.keyboard.press('s');
  await until('4b: the keys still work after Shift+P in the reading view', (s) => !!document.querySelector(s), SIDEBAR);
  await page.keyboard.press('s');
  await until('4b: the sidebar closes again in the reading view', (s) => !document.querySelector(s), SIDEBAR);
  // ...and leaves nothing waiting: back in the page view no presentation starts by itself.
  await page.keyboard.press('r');
  await viewIs('page');
  await page.evaluate(() => window.__v.frame());
  await page.evaluate(() => window.__v.frame());
  assert.equal(await presenting(), false, '4b: no presentation starts when the page view returns');
});
