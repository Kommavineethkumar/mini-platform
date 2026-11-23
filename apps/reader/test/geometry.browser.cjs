// Page geometry in an ordinary window: mixed sizes, a rotated page, a broken page, the reported page and the end of
// the document.
const assert = require('node:assert/strict');
const { run } = require('./browser-kit.cjs');

run('geometry', async ({ page, openDoc, goto, readerInfo, frames, topPage, rectOf, inkOf, topOf, until }) => {
  // mixed sizes: equal width, different heights; a rotated page is laid out landscape
  await openDoc('docs/viewer.pdf');
  await page.waitForSelector('.page[data-page="1"].drawn', { timeout: 20000 });
  assert.equal(await page.locator('.page[data-page]').count(), 5, 'the viewer fixture has five page boxes');
  await page.waitForFunction(() => { const a = document.querySelector('.page[data-page="1"]').getBoundingClientRect(), b = document.querySelector('.page[data-page="2"]').getBoundingClientRect(); return b.height < a.height - 20; }, null, { timeout: 20000 });
  const [r1, r2, r3] = [await rectOf(1), await rectOf(2), await rectOf(3)];
  assert.ok(Math.abs(r1.w - r2.w) < 1.5, `p1 and p2 have equal CSS width (${r1.w} vs ${r2.w})`);
  assert.ok(r1.h > r2.h + 20, `p1 (portrait) is taller than p2 (landscape): ${r1.h} vs ${r2.h}`);
  assert.ok(Math.abs(r3.w - r2.w) < 1.5 && Math.abs(r3.h - r2.h) < 1.5, `the /Rotate 90 page is laid out like the landscape one (${r3.w}x${r3.h} vs ${r2.w}x${r2.h})`);

  // the rotated page: its text layer lines up with its canvas
  await goto(3);
  await page.waitForSelector('.page[data-page="3"].drawn', { timeout: 20000 });
  await page.waitForFunction(() => [...document.querySelectorAll('.page[data-page="3"] .textLayer span')].some((s) => /needle three/.test(s.textContent)), null, { timeout: 20000 });
  const rot = await page.evaluate(() => {
    const box = document.querySelector('.page[data-page="3"]').getBoundingClientRect();
    const c = document.querySelector('.page[data-page="3"] canvas'), cr = c.getBoundingClientRect();
    const span = [...document.querySelectorAll('.page[data-page="3"] .textLayer span')].find((s) => /needle three/.test(s.textContent)).getBoundingClientRect();
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    let x0 = Infinity, y0 = Infinity, x1 = -1, y1 = -1;
    for (let y = 0; y < c.height; y++) for (let x = 0; x < c.width; x++) if (d[(y * c.width + x) * 4] < 128) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    const k = cr.width / c.width;
    return { box: { l: box.left, t: box.top, r: box.right, b: box.bottom }, span: { l: span.left, t: span.top, r: span.right, b: span.bottom, w: span.width, h: span.height },
      ink: x1 < 0 ? null : { l: cr.left + x0 * k, t: cr.top + y0 * k, r: cr.left + (x1 + 1) * k, b: cr.top + (y1 + 1) * k } };
  });
  assert.ok(rot.span.l >= rot.box.l - 1 && rot.span.r <= rot.box.r + 1 && rot.span.t >= rot.box.t - 1 && rot.span.b <= rot.box.b + 1, `"needle three" lies inside the page box ${JSON.stringify(rot)}`);
  assert.ok(rot.span.h > rot.span.w * 3, `its long side runs down the page, along the rotated direction (${rot.span.w}x${rot.span.h})`);
  assert.ok(rot.ink, 'the rotated page is drawn');
  const cx = (b) => (b.l + b.r) / 2, cy = (b) => (b.t + b.b) / 2;
  assert.ok(Math.abs(cx(rot.span) - cx(rot.ink)) < 12 && Math.abs(cy(rot.span) - cy(rot.ink)) < 24, `the text layer sits on the drawn text ${JSON.stringify(rot)}`);

  // a broken page shows the error with a Retry; the page after it still draws
  const warned = []; page.on('console', (m) => { if (m.type() === 'warning' && /page 4 failed/.test(m.text())) warned.push(m.text()); });
  await goto(4);
  await page.waitForSelector('.page[data-page="4"] .page-error', { timeout: 20000 });
  assert.match(await page.locator('.page[data-page="4"] .page-error').innerText(), /This page could not be shown/);
  assert.equal(await page.locator('.page[data-page="4"].drawn').count(), 0, 'the broken page is not drawn');
  await goto(5);
  await page.waitForSelector('.page[data-page="5"].drawn', { timeout: 20000 });
  assert.ok((await inkOf(5)) > 50, 'the page after the broken one has a painted canvas');
  assert.equal(await page.locator('.page[data-page="4"] .page-error').count(), 1, 'the broken page keeps its error');

  // Retry clears the error before the new attempt, which fails again for the same reason
  await goto(4);
  await page.waitForSelector('.page[data-page="4"] .page-error');
  const before = warned.length;
  await page.evaluate(() => {
    window.__errorStates = [];
    const root = document.querySelector('.pages');
    new MutationObserver(() => window.__errorStates.push(!!document.querySelector('.page[data-page="4"] .page-error'))).observe(root, { childList: true, subtree: true });
  });
  await page.locator('.page[data-page="4"] .page-error').getByRole('button', { name: 'Retry' }).click();
  await page.waitForFunction(() => window.__errorStates.includes(false) && window.__errorStates.at(-1) === true, null, { timeout: 20000 });
  assert.ok(warned.length > before, 'Retry made a new attempt');
  assert.ok((await page.evaluate(() => window.__errorStates)).includes(false), 'the error was cleared while retrying');

  // after a resize the current page is unchanged
  await goto(3);
  await topOf(3);
  await page.setViewportSize({ width: 700, height: 600 });
  await frames(10); await page.waitForTimeout(300);
  assert.equal((await readerInfo()).page, 3, 'the current page survives a resize');
  assert.equal(await topPage(), 3, 'and so is the page under the top of the pane');
  await page.setViewportSize({ width: 1000, height: 760 });
  await frames(10); await page.waitForTimeout(300);
  assert.equal(await topPage(), 3, 'also after growing back');

  // in an ordinary window the reported page follows the reader's rule, one check per part of it: long.pdf at 700 x 2000
  // fits two whole pages in the pane, never three
  await page.setViewportSize({ width: 700, height: 2000 });
  await openDoc('docs/long.pdf', 1);
  await topOf(1);
  await frames(10); await page.waitForTimeout(300);
  assert.equal((await readerInfo()).page, 1, 'the long document opens on page 1');
  // The pages wholly inside the pane's visible area (within a pixel), from the DOM.
  const wholePages = () => page.evaluate(() => {
    const s = document.querySelector('.stage'), cs = getComputedStyle(s), r = s.getBoundingClientRect();
    const top = r.top + s.clientTop + (parseFloat(cs.scrollPaddingTop) || 0);
    const bottom = r.top + s.clientTop + s.clientHeight - (parseFloat(cs.scrollPaddingBottom) || 0);
    return [...document.querySelectorAll('.page[data-page]')].filter((p) => { const b = p.getBoundingClientRect(); return b.height > 0 && b.top >= top - 1 && b.bottom <= bottom + 1; }).map((p) => Number(p.dataset.page));
  });
  // A user scroll, in steps of at most 40 px, that leaves page `n`'s top `dy` px below the top of the visible area.
  const placeTop = async (n, dy) => {
    for (let i = 0; i < 100; i++) {
      const left = await page.evaluate(([k, d]) => {
        const s = document.querySelector('.stage');
        const y = s.getBoundingClientRect().top + s.clientTop + (parseFloat(getComputedStyle(s).scrollPaddingTop) || 0) + d;
        const off = Math.round(document.querySelector(`.page[data-page="${k}"]`).getBoundingClientRect().top - y);
        s.scrollTop += Math.max(-40, Math.min(40, off));
        return off;
      }, [n, dy]);
      await frames(2);
      if (Math.abs(left) <= 40) break;
    }
    await frames(10); await page.waitForTimeout(300);
  };
  // (a) a jump moves the reported page: from page 1 to page 3, with page 4 also whole
  await goto(3);
  await topOf(3);
  await frames(10); await page.waitForTimeout(300);
  assert.equal((await readerInfo()).page, 3, 'a jump from page 1 to page 3 reports page 3 with more than one page in view');
  for (let i = 0; i < 4; i++) {
    await page.evaluate(() => { document.querySelector('.stage').scrollTop += 3; });
    await frames(3);
  }
  await page.waitForTimeout(300);
  assert.equal((await readerInfo()).page, 3, 'scrolling down a few pixels after the jump still reports page 3');
  // (b) pins "most visible": page 3 is cut, so it cannot be kept, and page 4 is the only whole page
  await placeTop(3, -100);
  assert.deepEqual(await wholePages(), [4], 'with page 3 cut only page 4 is whole');
  assert.equal((await readerInfo()).page, 4, 'once page 3 is cut the reader reports the most visible page, 4');
  // (c) pins "keep the current page while it is fully visible": pages 3 and 4 are both whole, so both show all of their
  // area; without the keep rule the lower one, 3, would win that tie. The reader keeps 4, the current page
  await placeTop(3, 4);
  assert.deepEqual(await wholePages(), [3, 4], 'pages 3 and 4 are both whole');
  assert.equal((await readerInfo()).page, 4, 'the current page 4 is kept while it is fully visible, though page 3 is whole too');
  // (d) a real tie: in a pane shorter than a page, the gap between pages 3 and 4 is put at the pane's centre, so each
  // shows the same height (within the rule's 1 px) and neither is whole; the lower page, 3, is reported, coming from
  // either side (from page 4 and from page 2), so it is the tie rule and not the current page that picks it
  await page.setViewportSize({ width: 700, height: 600 });
  await frames(10); await page.waitForTimeout(300);
  /** Scroll so the gap between pages `n` and `n + 1` is at the centre of the visible area; return what each shows. */
  const splitAt = (n) => page.evaluate((k) => {
    const s = document.querySelector('.stage'), cs = getComputedStyle(s), r = s.getBoundingClientRect();
    const top = r.top + s.clientTop + (parseFloat(cs.scrollPaddingTop) || 0);
    const bottom = r.top + s.clientTop + s.clientHeight - (parseFloat(cs.scrollPaddingBottom) || 0);
    const box = (m) => document.querySelector(`.page[data-page="${m}"]`).getBoundingClientRect();
    s.scrollTop += Math.round((box(k).bottom + box(k + 1).top) / 2 - (top + bottom) / 2);
    const a = box(k), b = box(k + 1);
    return { upper: Math.min(a.bottom, bottom) - Math.max(a.top, top), lower: Math.min(b.bottom, bottom) - Math.max(b.top, top), h: [a.height, b.height], w: [a.width, b.width] };
  }, n);
  for (const [from, what] of [[4, 'from page 4'], [2, 'from page 2']]) {
    await goto(from);
    await topOf(from);
    await until(`page ${from} to be reported before the tie (${what})`, async (k) => (await window.__handlers['reader.info.v1']({})).page === k, from);
    await frames(10); await page.waitForTimeout(300); // a hold, not a wait: the report must stay put
    assert.equal((await readerInfo()).page, from, `the tie starts ${what} and stays there`);
    const t = await splitAt(3);
    await until(`page 3 to be reported for the tie (${what})`, async () => (await window.__handlers['reader.info.v1']({})).page === 3);
    await frames(10); await page.waitForTimeout(300); // a hold, not a wait: the report must stay put
    // A tie means equal fractions of each page's own area (layout.ts reportedPage), so the two boxes must be the same size
    assert.ok(Math.abs(t.h[0] - t.h[1]) <= 0.5 && Math.abs(t.w[0] - t.w[1]) <= 0.5, `pages 3 and 4 are the same size, so equal parts are equal fractions ${JSON.stringify(t)}`);
    assert.ok(Math.abs(t.upper - t.lower) <= 1 && t.upper > 0 && t.upper < t.h[0] - 1 && t.lower < t.h[1] - 1, `pages 3 and 4 each show the same part, neither whole ${JSON.stringify(t)}`);
    assert.deepEqual(await wholePages(), [], 'no page is whole');
    assert.equal((await readerInfo()).page, 3, `a tie between pages 3 and 4 reports the lower, 3 (${what})`);
  }
  await page.setViewportSize({ width: 700, height: 2000 });
  await frames(10); await page.waitForTimeout(300);

  // the last pages: a target that cannot reach the top of the pane is still the page reported, also after the pages
  // around it have reported their sizes. This check passes with or without the end-of-document jump fix it sits beside:
  // a real browser cannot force the timing that broke it, so the fix itself is covered by code tracing, not by this check
  for (const last of [300, 299]) {
    await goto(last);
    await page.waitForSelector(`.page[data-page="${last}"].drawn`, { timeout: 20000 });
    await page.waitForFunction(() => { const s = document.querySelector('.stage'); return s.scrollTop >= s.scrollHeight - s.clientHeight - 1; }, null, { timeout: 20000 });
    await frames(10);
    assert.deepEqual(await wholePages(), [299, 300], `at the end of the document pages 299 and 300 are both whole (going to ${last})`);
    assert.equal(await topPage(), 298, `page ${last} cannot reach the top of the pane`);
    assert.equal((await readerInfo()).page, last, `a jump to page ${last} at the end of the document reports page ${last}`);
    await page.waitForSelector('.page[data-page="299"].drawn', { timeout: 20000 });
    await page.waitForSelector('.page[data-page="300"].drawn', { timeout: 20000 });
    await frames(20); await page.waitForTimeout(500);
    assert.equal((await readerInfo()).page, last, `page ${last} is still reported once the pages around it are drawn`);
  }
  await page.setViewportSize({ width: 1000, height: 760 });
  await frames(10); await page.waitForTimeout(300);

  // pages reporting their real sizes keep the reading position (page 2 is landscape, 3 is the one being read)
  await openDoc('docs/viewer.pdf', 3);
  await topOf(3);
  const seen = await page.evaluate(() => new Promise((done) => {
    const seen = new Set(); const until = performance.now() + 1500;
    const s = document.querySelector('.stage');
    const f = () => {
      const y = s.getBoundingClientRect().top + (parseFloat(getComputedStyle(s).scrollPaddingTop) || 0) + 2;
      const hit = [...document.querySelectorAll('.page[data-page]')].find((p) => p.getBoundingClientRect().bottom > y);
      seen.add(hit ? Number(hit.dataset.page) : null);
      if (performance.now() < until) requestAnimationFrame(f); else done([...seen]);
    };
    f();
  }));
  assert.deepEqual(seen, [3], 'the page under the top of the pane stays the same as the neighbours report their sizes');
});
