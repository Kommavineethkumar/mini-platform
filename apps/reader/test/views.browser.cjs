// Switching views and key presses on a page deep in the document, reopening at the remembered page, ctrl+wheel
// zoom-out where the scroll position clamps, and the reading view's page while its content settles after a jump.
const assert = require('node:assert/strict');
const { run } = require('./browser-kit.cjs');

run('views', async ({ page, startOptions, openDoc, goto, readerInfo, frames, topPage, topOf, until, widthOf, settledFrom, DEEP, percent, readingTop, srcConst }) => {
  const view = () => page.evaluate(() => document.querySelector('.reader').dataset.view);
  /** Key presses dispatched in one task, so no frame or render runs between them. */
  const keys = (...ks) => page.evaluate((list) => {
    for (const key of list) document.body.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
  }, ks);
  const sectionTop = (n) => page.evaluate((k) => document.querySelector(`article.reflow .rpage[data-page="${k}"]`)?.offsetTop ?? null, n);
  /** The reading view's page on screen: the section holding the reading line, where a jump places its target and
   *  `reflowPageAt` reads. The line is `readingLine` from src/Reflow.tsx, loaded from the dev server as
   *  `window.__reading`, so this check and the app share one rule; the section is found here, from the DOM. `readingTop`
   *  names the first section starting below the top, one page earlier when the next section also starts above the line.
   *  Page-side as `window.__lineAt` (now and on every later load), so a condition polled in the page can read it too, with
   *  `window.__reported`: the page the app last showed in the shell subtitle (set on each change, read synchronously). */
  const defineLineAt = () => {
    if (location.protocol === 'http:') import('/src/Reflow.tsx').then((m) => { window.__reading = m; }, () => {});
    window.__lineAt = () => {
      const line = window.__reading?.readingLine(document.querySelector('main.stage'));
      const hit = [...document.querySelectorAll('article.reflow .rpage')].find((x) => { const b = x.getBoundingClientRect(); return b.top <= line && b.bottom > line; });
      return Number(hit?.dataset.page);
    };
    window.__reported = () => Number(/Page (\d+)/.exec(window.__title?.at(-1)?.[1] ?? '')?.[1]);
  };
  await page.addInitScript(defineLineAt);
  await page.evaluate(defineLineAt);
  const lineAt = () => page.evaluate(() => window.__lineAt());
  /** The reported page becomes the reading view's page on screen. Called after a fixed wait with no input; the report
   *  then has until `until`'s timeout to catch up, and a timeout names both pages. The polled condition reads the page
   *  from the shell subtitle the app sets on each change: it must be synchronous (`waitForFunction` takes a promise as a
   *  truthy result), and `reader.info` answers through a promise; that answer is checked once the subtitle agrees. */
  const reportsShown = async (what) => {
    const fail = async (message) => {
      const shown = await lineAt(), rt = await readingTop(), reported = (await readerInfo()).page;
      assert.fail(`${message}; the reading view reports page ${reported}, shows page ${shown} ${JSON.stringify({ reported, shown, readingTop: rt })}`);
    };
    try {
      await until(`${what}, the reported page to equal the page on screen`, () => window.__reported() === window.__lineAt());
    } catch (e) {
      await fail(e.message);
    }
    if ((await readerInfo()).page !== await lineAt()) await fail(`${what}, reader.info disagrees with the subtitle`);
  };
  await openDoc('docs/long.pdf', DEEP);
  await goto(DEEP);
  await topOf(DEEP);
  await until(`page ${DEEP} to show its picture`, (k) => window.__v.sharp(k), DEEP);
  await page.evaluate(() => document.activeElement?.blur());

  // (V1) page view -> reading view on page 150: the reading view reports it, and its first block in view is from it
  await page.keyboard.press('r');
  await page.waitForSelector('article.reflow', { timeout: 10000 });
  assert.equal(await view(), 'reflow', 'r opens the reading view');
  await until(`the reading view's first page block in view to be page ${DEEP}`, async (k) =>
    window.__v.readingTop().page === k && (await window.__handlers['reader.info.v1']({})).page === k, DEEP);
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

  // (V3) r twice inside one task ends in the view it started in, still on page 150. Both presses must act: each toggle
  // announces its new view (debounced, the last one wins), so after the status is made to say something else (four t
  // presses cycle the mode round to auto again), "Page view" proves the second press saw the reading view the first
  // opened. Both ignored leaves "auto mode"; both acting on the old view would say "Reading view".
  const status = () => page.evaluate(() => document.querySelector('[role="status"]').textContent);
  await keys('t', 't', 't', 't');
  await until('the status to announce auto mode', () => document.querySelector('[role="status"]').textContent === 'auto mode');
  await keys('r', 'r');
  try {
    await until('the status to announce the page view', () => document.querySelector('[role="status"]').textContent === 'Page view');
  } catch (e) { throw new Error(`${e.message} (status: ${JSON.stringify(await status())})`); }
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
  await startOptions();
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
  assert.equal(await percent(), '25%', 'twelve notches out reach the smallest zoom');
  assert.equal(z7.before?.page, P, `the pointer starts on page ${P} ${JSON.stringify(z7)}`);
  assert.equal(z7.after?.page, P, `zoomed out to 25%, page ${P} is still under the pointer ${JSON.stringify(z7)}`);

  await goto(DEEP);
  await topOf(DEEP);
  await until(`page ${DEEP} to show its picture`, (k) => window.__v.sharp(k), DEEP);
  await page.evaluate(() => document.activeElement?.blur());

  // (V8, V9) page view -> reading view on page 150 with Preact's after-paint effects flushed at once (the order that
  // let the reading view show page 166 while reporting 150), in a 760 px and a 500 px tall pane: the sections above
  // the target shrink to their real size when Chrome first lays them out, after both of the old placements had run
  const preactUrl = await page.evaluate(() => performance.getEntriesByType('resource').map((e) => e.name).find((n) => /\/deps\/preact\.js(\?|$)/.test(n)));
  assert.ok(preactUrl, 'the app loads Preact from the dev server');
  const switchInForcedOrder = async (height) => {
    const size = page.viewportSize();
    if (height) await page.setViewportSize({ width: size.width, height });
    try {
      await frames(10);
      assert.equal(await topPage(), DEEP, `before the switch, page ${DEEP} is under the top of the pane`);
      await page.evaluate(async (url) => { const { options } = await import(url); window.__raf = options.requestAnimationFrame; options.requestAnimationFrame = (cb) => cb(); }, preactUrl);
      try {
        await page.keyboard.press('r');
        await page.waitForSelector('article.reflow', { timeout: 10000 });
        // A fixed wait, not `until`: a check that polls can pass on the frame before the shrink
        await frames(30);
      } finally {
        await page.evaluate(async (url) => { const { options } = await import(url); options.requestAnimationFrame = window.__raf; delete window.__raf; }, preactUrl);
      }
      const rt = await readingTop(), info = { ...rt, height: height ?? size.height, targetTop: await sectionTop(DEEP) };
      assert.equal(rt.page, DEEP, `the reading view shows page ${DEEP} at the top of the pane ${JSON.stringify(info)}`);
      const lineOffset = await page.evaluate(() => window.__reading.READING_LINE);
      assert.ok(Math.abs(rt.at - lineOffset) <= 2, `page ${DEEP} starts on the reading line, ${lineOffset} px below the top of the pane ${JSON.stringify(info)}`);
      assert.equal((await readerInfo()).page, DEEP, `the reading view reports page ${DEEP}`);
      await page.keyboard.press('r');
      await page.waitForSelector('article.reflow', { state: 'detached', timeout: 10000 });
      await topOf(DEEP);
    } finally {
      if (height) await page.setViewportSize(size);
    }
  };
  await switchInForcedOrder();
  await switchInForcedOrder(500);
  await frames(10);

  // (V10) the hold lets go when the person scrolls: jump in the reading view to a page whose neighbours were never laid
  // out, wheel down at once, and the pane stays where the wheel left it, not pulled back to the target
  await page.keyboard.press('r');
  await page.waitForSelector('article.reflow', { timeout: 10000 });
  await until(`the reading view to report page ${DEEP}`, async (k) => (await window.__handlers['reader.info.v1']({})).page === k, DEEP);
  await frames(10);
  const box = await page.locator('main.stage').boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  const far = 230;
  await goto(far);
  await page.mouse.wheel(0, 1500);
  await frames(30);
  // (V11) the sections the wheel passed shrink to their real size frames after its last scroll event, moving the content
  // under the pane with no scroll: 30 frames on (a fixed wait, the report must catch up with no input), the reported page
  // is the page on screen
  await reportsShown(`after a jump to page ${far} and a 1500 px wheel`);
  const left = await page.evaluate(() => document.querySelector('main.stage').scrollTop);
  await frames(30);
  const after = await readingTop();
  assert.equal(after.scrollTop, left, `nothing pulls the pane back after the wheel ${JSON.stringify({ left, after })}`);
  assert.ok(after.page > far + 2, `the wheel moved the pane past page ${far} ${JSON.stringify(after)}`);
  // (V12) r after such a scroll: the page view opens on the page the reading view was showing, and reports it
  const shown = await lineAt();
  await page.keyboard.press('r');
  await page.waitForSelector('article.reflow', { state: 'detached', timeout: 10000 });
  await until('the page view to draw the page it reports', async () => window.__v.sharp((await window.__handlers['reader.info.v1']({})).page));
  await frames(10);
  assert.equal(await topPage(), shown, `the page view opens on page ${shown}, shown by the reading view`);
  assert.equal((await readerInfo()).page, shown, `the page view reports page ${shown}, shown by the reading view`);

  // (V13) the same with small wheel steps (100 px, an ordinary trackpad move) that stop while the sections they passed
  // are still taking their real size
  await page.keyboard.press('r');
  await page.waitForSelector('article.reflow', { timeout: 10000 });
  await until(`the reading view to report page ${shown}`, async (k) => (await window.__handlers['reader.info.v1']({})).page === k, shown);
  await frames(10);
  const near = 100;
  await goto(near);
  for (let i = 0; i < 3; i++) { await page.mouse.wheel(0, 100); await frames(2); }
  await frames(30);
  await reportsShown(`after a jump to page ${near} and three 100 px wheel steps`);

  // (V14) no report lands before a jump's first placement, even when Preact's after-paint effects (which place it) run
  // late: with them held back 10 frames, jump in the reading view and grow the section on screen at once, as Chrome
  // laying it out would (no render of the app, which would flush the effects). Every page the app shows from the jump on
  // (the subtitle it sets on each change) is the jump's page, never the page the pane sat on before it was placed.
  const late = 280;
  const titles = await page.evaluate(() => window.__title.length);
  await page.evaluate(async (url) => {
    const { options } = await import(url);
    window.__raf = options.requestAnimationFrame;
    options.requestAnimationFrame = (cb) => { let i = 0; const f = () => (++i >= 10 ? cb() : requestAnimationFrame(f)); requestAnimationFrame(f); };
  }, preactUrl);
  try {
    await goto(late);
    await page.evaluate(() => {
      const hit = document.querySelector(`article.reflow .rpage[data-page="${window.__lineAt()}"]`);
      hit.dataset.grown = '';
      hit.style.paddingBottom = '300px';
    });
    // A fixed wait, not `until`: the held-back placement must have run, and a check that polls can pass before it
    await frames(30);
  } finally {
    await page.evaluate(async (url) => { const { options } = await import(url); options.requestAnimationFrame = window.__raf; delete window.__raf; }, preactUrl);
  }
  const shownPages = await page.evaluate((n) => window.__title.slice(n).map(([, sub]) => Number(/Page (\d+)/.exec(sub ?? '')?.[1])), titles);
  assert.ok(shownPages.length > 0 && shownPages.every((p) => p === late), `from a jump to page ${late} whose placement ran late, the app shows only page ${late} ${JSON.stringify(shownPages)}`);
  assert.equal(await lineAt(), late, `the reading view shows page ${late} after a jump whose placement ran late ${JSON.stringify(await readingTop())}`);
  assert.equal((await readerInfo()).page, late, `the reading view reports page ${late} after a jump whose placement ran late`);
  await page.evaluate(() => { const g = document.querySelector('article.reflow [data-grown]'); g.style.paddingBottom = ''; delete g.dataset.grown; });

  /** Waits for the page the app shows (the shell subtitle) to be `k`; a timeout names what it shows instead. */
  const reports = async (what, k) => {
    try {
      await until(`${what}, the reported page to be ${k}`, (n) => window.__reported() === n, k);
    } catch (e) {
      assert.fail(`${e.message}; the reading view reports page ${(await readerInfo()).page}, shows page ${await lineAt()} ${JSON.stringify(await readingTop())}`);
    }
    assert.equal((await readerInfo()).page, k, `${what}, reader.info reports page ${k}`);
  };

  // (V15) a short pane: at 300 px tall, a jump to page 150 places it on the reading line and reports it (the line a jump
  // is placed on and the line the page is read from are one, whatever the pane's height)
  const size = page.viewportSize();
  await page.setViewportSize({ width: size.width, height: 300 });
  try {
    await goto(DEEP);
    await until(`in a 300 px pane, page ${DEEP} to hold the reading line`, (k) => window.__lineAt() === k, DEEP);
    await reports(`after a jump to page ${DEEP} in a 300 px pane`, DEEP);
    assert.equal(await lineAt(), DEEP, `in a 300 px pane, page ${DEEP} still holds the reading line`);
  } finally {
    await page.setViewportSize(size);
  }

  // (V16) the end of the document: a jump to the last page reports it; so does wheeling to the very end from 5 pages
  // back, which leaves the last page's top on the reading line (not above it) and its text under the floating toolbar's
  // foot, in the default pane and in a 300 px one (where the last pages are furthest from the line). The top may sit up to
  // LINE_SLACK (src/Reflow.tsx) off the line: the reading line is drawn that far below READING_LINE to absorb scrollTop's
  // rounding.
  const LINE_SLACK = srcConst('Reflow.tsx', 'LINE_SLACK');
  await goto(last);
  await reports(`after a jump to page ${last}, the last`, last);
  assert.equal(await lineAt(), last, `after a jump to page ${last}, it holds the reading line ${JSON.stringify(await readingTop())}`);
  const toTheEnd = async (label) => {
    await goto(last - 5);
    await until(`${label}, page ${last - 5} to hold the reading line`, (k) => window.__lineAt() === k, last - 5);
    await reports(`${label}, after a jump to page ${last - 5}`, last - 5);
    const pane = await page.locator('main.stage').boundingBox();
    await page.mouse.move(pane.x + pane.width / 2, pane.y + pane.height / 2);
    await page.mouse.wheel(0, 5000);
    await until(`${label}, the wheel to scroll the reading view to its end`, () => {
      const s = document.querySelector('main.stage');
      return s.scrollTop >= s.scrollHeight - s.clientHeight - 1;
    });
    await reports(`${label}, scrolled to the very end from page ${last - 5}`, last);
    const end = await page.evaluate((k) => {
      const s = document.querySelector('main.stage'), r = s.getBoundingClientRect();
      const section = document.querySelector(`article.reflow .rpage[data-page="${k}"]`).getBoundingClientRect();
      const text = document.querySelector(`article.reflow .rpage[data-page="${k}"] [data-block-id]`).getBoundingClientRect();
      const bar = document.querySelector('[role="toolbar"]').getBoundingClientRect();
      return { sectionTop: section.top - r.top, textTop: text.top, textBottom: text.bottom, barFoot: bar.bottom, paneBottom: r.bottom, paneHeight: r.height, line: window.__reading.READING_LINE };
    }, last);
    assert.ok(Math.abs(end.sectionTop - end.line) <= LINE_SLACK,
      `${label}, at the very end page ${last}'s top (${end.sectionTop} px below the pane's top) is on the reading line (${end.line} px, within LINE_SLACK ${LINE_SLACK}) in a ${end.paneHeight} px pane`);
    assert.ok(end.textTop >= end.barFoot && end.textBottom <= end.paneBottom, `${label}, at the very end page ${last}'s text starts below the toolbar and is in view ${JSON.stringify(end)}`);
  };
  await toTheEnd('in the default pane');
  await page.setViewportSize({ width: size.width, height: 300 });
  try {
    await toTheEnd('in a 300 px pane');
  } finally {
    await page.setViewportSize(size);
  }

  // (V17) a block jump to the last block of a page, through the `reader.goto` agent call with a block id, reports the
  // block's page, and `r` then opens the page view on it. Smaller text (14 px, line spacing 1.45) brings a page's last
  // block within 36 px of its section's end, which put the next page's top above the line the page used to be read from
  // before that line and the placement line were made one (`READING_LINE` in Reflow.tsx). Last in this file: the text size steps by 2 from 19 and
  // cannot be put back by keys.
  await goto(DEEP);
  await until(`page ${DEEP} to hold the reading line`, (k) => window.__lineAt() === k, DEEP);
  await page.evaluate(() => document.activeElement?.blur());
  await keys('-', '-', '-', 'l', 'l');
  await until('the reading view at 14 px, line spacing 1.45', () => {
    const a = document.querySelector('article.reflow');
    return a.style.fontSize === '14px' && a.style.lineHeight === '1.45';
  });
  const blockPage = DEEP + 2;
  const id = await page.evaluate((k) => [...document.querySelectorAll(`article.reflow .rpage[data-page="${k}"] [data-block-id]`)].at(-1).dataset.blockId, blockPage);
  await page.evaluate((blockId) => window.__handlers['reader.goto.v1']({ blockId }), id);
  await until(`block ${id} to sit on the reading line`, (b) => {
    const r = document.querySelector('main.stage').getBoundingClientRect(), t = document.querySelector(`[data-block-id="${b}"]`).getBoundingClientRect().top;
    return Math.abs(t - r.top - window.__reading.READING_LINE) <= 1;
  }, id);
  // Measured once placed: the text size change lays the sections out again over the frames after it
  const gap = await page.evaluate(([b, k]) => document.querySelector(`article.reflow .rpage[data-page="${k}"]`).getBoundingClientRect().bottom
    - document.querySelector(`[data-block-id="${b}"]`).getBoundingClientRect().top, [id, blockPage]);
  assert.ok(gap < 36, `page ${blockPage}'s last block, ${id}, starts within 36 px of its section's end (${gap} px)`);
  await reports(`after a jump to block ${id} (${gap.toFixed(1)} px above its section's end)`, blockPage);
  // A fixed wait, not `until`: a report of the next page after the first right one is what this rules out
  await frames(30);
  assert.equal(await page.evaluate(() => window.__reported()), blockPage, `after a jump to block ${id}, the reading view still reports page ${blockPage}`);
  assert.equal(await lineAt(), blockPage, `after a jump to block ${id}, page ${blockPage} holds the reading line`);
  await page.keyboard.press('r');
  await page.waitForSelector('article.reflow', { state: 'detached', timeout: 10000 });
  await topOf(blockPage);
  assert.equal((await readerInfo()).page, blockPage, `r after the block jump opens the page view on page ${blockPage}`);
  assert.equal(await topPage(), blockPage, `r after the block jump puts page ${blockPage} under the top of the pane`);
});
