// Switching views and key presses on a page deep in the document, reopening at the remembered page, and ctrl+wheel
// zoom-out where the scroll position clamps.
const assert = require('node:assert/strict');
const { run } = require('./browser-kit.cjs');

run('views', async ({ page, openDoc, goto, readerInfo, frames, topPage, topOf, until, widthOf, settledFrom, DEEP }) => {
  const view = () => page.evaluate(() => document.querySelector('.reader').dataset.view);
  /** Key presses dispatched in one task, so no frame or render runs between them. */
  const keys = (...ks) => page.evaluate((list) => {
    for (const key of list) document.body.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
  }, ks);
  /** The reading view's first page block that starts in the visible area. A jump puts its page 84 px below the top
   *  (`scrollWithin` in Reflow.tsx), so the tail of the page before may show above it. */
  const readingTop = () => page.evaluate(() => {
    const s = document.querySelector('.stage'), r = s.getBoundingClientRect(), top = r.top + s.clientTop;
    const section = [...document.querySelectorAll('article.reflow .rpage')].find((b) => b.getBoundingClientRect().top >= top - 1);
    const at = section ? section.getBoundingClientRect().top - top : null;
    return { page: Number(section?.dataset.page), at, inView: at !== null && at < s.clientHeight, scrollTop: s.scrollTop, sectionTop: section?.offsetTop };
  });
  const sectionTop = (n) => page.evaluate((k) => document.querySelector(`article.reflow .rpage[data-page="${k}"]`)?.offsetTop ?? null, n);
  await openDoc('docs/long.pdf', DEEP);
  await goto(DEEP);
  await topOf(DEEP);
  await until(`page ${DEEP} to show its picture`, (k) => window.__v.sharp(k), DEEP);
  await page.evaluate(() => document.activeElement?.blur());

  // (V1) page view -> reading view on page 150: the reading view reports it, and its first block in view is from it
  await page.keyboard.press('r');
  await page.waitForSelector('article.reflow', { timeout: 10000 });
  assert.equal(await view(), 'reflow', 'r opens the reading view');
  try {
    await until(`the reading view's first page block in view to be page ${DEEP}`, async (k) => {
      const s = document.querySelector('.stage'), top = s.getBoundingClientRect().top + s.clientTop;
      const section = [...document.querySelectorAll('article.reflow .rpage')].find((b) => b.getBoundingClientRect().top >= top - 1);
      return Number(section?.dataset.page) === k && (await window.__handlers['reader.info.v1']({})).page === k;
    }, DEEP);
  } catch (e) {
    // Before ed54c96e this once showed page 166 while reporting 150, cause unproven: log the numbers rather than hide a drift
    console.log('drift', JSON.stringify({ ...(await readingTop()), reported: (await readerInfo()).page, targetTop: await sectionTop(DEEP) }));
    throw e;
  }
  await frames(10);
  assert.equal((await readerInfo()).page, DEEP, `the reading view keeps reporting page ${DEEP}`);
  const rt = await readingTop();
  assert.ok(rt.page === DEEP && rt.inView, `the reading view keeps page ${DEEP} as its first page in view ${JSON.stringify({ ...rt, targetTop: await sectionTop(DEEP) })}`);
  // (V2) reading view -> page view with the key: page 150 shown and reported, under the top of the pane
  await page.keyboard.press('r');
  await page.waitForSelector('article.reflow', { state: 'detached', timeout: 10000 });
  assert.equal(await view(), 'page', 'r again goes back to the page view');
  await topOf(DEEP);
  await until(`page ${DEEP} to show its picture again`, (k) => window.__v.sharp(k), DEEP);
  await frames(10);
  assert.equal((await readerInfo()).page, DEEP, `back in the page view, page ${DEEP} is reported`);
  assert.equal(await topPage(), DEEP, `back in the page view, page ${DEEP} is under the top of the pane`);

  // (V3) r twice inside one task ends in the view it started in, still on page 150
  await keys('r', 'r');
  await frames(10);
  assert.equal(await view(), 'page', 'two r presses with no frame between leave the page view showing');
  assert.equal(await page.locator('article.reflow').count(), 0, 'no reading view is left behind');
  assert.equal((await readerInfo()).page, DEEP, `two r presses keep page ${DEEP} reported`);
  assert.equal(await topPage(), DEEP, `two r presses keep page ${DEEP} under the top of the pane`);

  // (V4) reopening a document opens it at its remembered page: leave long.pdf on page 150, start the Reader again, and
  // open it by path from the start screen (the person's way back in). The agent's reader.open.v1 is not used: without a
  // page it asks for page 1 (handlers.ts:54).
  await until(`page ${DEEP} of long.pdf to be saved`, (k) => window.__saved.some((a) => a.path.endsWith('docs/long.pdf') && a.page === k), DEEP);
  // The library holds what was saved, latest per document (the mock worker keeps nothing else)
  const library = await page.evaluate(() => [...new Map(window.__saved.map((a) => [a.path, a])).values()]
    .map((a) => ({ path: a.path, title: a.title ?? '', page: a.page, pages: a.pages, progress: 0, updatedAt: 1, ...(a.rotation === undefined ? {} : { rotation: a.rotation }) })));
  await page.addInitScript((lib) => { window.__library = lib; }, library);
  await page.reload();
  await page.getByRole('heading', { name: 'Reader' }).waitFor();
  await page.getByLabel('Workspace PDF path').fill('docs/long.pdf');
  await page.getByLabel('Workspace PDF path').press('Enter');
  await until(`reopened long.pdf to report page ${DEEP}`, async (k) => (await window.__handlers['reader.info.v1']({}).catch(() => null))?.page === k, DEEP); // it throws until the PDF is open
  await topOf(DEEP);
  await until(`reopened long.pdf to show page ${DEEP}`, (k) => window.__v.sharp(k), DEEP);
  await frames(10);
  assert.equal((await readerInfo()).page, DEEP, `long.pdf reopens on page ${DEEP}, where it was left`);
  assert.equal(await topPage(), DEEP, `long.pdf reopens with page ${DEEP} under the top of the pane`);
  await page.evaluate(() => document.activeElement?.blur());

  // (V5) five "next page" presses inside one task from page 10 end on page 15
  await goto(10);
  await topOf(10);
  await keys('n', 'n', 'n', 'n', 'n');
  await topOf(15);
  await frames(10);
  assert.equal((await readerInfo()).page, 15, 'five next-page presses from page 10 report page 15');
  assert.equal(await topPage(), 15, 'five next-page presses from page 10 put page 15 under the top of the pane');

  /** Zoom out with ctrl+wheel at the middle of page n's visible part; returns the page under the pointer before and after. */
  const zoomOutAt = async (n, notches) => {
    const w = await widthOf(n);
    const at = await page.evaluate((k) => {
      const v = window.__v.view(), r = document.querySelector(`.page[data-page="${k}"]`).getBoundingClientRect();
      const x = Math.round((Math.max(r.left, v.left) + Math.min(r.right, v.right)) / 2), y = Math.round((Math.max(r.top, v.top) + Math.min(r.bottom, v.bottom)) / 2);
      return { x, y, before: window.__v.point(x, y) };
    }, n);
    await page.evaluate(async ([{ x, y }, c]) => { for (let i = 0; i < c; i++) { window.__v.wheel(x, y, 40); await window.__v.frame(); } }, [at, notches]);
    await settledFrom(n, w);
    await frames(10);
    return { ...at, after: await page.evaluate(({ x, y }) => window.__v.point(x, y), at) };
  };
  const pct = () => page.evaluate(() => window.__v.percent());

  // (V6) ctrl+wheel zoom-out with the pointer on the last page, where the scroll position clamps: the page stays under it
  const last = (await readerInfo()).pageCount;
  await goto(last);
  await page.waitForSelector(`.page[data-page="${last}"].drawn`, { timeout: 20000 });
  await until(`page ${last} to show its picture`, (k) => window.__v.sharp(k), last);
  const z6 = await zoomOutAt(last, 3);
  assert.equal(z6.before?.page, last, `the pointer starts on page ${last} ${JSON.stringify(z6)}`);
  assert.equal(z6.after?.page, last, `after zooming out at the end of the document, page ${last} is still under the pointer ${JSON.stringify(z6)}`);

  // (V7) ctrl+wheel zoom-out at page 250 all the way down to 25%: the page under the pointer is kept
  const P = 250;
  await goto(P);
  await topOf(P);
  await until(`page ${P} to show its picture`, (k) => window.__v.sharp(k), P);
  const z7 = await zoomOutAt(P, 12);
  assert.equal(await pct(), '25%', 'twelve notches out reach the smallest zoom');
  assert.equal(z7.before?.page, P, `the pointer starts on page ${P} ${JSON.stringify(z7)}`);
  assert.equal(z7.after?.page, P, `zoomed out to 25%, page ${P} is still under the pointer ${JSON.stringify(z7)}`);
});
