// The bar in a 700 px pane (section E) and mounted pages across a relayout (section F).
const assert = require('node:assert/strict');
const { run } = require('./browser-kit.cjs');

run('relayout', async ({ page, liveWindow, openDoc, goto, frames, topPage, mounted, topOf, until, widthOf, zoomMenu, rotateMenu, fitted, turned, afterTurn, centreOf, settledFrom }) => {
  // ---- E. the bar in a 700 px pane --------------------------------------------------------------------------
  await openDoc('docs/viewer.pdf');
  await page.waitForSelector('.page[data-page="1"].drawn', { timeout: 20000 });

  // (22) with the page view shown, the bar's controls neither overflow nor wrap: one row
  await page.setViewportSize({ width: 700, height: 760 });
  await until('the page view in a 700 px pane', () => document.querySelector('.reader')?.dataset.view === 'page');
  await frames(10);
  const bar22 = await page.evaluate(() => {
    const bar = document.querySelector('[role=toolbar]');
    const tops = [...bar.querySelectorAll('button')].filter((b) => b.offsetParent).map((b) => { const r = b.getBoundingClientRect(); return r.top + r.height / 2; });
    return { scrollWidth: bar.scrollWidth, clientWidth: bar.clientWidth, spread: Math.max(...tops) - Math.min(...tops), buttons: tops.length };
  });
  assert.ok(bar22.buttons > 0 && bar22.scrollWidth <= bar22.clientWidth, `the bar does not overflow at 700 px ${JSON.stringify(bar22)}`);
  assert.ok(bar22.spread <= 2, `the bar's controls sit in one row at 700 px ${JSON.stringify(bar22)}`);
  await page.setViewportSize({ width: 1000, height: 760 });
  await frames(10);

  // ---- F. mounted pages across a relayout ---------------------------------------------------------------------
  const FAR = 250; // far down long.pdf: a stale scroll position here mounts pages nowhere near the ones on screen
  /** The mounted pages against the page boxes within one pane of the visible area (PageScroller's rule), from the DOM.
   *  A box within 2 px of that boundary may go either way (sub-pixel layout); every other box must match. */
  const mountCheck = () => page.evaluate(() => {
    const v = window.__v.view(), h = v.bottom - v.top, w = v.right - v.left, slack = 2;
    const must = [], may = [], mounted = [];
    for (const p of document.querySelectorAll('.page[data-page]')) {
      const b = p.getBoundingClientRect(), n = Number(p.dataset.page);
      const within = (e) => b.top < v.bottom + h + e && b.bottom > v.top - h - e && b.left < v.right + w + e && b.right > v.left - w - e;
      if (within(-slack)) must.push(n); else if (within(slack)) may.push(n);
      if (p.childElementCount > 0) mounted.push(n);
    }
    return { missing: must.filter((n) => !mounted.includes(n)), extra: mounted.filter((n) => !must.includes(n) && !may.includes(n)), must, mounted };
  });
  /** After a relayout: the page under the top of the pane gets drawn, and the mounted pages are the ones around the
   *  real scroll position. */
  const mountedAround = async (what) => {
    await frames(10);
    const top = await topPage();
    await until(`${what}: page ${top}, under the top of the pane, to be drawn`, (k) => !!document.querySelector(`.page[data-page="${k}"].drawn`), top);
    const m = await mountCheck();
    assert.deepEqual([m.missing, m.extra], [[], []], `${what}: the mounted pages are the ones around the scroll position ${JSON.stringify(m)}`);
  };
  await openDoc('docs/long.pdf', FAR);
  await topOf(FAR);
  await until(`page ${FAR} to show its picture`, (k) => window.__v.sharp(k), FAR);
  await zoomMenu('100%');
  await fitted(`page ${FAR} at 100%`, FAR, 'actual', 1);
  // (F1) small zoom steps at page 250: 100% to 115% (the Larger button), then to 125% (the menu)
  await page.getByRole('button', { name: 'Larger zoom', exact: true }).click();
  await fitted(`page ${FAR} at 115%`, FAR, 'actual', 1.15);
  await mountedAround('100% to 115%');
  await zoomMenu('125%');
  await fitted(`page ${FAR} at 125%`, FAR, 'actual', 1.25);
  await mountedAround('115% to 125%');

  // (F2) the page element under the top of the pane survives each kind of relayout: a marker on it (a JS property, so
  // a re-created element cannot carry it) is still there afterwards
  const markTop = (tag) => page.evaluate((t) => {
    const s = document.querySelector('.stage');
    const y = s.getBoundingClientRect().top + s.clientTop + (parseFloat(getComputedStyle(s).scrollPaddingTop) || 0) + 2;
    const el = [...document.querySelectorAll('.page[data-page]')].find((p) => p.getBoundingClientRect().bottom > y);
    el.__mark = t;
    return Number(el.dataset.page);
  }, tag);
  const carries = (n, tag) => page.evaluate(([k, t]) => document.querySelector(`.page[data-page="${k}"]`)?.__mark === t, [n, tag]);
  const relayouts = [
    ['a menu zoom', (n) => zoomMenu('150%'), (n) => fitted(`page ${n} at 150%`, n, 'actual', 1.5)],
    ['a ctrl+wheel zoom', async (n) => {
      const w = await widthOf(n);
      await page.evaluate(async () => {
        const v = window.__v.view(), x = Math.round((v.left + v.right) / 2), y = Math.round(v.top + 120);
        for (let i = 0; i < 3; i++) { window.__v.wheel(x, y, 40); await window.__v.frame(); }
      });
      return w;
    }, (n, w) => settledFrom(n, w)],
    ['a fit-mode change', () => zoomMenu('Fit page'), (n) => fitted(`page ${n} at fit page`, n, 'page', 1)],
    ['a rotation right', async (n) => { const b = await turned(n); await rotateMenu('Rotate right'); return b; }, (n, b) => afterTurn(`page ${n} redrawn turned`, n, b, true)],
    ['a rotation left', async (n) => { const b = await turned(n); await rotateMenu('Rotate left'); return b; }, (n, b) => afterTurn(`page ${n} redrawn unturned`, n, b, true)],
    ['a pane resize', () => page.setViewportSize({ width: 900, height: 680 }), (n) => fitted(`page ${n} at fit page in a smaller pane`, n, 'page', 1)],
  ];
  for (const [what, change, settled] of relayouts) {
    const n = await markTop(what);
    const r = await change(n);
    await settled(n, r);
    await frames(10);
    assert.ok(await carries(n, what), `${what}: page ${n}'s element, under the top of the pane before it, survives it`);
  }
  await page.setViewportSize({ width: 1000, height: 760 });
  await zoomMenu('Fit width');
  await frames(10);

  // (F3) a second document while the first is scrolled to the top: no page element of the first survives, and page 1 of
  // the new one is drawn
  await goto(1);
  await topOf(1);
  await until('page 1 of long.pdf to be drawn', () => !!document.querySelector('.page[data-page="1"].drawn'));
  const marked3 = await page.evaluate(() => {
    const ps = [...document.querySelectorAll('.page[data-page]')].filter((p) => p.childElementCount > 0);
    for (const p of ps) p.__old = true;
    return ps.length;
  });
  assert.ok(marked3 > 0, 'pages of long.pdf are mounted before the switch');
  await openDoc('docs/viewer.pdf');
  await until('viewer.pdf page 1 to be drawn', () => document.querySelectorAll('.page[data-page]').length === 5 && !!document.querySelector('.page[data-page="1"].drawn'));
  assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('.page[data-page]')].filter((p) => p.__old).map((p) => p.dataset.page)), [],
    'no page element of long.pdf survives into viewer.pdf');

  // (F4) opening a document, at the top and at a restored page deep in it: from the first frame in which the pages
  // container holds the new document's pages until the target page is drawn, every frame has a mounted page. Sampled on
  // animation frames, which cannot see every presented frame; a gap between two callbacks would go unseen.
  const opening = async (what, path, pg, count) => {
    await page.evaluate(() => {
      for (const p of document.querySelectorAll('.page[data-page]')) p.__old = true;
      const rec = window.__opening = { frames: 0, empty: [], on: true };
      const sample = () => {
        if (!rec.on) return;
        const ps = [...(document.querySelector('.pages')?.children ?? [])];
        if (rec.frames > 0 || ps.some((p) => !p.__old)) {
          rec.frames++;
          if (!ps.some((p) => !p.__old && p.matches('.page[data-page]') && p.childElementCount > 0)) rec.empty.push(rec.frames);
        }
        requestAnimationFrame(sample);
      };
      requestAnimationFrame(sample);
    });
    await openDoc(path, pg);
    await until(`${what}: page ${pg ?? 1} to be drawn`, ([k, c]) => document.querySelectorAll('.page[data-page]').length === c && !!document.querySelector(`.page[data-page="${k}"].drawn`), [pg ?? 1, count]);
    await frames(10);
    const rec = await page.evaluate(() => { window.__opening.on = false; return window.__opening; });
    assert.ok(rec.frames > 0, `${what}: the new document's pages were sampled`);
    assert.deepEqual(rec.empty, [], `${what}: no frame of ${rec.frames} shows the document with no page mounted`);
  };
  await opening('long.pdf at the top', 'docs/long.pdf', undefined, 300);
  await opening('viewer.pdf at the top', 'docs/viewer.pdf', undefined, 5);
  await opening(`long.pdf at page ${FAR}`, 'docs/long.pdf', FAR, 300);

  // (F5) a relayout that changes the near pages: at page 250, zoom far out so more pages fit; afterwards every page box
  // in the visible area is mounted, and every mounted page inside the live window is drawn
  await topOf(FAR);
  await zoomMenu('50%');
  await fitted(`page ${FAR} at 50%`, FAR, 'actual', 0.5);
  await mountedAround('zooming out to 50%');
  const m5 = await mountCheck();
  const [lo5, hi5] = liveWindow(await centreOf(), 300);
  const live5 = m5.mounted.filter((n) => n >= lo5 && n <= hi5);
  assert.ok(live5.length > 2, `more pages fit at 50% ${JSON.stringify(m5)}`);
  try {
    await page.waitForFunction((ns) => ns.every((n) => document.querySelector(`.page[data-page="${n}"].drawn`)), live5, { timeout: 10000 });
  } catch {
    const left = await page.evaluate((ns) => ns.filter((n) => !document.querySelector(`.page[data-page="${n}"].drawn`)), live5);
    throw new Error(`at 50%: mounted pages inside the live window are not drawn: ${left.join(', ')}`);
  }
  assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('.page[data-page]')].filter((p) => window.__v.inView(p) && p.childElementCount === 0).map((p) => p.dataset.page)), [],
    'at 50%: every page box in the visible area is mounted');
  await zoomMenu('Fit width');
  await frames(10);
});
