// The bar's menus by keyboard (section D): the arrow keys, Home and End move across a menu's items and stop there, other
// keys reach the app, a pick or Escape hands focus back to the menu's own bar button, and disabled items are skipped.
const assert = require('node:assert/strict');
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

  // A 360 px window: the sheet fits, and nothing scrolls sideways.
  try {
    await page.setViewportSize({ width: 360, height: 760 });
    await until('D7: the More button in the 360 px window', () => !!document.querySelector('button[aria-label="More"]')?.offsetParent);
    // The toolbar is wider than 360 px before the sheet opens (Chrome.tsx, not this task's), so a click on More can scroll
    // .reader sideways; note it, then judge the sheet against .reader's own box, not the scrolled view.
    const before = await page.evaluate(() => { const r = document.querySelector('.reader'); return { readerScrollWidth: r.scrollWidth, clientWidth: r.clientWidth }; });
    if (before.readerScrollWidth > before.clientWidth) console.log(`note: at 360 px the reader's content is ${before.readerScrollWidth} px wide before the sheet opens`);
    await openProperties('D7, 360 px');
    await sheetRows('D7, 360 px');
    const fit = await page.evaluate((s) => {
      const e = document.querySelector(s), reader = document.querySelector('.reader');
      return { scrollWidth: document.documentElement.scrollWidth, innerWidth, left: e.offsetLeft, right: e.offsetLeft + e.offsetWidth, readerWidth: reader.clientWidth, contentFits: e.scrollWidth <= e.clientWidth };
    }, SHEET);
    assert.ok(fit.scrollWidth <= fit.innerWidth, `D7: at 360 px nothing scrolls sideways (${JSON.stringify(fit)})`);
    assert.ok(fit.left >= 0 && fit.right <= fit.readerWidth && fit.contentFits, `D7: at 360 px the sheet and its rows fit the window (${JSON.stringify(fit)})`);
    await page.keyboard.press('Escape');
    await until('D7: the Properties sheet to close on Escape (360 px)', (s) => !document.querySelector(s), SHEET);
  } finally {
    await page.setViewportSize(size);
  }
});
