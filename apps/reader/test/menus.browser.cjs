// The bar's menus by keyboard (section D): the arrow keys, Home and End move across a menu's items and stop there, other
// keys reach the app, a pick or Escape hands focus back to the menu's own bar button, and disabled items are skipped.
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { run } = require('./browser-kit.cjs');

run('menus', async ({ page, openDoc, goto, topOf, until, reports, pinPageView, viewMenu }) => {
  const START = 5;
  const VIEW = ['Rotate left', 'Rotate right', 'Vertical', 'Horizontal', 'One page', 'Off', 'Two pages', 'Two pages, cover alone', 'Hand tool'];
  const ZOOM = ['Fit width', 'Fit page', 'Actual size', '50%', '75%', '100%', '125%', '150%', '200%', '300%', '400%'];
  const OPENER = { View: 'button[aria-label="View"]', Zoom: 'button[aria-label^="Zoom "]', More: 'button[aria-label="More"]' };
  /** What has focus: a menu item's text, or a bar button's label, or the tag. */
  const focused = () => page.evaluate(() => {
    const a = document.activeElement;
    if (!a || a === document.body) return 'body';
    return a.closest('[role="menu"]') ? `item:${a.textContent.trim()}` : a.getAttribute('aria-label') ?? a.tagName.toLowerCase();
  });
  const isOpen = (menu) => page.evaluate((m) => !!document.querySelector(`[role="menu"][aria-label="${m}"]`), menu);
  /** The menu's enabled items, in order: its stops. */
  const stops = (menu) => page.evaluate((m) => [...document.querySelectorAll(`[role="menu"][aria-label="${m}"] [role^="menuitem"]`)]
    .filter((e) => !e.disabled && e.getAttribute('aria-disabled') !== 'true').map((e) => e.textContent.trim()), menu);
  const open = async (menu) => {
    await page.click(OPENER[menu]);
    await until(`the ${menu} menu to open with focus inside it`, (m) => !!document.querySelector(`[role="menu"][aria-label="${m}"]`)?.contains(document.activeElement), menu);
  };
  const close = async (menu) => {
    await page.keyboard.press('Escape');
    await until(`the ${menu} menu to close on Escape`, (m) => !document.querySelector(`[role="menu"][aria-label="${m}"]`), menu);
  };
  /** ArrowDown and ArrowUp walk `list` from the item focused on open and wrap at both ends; Home and End reach the ends;
   *  none of them changes the reported page or closes the menu. */
  const walks = async (where, menu, list, first) => {
    let at = list.indexOf(first);
    assert.ok(at >= 0, `${where}: the ${menu} menu opens on "${first}", one of its stops ${JSON.stringify(list)}`);
    assert.equal(await focused(), `item:${first}`, `${where}: the ${menu} menu opens with focus on "${first}"`);
    for (let i = 0; i <= list.length; i++) {
      await page.keyboard.press('ArrowDown');
      at = (at + 1) % list.length;
      assert.equal(await focused(), `item:${list[at]}`, `${where}: ArrowDown ${i + 1} time(s) in the ${menu} menu`);
    }
    for (let i = 0; i <= list.length; i++) {
      await page.keyboard.press('ArrowUp');
      at = (at - 1 + list.length) % list.length;
      assert.equal(await focused(), `item:${list[at]}`, `${where}: ArrowUp ${i + 1} time(s) in the ${menu} menu`);
    }
    await page.keyboard.press('End');
    assert.equal(await focused(), `item:${list.at(-1)}`, `${where}: End in the ${menu} menu`);
    await page.keyboard.press('ArrowDown');
    assert.equal(await focused(), `item:${list[0]}`, `${where}: ArrowDown from the last item wraps to the first in the ${menu} menu`);
    await page.keyboard.press('End');
    await page.keyboard.press('Home');
    assert.equal(await focused(), `item:${list[0]}`, `${where}: Home in the ${menu} menu`);
    await page.keyboard.press('ArrowUp');
    assert.equal(await focused(), `item:${list.at(-1)}`, `${where}: ArrowUp from the first item wraps to the last in the ${menu} menu`);
    assert.equal(await isOpen(menu), true, `${where}: the ${menu} menu stays open`);
    await reports(`${where}: after the keys in the ${menu} menu`, START);
  };

  await openDoc('docs/long.pdf', 1);
  await topOf(1);
  await goto(START);
  await topOf(START);
  await reports(`after a jump to page ${START}`, START);

  // ---- D1. the View menu -------------------------------------------------------------------------------
  await open('View');
  assert.deepEqual(await stops('View'), VIEW, 'D1: the View menu\'s stops');
  await walks('D1', 'View', VIEW, VIEW[0]);
  await close('View');

  // ---- D2. the zoom menu and the More menu ---------------------------------------------------------------
  await open('Zoom');
  assert.deepEqual(await stops('Zoom'), ZOOM, 'D2: the zoom menu\'s stops');
  await walks('D2', 'Zoom', ZOOM, 'Fit width');
  await close('Zoom');
  await open('More');
  const more = await stops('More');
  assert.ok(more.length >= 3 && more[0] === 'Open file…' && more.at(-1) === 'Close PDF', `D2: the More menu's stops ${JSON.stringify(more)}`);
  await walks('D2', 'More', more, more[0]);
  await close('More');

  // ---- D3. a key the menu has no use for reaches the app: N turns the page ------------------------------
  await open('View');
  await page.keyboard.press('n');
  await reports('D3: N with focus in the View menu', START + 1);
  await page.keyboard.press('p');
  await reports('D3: P with focus in the View menu', START);
  if (await isOpen('View')) await close('View');

  // ---- D4. a pick, and Escape, hand focus back --------------------------------------------------------------
  await open('View');
  await page.click('[role="menu"][aria-label="View"] [role="menuitemradio"]:text-is("Two pages")');
  await until('D4: the View menu to close after "Two pages"', () => !document.querySelector('[role="menu"][aria-label="View"]'));
  assert.equal(await focused(), 'View', 'D4: after "Two pages" focus is on the View button');
  await until(`D4: "Two pages" to put pages ${START} and ${START + 1} in one row`, (k) => {
    const a = window.__v.pageEl(k)?.getBoundingClientRect(), b = window.__v.pageEl(k + 1)?.getBoundingClientRect();
    return !!a && !!b && Math.abs(a.top - b.top) <= 1 && b.left > a.right;
  }, START);
  await open('View');
  await page.click('[role="menu"][aria-label="View"] [role="menuitemradio"]:text-is("Off")');
  await until('D4: the View menu to close after "Off"', () => !document.querySelector('[role="menu"][aria-label="View"]'));
  await until(`D4: "Off" to put page ${START + 1} below page ${START}`, (k) => {
    const a = window.__v.pageEl(k)?.getBoundingClientRect(), b = window.__v.pageEl(k + 1)?.getBoundingClientRect();
    return !!a && !!b && b.top >= a.bottom;
  }, START);
  await open('View');
  await page.keyboard.press('ArrowDown');
  await close('View');
  assert.equal(await focused(), 'View', 'D4: Escape with focus inside the View menu puts focus on the View button');
  await open('Zoom');
  await page.focus('button[aria-label="More"]');
  assert.equal(await focused(), 'More', 'D4: focus is moved out of the open zoom menu, to the More button');
  await page.keyboard.press('Escape');
  await until('D4: the zoom menu to close on Escape with focus outside it', () => !document.querySelector('[role="menu"][aria-label="Zoom"]'));
  assert.equal(await focused(), 'More', 'D4: Escape with focus outside the menu leaves focus where it was');
  await reports('D4: "Two pages" and back to "Off", then the picks and Escapes, keep the reported page', START);

  // ---- D5. a click that gives the button no focus, as a webview's does -------------------------------------
  await page.evaluate(() => {
    window.__noFocus = (e) => { if (e.target.closest('button')) e.preventDefault(); };
    document.addEventListener('mousedown', window.__noFocus, true);
    document.activeElement?.blur();
  });
  try {
    await page.click(OPENER.View);
    await until('D5: the View menu to open with focus inside it', () => !!document.querySelector('[role="menu"][aria-label="View"]')?.contains(document.activeElement));
    await page.click('[role="menu"][aria-label="View"] [role="menuitemradio"]:text-is("Horizontal")');
    await until('D5: the View menu to close after "Horizontal"', () => !document.querySelector('[role="menu"][aria-label="View"]'));
    assert.equal(await focused(), 'View', 'D5: after a pick by a click that moves no focus, focus is on the View button');
  } finally {
    await page.evaluate(() => document.removeEventListener('mousedown', window.__noFocus, true));
  }
  await until(`D5: page ${START} to lead the horizontal layout`, (k) => window.__v.lead('x') === k && window.__v.sharp(k), START);
  await page.keyboard.press('n');
  await reports('D5: N after the pick', START + 1);
  await page.keyboard.press('p');
  await reports('D5: P after the pick', START);
  await viewMenu('Vertical'); // back to the mode the later cases expect

  // ---- D6. a narrow window: the arrows skip the disabled Spreads items -------------------------------------
  await pinPageView();
  const size = page.viewportSize();
  try {
    await page.setViewportSize({ width: 600, height: 760 });
    await until('D6: the View button to be usable in the 600 px window', () => !document.querySelector('button[aria-label="View"]')?.disabled && !document.querySelector('article.reflow'));
    await open('View');
    const narrow = VIEW.filter((t) => !['Off', 'Two pages', 'Two pages, cover alone'].includes(t));
    assert.deepEqual(await stops('View'), narrow, 'D6: in 600 px the View menu\'s stops leave out the three Spreads items');
    await walks('D6', 'View', narrow, narrow[0]);
    await close('View');
  } finally {
    await page.setViewportSize(size);
  }

  // ---- D7. More → Properties: a modal sheet about the open document (Task 17a) --------------------------------------
  const SHEET = '[role="dialog"][aria-label="Properties"]';
  /** The sheet's rows as { label: value }, once nothing in it is still being read. */
  const sheetRows = async (what) => {
    await until(`${what}: the Properties sheet to finish reading`, (s) => { const dl = document.querySelector(`${s} dl`); return !!dl && dl.getAttribute('aria-busy') !== 'true'; }, SHEET);
    return page.evaluate((s) => Object.fromEntries([...document.querySelectorAll(`${s} dl > div`)].map((r) => [r.querySelector('dt').textContent, r.querySelector('dd').textContent])), SHEET);
  };
  const openProperties = async (what) => {
    await open('More');
    await page.click('[role="menu"][aria-label="More"] [role="menuitem"]:text-is("Properties")');
    await until(`${what}: the Properties sheet to open with focus inside it`, (s) => !!document.querySelector(s)?.contains(document.activeElement), SHEET);
    assert.equal(await isOpen('More'), false, `${what}: picking Properties closes the More menu`);
  };
  const sidebarOpen = () => page.evaluate(() => !!document.querySelector('aside.side[aria-label="Document navigation"]'));

  await openDoc('docs/viewer.pdf', 1);
  await reports('D7: viewer.pdf opened at page 1', 1);
  await page.evaluate(() => document.activeElement?.blur());
  await page.keyboard.press('s');
  await until('D7: the sidebar to open on S', () => !!document.querySelector('aside.side[aria-label="Document navigation"]'));
  await page.evaluate(() => document.activeElement?.blur());
  await openProperties('D7');
  const rows = await sheetRows('D7');
  assert.equal(await page.evaluate((s) => document.querySelector(s).textContent.includes('viewer.pdf'), SHEET), true, 'D7: the sheet names the file');
  assert.equal(rows['File name'], 'viewer.pdf', 'D7: the file name row');
  assert.equal(rows['Pages'], '5', 'D7: the page count row');
  assert.match(rows['File size'], /^\d+(\.\d)? (bytes|KB|MB)/, `D7: a file size (${rows['File size']})`);
  assert.equal(rows['Page size (page 1)'], '216 × 279 mm (Letter, portrait)', 'D7: page 1\'s size');

  // Under the sheet the reader's keys do nothing; Escape closes the sheet alone, and focus goes back to the More button.
  await page.keyboard.press('n');
  await page.waitForTimeout(300);
  await reports('D7: N with the Properties sheet open', 1);
  assert.equal(await page.evaluate((s) => !!document.querySelector(s), SHEET), true, 'D7: N leaves the sheet open');
  await page.keyboard.press('Escape');
  await until('D7: the Properties sheet to close on Escape', (s) => !document.querySelector(s), SHEET);
  assert.equal(await sidebarOpen(), true, 'D7: the same Escape leaves the sidebar open');
  assert.equal(await focused(), 'More', 'D7: closing the sheet puts focus on the More button');

  // Another page, reopened: the page size row is that page's (page 3 is 612 × 792 with its own /Rotate 90).
  await goto(3);
  await reports('D7: a jump to page 3', 3);
  await openProperties('D7, page 3');
  const rows3 = await sheetRows('D7, page 3');
  assert.equal(rows3['Page size (page 3)'], '279 × 216 mm (Letter, landscape)', `D7: page 3's size, its own /Rotate applied (${JSON.stringify(rows3)})`);
  await page.keyboard.press('Escape');
  await until('D7: the Properties sheet to close on Escape (page 3)', (s) => !document.querySelector(s), SHEET);
  await page.keyboard.press('Escape');
  await until('D7: the sidebar to close on a second Escape', () => !document.querySelector('aside.side[aria-label="Document navigation"]'));

  // ---- D9. More → Save a copy (Task 17b): viewer.pdf is read whole, so the download starts at once ---------------------
  {
    await page.click(OPENER.More);
    const item = '[role="menu"][aria-label="More"] [role="menuitem"]:text-is("Save a copy")';
    const items = await page.evaluate(() => [...document.querySelectorAll('[role="menu"][aria-label="More"] [role="menuitem"]')].map((e) => e.textContent.trim()));
    assert.equal(items[items.indexOf('Properties') + 1], 'Save a copy', `D9: "Save a copy" sits right after "Properties" ${JSON.stringify(items)}`);
    const [download] = await Promise.all([page.waitForEvent('download'), page.click(item)]);
    assert.equal(await isOpen('More'), false, 'D9: picking Save a copy closes the More menu');
    assert.equal(download.suggestedFilename(), 'viewer.pdf', 'D9: the copy is offered under the document\'s file name');
    const saved = readFileSync(await download.path());
    assert.ok(saved.equals(readFileSync(join(__dirname, 'fixtures', 'viewer-fixture.pdf'))), `D9: the copy's ${saved.length} bytes equal the fixture file's`);
    await until('D9: "Download started" to be toasted', () => window.__sent.some(([k, t]) => k === 'toast' && t === 'Download started: viewer.pdf'));
    assert.equal(await page.evaluate(() => document.querySelector('.notice')), null, 'D9: no strip and no alert for a file read whole');
    await download.delete();
  }

  // ---- D10. Ctrl+I opens Properties; a chord's Shift and Alt must be as written (Task 17c, ruling 17c-b) ---------------
  {
    const FIND = 'input[aria-label="Find in PDF"]';
    const sheetOpen = () => page.evaluate((s) => !!document.querySelector(s), SHEET);
    const findBarOpen = () => page.evaluate(() => !!document.querySelector('.findbar'));
    const closeSheet = async (what) => {
      await page.keyboard.press('Escape');
      await until(`${what}: the Properties sheet to close on Escape`, (s) => !document.querySelector(s), SHEET);
    };
    await page.evaluate(() => document.activeElement?.blur());
    await page.keyboard.press('Control+Shift+I');
    await page.waitForTimeout(300);
    assert.equal(await sheetOpen(), false, 'D10: Ctrl+Shift+I (the developer tools) opens no sheet');
    await page.keyboard.press('Control+i');
    await until('D10: Ctrl+I to open the Properties sheet with focus inside it', (s) => !!document.querySelector(s)?.contains(document.activeElement), SHEET);
    await closeSheet('D10');

    await page.keyboard.press('Control+Shift+F');
    await page.waitForTimeout(300);
    assert.equal(await findBarOpen(), false, 'D10: Ctrl+Shift+F does not open the find bar');
    await page.keyboard.press('Control+f');
    await until('D10: Ctrl+F to open the find bar with focus in its box', (f) => document.activeElement?.matches(f), FIND);

    // A chord types nothing, so it works with the focus in the find box; closing the sheet gives the box its focus back.
    await page.keyboard.press('Control+i');
    await until('D10: Ctrl+I in the find box to open the Properties sheet', (s) => !!document.querySelector(s)?.contains(document.activeElement), SHEET);
    await closeSheet('D10, from the find box');
    assert.equal(await page.evaluate((f) => document.activeElement?.matches(f), FIND), true, 'D10: closing the sheet puts focus back in the find box');
    assert.equal(await findBarOpen(), true, 'D10: the Escape that closed the sheet leaves the find bar open');
    await page.keyboard.press('Escape');
    await until('D10: the find bar to close on Escape', () => !document.querySelector('.findbar'));
  }

  // ---- D8. A 360 px window: every bar control lies inside it and nothing scrolls sideways (ruling 17a-j) ----------------
  const HDR = '[role="toolbar"][aria-label="Reader controls"] button[aria-label="HDR contrast"]';
  const hdrOn = () => page.evaluate(() => document.querySelector('.reader').dataset.hdr === 'on');
  /** The bar's visible controls, each with its box; the bar's and .reader's widths. */
  const barBoxes = () => page.evaluate(() => {
    const bar = document.querySelector('[role="toolbar"][aria-label="Reader controls"]'), reader = document.querySelector('.reader');
    const tools = [...bar.querySelectorAll('.tool, input')].filter((e) => e.getClientRects().length > 0).map((e) => {
      const r = e.getBoundingClientRect();
      return { label: e.getAttribute('aria-label'), left: Math.round(r.left * 10) / 10, right: Math.round(r.right * 10) / 10 };
    });
    const body = bar.querySelector('.lg-body') ?? bar;
    return { innerWidth, barWidth: bar.getBoundingClientRect().width, barContent: body.scrollWidth, readerScrollWidth: reader.scrollWidth, readerClientWidth: reader.clientWidth, scrollLeft: reader.scrollLeft, tools };
  });
  const barFits = async (where) => {
    const b = await barBoxes();
    console.log(`measure ${where}: window ${b.innerWidth}, bar ${b.barWidth}, bar content ${b.barContent}, .reader ${b.readerScrollWidth}/${b.readerClientWidth}`);    for (const t of b.tools) assert.ok(t.left >= 0 && t.right <= b.innerWidth, `${where}: "${t.label}" lies inside the window (${JSON.stringify(t)}, window ${b.innerWidth})`);
    assert.ok(b.barContent <= Math.ceil(b.barWidth), `${where}: the bar's controls fit inside the bar (${b.barContent} > ${b.barWidth})`);
    assert.ok(b.readerScrollWidth <= b.readerClientWidth, `${where}: .reader cannot scroll sideways (${b.readerScrollWidth} > ${b.readerClientWidth})`);
    return b;
  };
  const inWindow = (sel) => page.evaluate((s) => { const r = document.querySelector(s).getBoundingClientRect(); return { left: r.left, right: r.right, innerWidth, scrollLeft: document.querySelector('.reader').scrollLeft }; }, sel);

  // At the default width the HDR tool stays in the bar: the narrow rule must not hide it everywhere.
  assert.ok(await page.evaluate((s) => document.querySelector(s)?.getClientRects().length > 0, HDR), 'D8: at the default width the HDR tool is in the bar');
  await barBoxes().then((b) => console.log(`measure D8, default width: window ${b.innerWidth}, bar content ${b.barContent}`));

  try {
    await page.setViewportSize({ width: 360, height: 760 });
    await until('D8: the More button in the 360 px window', () => !!document.querySelector('button[aria-label="More"]')?.offsetParent);
    assert.equal(await page.evaluate(() => document.querySelector('.reader').dataset.view), 'page', 'D8: the 360 px page-view case runs in the page view');
    await barFits('D8, page view, 360 px');

    // More: the click scrolls nothing, and the menu is inside the window.
    await open('More');
    const menu = await inWindow('[role="menu"][aria-label="More"]');
    assert.equal(menu.scrollLeft, 0, `D8: clicking More leaves .reader unscrolled (${JSON.stringify(menu)})`);
    assert.ok(menu.left >= 0 && menu.right <= menu.innerWidth, `D8: the More menu lies inside the window (${JSON.stringify(menu)})`);
    await close('More');

    // Properties: the sheet's own box is inside the window, and nothing scrolls sideways.
    await openProperties('D8, 360 px');
    await sheetRows('D8, 360 px');
    const fit = await page.evaluate((s) => {
      const e = document.querySelector(s), r = e.getBoundingClientRect();
      return { scrollWidth: document.documentElement.scrollWidth, innerWidth, left: r.left, right: r.right, scrollLeft: document.querySelector('.reader').scrollLeft, contentFits: e.scrollWidth <= e.clientWidth };
    }, SHEET);
    assert.ok(fit.scrollWidth <= fit.innerWidth, `D8: at 360 px nothing scrolls sideways (${JSON.stringify(fit)})`);
    assert.ok(fit.left >= 0 && fit.right <= fit.innerWidth && fit.contentFits, `D8: at 360 px the sheet and its rows lie inside the window (${JSON.stringify(fit)})`);
    assert.equal(fit.scrollLeft, 0, `D8: with Properties open .reader is unscrolled (${JSON.stringify(fit)})`);
    await page.keyboard.press('Escape');
    await until('D8: the Properties sheet to close on Escape (360 px)', (s) => !document.querySelector(s), SHEET);

    // HDR is still switchable at 360 px: through Appearance, and through h.
    const hdr0 = await hdrOn();
    await page.click('button[aria-label="Appearance"]');
    await until('D8: the Appearance popover to open', () => !!document.querySelector('[role="dialog"][aria-label="Appearance"]'));
    await page.click('[role="dialog"][aria-label="Appearance"] input[role="switch"]');
    await until('D8: the Appearance switch to flip HDR', (was) => (document.querySelector('.reader').dataset.hdr === 'on') !== was, hdr0);
    await page.keyboard.press('Escape');
    await until('D8: the Appearance popover to close on Escape', () => !document.querySelector('[role="dialog"][aria-label="Appearance"]'));
    await page.evaluate(() => document.activeElement?.blur());
    await page.keyboard.press('h');
    await until('D8: h to flip HDR back', (was) => (document.querySelector('.reader').dataset.hdr === 'on') === was, hdr0);

    // The reading view at 360 px (viewer.pdf has none: its broken page stops the reading model, so long.pdf).
    await openDoc('docs/long.pdf', 1);
    await page.evaluate(() => document.activeElement?.blur());
    await page.keyboard.press('r');
    await page.waitForSelector('article.reflow', { timeout: 10000 });
    await page.waitForTimeout(300);
    await barFits('D8, reading view, 360 px');
    await page.evaluate(() => document.activeElement?.blur());
    await page.keyboard.press('r');
    await page.waitForSelector('article.reflow', { state: 'detached', timeout: 10000 });
  } finally {
    await page.setViewportSize(size);
  }
});
