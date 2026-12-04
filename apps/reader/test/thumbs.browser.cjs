// Page thumbnails (Task 16): the checks that need real pictures, real scrolling and the real sidebar. viewer.pdf's page 2
// is landscape and page 4 is broken; long.pdf has 300 pages.
const assert = require('node:assert/strict');
const { run } = require('./browser-kit.cjs');

run('thumbs', async ({ page, openDoc, goto, until, rotateMenu, readerInfo }) => {
  const barPage = () => page.evaluate(() => document.querySelector('input[aria-label^="Page, of"]').value);
  /** Open the sidebar if it is shut, then its Pages tab, and wait for the list. */
  const openPages = async () => {
    if (!(await page.evaluate(() => !!document.querySelector('.side')))) {
      await page.locator('button[aria-label="Contents and search results"]').click();
      await until('the sidebar to open', () => !!document.querySelector('.side'));
    }
    // From the keyboard, so the tab's keys stay covered; the pointer reaching the tabs has its own case below.
    await page.getByRole('tab', { name: 'Pages' }).focus();
    await page.keyboard.press('Enter');
    await until('the Pages list', () => !!document.querySelector('.side .thumbs[role="listbox"]'));
  };
  const drawn = (n, what) => until(`${what}: thumbnail ${n} drawn`, (k) => {
    const c = document.querySelector(`.thumb[data-page="${k}"] canvas`);
    return !!c && c.width > 0 && c.height > 0;
  }, n);
  /** Thumbnail n's picture size as laid out (CSS px), or null when it has none. */
  const picture = (n) => page.evaluate((k) => {
    const c = document.querySelector(`.thumb[data-page="${k}"] canvas`);
    if (!c) return null;
    const r = c.getBoundingClientRect();
    return { w: r.width, h: r.height };
  }, n);
  const selected = () => page.evaluate(() => [...document.querySelectorAll('.thumb[aria-selected="true"]')].map((e) => Number(e.dataset.page)));

  await openDoc('docs/viewer.pdf', 1);
  await until('page 1 drawn', () => window.__v.sharp(1));
  await openPages();

  // ---- opening the tab paints page 1: its middle painted, its ink where the page's is -------------------------
  // viewer.pdf's page 1 carries one line of text about a tenth of the way down and nothing in its middle, so "not blank"
  // is read as: the middle is painted paper (opaque, not the empty placeholder) and the picture's ink lies where the
  // page view's ink lies.
  await drawn(1, 'on opening the tab');
  const ink = await page.evaluate(() => {
    const rows = (c) => {
      const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data, out = [];
      for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 0 && Math.min(d[i], d[i + 1], d[i + 2]) < 200) out.push(Math.floor(i / 4 / c.width) / c.height);
      return out.length ? { n: out.length, top: Math.min(...out), bottom: Math.max(...out) } : { n: 0, top: 0, bottom: 0 };
    };
    const c = document.querySelector('.thumb[data-page="1"] canvas'), pc = document.querySelector('.page[data-page="1"] canvas');
    const x0 = Math.floor(c.width / 4), y0 = Math.floor(c.height / 4);
    const d = c.getContext('2d').getImageData(x0, y0, Math.ceil(c.width / 2), Math.ceil(c.height / 2)).data;
    let opaque = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i + 3] === 255) opaque++;
    return { opaque, total: d.length / 4, thumb: rows(c), page: rows(pc) };
  });
  assert.equal(ink.opaque, ink.total, `thumbnail 1: every pixel of its middle is painted (${ink.opaque} of ${ink.total})`);
  assert.ok(ink.thumb.n > 0, 'thumbnail 1 has ink');
  assert.ok(Math.abs(ink.thumb.top - ink.page.top) < 0.03 && Math.abs(ink.thumb.bottom - ink.page.bottom) < 0.03,
    `thumbnail 1's ink lies where page 1's does (${ink.thumb.top.toFixed(3)}–${ink.thumb.bottom.toFixed(3)} against ${ink.page.top.toFixed(3)}–${ink.page.bottom.toFixed(3)} of the height)`);

  // ---- page 2 is landscape; every box the same size ------------------------------------------------------------
  await drawn(2, 'landscape page');
  const p2 = await picture(2);
  assert.ok(p2.w > p2.h, `thumbnail 2 is wider than tall (${p2.w.toFixed(1)} × ${p2.h.toFixed(1)})`);
  const boxes = await page.evaluate(() => [...document.querySelectorAll('.thumb-box')].map((b) => { const r = b.getBoundingClientRect(); return [r.width, r.height]; }));
  assert.ok(boxes.length >= 5, `a box for each page (${boxes.length})`);
  for (const [w, h] of boxes) assert.ok(Math.abs(w - boxes[0][0]) < 0.5 && Math.abs(h - boxes[0][1]) < 0.5, `every box is ${boxes[0][0]} × ${boxes[0][1]} (one is ${w} × ${h})`);
  assert.equal(boxes[0][0], 120, 'a box is 120 px wide');

  // ---- broken page 4: an empty box with its label; 1 to 3 still drawn ------------------------------------------
  await drawn(5, 'past the broken page'); // drawn one at a time nearest first, so page 4 has had its turn
  const four = await page.evaluate(() => {
    const t = document.querySelector('.thumb[data-page="4"]');
    return { canvas: !!t.querySelector('canvas'), label: t.querySelector('.thumb-label')?.textContent, name: t.getAttribute('aria-label') };
  });
  assert.equal(four.canvas, false, 'thumbnail 4 (broken) has no picture');
  assert.equal(four.label, '4', 'thumbnail 4 keeps its label');
  assert.equal(four.name, 'Page 4', 'thumbnail 4 keeps its name');
  for (const n of [1, 2, 3]) assert.ok(await picture(n), `thumbnail ${n} is still drawn`);

  // ---- a click goes to the page and selects it -----------------------------------------------------------------
  await page.locator('.thumb[data-page="3"]').click();
  await until('the toolbar to show page 3', () => document.querySelector('input[aria-label^="Page, of"]').value === '3');
  await until('thumbnail 3 selected', () => document.querySelector('.thumb[data-page="3"]')?.getAttribute('aria-selected') === 'true');
  assert.deepEqual(await selected(), [3], 'only thumbnail 3 is selected');

  // ---- ArrowDown moves focus only; Enter goes ------------------------------------------------------------------
  await page.locator('.thumb[data-page="1"]').click();
  await until('the toolbar to show page 1', () => document.querySelector('input[aria-label^="Page, of"]').value === '1');
  await page.keyboard.press('ArrowDown');
  await until('focus on thumbnail 2', () => document.activeElement?.dataset?.page === '2');
  assert.equal(await barPage(), '1', 'ArrowDown alone leaves the toolbar on page 1');
  assert.equal((await readerInfo()).page, 1, 'ArrowDown alone leaves page 1 in view');
  await page.keyboard.press('Enter');
  await until('the toolbar to show page 2', () => document.querySelector('input[aria-label^="Page, of"]').value === '2');
  assert.deepEqual(await selected(), [2], 'Enter selects thumbnail 2');

  // ---- Escape in the list closes the sidebar -------------------------------------------------------------------
  await page.locator('.thumb[data-page="2"]').focus();
  await page.keyboard.press('Escape');
  await until('the sidebar to close on Escape', () => !document.querySelector('.side'));
  await openPages();

  // ---- the pointer reaches the sidebar's tabs and close button, above the top-edge strip ------------------------
  /** A real pointer click at the centre of `sel`, after checking that the element there is `sel` or inside it. */
  const pointerClick = async (sel, what) => {
    const at = await page.evaluate((s) => {
      const t = document.querySelector(s);
      const r = t.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
      const hit = document.elementFromPoint(x, y);
      const name = hit ? `${hit.tagName.toLowerCase()}${hit.className ? `.${String(hit.className).trim().replace(/\s+/g, '.')}` : ''}` : 'nothing';
      return { x, y, ok: !!hit && t.contains(hit), name };
    }, sel);
    assert.ok(at.ok, `${what}: the pointer at (${at.x.toFixed(0)}, ${at.y.toFixed(0)}) lands on ${at.name}, not the target`);
    await page.mouse.click(at.x, at.y);
  };
  const tabSel = (i) => `.side [role="tab"]:nth-child(${i})`;
  await pointerClick(tabSel(1), 'the Contents tab');
  await until('Contents selected by the pointer', () => document.querySelector('.side [role="tab"]:nth-child(1)').getAttribute('aria-selected') === 'true');
  await pointerClick(tabSel(2), 'the Pages tab');
  await until('Pages selected by the pointer', () => document.querySelector('.side [role="tab"]:nth-child(2)').getAttribute('aria-selected') === 'true'
    && !!document.querySelector('.side .thumbs'));
  await pointerClick(tabSel(1), 'the Contents tab again');
  await until('Contents selected again by the pointer', () => document.querySelector('.side [role="tab"]:nth-child(1)').getAttribute('aria-selected') === 'true');
  await pointerClick('.side button[aria-label="Close sidebar"]', 'the sidebar close button');
  await until('the sidebar to close by the pointer', () => !document.querySelector('.side'));

  // ---- with the sidebar open, the pointer near the top right of it still enters the strip -------------------------
  // The toolbar never hides while the sidebar is open (App's `barHidden` needs `!sidebar`), so the brief's fallback:
  // the same top-edge move over the page area, right of the sidebar and above the toolbar, still lands on `.reveal`.
  await openPages();
  const edge = await page.evaluate(() => {
    const s = document.querySelector('.side').getBoundingClientRect();
    // y 4: above the toolbar, which starts 10 px down and with the sidebar open reaches the right edge.
    const x = window.innerWidth - 4, y = 4;
    const hit = document.elementFromPoint(x, y);
    window.__entered = false;
    document.querySelector('.reveal').addEventListener('pointerenter', () => { window.__entered = true; }, { once: true });
    return { x, y, right: x > s.right, onStrip: !!hit?.classList.contains('reveal'), name: hit ? `${hit.tagName.toLowerCase()}.${hit.className}` : 'nothing' };
  });
  assert.ok(edge.right, 'the probe point lies right of the sidebar');
  assert.ok(edge.onStrip, `at (${edge.x}, ${edge.y}) over the page area the pointer lands on ${edge.name}, not .reveal`);
  await page.mouse.move(edge.x - 300, 400);
  await page.mouse.move(edge.x, edge.y);
  await until('the pointer to enter the top-edge strip', () => window.__entered === true);

  // ---- dark and sepia: the thumbnail filter is the page's ------------------------------------------------------
  for (const mode of ['Dark', 'Sepia', 'Light']) {
    await page.getByRole('button', { name: 'Appearance' }).click();
    await page.getByRole('dialog', { name: 'Appearance' }).getByRole('radio', { name: mode }).click();
    await until(`the Appearance popover open (${mode})`, () => !!document.querySelector('[role=dialog][aria-label=Appearance]'));
    await page.keyboard.press('Escape');
    await until(`the Appearance popover to close (${mode})`, () => !document.querySelector('[role=dialog][aria-label=Appearance]'));
    if (!(await page.evaluate(() => !!document.querySelector('.thumbs')))) await openPages();
    await drawn(1, mode);
    const f = await page.evaluate(() => ({
      thumb: getComputedStyle(document.querySelector('.thumb canvas')).filter,
      page: getComputedStyle(document.querySelector('.page canvas')).filter,
    }));
    if (mode !== 'Light') assert.notEqual(f.page, 'none', `${mode}: a page canvas is filtered`);
    assert.equal(f.thumb, f.page, `${mode}: a thumbnail's filter is a page's`);
  }

  // ---- forced colours: the current item is outlined ------------------------------------------------------------
  await page.emulateMedia({ forcedColors: 'active' });
  const ring = await page.evaluate(() => { const cs = getComputedStyle(document.querySelector('.thumb.cur')); return { style: cs.outlineStyle, width: parseFloat(cs.outlineWidth) }; });
  assert.equal(ring.style, 'solid', 'forced colours: the current item has an outline');
  assert.ok(ring.width >= 2, `forced colours: the outline is at least 2 px (${ring.width})`);
  await page.emulateMedia({ forcedColors: 'none' });

  // ---- a rotation redraws: page 2 turns tall -------------------------------------------------------------------
  await rotateMenu('Rotate right');
  await until('thumbnail 2 redrawn taller than wide', () => {
    const c = document.querySelector('.thumb[data-page="2"] canvas');
    if (!c) return false;
    const r = c.getBoundingClientRect();
    return r.height > r.width;
  });
  await rotateMenu('Rotate left');
  await until('thumbnail 2 wide again', () => {
    const c = document.querySelector('.thumb[data-page="2"] canvas');
    if (!c) return false;
    const r = c.getBoundingClientRect();
    return r.width > r.height;
  });

  // ---- long.pdf: at most 120 pictures after scrolling to the end; the current item kept in view -----------------
  await openDoc('docs/long.pdf', 1);
  await until('long.pdf page 1 drawn', () => window.__v.sharp(1) && document.querySelector('input[aria-label^="Page, of"]').getAttribute('aria-label') === 'Page, of 300');
  await openPages();
  await until('300 items', () => document.querySelectorAll('.thumb').length === 300);
  let most = 0;
  for (;;) {
    // A step of one list height at a time, each step's items drawn before the next, so the cap is met on the way down.
    const at = await page.evaluate(() => {
      const l = document.querySelector('.thumbs');
      l.scrollTop = Math.min(l.scrollTop + l.clientHeight, l.scrollHeight - l.clientHeight);
      return { end: l.scrollTop >= l.scrollHeight - l.clientHeight - 1 };
    });
    await until('the items in view drawn', () => {
      const l = document.querySelector('.thumbs').getBoundingClientRect();
      return [...document.querySelectorAll('.thumb')].filter((t) => { const r = t.getBoundingClientRect(); return r.bottom > l.top && r.top < l.bottom; })
        .every((t) => !!t.querySelector('canvas'));
    });
    most = Math.max(most, await page.evaluate(() => document.querySelectorAll('.thumb canvas').length));
    if (at.end) break;
  }
  const atEnd = await page.evaluate(() => ({ count: document.querySelectorAll('.thumb canvas').length, last: !!document.querySelector('.thumb[data-page="300"] canvas') }));
  assert.ok(most <= 120, `never more than 120 pictures on the way down (at most ${most})`);
  assert.ok(atEnd.count <= 120, `at most 120 pictures at the end (${atEnd.count})`);
  assert.equal(atEnd.last, true, 'the last item has a picture');
  console.log(`  pictures held at most: ${most}; at the end: ${atEnd.count}`);

  await goto(150);
  await until('thumbnail 150 selected and inside the list', () => {
    const t = document.querySelector('.thumb[data-page="150"]'), l = document.querySelector('.thumbs');
    if (t?.getAttribute('aria-selected') !== 'true') return false;
    const a = t.getBoundingClientRect(), b = l.getBoundingClientRect();
    return a.top >= b.top - 0.5 && a.bottom <= b.bottom + 0.5;
  });
  assert.deepEqual(await selected(), [150], 'only thumbnail 150 is selected');
  // Opening the tab at page 150 centres its item in the list's visible box (150 of 300 is far from both ends).
  await page.locator('button[aria-label="Contents and search results"]').click();
  await until('the sidebar to close', () => !document.querySelector('.side'));
  await openPages();
  await until('thumbnail 150 to be laid out', () => !!document.querySelector('.thumb[data-page="150"]'));
  const off = await page.evaluate(() => {
    const a = document.querySelector('.thumb[data-page="150"]').getBoundingClientRect();
    const l = document.querySelector('.thumbs'), b = l.getBoundingClientRect();
    const top = b.top + l.clientTop;
    return (a.top + a.height / 2) - (top + l.clientHeight / 2);
  });
  assert.ok(Math.abs(off) <= 4, `opening the Pages tab at page 150 centres its item in the list (${off.toFixed(1)} px off)`);

  // ---- 360 px wide: the list fits the sidebar sideways ---------------------------------------------------------
  await page.setViewportSize({ width: 360, height: 700 });
  await openPages();
  const fit = await page.evaluate(() => {
    const l = document.querySelector('.thumbs'), s = document.querySelector('.side');
    const a = l.getBoundingClientRect(), b = s.getBoundingClientRect();
    return { over: l.scrollWidth - l.clientWidth, sideOver: s.scrollWidth - s.clientWidth, right: a.right - b.right, left: b.left - a.left, w: b.width };
  });
  assert.ok(fit.over <= 0, `at 360 px the list does not scroll sideways (${fit.over} px over)`);
  assert.ok(fit.sideOver <= 0, `at 360 px the sidebar does not scroll sideways (${fit.sideOver} px over)`);
  assert.ok(fit.right <= 0.5 && fit.left <= 0.5, `at 360 px the list lies within the ${fit.w} px sidebar`);
  await page.setViewportSize({ width: 1000, height: 760 });
});
