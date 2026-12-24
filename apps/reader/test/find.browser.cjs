// Find in page view (Task 15): the checks that need real pages, a real text layer and real scrolling. viewer.pdf has
// "needle" once on each of pages 1 ("Alpha needle one"), 2 ("needle two") and 3 ("needle three", a page with /Rotate 90);
// page 4 is broken and page 5 has no text.
const assert = require('node:assert/strict');
const { run } = require('./browser-kit.cjs');

run('find', async ({ page, openDoc, until, zoomMenu, rotateMenu }) => {
  const box = page.getByRole('textbox', { name: 'Find in PDF' });
  const count = () => page.evaluate(() => document.querySelector('.findbar .count')?.textContent ?? null);
  const counts = (text) => until(`the count to read "${text}"`, (t) => document.querySelector('.findbar .count')?.textContent === t, text);
  const barPage = () => page.evaluate(() => Number(document.querySelector('input[aria-label^="Page, of"]').value));
  /** Wait for page n's current mark, its page drawn sharp. */
  const currentOn = (n, what) => until(`${what}: the current mark on page ${n}, the page drawn`, (k) => {
    const all = document.querySelectorAll('.mark.current');
    return all.length === 1 && all[0].closest('.page')?.dataset.page === String(k) && window.__v.sharp(k);
  }, n);
  /** How much of page n's current mark lies over the text-layer span holding "needle", as a share of the mark's area. */
  const overlap = (n) => page.evaluate((k) => {
    const p = window.__v.pageEl(k), m = p.querySelector('.mark.current') ?? p.querySelector('.mark');
    const span = [...p.querySelectorAll('.textLayer span')].find((s) => /needle/i.test(s.textContent));
    if (!m || !span) return 0;
    const a = m.getBoundingClientRect(), b = span.getBoundingClientRect();
    const w = Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)), h = Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
    return a.width * a.height > 0 ? (w * h) / (a.width * a.height) : 0;
  }, n);
  const overlaps = async (n, what) => {
    const share = await overlap(n);
    assert.ok(share >= 0.8, `${what}: page ${n}'s mark lies ${(share * 100).toFixed(1)}% over the "needle" span (at least 80%)`);
  };
  /** The current mark against the visible area: inside it, and how far its centre is from where centring puts it, the
   *  scroll clamped to its range (0 when centred, or as near as the range allows). */
  const placed = () => page.evaluate(() => {
    const v = window.__v.view(), s = document.querySelector('.stage'), m = document.querySelector('.mark.current').getBoundingClientRect();
    const clamp = (x, hi) => Math.min(Math.max(0, hi), Math.max(0, x));
    const dx = (m.left + m.right) / 2 - (v.left + v.right) / 2, dy = (m.top + m.bottom) / 2 - (v.top + v.bottom) / 2;
    const wantLeft = clamp(s.scrollLeft + dx, s.scrollWidth - s.clientWidth), wantTop = clamp(s.scrollTop + dy, s.scrollHeight - s.clientHeight);
    return {
      inside: m.left >= v.left && m.right <= v.right && m.top >= v.top && m.bottom <= v.bottom,
      offX: Math.abs(s.scrollLeft - wantLeft), offY: Math.abs(s.scrollTop - wantTop), dx, dy,
    };
  });
  const centred = async (what) => {
    // The jump to a page not yet drawn lands on the page first and centres the mark once it is in: wait for that.
    await until(`${what}: the current mark centred`, () => {
      const v = window.__v.view(), s = document.querySelector('.stage'), m = document.querySelector('.mark.current')?.getBoundingClientRect();
      if (!m) return false;
      const clamp = (x, hi) => Math.min(Math.max(0, hi), Math.max(0, x));
      const dx = (m.left + m.right) / 2 - (v.left + v.right) / 2, dy = (m.top + m.bottom) / 2 - (v.top + v.bottom) / 2;
      return Math.abs(s.scrollLeft - clamp(s.scrollLeft + dx, s.scrollWidth - s.clientWidth)) <= 4
        && Math.abs(s.scrollTop - clamp(s.scrollTop + dy, s.scrollHeight - s.clientHeight)) <= 4;
    });
    const p = await placed();
    assert.ok(p.inside, `${what}: the current mark lies inside the visible area`);
    assert.ok(p.offX <= 4 && p.offY <= 4, `${what}: the current mark is centred (${p.dx.toFixed(1)}, ${p.dy.toFixed(1)} px off the centre; ${p.offX.toFixed(1)}, ${p.offY.toFixed(1)} px from the clamped centring)`);
  };
  const styleOf = (sel) => page.evaluate((q) => {
    const cs = getComputedStyle(document.querySelector(q));
    return { fill: cs.backgroundColor, outline: cs.outlineStyle, width: parseFloat(cs.outlineWidth), ring: cs.boxShadow };
  }, sel);
  const NONE = 'rgba(0, 0, 0, 0)';

  await openDoc('docs/viewer.pdf', 1);
  await until('page 1 drawn', () => window.__v.sharp(1));
  await page.keyboard.press('Control+f');

  // ---- the first hit, on the page being read, marked on its text ---------------------------------------------
  await box.fill('needle');
  await counts('1 of 3');
  await currentOn(1, 'typing "needle"');
  await overlaps(1, 'at the start');

  // ---- Enter goes on, centring the hit; Shift+Enter goes back -------------------------------------------------
  await box.press('Enter');
  await currentOn(2, 'after one Enter');
  await box.press('Enter');
  await counts('3 of 3');
  await currentOn(3, 'after two Enters');
  await until('the toolbar to show page 3', () => document.querySelector('input[aria-label^="Page, of"]').value === '3');
  assert.equal(await page.locator('.mark.current').count(), 1, 'exactly one current mark');
  await centred('after two Enters');
  await box.press('Shift+Enter');
  await counts('2 of 3');
  await currentOn(2, 'after Shift+Enter');
  await until('the toolbar to show page 2', () => document.querySelector('input[aria-label^="Page, of"]').value === '2');
  assert.equal(await barPage(), 2);
  await centred('after Shift+Enter');

  // ---- marks follow zoom and rotation -------------------------------------------------------------------------
  await zoomMenu('200%');
  await currentOn(2, 'at 200%');
  await until('the marks to be measured at 200%', () => {
    const p = window.__v.pageEl(2), m = p.querySelector('.mark.current')?.getBoundingClientRect(), b = p.getBoundingClientRect();
    return !!m && m.width / b.width > 0 && window.__v.allSharp();
  });
  await overlaps(2, 'at 200%');
  await zoomMenu('Fit width');
  await rotateMenu('Rotate right');
  await currentOn(2, 'turned 90°');
  await until('the turned page drawn', () => window.__v.allSharp());
  await overlaps(2, 'turned 90°');
  await rotateMenu('Rotate left');
  await currentOn(2, 'turned back');

  // ---- options -------------------------------------------------------------------------------------------------
  const matchCase = page.getByRole('switch', { name: 'Match case' }), wholeWords = page.getByRole('switch', { name: 'Whole words' });
  await matchCase.click();
  assert.equal(await matchCase.getAttribute('aria-checked'), 'true');
  await box.fill('NEEDLE');
  await counts('No matches');
  await matchCase.click();
  await wholeWords.click();
  await box.fill('need');
  await counts('No matches');
  await wholeWords.click();
  await box.fill('needle');
  await counts('2 of 3'); // the page being read is 2

  // ---- the look in each mode, and in forced colours ------------------------------------------------------------
  for (const mode of ['Light', 'Dark', 'Sepia']) {
    await page.getByRole('button', { name: 'Appearance' }).click();
    await page.getByRole('dialog', { name: 'Appearance' }).getByRole('radio', { name: mode }).click();
    // The close is waited for only after the popover is seen open, so the wait cannot pass before it ever matched.
    await until(`the Appearance popover open (${mode})`, () => !!document.querySelector('.pop.appearance, [role=dialog][aria-label=Appearance]'));
    await page.keyboard.press('Escape');
    await until(`the Appearance popover to close (${mode})`, () => !document.querySelector('.pop.appearance, [role=dialog][aria-label=Appearance]'));
    await until(`a plain mark and the current one (${mode})`, () => !!document.querySelector('.mark:not(.current)') && !!document.querySelector('.mark.current'));
    const plain = await styleOf('.mark:not(.current)'), current = await styleOf('.mark.current');
    assert.notEqual(plain.fill, NONE, `${mode}: a mark has a fill`);
    assert.notEqual(current.fill, NONE, `${mode}: the current mark has a fill`);
    assert.notEqual(current.fill, plain.fill, `${mode}: the current mark's fill differs from a mark's`);
    assert.ok(current.outline !== 'none' && current.width > 0, `${mode}: the current mark has an outline`);
  }
  // No system colour is sure to show on a page picture that is not recoloured, so each mark has a two-tone ring: an inner
  // one (`box-shadow`) and an outline round it; the current mark's outline is the wider.
  await page.emulateMedia({ forcedColors: 'active' });
  const forced = {};
  for (const sel of ['.mark:not(.current)', '.mark.current']) {
    const st = forced[sel] = await styleOf(sel);
    assert.equal(st.fill, NONE, `forced colours: ${sel} has no fill`);
    assert.ok(st.outline !== 'none' && st.width > 0, `forced colours: ${sel} has an outline`);
    assert.notEqual(st.ring, 'none', `forced colours: ${sel} has an inner ring`);
  }
  assert.ok(forced['.mark.current'].width > forced['.mark:not(.current)'].width,
    `forced colours: the current mark's outline is wider than a mark's (${forced['.mark.current'].width} against ${forced['.mark:not(.current)'].width})`);
  await page.emulateMedia({ forcedColors: 'none' });

  // ---- a narrow window ---------------------------------------------------------------------------------------
  await page.setViewportSize({ width: 360, height: 700 });
  await until('the find bar to fit 360 px', () => {
    const b = document.querySelector('.findbar')?.getBoundingClientRect();
    return !!b && b.left >= 0 && b.right <= innerWidth && b.top >= 0 && b.bottom <= innerHeight;
  });
  await page.setViewportSize({ width: 1000, height: 760 });

  // ---- closing, another document, and the reading view ---------------------------------------------------------
  await page.getByRole('button', { name: 'Close find' }).click();
  await until('no marks once find is closed', () => !document.querySelector('.mark'));
  await page.keyboard.press('Control+f');
  await box.fill('needle');
  await until('marks again', () => !!document.querySelector('.mark.current'));
  await box.press('Escape');
  await until('no marks once Escape closes find', () => !document.querySelector('.findbar') && !document.querySelector('.mark'));
  await page.keyboard.press('Control+f');
  await box.fill('needle');
  await until('marks once more', () => !!document.querySelector('.mark.current'));
  await box.fill('');
  await until('no marks for an empty query, the bar still open', () => !!document.querySelector('.findbar') && !document.querySelector('.mark'));
  // viewer.pdf has no reading view (its broken page stops the reading model), so the last check uses structured.pdf;
  // opening it clears the query.
  await openDoc('docs/structured.pdf');
  await until('structured.pdf drawn', () => document.querySelector('input[aria-label^="Page, of"]')?.getAttribute('aria-label') !== 'Page, of 5' && window.__v.sharp(1));
  assert.equal(await box.inputValue(), '', 'opening another document clears the query');
  await box.fill('quoted');
  await counts('1 of 1');
  await until('a mark in structured.pdf', () => !!document.querySelector('.mark.current'));
  assert.ok(await count());
  await page.getByRole('button', { name: 'Reading view', exact: true }).click();
  await until('the reading view to mark the query', () => !!document.querySelector('.reflow mark.hit'));
  assert.equal(await page.locator('.mark').count(), 0, 'no page mark left in the document in the reading view');
  assert.equal(await page.getByRole('switch', { name: 'Match case' }).count(), 0, 'no Match case in the reading view');
  assert.equal(await page.getByRole('switch', { name: 'Whole words' }).count(), 0, 'no Whole words in the reading view');

  // ---- a reader's move drops a centring still waiting for its mark --------------------------------------------
  // long.pdf reads "Page N" on page N, so "Page 2" has hits on pages 2, 20–29 and 200–299: stepping on reaches far pages
  // not drawn yet. Move the view a short way while the hit's page has no mark; once it is drawn the view must stay put.
  await page.getByRole('button', { name: 'Reading view', exact: true }).click();
  await until('the page view again', () => !document.querySelector('.reflow') && !!document.querySelector('.stage'));
  await openDoc('docs/long.pdf', 1);
  await until('long.pdf drawn', () => /of 300/.test(document.querySelector('input[aria-label^="Page, of"]')?.getAttribute('aria-label') ?? '') && window.__v.sharp(1));
  await box.fill('Page 2');
  await until('a current mark in long.pdf', () => !!document.querySelector('.mark.current'));
  let moved = null;
  for (let k = 0; k < 40 && !moved; k++) {
    const was = await page.evaluate(() => Number(/^(\d+) of/.exec(document.querySelector('.findbar .count')?.textContent ?? '')?.[1]));
    await box.press('Enter');
    // In one turn of the page: wait for the jump, and if the hit's page is neither drawn nor marked yet, scroll on.
    moved = await page.evaluate(async (from) => {
      const s = document.querySelector('.stage'), bar = document.querySelector('input[aria-label^="Page, of"]');
      // The count names the hit: hit 1 is on page 2, hits 2–11 on pages 20–29, hits 12–111 on pages 200–299.
      const hit = () => Number(/^(\d+) of/.exec(document.querySelector('.findbar .count')?.textContent ?? '')?.[1]);
      for (let i = 0; i < 120 && hit() === from; i++) await window.__v.frame();
      const at = hit();
      const n = at === 1 ? 2 : at <= 11 ? at + 18 : at + 188;
      const waiting = () => !window.__v.sharp(n) && !window.__v.pageEl(n)?.querySelector('.mark.current');
      // Wait for the jump to land (the bar shows the hit's page and the scroll holds for a frame), then move the view
      // if the mark is still to come.
      let last = -1;
      for (let i = 0; i < 120 && waiting() && (Number(bar.value) !== n || s.scrollTop !== last); i++) {
        last = s.scrollTop;
        await window.__v.frame();
      }
      if (!waiting()) return null;
      s.scrollTop += 120;
      return { n, top: s.scrollTop, left: s.scrollLeft };
    }, was);
  }
  assert.ok(moved, 'a hit on a page with no mark drawn yet when the reader moved the view');
  await currentOn(moved.n, 'the hit drawn after the reader moved');
  const after = await page.evaluate(async () => {
    await window.__v.frame();
    await window.__v.frame();
    const s = document.querySelector('.stage');
    return { top: s.scrollTop, left: s.scrollLeft };
  });
  assert.ok(Math.abs(after.top - moved.top) <= 2 && Math.abs(after.left - moved.left) <= 2,
    `the view stays where the reader left it once page ${moved.n}'s mark is drawn (left at ${moved.top}, ${moved.left}; now ${after.top}, ${after.left})`);

  // ---- a query with one hit: scrolled away from it, Enter centres it again --------------------------------------
  await box.fill('Page 300');
  await counts('1 of 1');
  await currentOn(300, 'the one hit');
  await centred('the one hit');
  await page.evaluate(() => { document.querySelector('.stage').scrollTop -= 2000; });
  await until('the view scrolled well away from the hit', () => {
    const m = document.querySelector('.mark.current')?.getBoundingClientRect(), v = window.__v.view();
    return !m || m.bottom < v.top || m.top > v.bottom;
  });
  await box.press('Enter');
  await counts('1 of 1');
  await currentOn(300, 'Enter on the one hit after scrolling away');
  await centred('Enter on the one hit after scrolling away');
});
