// Zoom: the ctrl+wheel gesture (section A), fit modes and the percent (section B).
const assert = require('node:assert/strict');
const { run } = require('./browser-kit.cjs');

run('zoom', async ({ page, openDoc, readerInfo, frames, scrollTop, topPage, rectOf, pictures, topOf, K, LETTER, until, widthOf, zoomMenu, fitted, DEEP, readingButton, settledFrom, percent }) => {
  const near = (a, b) => !!a && !!b && a.page === b.page && Math.abs(a.fx - b.fx) <= 0.005 && Math.abs(a.fy - b.fy) <= 0.005;
  // ---- A. the zoom gesture -------------------------------------------------------------------------------------
  await openDoc('docs/long.pdf', 2);
  await topOf(2);
  await until('page 2 to show its picture', () => window.__v.sharp(2));
  await frames(10); await page.waitForTimeout(300);
  const p2 = await rectOf(2);
  const at = { x: Math.round(p2.x + p2.w * 0.6), y: Math.round(p2.y + 300) }; // on page 2, clear of the toolbar

  // (1) the point under the pointer stays put before, during and after; the percent changes; page 2 stays reported
  const a1 = await page.evaluate(async ({ x, y }) => {
    const before = window.__v.point(x, y), pct = window.__v.percent();
    for (let i = 0; i < 3; i++) { window.__v.wheel(x, y, -40); await window.__v.frame(); }
    await window.__v.frame();
    return { before, pct, during: window.__v.point(x, y), previewing: window.__v.transformed().length > 0 };
  }, at);
  assert.ok(a1.previewing, 'ctrl+wheel shows a preview');
  assert.ok(near(a1.during, a1.before), `the point under the pointer holds during the preview ${JSON.stringify(a1)}`);
  await settledFrom(2, p2.w);
  const a1After = await page.evaluate(({ x, y }) => window.__v.point(x, y), at);
  assert.ok(near(a1After, a1.before), `the point under the pointer holds after the settle ${JSON.stringify({ ...a1, after: a1After })}`);
  assert.notEqual(await percent(), a1.pct, 'the bar shows the new percent');
  assert.equal((await readerInfo()).page, 2, 'the gesture keeps page 2 reported');
  // (2) the preview's transform is gone once the zoom has settled
  assert.deepEqual(await page.evaluate(() => window.__v.transformed()), [], 'no inline transform is left in the pane');

  // (3) a plain wheel scrolls and leaves the zoom alone; scrolling up after it in small steps never moves down
  const zoomed = { w: await widthOf(2), pct: await percent() };
  const top3 = await scrollTop();
  await page.mouse.move(at.x, at.y);
  await page.mouse.wheel(0, 400);
  await until('a plain wheel to scroll the pane', (t) => document.querySelector('.stage').scrollTop > t + 100, top3);
  await page.waitForTimeout(400); // past the settle time: proves no zoom follows
  assert.equal(await widthOf(2), zoomed.w, 'a plain wheel does not zoom');
  assert.equal(await percent(), zoomed.pct, 'nor change the percent');
  let up = await scrollTop();
  for (let i = 0; i < 15; i++) {
    await page.evaluate(() => { document.querySelector('.stage').scrollTop -= 40; });
    await frames(2);
    const now = await scrollTop();
    assert.ok(now < up, `scrolling up after a zoom never moves down (step ${i}: ${up} -> ${now})`);
    up = now;
  }
  await frames(10); await page.waitForTimeout(300);

  // (4) a jump inside the settle window wins: page 40 is shown and reported, at the zoom the gesture reached
  const pct4 = await percent();
  const a4 = await page.evaluate(async ({ x, y }) => {
    const t0 = performance.now();
    window.__v.wheel(x, y, 30);
    await window.__v.frame(); await window.__v.frame();
    const pct = window.__v.percent(), previewing = window.__v.transformed().length > 0;
    await window.__handlers['reader.goto.v1']({ page: 40 });
    return { pct, previewing, ms: performance.now() - t0 };
  }, at);
  assert.ok(a4.previewing, 'the gesture is previewing when the jump arrives');
  assert.notEqual(a4.pct, pct4, `the gesture changed the percent before the jump (${pct4} -> ${a4.pct})`);
  assert.ok(a4.ms < 150, `the jump arrives inside the settle window (${a4.ms.toFixed(0)} ms after the wheel)`);
  await topOf(40);
  await until('page 40 to show its picture with no preview left', () => window.__v.transformed().length === 0 && window.__v.sharp(40));
  await page.waitForTimeout(400); // past the settle time: proves the gesture does not take the pane back
  assert.equal(await topPage(), 40, 'page 40 is shown after the settle time');
  assert.equal((await readerInfo()).page, 40, 'page 40 is reported after the settle time');
  assert.equal(await percent(), a4.pct, 'the zoom the gesture reached is kept');

  // (5) a scroll during the preview: the settle keeps what is under the pointer just before it, not at the gesture's start
  const mid = await page.evaluate(() => { const r = document.querySelector('.stage').getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + 360) }; });
  const w5 = await widthOf(40);
  const a5 = await page.evaluate(async ({ x, y }) => {
    const start = window.__v.point(x, y);
    window.__v.wheel(x, y, -30);
    await window.__v.frame();
    document.querySelector('.stage').scrollTop += 300;
    await window.__v.frame(); await window.__v.frame();
    return { start, before: window.__v.point(x, y), previewing: window.__v.transformed().length > 0 };
  }, mid);
  assert.ok(a5.previewing && a5.before, `the scroll lands during the preview ${JSON.stringify(a5)}`);
  assert.ok(!near(a5.start, a5.before), `the scroll moved other content under the pointer ${JSON.stringify(a5)}`);
  await settledFrom(a5.before.page, w5); // every page of long.pdf has the same size
  const a5After = await page.evaluate(({ x, y }) => window.__v.point(x, y), mid);
  assert.ok(near(a5After, a5.before), `after the settle the pointer is over what was under it just before ${JSON.stringify({ ...a5, after: a5After })}`);

  // (6) a second gesture after the first has settled and repainted starts from the first one's zoom
  const n6 = a5.before.page;
  await frames(10); await page.waitForTimeout(300);
  const g6 = await page.evaluate((k) => ({ w: window.__v.pageEl(k).getBoundingClientRect().width, laid: window.__v.width(k), sf: parseFloat(window.__v.pageEl(k).style.getPropertyValue('--scale-factor')) }), n6);
  const z6 = g6.sf / K.CSS_PER_PT, s6 = Math.round(z6 * Math.exp(6 / 300) * 100) / 100 / z6; // the preview's scale (zoomStep: 2 decimals)
  const a6 = await page.evaluate(async ({ x, y, k }) => {
    window.__v.wheel(x, y, -6);
    await window.__v.frame(); await window.__v.frame();
    return { w: window.__v.pageEl(k).getBoundingClientRect().width, previewing: window.__v.transformed().length > 0 };
  }, { ...mid, k: n6 });
  assert.ok(a6.previewing, 'the second gesture previews');
  assert.ok(Math.abs(a6.w / g6.w - s6) < 0.002, `the second gesture scales the first one's size by ${s6.toFixed(4)}, not an older size (${g6.w} -> ${a6.w})`);
  await settledFrom(n6, g6.laid);
  assert.ok(Math.abs((await rectOf(n6)).w - g6.w * s6) <= 1, 'and settles at that size');

  // (7) a new document while a gesture is under way opens at its top and its own zoom, with no preview and no late zoom
  await zoomMenu('Fit width');
  await until('the pages to show their pictures at fit width', ([k, c, s]) => Math.abs(window.__v.width(k) - window.__v.expect('width', 1, c, s) * s.w) < 0.05 && window.__v.allSharp(), [n6, K, LETTER]);
  const a7 = await page.evaluate(async ({ x, y }) => {
    const s = document.querySelector('.stage'), t0 = performance.now();
    // Kept going until the old document's pages are gone, so the gesture is still under way when the new one lands.
    const keep = setInterval(() => { if (document.querySelector('.page[data-page="6"]')) window.__v.wheel(x, y, -2); else clearInterval(keep); }, 40);
    window.__v.wheel(x, y, -2);
    await new Promise((r) => setTimeout(r, 100));
    const previewing = window.__v.transformed().length > 0;
    const opened = window.__handlers['reader.open.v1']({ path: 'docs/viewer.pdf' });
    const seen = [];
    let first = null;
    await new Promise((done, fail) => {
      const f = () => {
        if (performance.now() - t0 > 20000) return fail(new Error('timed out waiting for viewer.pdf to replace long.pdf'));
        if (!document.querySelector('.page[data-page="6"]') && document.querySelectorAll('.page[data-page]').length === 5) {
          first ??= performance.now();
          seen.push({ transform: window.__v.transformed().length, top: s.scrollTop });
        }
        if (first !== null && performance.now() - first > 400) return done();
        requestAnimationFrame(f);
      };
      requestAnimationFrame(f);
    });
    await opened;
    clearInterval(keep);
    return { previewing, seen };
  }, mid);
  assert.ok(a7.previewing, 'the gesture is under way when the new document is opened');
  assert.ok(a7.seen.length > 0 && a7.seen.every((f) => f.transform === 0 && f.top <= 1), `every frame of the new document is at its top with no preview ${JSON.stringify(a7.seen)}`);
  await until('viewer.pdf page 1 to show its picture', () => window.__v.sharp(1));
  await page.waitForTimeout(400); // past the settle time: proves no zoom arrives late
  const a7Box = await page.evaluate((c) => ({ w: window.__v.width(1), avail: window.__v.expect('width', 1, c, { w: 1, h: 1 }), sf: parseFloat(window.__v.pageEl(1).style.getPropertyValue('--scale-factor')), top: document.querySelector('.stage').scrollTop }), K);
  assert.ok(Math.abs(a7Box.w - a7Box.avail) < 0.05, `the new document is at fit width, not the gesture's zoom ${JSON.stringify(a7Box)}`);
  assert.equal(await percent(), `${Math.round((a7Box.sf / K.CSS_PER_PT) * 100)}%`, 'the bar shows the new document\'s percent');
  assert.ok(a7Box.top <= 1, 'and it is still at its top');
  assert.deepEqual(await page.evaluate(() => window.__v.transformed()), [], 'with no preview left');


  // ---- B. fit modes and the percent ----------------------------------------------------------------------------
  await openDoc('docs/long.pdf', DEEP);
  await topOf(DEEP);
  await until(`page ${DEEP} to show its picture`, (k) => window.__v.sharp(k), DEEP);
  assert.equal((await readerInfo()).page, DEEP, `long.pdf opens at page ${DEEP}`);
  /** The box scale page n is laid out at (PageView's `--scale-factor`). */
  const scaleOf = (n) => page.evaluate((k) => parseFloat(window.__v.pageEl(k).style.getPropertyValue('--scale-factor')), n);

  // (8) each fit mode and a fixed percent: the box that mode implies, the percent of that box's scale, the menu closed, the page kept
  for (const [item, fit, zoom] of [['Fit page', 'page', 1], ['Actual size', 'actual', 1], ['150%', 'actual', 1.5], ['Fit width', 'width', 1]]) {
    await zoomMenu(item); // waits for the menu to close
    await fitted(`page ${DEEP} laid out for ${item}`, DEEP, fit, zoom);
    const sf = await scaleOf(DEEP);
    assert.ok(Math.abs(sf * LETTER.w - await widthOf(DEEP)) < 0.05, `${item}: the box's scale is its width over the page's`);
    assert.equal(await percent(), `${Math.round((sf / K.CSS_PER_PT) * 100)}%`, `${item}: the bar shows the box's scale as a percent`);
    assert.equal((await readerInfo()).page, DEEP, `${item} keeps page ${DEEP} reported`);
  }
  // (9) the reading view has no percent button at all (zoom does not apply there); the page view shows one again
  await readingButton.click({ timeout: 10000 });
  await page.waitForSelector('article.reflow', { timeout: 10000 });
  await until('the percent button to leave the bar in the reading view', () => window.__v.percent() === null);
  await readingButton.click({ timeout: 10000 });
  await until('the bar to show a percent again in the page view', () => /^\d+%$/.test(window.__v.percent() ?? ''));
});
