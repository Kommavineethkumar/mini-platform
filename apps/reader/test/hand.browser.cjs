// The hand tool (section C): a drag pans the pane and selects nothing, a press within the slop stays a click, a drag
// ends wherever it is released, the select tool selects instead, the middle button pans with either tool, the wheel, zoom
// and keys still work, and the reading view is left alone.
const assert = require('node:assert/strict');
const { run } = require('./browser-kit.cjs');

run('hand', async ({ page, openDoc, goto, topOf, until, widthOf, zoomMenu, settledFrom, percent, srcConst, viewMenu, reports, middle: paneMiddle }) => {
  const DRAG_SLOP = srcConst('view/pan.ts', 'DRAG_SLOP');
  const pos = () => page.evaluate(() => { const s = document.querySelector('.stage'); return { top: s.scrollTop, left: s.scrollLeft }; });
  const selected = () => page.evaluate(() => window.getSelection().toString());
  const unselect = () => page.evaluate(() => window.getSelection().removeAllRanges());
  const panning = () => page.evaluate(() => document.querySelector('.stage').classList.contains('panning'));
  const middle = await paneMiddle();
  /** Press at `from`, move to `to` in steps, release; `during` runs while the button is still down. */
  const drag = async (from, to, { button = 'left', during } = {}) => {
    await page.mouse.move(from.x, from.y);
    await page.mouse.down({ button });
    await page.mouse.move(to.x, to.y, { steps: 10 });
    if (during) await during();
    await page.mouse.up({ button });
  };
  /** Waits until the pane has moved by `d` (CSS px, within 1) from `p0` along `axis`; it does not check that it stays. */
  const movedBy = async (what, p0, d, axis = 'top') => {
    await until(`${what}, the pane to scroll ${d} px along ${axis} from ${p0[axis]}`, ([a, want]) =>
      Math.abs(document.querySelector('.stage')[a === 'top' ? 'scrollTop' : 'scrollLeft'] - want) <= 1, [axis, p0[axis] + d]);
  };
  const hand = async (on) => {
    await viewMenu('Hand tool');
    await until(`the hand tool to be ${on ? 'on' : 'off'}`, (want) => document.querySelector('.pages')?.dataset.tool === want, on ? 'hand' : 'select');
  };

  await openDoc('docs/long.pdf', 1);
  await topOf(1);
  await until('page 1 to show its picture', () => window.__v.sharp(1));
  await goto(3);
  await topOf(3);
  const up = { x: middle.x, y: middle.y - 100 };

  // ---- C1. a drag pans the pane and selects nothing --------------------------------------------------------
  await hand(true);
  let p0 = await pos();
  let mid = false;
  await drag(middle, up, { during: async () => { mid = await panning(); } });
  await movedBy('C1: a drag of 100 px up with the hand tool', p0, 100);
  assert.equal(mid, true, `C1: the pane has the class "panning" past DRAG_SLOP (${DRAG_SLOP} px)`);
  assert.equal(await panning(), false, 'C1: the class "panning" is gone after the release');
  assert.equal(await selected(), '', 'C1: the drag selects no text');
  let w = await widthOf(3);
  await zoomMenu('200%');
  await settledFrom(3, w);
  const wide = await page.evaluate(() => { const s = document.querySelector('.stage'); return { scrollWidth: s.scrollWidth, clientWidth: s.clientWidth }; });
  assert.ok(wide.scrollWidth > wide.clientWidth + 200, `C1: at 200% the page is wider than the pane ${JSON.stringify(wide)}`);
  p0 = await pos();
  await drag(middle, { x: middle.x - 100, y: middle.y });
  await movedBy('C1: a drag of 100 px left with the hand tool, the page wider than the pane', p0, 100, 'left');
  assert.equal(await selected(), '', 'C1: the sideways drag selects no text');
  w = await widthOf(3);
  await zoomMenu('Fit width');
  await settledFrom(3, w);

  // ---- C2. a press within the slop is a click; a drag is none -------------------------------------------
  await page.evaluate(() => {
    window.__clicks = { page: 0, doc: 0 };
    window.__v.pageEl(3).addEventListener('click', () => { window.__clicks.page++; });
    document.addEventListener('click', () => { window.__clicks.doc++; });
  });
  const clicks = () => page.evaluate(() => ({ ...window.__clicks }));
  const onPage = await page.evaluate(() => { const r = window.__v.pageEl(3).getBoundingClientRect(), v = window.__v.view(); return { x: Math.round(r.left + r.width / 2), y: Math.round(Math.max(r.top, v.top) + 150) }; });
  p0 = await pos();
  await drag(onPage, { x: onPage.x, y: onPage.y - (DRAG_SLOP - 1) });
  await until('C2: the press within the slop to be heard as one click on the page', () => window.__clicks.page === 1 && window.__clicks.doc === 1);
  assert.deepEqual(await pos(), p0, `C2: a press that moves ${DRAG_SLOP - 1} px (under DRAG_SLOP ${DRAG_SLOP}) does not scroll`);
  p0 = await pos();
  await drag(onPage, { x: onPage.x, y: onPage.y - 100 });
  await movedBy('C2: a drag of 100 px up', p0, 100);
  await page.waitForTimeout(200); // shows nothing happens: no click arrives after the drag
  assert.deepEqual(await clicks(), { page: 1, doc: 1 }, 'C2: a drag is heard as no click');
  const onPageNow = await page.evaluate(() => { const r = window.__v.pageEl(3).getBoundingClientRect(), v = window.__v.view(); return { x: Math.round(r.left + r.width / 2), y: Math.round(Math.max(r.top, v.top) + 50) }; });
  await page.mouse.click(onPageNow.x, onPageNow.y);
  await until('C2: the next plain click to be heard on the page', () => window.__clicks.page === 2 && window.__clicks.doc === 2);

  // ---- C3. a drag released over the bar ends ------------------------------------------------------------
  const bar = await page.evaluate(() => { const r = document.querySelector('button[aria-label="Appearance"]').getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; });
  await goto(3);
  await topOf(3);
  p0 = await pos();
  await page.mouse.move(middle.x, middle.y);
  await page.mouse.down();
  await page.mouse.move(middle.x, middle.y - 100, { steps: 10 });
  await movedBy('C3: the drag before it reaches the bar', p0, 100);
  await page.mouse.move(bar.x, bar.y, { steps: 5 });
  await page.mouse.up();
  await until('C3: the drag released over the bar to end (the class "panning" gone)', () => !document.querySelector('.stage').classList.contains('panning'));
  const p1 = await pos();
  await page.mouse.move(middle.x, middle.y + 150, { steps: 10 });
  await page.waitForTimeout(200); // shows nothing happens: a move with no button down does not scroll
  assert.deepEqual(await pos(), p1, 'C3: moving back over the pane with no button down does not scroll');
  await drag({ x: middle.x, y: middle.y + 150 }, { x: middle.x, y: middle.y + 50 });
  await movedBy('C3: a new press starts a new drag of 100 px up', p1, 100);
  assert.equal(await panning(), false, 'C3: the new drag ends on its release');

  // ---- C3b. a drag whose pointer capture is lost ends there ------------------------------------------------
  // The test releases the stage's capture itself (`releasePointerCapture`), so Chrome fires a real `lostpointercapture`;
  // the pointer id is the one the press carried, heard by a listener added before it.
  await goto(3);
  await topOf(3);
  await page.evaluate(() => { window.addEventListener('pointerdown', (e) => { window.__pressId = e.pointerId; }, { capture: true, once: true }); });
  p0 = await pos();
  await page.mouse.move(middle.x, middle.y);
  await page.mouse.down();
  await page.mouse.move(middle.x, middle.y - 100, { steps: 10 });
  await movedBy('C3b: the drag before its capture is lost', p0, 100);
  const held = await page.evaluate(() => document.querySelector('.stage').hasPointerCapture(window.__pressId));
  assert.equal(held, true, 'C3b: the stage holds the capture of the press it heard once the drag is past the slop');
  const p2 = await pos();
  await page.evaluate(() => document.querySelector('.stage').releasePointerCapture(window.__pressId));
  // Chrome fires the lost capture when it handles the next pointer event, before dispatching that event.
  await page.mouse.move(middle.x, middle.y - 200, { steps: 10 });
  await until('C3b: the lost capture to end the drag (the class "panning" gone)', () => !document.querySelector('.stage').classList.contains('panning'));
  await page.waitForTimeout(200); // shows nothing happens: the button is still down, but the drag has ended
  assert.deepEqual(await pos(), p2, 'C3b: moving on with the button still down after the capture is lost does not scroll');
  await page.mouse.up();
  await drag({ x: middle.x, y: middle.y + 150 }, { x: middle.x, y: middle.y + 50 });
  await movedBy('C3b: a fresh press drags normally, 100 px up', p2, 100);
  assert.equal(await panning(), false, 'C3b: the fresh drag ends on its release');

  // ---- C4. the select tool selects instead -------------------------------------------------------------
  await hand(false);
  await goto(3);
  await topOf(3);
  await until('C4: page 3 to show its "Page 3" line', () => [...window.__v.pageEl(3).querySelectorAll('.textLayer span')].some((s) => s.textContent.trim() === 'Page 3'));
  const line = await page.evaluate(() => {
    const r = [...window.__v.pageEl(3).querySelectorAll('.textLayer span')].find((s) => s.textContent.trim() === 'Page 3').getBoundingClientRect();
    return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
  });
  p0 = await pos();
  await unselect();
  await drag(line, { x: line.x, y: line.y - 100 });
  await until('C4: the drag with the select tool to select text', () => window.getSelection().toString().trim().length > 0);
  assert.deepEqual(await pos(), p0, 'C4: the same drag with the select tool does not scroll');
  await unselect();

  // ---- C5. the middle button pans with either tool ----------------------------------------------------------
  // Headless Chrome on macOS shows no middle-button autoscroll, so it cannot show that cancelling the mousedown stops it.
  for (const tool of ['select', 'hand']) {
    if (tool === 'hand') await hand(true);
    p0 = await pos();
    await drag(middle, up, { button: 'middle' });
    await movedBy(`C5: a middle-button drag of 100 px up with the ${tool} tool`, p0, 100);
    assert.equal(await selected(), '', `C5: the middle-button drag with the ${tool} tool selects no text`);
  }

  // ---- C6. the wheel, ctrl+wheel and the keys with the hand tool ------------------------------------------
  await goto(3);
  await topOf(3);
  p0 = await pos();
  await page.mouse.move(middle.x, middle.y);
  await page.mouse.wheel(0, 300);
  await until(`C6: the plain wheel to scroll the pane down from ${p0.top}`, (t) => document.querySelector('.stage').scrollTop > t + 100, p0.top);
  const z0 = await percent();
  w = await widthOf(3);
  await page.evaluate(({ x, y }) => window.__v.wheel(x, y, 40), middle);
  await settledFrom(3, w);
  assert.notEqual(await percent(), z0, `C6: ctrl+wheel with the hand tool zooms (was ${z0})`);
  w = await widthOf(3);
  await zoomMenu('Fit width');
  await settledFrom(3, w);
  await goto(3);
  await topOf(3);
  await page.evaluate(() => document.activeElement?.blur());
  await page.keyboard.press('n');
  await reports('C6: N with the hand tool, from page 3', 4);
  await page.keyboard.press('p');
  await reports('C6: P with the hand tool, from page 4', 3);

  // ---- C7. the reading view is left alone -----------------------------------------------------------------
  await page.evaluate(() => document.activeElement?.blur());
  await page.keyboard.press('r');
  await page.waitForSelector('article.reflow', { timeout: 10000 });
  try {
    // The reading view re-places page 3 on its reading line while its sections take their real heights (the hold in
    // useReflowScroll), so p0 is only meaningful once page 3 sits on the line and the pane has stood still for longer
    // than the hold's own quiet spell.
    const READING_LINE = srcConst('Reflow.tsx', 'READING_LINE'), STILL_FRAMES = srcConst('Reflow.tsx', 'QUIET_FRAMES') + 5;
    await until('C7: the reading view to put page 3 on its reading line and stay there', ([line, frames]) => {
      const s = document.querySelector('.stage'), sec = document.querySelector('.rpage[data-page="3"]');
      if (!window.__c7) window.__c7 = { top: NaN, still: 0 };
      const w = window.__c7;
      const onLine = !!sec && Math.abs(sec.getBoundingClientRect().top - (s.getBoundingClientRect().top + line)) <= 1;
      if (!onLine || s.scrollTop !== w.top) { w.still = 0; w.top = s.scrollTop; } else w.still++;
      return new Promise((res) => requestAnimationFrame(() => res(w.still >= frames)));
    }, [READING_LINE, STILL_FRAMES]);
    const para = await page.evaluate(() => {
      const v = window.__v.view();
      const p = [...document.querySelectorAll('article.reflow p')].find((e) => { const r = e.getBoundingClientRect(); return r.top > v.top + 120 && r.bottom < v.bottom && r.width > 200; });
      const r = p.getBoundingClientRect();
      return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
    });
    p0 = await pos();
    await unselect();
    await drag(para, { x: para.x, y: para.y - 100 });
    await until('C7: a drag in the reading view with the hand tool on to select text', () => window.getSelection().toString().trim().length > 0);
    assert.deepEqual(await pos(), p0, 'C7: the drag in the reading view does not pan');
    await unselect();
  } finally {
    await page.keyboard.press('r');
    await page.waitForSelector('article.reflow', { state: 'detached', timeout: 10000 });
  }
  await until('C7: page 3 to be shown again in the page view', () => !!window.__v.pageEl(3) && window.__v.sharp(3));
  p0 = await pos();
  await drag(middle, up);
  await movedBy('C7: back in the page view, a drag with the hand tool', p0, 100);
  await hand(false);
});
