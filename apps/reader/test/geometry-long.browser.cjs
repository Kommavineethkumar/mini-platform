// Page geometry in a long document: jumps the layout does not have yet, the live window, scrolling up, and opening
// one document over another.
const assert = require('node:assert/strict');
const { run } = require('./browser-kit.cjs');

run('geometry-long', async ({ page, LIVE_PAGES, liveWindow, openDoc, goto, readerInfo, frames, scrollTop, topPage, inkOf, mounted, pictures, topOf, until, centreOf }) => {
  // Waits (bounded) until the centre page is drawn and the pictures have settled; returns that page.
  const centreDrawn = async () => {
    const until = Date.now() + 20000;
    let centre = await centreOf();
    while ((await page.locator(`.page[data-page="${centre}"].drawn`).count()) !== 1) {
      if (Date.now() > until) throw new Error(`the centre page ${centre} was not drawn within 20 s`);
      await frames(3);
      centre = await centreOf();
    }
    await frames(20); await page.waitForTimeout(800);
    return centreOf();
  };
  const pagesOutside = (lo, hi) => page.evaluate(([a, b]) => [...document.querySelectorAll('.page[data-page]')].filter((p) => Number(p.dataset.page) < a || Number(p.dataset.page) > b).filter((p) => (p.querySelector('canvas')?.width ?? 0) > 0 || p.classList.contains('drawn')).map((p) => p.dataset.page), [lo, hi]);
  const paneHeight = () => page.evaluate(() => document.querySelector('.stage').clientHeight);
  // long document: a jump to a page the layout does not have yet lands on it
  await openDoc('docs/long.pdf', 250);
  await topOf(250);
  await page.waitForSelector('.page[data-page="250"].drawn', { timeout: 20000 });
  await frames(30); await page.waitForTimeout(500);
  assert.equal(await topPage(), 250, 'opening at page 250 lands on page 250');
  assert.equal((await readerInfo()).page, 250);
  assert.ok((await inkOf(250)) > 50, 'page 250 is drawn');
  const live = await pictures();
  assert.ok(live.canvases <= LIVE_PAGES, `at most ${LIVE_PAGES} canvases hold a picture (${live.canvases})`);
  assert.ok((await mounted()) < 30, `fewer than 30 mounted pages (${await mounted()})`);
  assert.equal(await page.locator('.page[data-page]').count(), 300, 'every page keeps its box');
  const near250 = liveWindow(await centreOf(), 300);
  assert.deepEqual(await pagesOutside(...near250), [], `no page outside the live window ${near250.join('..')} holds a picture`);

  // a page that stops being live releases its canvas and loses its drawn state, also when it stays mounted:
  // a very tall window (the page view needs at least 640 px of width) mounts far more pages than are live
  await page.setViewportSize({ width: 640, height: 16000 });
  await openDoc('docs/long.pdf', 150);
  await topOf(150);
  // the reported page is the jump target (fully visible, so it is kept); the live window follows the page box under the
  // middle of the pane, measured from the DOM, which in this window is about ten pages further down
  const tallCentre = await centreDrawn();
  assert.ok(tallCentre > 150, `the pane centre is below the jump target (${tallCentre})`);
  assert.equal((await readerInfo()).page, 150, 'a jump to page 150 in a tall window reports page 150');
  assert.ok(await page.locator(`.page[data-page="${tallCentre}"].drawn`).count() === 1, `the centre page ${tallCentre} keeps a picture`);
  const tall = await pictures();
  assert.ok((await mounted()) > LIVE_PAGES + 6, `the tall window mounts more pages than are live (${await mounted()})`);
  assert.ok(tall.canvases <= LIVE_PAGES && tall.drawn <= LIVE_PAGES, `only the live pages keep a picture (${JSON.stringify(tall)})`);
  const tallLive = liveWindow(tallCentre, 300);
  assert.deepEqual(await pagesOutside(...tallLive), [], `no page outside the live window ${tallLive.join('..')} holds a picture`);
  // jump on quickly: the old window's pages lose their picture; none that was given up paints late
  await goto(165); await goto(180);
  await topOf(180);
  const movedCentre = await centreDrawn();
  assert.ok(movedCentre > 180, `the pane centre is below the new target (${movedCentre})`);
  assert.equal(await page.locator(`.page[data-page="${movedCentre}"].drawn`).count(), 1, `the new centre page ${movedCentre} is drawn`);
  assert.equal((await readerInfo()).page, 180, 'after quick jumps the reader reports the last target, page 180');
  const moved = await pictures();
  assert.ok(moved.canvases <= LIVE_PAGES && moved.drawn <= LIVE_PAGES, `after a quick jump only the live pages keep a picture (${JSON.stringify(moved)})`);
  const movedLive = liveWindow(movedCentre, 300);
  assert.deepEqual(await pagesOutside(...movedLive), [], `pages given up (outside ${movedLive.join('..')}) hold no picture`);
  await page.setViewportSize({ width: 1000, height: 760 });
  await frames(10);

  // scrolling up through a long document moves up on every step (it once jumped back every other step)
  await openDoc('docs/long.pdf', 1);
  await topOf(1);
  await page.waitForSelector('.page[data-page="1"].drawn', { timeout: 20000 });
  const pane = await paneHeight();
  await page.evaluate((h) => { document.querySelector('.stage').scrollTop = h * 10; }, pane);
  await frames(10); await page.waitForTimeout(500);
  let last = await scrollTop();
  assert.ok(last >= pane * 8, `scrolled down by at least 8 panes (${last} / ${pane})`);
  const stepsUp = [];
  for (let i = 0; i < 40 && last > 0; i++) {
    await page.evaluate((d) => { const s = document.querySelector('.stage'); s.scrollTop = Math.max(0, s.scrollTop - d); }, Math.round(pane / 3));
    await frames(2);
    const now = await scrollTop();
    stepsUp.push(now);
    assert.ok(now < last, `scrolling up moved up at step ${i + 1}: ${last} -> ${now} (steps: ${stepsUp.join(', ')})`);
    last = now;
  }
  assert.ok(stepsUp.length >= 20 && last === 0, `reached the top in ${stepsUp.length} steps (at ${last})`);

  // opening another document returns the pane to the top and leaves nothing of the old one
  await page.evaluate((h) => { document.querySelector('.stage').scrollTop = h * 40; }, pane);
  await frames(10); await page.waitForTimeout(500);
  assert.ok((await scrollTop()) > pane * 30, 'the long document is scrolled far down');
  await openDoc('docs/viewer.pdf');
  await page.waitForSelector('.page[data-page="1"].drawn', { timeout: 20000 });
  await frames(10); await page.waitForTimeout(500);
  assert.ok((await scrollTop()) <= 1, `another document starts at the top (${await scrollTop()})`);
  assert.equal(await topPage(), 1);
  assert.equal((await pictures()).maxPage, 5, 'no page of the old document remains');

  // opening one document straight after starting another leaves only the second one's pages
  await page.evaluate(() => {
    window.__handlers['reader.open.v1']({ path: 'docs/long.pdf', page: 250 }).catch(() => {});
    return window.__handlers['reader.open.v1']({ path: 'docs/viewer.pdf' });
  });
  await page.waitForSelector('.page[data-page="1"].drawn', { timeout: 20000 });
  await frames(10); await page.waitForTimeout(1000);
  assert.equal((await pictures()).maxPage, 5, 'no page element above 5 after switching straight back');
  assert.equal(await page.locator('.page[data-page]').count(), 5);
  assert.ok((await scrollTop()) <= 1, 'back at the top');
});
