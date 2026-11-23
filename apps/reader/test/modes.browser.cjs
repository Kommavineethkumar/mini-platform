// Scroll modes on the 300-page document (section A): horizontal lays pages in one line and keeps the reading position
// along x, a ctrl+wheel zoom-out keeps its point along x, one-page mode turns a row per wheel swipe, and switching modes
// keeps the page.
const assert = require('node:assert/strict');
const { run } = require('./browser-kit.cjs');

run('modes', async ({ page, openDoc, goto, frames, topOf, until, widthOf, zoomMenu, rotateMenu, DEEP, K, turned, afterTurn, settledFrom, percent, mounted, srcConst, viewMenu, reports, edgeOf, leadPage, TURN_REST_MS, swipeRest, middle, row }) => {
  const GAP = srcConst('view/layout.ts', 'GAP');
  const LAST = 300;
  /** How far the pane's leading edge is into page n along x, as a fraction of its width. */
  const fracX = async (n) => { const e = await edgeOf(n); return -e.x / e.w; };
  /** Page n is the page at the leading edge along `axis` and shows its current picture. */
  const leads = (what, n, axis) => until(`${what}, page ${n} to be at the pane's leading edge along ${axis} and drawn`,
    ([k, a]) => window.__v.lead(a) === k && window.__v.sharp(k), [n, axis]);
  /** After a jump in horizontal mode: page n's left edge sits PAD in from the pane's leading edge (`applyPending`). */
  const placedX = (what, n) => until(`${what}, page ${n}'s left edge to be ${K.PAD} px in from the pane's leading edge`, ([k, pad]) => {
    const v = window.__v.view(), r = window.__v.pageEl(k)?.getBoundingClientRect();
    return !!r && Math.abs(r.left - v.left - pad) <= 1 && window.__v.sharp(k);
  }, [n, K.PAD]);
  const wheelDown = (dy = 100) => page.mouse.wheel(0, dy);

  await openDoc('docs/long.pdf', 1);
  await topOf(1);
  await until('page 1 to show its picture', () => window.__v.sharp(1));
  await page.evaluate(() => document.activeElement?.blur());
  const mid = await middle();
  await page.mouse.move(mid.x, mid.y);

  // ---- A1. horizontal lays pages in one line -----------------------------------------------------------------
  await viewMenu('Horizontal');
  await until('page 2 to be laid out to the right of page 1', () => {
    const a = window.__v.pageEl(1)?.getBoundingClientRect(), b = window.__v.pageEl(2)?.getBoundingClientRect();
    return !!a && !!b && b.left > a.right;
  });
  const p1 = await edgeOf(1), p2 = await edgeOf(2);
  assert.ok(p2.x > p1.x + p1.w, `A1: page 2's left edge (${p2.x}) is right of page 1's right edge (${p1.x + p1.w})`);
  assert.ok(Math.abs(p2.y - p1.y) <= 1, `A1: pages 1 and 2 have the same top (${p1.y}, ${p2.y})`);
  const extent = await page.evaluate(() => { const s = document.querySelector('.stage'); return { scrollWidth: s.scrollWidth, clientWidth: s.clientWidth }; });
  assert.ok(extent.scrollWidth > extent.clientWidth, `A1: the pane scrolls sideways ${JSON.stringify(extent)}`);
  await goto(DEEP);
  await placedX(`A1: after a jump to page ${DEEP}`, DEEP);
  await reports(`A1: horizontal, after a jump to page ${DEEP}`, DEEP);
  assert.equal(await leadPage('x'), DEEP, `A1: page ${DEEP} is at the pane's leading edge`);
  const wDeep = (await edgeOf(DEEP)).w;
  await page.mouse.wheel(Math.round(2 * (wDeep + GAP)), 0);
  await reports(`A1: after wheeling ${Math.round(2 * (wDeep + GAP))} px sideways from page ${DEEP}`, DEEP + 2);
  assert.equal(await leadPage('x'), DEEP + 2, `A1: after the wheel page ${DEEP + 2} is at the pane's leading edge`);

  // ---- A2. horizontal keeps the reading position across a relayout ------------------------------------------
  await goto(DEEP);
  await placedX(`A2: after a jump to page ${DEEP}`, DEEP);
  await page.mouse.wheel(Math.round(K.PAD + 0.3 * wDeep), 0);
  await until(`A2: the pane's leading edge to be about 30% into page ${DEEP}`, (k) => {
    const v = window.__v.view(), r = window.__v.pageEl(k).getBoundingClientRect();
    return Math.abs((v.left - r.left) / r.width - 0.3) < 0.02;
  }, DEEP);
  await reports(`A2: scrolled into page ${DEEP}`, DEEP);
  const f0 = await fracX(DEEP);
  const keptX = async (what) => {
    await reports(`A2: ${what}`, DEEP);
    const f = await fracX(DEEP);
    assert.ok(Math.abs(f - f0) <= 0.01, `A2: ${what}, the leading edge is ${f.toFixed(4)} into page ${DEEP}, was ${f0.toFixed(4)} (allowed 0.01)`);
  };
  let w = await widthOf(DEEP);
  await zoomMenu('Fit page');
  await settledFrom(DEEP, w);
  await keptX('after "Fit page" from the zoom menu');
  const size = page.viewportSize();
  try {
    w = await widthOf(DEEP);
    await page.setViewportSize({ width: 860, height: 640 });
    await settledFrom(DEEP, w);
    await keptX('after the window is resized to 860 × 640');
  } finally {
    await page.setViewportSize(size);
  }
  await until(`A2: page ${DEEP} to be redrawn in the restored window`, (k) => window.__v.sharp(k) && window.__v.transformed().length === 0, DEEP);
  await keptX('after the window is restored');
  for (const [item, side] of [['Rotate right', 'right'], ['Rotate left', 'left']]) {
    const before = await turned(DEEP);
    await rotateMenu(item);
    await afterTurn(`A2: page ${DEEP} to be redrawn turned ${side}`, DEEP, before, true);
    await keptX(`after "${item}"`);
  }
  w = await widthOf(DEEP);
  await zoomMenu('Fit width');
  await settledFrom(DEEP, w);

  // ---- A3. horizontal ctrl+wheel zoom-out to the smallest zoom ---------------------------------------------
  /** Ctrl+wheel out in 12 notches (as views.browser.cjs's V7: enough for the smallest zoom) at a point 60% across page n. */
  const zoomOutAt = async (n) => {
    const e = await edgeOf(n), v = await page.evaluate(() => window.__v.view());
    const at = { x: Math.round(v.left + Math.max(0, e.x) + 0.6 * Math.min(e.w, v.right - v.left - Math.max(0, e.x))), y: mid.y };
    const before = await page.evaluate(({ x, y }) => window.__v.point(x, y), at);
    const w0 = await widthOf(n);
    await page.evaluate(async ({ x, y }) => { for (let i = 0; i < 12; i++) { window.__v.wheel(x, y, 40); await window.__v.frame(); } }, at);
    await settledFrom(n, w0);
    return { at, before, after: await page.evaluate(({ x, y }) => window.__v.point(x, y), at) };
  };
  const Z = 250;
  await goto(Z);
  await placedX(`A3: after a jump to page ${Z}`, Z);
  const z1 = await zoomOutAt(Z);
  assert.equal(await percent(), '25%', 'A3: twelve notches out reach the smallest zoom');
  assert.equal(z1.before?.page, Z, `A3: the pointer starts on page ${Z} ${JSON.stringify(z1)}`);
  assert.ok(z1.after?.page === Z && Math.abs(z1.after.fx - z1.before.fx) <= 0.005,
    `A3: zoomed out to 25%, the same point of page ${Z} is under the pointer along x within 0.005 ${JSON.stringify(z1)}`);
  await zoomMenu('Fit width');
  await until('A3: the zoom to leave 25% for "Fit width" and the pages on screen to be redrawn', () =>
    window.__v.percent() !== '25%' && window.__v.transformed().length === 0 && window.__v.allSharp());
  await goto(LAST);
  await placedX(`A3: after a jump to page ${LAST}`, LAST);
  // On the last page the point cannot stay under the pointer: at 25% the line ends left of it, and the scroll that would
  // keep it (PageScroller.tsx `placeFocus`, el.scrollLeft = …) is clamped at the line's end. What holds: the pane ends
  // at the line's end and page 300, wholly on screen, is still the reported page.
  const z2 = await zoomOutAt(LAST);
  assert.equal(z2.before?.page, LAST, `A3: the pointer starts on page ${LAST} ${JSON.stringify(z2)}`);
  assert.equal(await percent(), '25%', 'A3: twelve notches out on the last page reach the smallest zoom');
  const end = await page.evaluate((k) => {
    const s = document.querySelector('.stage'), v = window.__v.view(), r = window.__v.pageEl(k).getBoundingClientRect();
    return { scrollLeft: s.scrollLeft, max: s.scrollWidth - s.clientWidth, left: r.left - v.left, right: v.right - r.right };
  }, LAST);
  assert.ok(Math.abs(end.scrollLeft - end.max) <= 1 && end.left >= 0 && end.right >= 0,
    `A3: zoomed out to 25% on the last page, the pane is at the line's end with page ${LAST} wholly on screen ${JSON.stringify(end)}`);
  await reports('A3: zoomed out to 25% on the last page', LAST);
  await zoomMenu('Fit width');
  await until('A3: the zoom to leave 25% for "Fit width" and the pages on screen to be redrawn', () =>
    window.__v.percent() !== '25%' && window.__v.transformed().length === 0 && window.__v.allSharp());

  // ---- A4. one page mode: one row, turned by the wheel once per swipe -------------------------------------
  await viewMenu('One page');
  await goto(10);
  await leads('A4: after a jump to page 10 in one page mode', 10, 'y');
  w = await widthOf(10);
  await zoomMenu('Fit page');
  await settledFrom(10, w);
  assert.deepEqual(await row(), [10], 'A4: one page mode lays out one row, page 10 alone');
  assert.equal(await mounted(), 1, 'A4: one page mode mounts one page');
  const short = await page.evaluate(() => { const s = document.querySelector('.stage'); return { scrollHeight: s.scrollHeight, clientHeight: s.clientHeight }; });
  assert.ok(short.scrollHeight <= short.clientHeight, `A4: at "Fit page" the row is no taller than the pane ${JSON.stringify(short)}`);
  await swipeRest();
  await wheelDown();
  await reports('A4: one wheel event down on a short page', 11);
  await leads('A4: one wheel event down', 11, 'y');
  await swipeRest();
  await page.mouse.wheel(0, -100);
  await reports('A4: after a rest, one wheel event up', 10);
  await leads('A4: one wheel event up', 10, 'y');
  // a burst with no rest turns one row
  await swipeRest();
  for (let i = 0; i < 8; i++) await wheelDown(60);
  await reports('A4: a burst of 8 wheel events down', 11);
  await page.waitForTimeout(TURN_REST_MS); // shows nothing more happens
  assert.deepEqual(await row(), [11], 'A4: a burst of wheel events turns exactly one row');
  await reports('A4: after the burst', 11);
  // a page taller than the pane: a swipe from the middle scrolls to the bottom and does not turn; the next one does
  w = await widthOf(11);
  await zoomMenu('Fit width');
  await settledFrom(11, w);
  await swipeRest();
  await wheelDown(200);
  await until('A4: the first swipe to scroll the tall row from its top', () => document.querySelector('.stage').scrollTop > 100);
  const midTop = await page.evaluate(() => { const s = document.querySelector('.stage'); return { top: s.scrollTop, end: s.scrollHeight - s.clientHeight }; });
  assert.ok(midTop.top < midTop.end - 100, `A4: the swipe left the pane in the middle of the row ${JSON.stringify(midTop)}`);
  await reports('A4: a swipe inside a tall row', 11);
  await swipeRest();
  for (let i = 0; i < 12; i++) await wheelDown(100);
  await until('A4: a swipe from the middle to scroll to the bottom of the row', () => { const s = document.querySelector('.stage'); return s.scrollTop + s.clientHeight >= s.scrollHeight - 1; });
  await swipeRest(); // shows nothing more happens, and is the rest before the next swipe
  assert.deepEqual(await row(), [11], 'A4: a swipe that starts in the middle of a tall row does not turn it, however many events it has');
  await reports('A4: after a swipe from the middle of a tall row', 11);
  await wheelDown();
  await reports('A4: the next swipe, at the bottom of the tall row', 12);
  await leads('A4: the next swipe turns', 12, 'y');
  // the ends
  w = await widthOf(12);
  await zoomMenu('Fit page');
  await settledFrom(12, w);
  await goto(1);
  await leads('A4: after a jump to page 1', 1, 'y');
  await swipeRest();
  await page.mouse.wheel(0, -100);
  await page.waitForTimeout(TURN_REST_MS); // shows nothing happens
  assert.deepEqual(await row(), [1], 'A4: wheel up on page 1 turns nothing');
  await reports('A4: wheel up on page 1', 1);
  await goto(LAST);
  await leads(`A4: after a jump to page ${LAST}`, LAST, 'y');
  await wheelDown();
  await page.waitForTimeout(TURN_REST_MS); // shows nothing happens
  assert.deepEqual(await row(), [LAST], `A4: wheel down on page ${LAST} turns nothing`);
  await reports(`A4: wheel down on page ${LAST}`, LAST);
  // a ctrl+wheel never turns a row
  await goto(10);
  await leads('A4: after a jump to page 10', 10, 'y');
  await swipeRest();
  w = await widthOf(10);
  await page.evaluate(({ x, y }) => window.__v.wheel(x, y, 40), mid);
  await settledFrom(10, w);
  assert.deepEqual(await row(), [10], 'A4: a ctrl+wheel down does not turn the row');
  await reports('A4: after a ctrl+wheel down', 10);
  w = await widthOf(10);
  await zoomMenu('Fit width');
  await settledFrom(10, w);
  await viewMenu('Vertical');

  // ---- A5. switching modes keeps the page ----------------------------------------------------------------
  await goto(DEEP);
  await topOf(DEEP);
  await leads(`A5: after a jump to page ${DEEP}`, DEEP, 'y');
  for (const [item, axis] of [['Horizontal', 'x'], ['One page', 'y'], ['Vertical', 'y']]) {
    await viewMenu(item);
    await leads(`A5: after switching to "${item}"`, DEEP, axis);
    await reports(`A5: after switching to "${item}"`, DEEP);
  }
  await viewMenu('One page');
  await leads('A5: back in one page mode', DEEP, 'y');
  w = await widthOf(DEEP);
  await zoomMenu('150%');
  await settledFrom(DEEP, w);
  await reports('A5: one page mode, after "150%" from the zoom menu', DEEP);
  assert.deepEqual(await row(), [DEEP], `A5: one page mode at 150% shows page ${DEEP}`);
  try {
    await page.setViewportSize({ width: 860, height: 640 });
    await until(`A5: page ${DEEP} to be laid out in the 860 × 640 window`, (k) => window.__v.sharp(k) && document.querySelector('.stage').clientWidth <= 860, DEEP);
    await reports('A5: one page mode, after a window resize', DEEP);
    assert.deepEqual(await row(), [DEEP], `A5: one page mode after a resize shows page ${DEEP}`);
  } finally {
    await page.setViewportSize(size);
  }
  w = await widthOf(DEEP);
  await zoomMenu('Fit width');
  await settledFrom(DEEP, w);
  await viewMenu('Vertical');
  await leads('A5: back in vertical mode', DEEP, 'y');

  // ---- A6. a change of axis puts the reported page at the leading edge ------------------------------------------
  const SLACK = srcConst('view/layout.ts', 'VISIBLE_TOLERANCE_PX');
  const bottomOf = async (n) => { const e = await edgeOf(n); return e && e.y + e.h; };
  try {
    await page.setViewportSize({ width: 1000, height: 760 });
    await until('A6: the 1000 × 760 window to be laid out', () => document.querySelector('.stage').clientWidth <= 1000);
    await goto(5);
    await topOf(5);
    await reports('A6: after a jump to page 5', 5);
    // A jump leaves a sliver of page 4 at the top, under the slack: page 4 must not lead, page 5 must.
    const sliver = await bottomOf(4);
    assert.ok(sliver > 0 && sliver <= SLACK, `A6 needs page 4's bottom 0 to ${SLACK} px below the pane's top after a jump to 5; it is ${sliver}`);
    for (const [item, axis] of [['Horizontal', 'x'], ['Vertical', 'y']]) {
      await viewMenu(item);
      await leads(`A6: after a jump to 5, then "${item}"`, 5, axis);
      await reports(`A6: after a jump to 5, then "${item}"`, 5);
    }
    // Mid-page, each way: the wheel brings page 4 well into view (at least 200 px) while page 5 still shows more of
    // itself and is reported, then the axis changes.
    const endOf = async (n, axis) => { const e = await edgeOf(n); return e && (axis === 'y' ? e.y + e.h : e.x + e.w); };
    for (const [item, axis, from] of [['Horizontal', 'x', 'y'], ['Vertical', 'y', 'x']]) {
      for (let i = 0; i < 40 && (await endOf(4, from)) < 200; i++) {
        await page.mouse.wheel(from === 'x' ? -40 : 0, from === 'y' ? -40 : 0);
        await page.waitForTimeout(TURN_REST_MS);
      }
      await reports(`A6: after the wheel brings page 4 into view along ${from}`, 5);
      const shown4 = await endOf(4, from);
      assert.ok(shown4 >= 200, `A6 needs page 4 well in view along ${from} (at least 200 px) with page 5 reported; it shows ${shown4} px`);
      await viewMenu(item);
      await leads(`A6: mid-page, then "${item}"`, 5, axis);
      await reports(`A6: mid-page, then "${item}"`, 5);
    }
  } finally {
    await page.setViewportSize(size);
  }
});
