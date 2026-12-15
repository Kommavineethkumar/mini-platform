// The bar's menus by keyboard (section D): the arrow keys, Home and End move across a menu's items and stop there, other
// keys reach the app, a pick or Escape hands focus back to the menu's own bar button, and disabled items are skipped.
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { run } = require('./browser-kit.cjs');

run('menus', async ({ page, startOptions, openDoc, goto, topOf, until, reports, pinPageView, viewMenu, zoomMenu, K, LETTER }) => {
  const START = 5;
  const FITS = ['Fit width', 'Fit page', 'Actual size'];
  const ZOOM = [...FITS, 'Other sizes…'];
  const SIZES = [...FITS, '50%', '75%', '100%', '125%', '150%', '200%', '300%', '400%'];
  const OPENER = { Zoom: 'button[aria-label^="Zoom "]', More: 'button[aria-label="More"]' };
  const APPEARANCE = '[role="dialog"][aria-label="Appearance"]';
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

  // ---- D0. the start screen's way to the Keyboard shortcuts sheet (Task 17c, ruling 17c-h) ----------------------------
  const SHORTCUTS = '[role="dialog"][aria-label="Keyboard shortcuts"]';
  const shortcutsOpen = () => page.evaluate((s) => !!document.querySelector(s), SHORTCUTS);
  const toShortcuts = async (what) => until(`${what}: the Keyboard shortcuts sheet to open with focus inside it`, (s) => !!document.querySelector(s)?.contains(document.activeElement), SHORTCUTS);
  const closeShortcuts = async (what) => {
    await page.keyboard.press('Escape');
    await until(`${what}: the Keyboard shortcuts sheet to close on Escape`, (s) => !document.querySelector(s), SHORTCUTS);
  };
  {
    const OPEN = '.empty-state button.shortcuts-open';
    await until('D0: the start screen', () => !!document.querySelector('.empty-state'));
    assert.equal(await page.locator('.empty-state details.more-opts[open]').count(), 0, 'D0: More options is folded at rest');
    await startOptions();
    assert.equal(await page.evaluate(() => !!document.querySelector('.empty-state .keys') || document.querySelector('.empty-state').textContent.includes('Shortcuts:')), false,
      'D0: the hand-written "Shortcuts:" line is gone');
    assert.equal(await page.evaluate((s) => document.querySelector(s)?.textContent.trim(), OPEN), 'Keyboard shortcuts?', 'D0: the button reads "Keyboard shortcuts" with its key, ?');
    await page.click(OPEN);
    await toShortcuts('D0, the button');
    await closeShortcuts('D0, the button');
    assert.equal(await page.evaluate((s) => document.activeElement?.matches(s), OPEN), true, 'D0: closing the sheet puts focus back on the button');
    await page.evaluate(() => document.activeElement?.blur());
    await page.keyboard.press('?');
    await toShortcuts('D0, ? with no document');
    await closeShortcuts('D0, ? with no document');
    assert.equal(await page.evaluate(() => !!document.querySelector('.empty-state')), true, 'D0: the start screen is still there');
  }

  await openDoc('docs/long.pdf', 1);
  await topOf(1);
  await goto(START);
  await topOf(START);
  await reports(`after a jump to page ${START}`, START);

  // ---- D1. the Appearance popover: the page view's settings, focus on the checked colour, Escape closes it ----------
  await page.click('button[aria-label="Appearance"]');
  await until('D1: the Appearance popover to open with focus on the checked colour', (d) => {
    const a = document.activeElement;
    return !!document.querySelector(d)?.contains(a) && a.getAttribute('role') === 'radio' && a.getAttribute('aria-checked') === 'true' && !!a.closest('[aria-label="Reading mode"]');
  }, APPEARANCE);
  const groups = await page.evaluate((d) => [...document.querySelectorAll(`${d} [role="radiogroup"]`)].map((g) => g.getAttribute('aria-label')), APPEARANCE);
  assert.deepEqual(groups, ['Reading mode', 'Scroll', 'Side by side', 'Show as'], 'D1: the Appearance popover\'s choices in the page view');
  assert.equal(await page.locator(`${APPEARANCE} button[aria-label="Rotate right"]`).count(), 1, 'D1: Rotate right is in the popover');
  assert.equal(await page.locator(`${APPEARANCE} details.more-opts[open]`).count(), 0, 'D1: More options is folded at rest');
  // The page view's rows and their choices fit the popover's width: none runs past its edge.
  const spill = await page.evaluate((d) => {
    const box = document.querySelector(d).getBoundingClientRect();
    return [...document.querySelectorAll(`${d} .pop-row, ${d} .pop-row > *, ${d} .segs > button`)].filter((r) => r.getClientRects().length > 0)
      .map((r) => r.getBoundingClientRect()).filter((r) => r.right > box.right + 0.5 || r.left < box.left - 0.5).length;
  }, APPEARANCE);
  assert.equal(spill, 0, 'D1: every row of the Appearance popover lies inside it');
  await page.keyboard.press('Escape');
  await until('D1: the Appearance popover to close on Escape', (d) => !document.querySelector(d), APPEARANCE);
  await reports('D1: opening and closing the Appearance popover keeps the reported page', START);

  // ---- D2. the zoom menu (its sizes behind "Other sizes…") and the More menu ---------------------------------
  await open('Zoom');
  assert.deepEqual(await stops('Zoom'), ZOOM, 'D2: the zoom menu\'s stops at rest');
  await walks('D2', 'Zoom', ZOOM, 'Fit width');
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await until('D2: "Other sizes…" to show the sizes in its place and focus the first', () => document.activeElement?.textContent.trim() === '50%');
  assert.deepEqual(await stops('Zoom'), SIZES, 'D2: the zoom menu\'s stops after "Other sizes…"');
  await walks('D2', 'Zoom', SIZES, '50%');
  await close('Zoom');
  await open('More');
  const more = await stops('More');
  assert.ok(more.length >= 3 && more.length <= 8 && more[0] === 'Open file…' && more.at(-1) === 'Close PDF' && more.includes('More…'), `D2: the More menu's stops at rest ${JSON.stringify(more)}`);
  await walks('D2', 'More', more, more[0]);
  await close('More');

  // ---- D3. a key the menu has no use for reaches the app: N turns the page ------------------------------
  await open('Zoom');
  await page.keyboard.press('n');
  await reports('D3: N with focus in the zoom menu', START + 1);
  await page.keyboard.press('p');
  await reports('D3: P with focus in the zoom menu', START);
  if (await isOpen('Zoom')) await close('Zoom');

  // ---- D4. a setting in the popover, and Escape, hand focus back ---------------------------------------------
  await viewMenu('Two pages');
  await until(`D4: "Two pages" to put pages ${START} and ${START + 1} in one row`, (k) => {
    const a = window.__v.pageEl(k)?.getBoundingClientRect(), b = window.__v.pageEl(k + 1)?.getBoundingClientRect();
    return !!a && !!b && Math.abs(a.top - b.top) <= 1 && b.left > a.right;
  }, START);
  await viewMenu('Off');
  await until(`D4: "Off" to put page ${START + 1} below page ${START}`, (k) => {
    const a = window.__v.pageEl(k)?.getBoundingClientRect(), b = window.__v.pageEl(k + 1)?.getBoundingClientRect();
    return !!a && !!b && b.top >= a.bottom;
  }, START);
  await open('Zoom');
  await page.keyboard.press('ArrowDown');
  await close('Zoom');
  assert.ok((await focused()).startsWith('Zoom '), 'D4: Escape with focus inside the zoom menu puts focus on the zoom button');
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
    await page.click(OPENER.Zoom);
    await until('D5: the zoom menu to open with focus inside it', () => !!document.querySelector('[role="menu"][aria-label="Zoom"]')?.contains(document.activeElement));
    await page.click('[role="menu"][aria-label="Zoom"] [role="menuitemradio"]:text-is("Fit page")');
    await until('D5: the zoom menu to close after "Fit page"', () => !document.querySelector('[role="menu"][aria-label="Zoom"]'));
    assert.ok((await focused()).startsWith('Zoom '), 'D5: after a pick by a click that moves no focus, focus is on the zoom button');
  } finally {
    await page.evaluate(() => document.removeEventListener('mousedown', window.__noFocus, true));
  }
  await page.keyboard.press('n');
  await reports('D5: N after the pick', START + 1);
  await page.keyboard.press('p');
  await reports('D5: P after the pick', START);
  await zoomMenu('Fit width'); // back to the fit the later cases expect

  // ---- D6. a narrow window: the Side by side choices are off, keep their mark and say why ---------------------
  await pinPageView();
  const size = page.viewportSize();
  try {
    await page.setViewportSize({ width: 600, height: 760 });
    await until('D6: the page view in the 600 px window', () => !document.querySelector('article.reflow'));
    await page.click('button[aria-label="Appearance"]');
    await until('D6: the Appearance popover to open', (d) => !!document.querySelector(d), APPEARANCE);
    const row = await page.evaluate((d) => ({
      off: [...document.querySelectorAll(`${d} [aria-label="Side by side"] [role="radio"]`)].map((b) => b.disabled),
      why: [...document.querySelectorAll(`${d} .hint`)].some((e) => e.textContent.trim() === 'Needs a wider window'),
    }), APPEARANCE);
    assert.deepEqual(row, { off: [true, true, true], why: true }, 'D6: in 600 px the three Side by side choices are off and the row says why');
    await page.keyboard.press('Escape');
    await until('D6: the Appearance popover to close on Escape', (d) => !document.querySelector(d), APPEARANCE);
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
    await page.click('[role="menu"][aria-label="More"] [role="menuitem"]:text-is("More…")');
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
    assert.equal(items[items.indexOf('More…') - 1], 'Save a copy', `D9: "Save a copy" is the last row before "More…" ${JSON.stringify(items)}`);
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

  // ---- D11. the Keyboard shortcuts sheet with a document open (Task 17c, rulings 17c-c, 17c-g) ---------------------
  {
    const FIND = 'input[aria-label="Find in PDF"]';
    const PAGE_BOX = 'input[aria-label^="Page, of"]';
    const blur = () => page.evaluate(() => document.activeElement?.blur());
    await goto(1);
    await reports('D11: a jump to page 1', 1);

    // ? opens it, and its keys are written as this browser's platform writes them.
    await blur();
    await page.keyboard.press('?');
    await toShortcuts('D11, ?');
    const findKeys = await page.evaluate((s) => [...document.querySelectorAll(`${s} .shortcuts dl > div`)]
      .find((row) => row.querySelector('dt')?.textContent.trim() === 'Find in PDF')?.querySelector('dd .kbd')?.textContent.trim(), SHORTCUTS);
    const apple = await page.evaluate(() => /mac|iphone|ipad|ipod|darwin/i.test(navigator.userAgentData?.platform || navigator.platform));
    assert.equal(findKeys, apple ? '⌘F' : 'Ctrl+F', `D11: the Find in PDF row's key on this platform (${apple ? 'Apple' : 'not Apple'})`);

    // The sheet is modal: the Reader's own keys do nothing under it.
    await page.keyboard.press('n');
    await page.keyboard.press('Control+f');
    await page.waitForTimeout(300);
    await reports('D11: N with the sheet open does not turn the page', 1);
    assert.equal(await page.evaluate(() => !!document.querySelector('.findbar')), false, 'D11: Ctrl+F with the sheet open does not open the find bar');
    assert.equal(await shortcutsOpen(), true, 'D11: the sheet is still open');
    await closeShortcuts('D11');

    // One Escape closes the sheet and nothing under it. (D10's find at this width may have left the sidebar open; it is
    // left as it was found.)
    const sidebarWasOpen = await sidebarOpen();
    await blur();
    if (!sidebarWasOpen) {
      await page.keyboard.press('s');
      await until('D11: the sidebar to open on S', () => !!document.querySelector('aside.side[aria-label="Document navigation"]'));
      await blur();
    }
    await page.keyboard.press('?');
    await toShortcuts('D11, ? over the sidebar');
    await closeShortcuts('D11, over the sidebar');
    assert.equal(await sidebarOpen(), true, 'D11: the Escape that closed the sheet leaves the sidebar open');
    if (!sidebarWasOpen) {
      await blur();
      await page.keyboard.press('s');
      await until('D11: the sidebar to close on S', () => !document.querySelector('aside.side[aria-label="Document navigation"]'));
    }

    // ? typed in a box is typing, not a shortcut.
    await page.keyboard.press('Control+f');
    await until('D11: Ctrl+F to open the find bar with focus in its box', (f) => document.activeElement?.matches(f), FIND);
    await page.keyboard.press('?');
    await page.waitForTimeout(300);
    assert.equal(await page.evaluate((f) => document.querySelector(f).value, FIND), '?', 'D11: ? in the find box is typed into it');
    assert.equal(await shortcutsOpen(), false, 'D11: ? in the find box opens no sheet');
    await page.fill(FIND, '');
    await page.keyboard.press('Escape');
    await until('D11: the find bar to close on Escape', () => !document.querySelector('.findbar'));
    await page.focus(PAGE_BOX);
    await page.keyboard.press('?');
    await page.waitForTimeout(300);
    assert.equal(await shortcutsOpen(), false, 'D11: ? in the page box opens no sheet');
    // The page box keeps digits only, so the ? is typed and then dropped; the box keeps its focus.
    assert.equal(await page.evaluate((b) => document.activeElement?.matches(b), PAGE_BOX), true, 'D11: the page box keeps its focus');
    await page.keyboard.press('Escape');
    await reports('D11: after typing in the page box', 1);

    // More → Keyboard shortcuts: the menu closes, and closing the sheet hands focus back to More.
    await open('More');
    await page.click('[role="menu"][aria-label="More"] [role="menuitem"]:text-is("More…")');
    await until('D11: More… to move focus to Print', () => document.activeElement?.textContent.trim() === 'Print');
    const items = await stops('More');
    assert.equal(items[items.indexOf('Close PDF') - 1], 'Keyboard shortcuts', `D11: "Keyboard shortcuts" is the last row before "Close PDF" ${JSON.stringify(items)}`);
    await page.click('[role="menu"][aria-label="More"] [role="menuitem"]:text-is("Keyboard shortcuts")');
    await toShortcuts('D11, More → Keyboard shortcuts');
    assert.equal(await isOpen('More'), false, 'D11: opening the sheet closes the More menu');
    await closeShortcuts('D11, from More');
    assert.equal(await focused(), 'More', 'D11: closing the sheet puts focus back on the More button');

    // At 360 × 480 the sheet lies inside the window, nothing scrolls sideways, and its last row scrolls into view inside it.
    try {
      await page.setViewportSize({ width: 360, height: 480 });
      await blur();
      await page.keyboard.press('?');
      await toShortcuts('D11, 360 × 480');
      const fit = await page.evaluate(async (s) => {
        const sheet = document.querySelector(s);
        // A narrow window slides the sheet up from the bottom (the kit's mini-sheet-up); measure where it comes to rest.
        await Promise.all(sheet.getAnimations({ subtree: true }).map((a) => a.finished));
        const rows = sheet.querySelectorAll('.shortcuts dl > div');
        const last = rows[rows.length - 1];
        last.scrollIntoView({ block: 'nearest' });
        const box = sheet.getBoundingClientRect();
        const lastBox = last.getBoundingClientRect();
        const pane = (last.closest('.db') ?? sheet).getBoundingClientRect();
        const reader = document.querySelector('.reader');
        return {
          sheet: { left: box.left, top: box.top, right: box.right, bottom: box.bottom }, innerWidth, innerHeight,
          readerWide: reader.scrollWidth - reader.clientWidth, readerLeft: reader.scrollLeft,
          last: { label: last.querySelector('dt').textContent.trim(), top: lastBox.top, bottom: lastBox.bottom }, pane: { top: pane.top, bottom: pane.bottom },
        };
      }, SHORTCUTS);
      assert.ok(fit.sheet.left >= 0 && fit.sheet.top >= 0 && fit.sheet.right <= fit.innerWidth + 0.5 && fit.sheet.bottom <= fit.innerHeight + 0.5,
        `D11: at 360 × 480 the sheet lies inside the window ${JSON.stringify(fit)}`);
      assert.ok(fit.readerWide <= 0 && fit.readerLeft === 0, `D11: at 360 × 480 .reader does not scroll sideways ${JSON.stringify(fit)}`);
      assert.ok(fit.last.top >= fit.pane.top - 0.5 && fit.last.bottom <= fit.pane.bottom + 0.5,
        `D11: at 360 × 480 the last row ("${fit.last.label}") scrolls into view inside the sheet ${JSON.stringify(fit)}`);
      await closeShortcuts('D11, 360 × 480');
    } finally {
      await page.setViewportSize(size);
    }
  }

  /** The page view refitted to the window as it is now: page n's box is the fit-width size the pane implies (the
   *  layout's own sum, `__v.expect`), and the bar's Zoom label is that box's scale as a percent. A resize changes the
   *  pane at once but the box and the label only a moment later, so neither half holds on a stale value. */
  const refitted = (what, n = 1) => until(what, ([k, size, p]) => {
    const w = window.__v.width(p), fit = window.__v.expect('width', 1, k, size) * size.w;
    const label = document.querySelector('[aria-label^="Zoom "]')?.getAttribute('aria-label');
    return Math.abs(w - fit) < 0.05 && label === `Zoom ${Math.round((w / size.w / k.CSS_PER_PT) * 100)}%`;
  }, [K, LETTER, n]);

  // ---- D12. One sheet at a time: opening either sheet by mouse closes the other (Task 17c, ruling 17c-l) -----------------
  // The sheets have no scrim. At 1920 × 1080 the open sheet leaves both the More button and its menu clear (measured; at
  // 1600 px and below the sheet covers More), so a mouse can reach the other sheet's menu item while one sheet is open.
  {
    const dialogs = () => page.evaluate(() => [...document.querySelectorAll('[role="dialog"]')].map((d) => d.getAttribute('aria-label')));
    const onlyDialog = (what, title) => until(`${what}: exactly one sheet open, titled ${title}`,
      (t) => { const d = document.querySelectorAll('[role="dialog"]'); return d.length === 1 && d[0].getAttribute('aria-label') === t; }, title)
      .catch(async (e) => { throw new Error(`${e.message} (open: ${JSON.stringify(await dialogs())})`); });
    const moreItem = async (label) => {
      await page.click(OPENER.More);
      await page.click('[role="menu"][aria-label="More"] [role="menuitem"]:text-is("More…")');
      await page.click(`[role="menu"][aria-label="More"] [role="menuitem"]:text-is("${label}")`);
    };
    // The fitted zoom follows the window ("Zoom 135%" at 1920 px) and refits a moment after a resize, so D12 waits for
    // the refit at each end: at 1920 px before it opens the sheets, and back at the restored size before D8 measures.
    const size = page.viewportSize();
    await page.setViewportSize({ width: 1920, height: 1080 });
    try {
      await goto(1);
      await reports('D12: a jump to page 1', 1);
      await refitted('D12: the zoom to refit to the 1920 px window');
      await page.evaluate(() => document.activeElement?.blur());
      await page.keyboard.press('?');
      await toShortcuts('D12, by ?');
      await moreItem('Properties');
      await onlyDialog('D12: More → Properties over Keyboard shortcuts', 'Properties');
      assert.deepEqual(await dialogs(), ['Properties'], 'D12: Properties replaced the shortcuts sheet');
      await until('D12: focus inside Properties', (s) => !!document.querySelector(s)?.contains(document.activeElement), SHEET);
      await moreItem('Keyboard shortcuts');
      await onlyDialog('D12: More → Keyboard shortcuts over Properties', 'Keyboard shortcuts');
      assert.deepEqual(await dialogs(), ['Keyboard shortcuts'], 'D12: the shortcuts sheet replaced Properties');
      await toShortcuts('D12, from More over Properties');
      await page.keyboard.press('Escape');
      await until('D12: one Escape closes the last sheet', () => !document.querySelector('[role="dialog"]'));
      const landed = await page.evaluate(() => {
        const a = document.activeElement;
        return { connected: !!a && a.isConnected, body: a === document.body, what: a?.outerHTML.slice(0, 80) };
      });
      assert.ok(landed.connected && !landed.body, `D12: focus lands on a connected element that is not body ${JSON.stringify(landed)}`);
      await page.keyboard.press('ArrowRight');
      await reports('D12: ArrowRight turns the page after the sheets', 2);
      await goto(1);
      await reports('D12: back to page 1, where D8 expects the reader', 1);
    } finally {
      await page.setViewportSize(size);
    }
    await refitted('D12: the zoom to refit to the restored window');
  }

  // ---- D8. A 360 px window: every bar control lies inside it and nothing scrolls sideways (ruling 17a-j) ----------------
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

  // Extra contrast (once HDR) has no bar button at any width: it lives in the Appearance popover, and on h.
  assert.equal(await page.locator('[role="toolbar"][aria-label="Reader controls"] button[aria-label="HDR contrast"], [role="toolbar"][aria-label="Reader controls"] button[aria-label="Extra contrast"]').count(), 0, 'D8: the bar has no contrast button');
  await barBoxes().then((b) => console.log(`measure D8, default width: window ${b.innerWidth}, bar content ${b.barContent}`));

  try {
    await page.setViewportSize({ width: 360, height: 760 });
    await refitted('D8: the zoom to refit to the 360 px window');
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

    // Extra contrast is still switchable at 360 px: through Appearance's More options, and through h.
    const hdr0 = await hdrOn();
    await page.click('button[aria-label="Appearance"]');
    await until('D8: the Appearance popover to open', () => !!document.querySelector('[role="dialog"][aria-label="Appearance"]'));
    if (!hdr0) await page.click('[role="dialog"][aria-label="Appearance"] details.more-opts > summary');
    await page.click('[role="dialog"][aria-label="Appearance"] button[role="switch"][aria-label="Extra contrast"]');
    await until('D8: the Appearance switch to flip Extra contrast', (was) => (document.querySelector('.reader').dataset.hdr === 'on') !== was, hdr0);
    await page.keyboard.press('Escape');
    await until('D8: the Appearance popover to close on Escape', () => !document.querySelector('[role="dialog"][aria-label="Appearance"]'));
    await page.evaluate(() => document.activeElement?.blur());
    await page.keyboard.press('h');
    await until('D8: h to flip Extra contrast back', (was) => (document.querySelector('.reader').dataset.hdr === 'on') === was, hdr0);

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
