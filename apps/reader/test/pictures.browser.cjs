// Kept pictures (section D): what a page shows while its picture is redrawn.
const assert = require('node:assert/strict');
const { run } = require('./browser-kit.cjs');

run('pictures', async ({ page, openDoc, frames, rectOf, mounted, topOf, until, widthOf, zoomMenu, rotateMenu, fitted, DEEP, turned, afterTurn, settledFrom }) => {
  // ---- D. kept pictures ---------------------------------------------------------------------------------------
  await openDoc('docs/long.pdf', DEEP);
  await topOf(DEEP);
  await until(`page ${DEEP} to show its picture`, (k) => window.__v.sharp(k), DEEP);

  // Two probes, sampled on animation frames. Sampling cannot see frames the compositor presents between callbacks; a
  // frame it misses shows what the callbacks either side of it saw, unless something changed in between without a frame.
  await page.evaluate(() => {
    const v = window.__v;
    const shown = () => [...document.querySelectorAll('.page[data-page]')].filter((p) => p.childElementCount > 0 && v.inView(p));
    // (a) Kept pictures: the pages that were drawn and on screen when a change began, frame by frame.
    let rec = null;
    const sample = () => {
      if (!rec) return;
      rec.frames++;
      let undrawn = false;
      for (const p of shown()) {
        const n = Number(p.dataset.page), c = p.querySelector('canvas');
        if (!p.classList.contains('drawn')) { if (rec.base.has(n)) { undrawn = true; rec.missing.push({ frame: rec.frames, page: n }); } continue; }
        const b = p.getBoundingClientRect(), cb = c.getBoundingClientRect();
        const off = Math.max(Math.abs(cb.left - b.left), Math.abs(cb.top - b.top), Math.abs(cb.right - b.right), Math.abs(cb.bottom - b.bottom));
        if (off > 1) rec.unfilled.push({ frame: rec.frames, page: n, off });
        if (c.width > 0 && c.height > 0 && (c.width > c.height) !== (b.width > b.height)) rec.sideways.push({ frame: rec.frames, page: n, bitmap: [c.width, c.height], box: [b.width, b.height] });
      }
      if (undrawn) rec.undrawnFrames++;
      requestAnimationFrame(sample);
    };
    window.__kept = {
      start() { rec = { base: new Set(shown().filter((p) => p.classList.contains('drawn')).map((p) => Number(p.dataset.page))), frames: 0, undrawnFrames: 0, missing: [], unfilled: [], sideways: [] }; requestAnimationFrame(sample); },
      stop() { const r = rec; rec = null; return { ...r, base: [...r.base] }; },
    };
    // (b) Ink: a canvas is inked by a drawImage onto it and wiped by any write to its width or height. A `drawn` page must
    // never show a wiped canvas, checked in a microtask after each size write (the app sizes and refills in one turn)
    // and on every frame. The browser twin of the unit tests' ink check, which render synchronously.
    const inked = new WeakMap();
    const violations = [];
    let on = false;
    const check = (where) => {
      if (!on) return;
      for (const p of document.querySelectorAll('.page.drawn')) {
        const c = p.querySelector('canvas');
        if (c && inked.get(c) === false) violations.push({ where, page: p.dataset.page, size: [c.width, c.height] });
      }
    };
    for (const prop of ['width', 'height']) {
      const d = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, prop);
      Object.defineProperty(HTMLCanvasElement.prototype, prop, {
        ...d,
        set(x) { d.set.call(this, x); inked.set(this, false); if (this.isConnected) queueMicrotask(() => check(`after a ${prop} write`)); },
      });
    }
    const drawImage = CanvasRenderingContext2D.prototype.drawImage;
    CanvasRenderingContext2D.prototype.drawImage = function (...a) { inked.set(this.canvas, performance.now()); return drawImage.apply(this, a); };
    const tick = () => { check('on a frame'); requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
    window.__ink = {
      // Pictures drawn before the probe went in count as inked.
      start() { for (const c of document.querySelectorAll('.page.drawn canvas')) if (!inked.has(c)) inked.set(c, 0); violations.length = 0; on = true; },
      stop() { on = false; return violations.splice(0); },
      at: (c) => inked.get(c),
    };
  });
  /** Run `change` and wait for `settled` with the kept-picture probe on; return what it saw. */
  const kept = async (change, settled) => {
    await page.evaluate(() => window.__kept.start());
    await change();
    await settled();
    return page.evaluate(() => window.__kept.stop());
  };
  /** Every drawn page on screen whose canvas is not at its CSS size × the device pixel ratio, to the pixel. */
  const pixelMisses = () => page.evaluate(() => {
    const d = window.devicePixelRatio;
    return [...document.querySelectorAll('.page.drawn')].filter((p) => window.__v.inView(p)).map((p) => {
      const c = p.querySelector('canvas');
      return { page: p.dataset.page, css: [c.style.width, c.style.height], bitmap: [c.width, c.height], d };
    // float error only: the bitmap is a whole number of pixels and its CSS size is that over the ratio
    }).filter((x) => Math.abs(parseFloat(x.css[0]) * x.d - x.bitmap[0]) > 1e-6 || Math.abs(parseFloat(x.css[1]) * x.d - x.bitmap[1]) > 1e-6);
  });
  await page.evaluate(() => window.__ink.start());

  // (12) menu zoom, ctrl+wheel zoom, a fit-mode change and a pane resize: no drawn page on screen loses `drawn`, and a
  // kept picture fills its box; (14) after each, every picture is at the device pixel ratio
  const changes12 = [
    ['the menu zoom', () => zoomMenu('125%'), () => fitted(`page ${DEEP} at 125%`, DEEP, 'actual', 1.25)],
    ['ctrl+wheel', async () => {
      const r = await rectOf(DEEP), w = await widthOf(DEEP), x = Math.round(r.x + r.w / 2), y = Math.round(Math.max(r.y, 0) + 200);
      changes12.w = w;
      await page.evaluate(async ([px, py]) => { for (let i = 0; i < 3; i++) { window.__v.wheel(px, py, 40); await window.__v.frame(); } }, [x, y]);
    }, () => settledFrom(DEEP, changes12.w)],
    ['the fit-mode change', () => zoomMenu('Fit page'), () => fitted(`page ${DEEP} at fit page`, DEEP, 'page', 1)],
    ['a pane resize', () => page.setViewportSize({ width: 860, height: 660 }), () => fitted(`page ${DEEP} at fit page in a smaller pane`, DEEP, 'page', 1)],
    ['the pane resized back', () => page.setViewportSize({ width: 1000, height: 760 }), () => fitted(`page ${DEEP} at fit page in the first pane`, DEEP, 'page', 1)],
  ];
  for (const [what, change, settled] of changes12) {
    const r = await kept(change, settled);
    assert.ok(r.base.length > 0 && r.frames > 0, `${what}: the probe saw drawn pages and frames ${JSON.stringify(r)}`);
    assert.deepEqual(r.missing, [], `${what}: no drawn page on screen loses \`drawn\` (${r.frames} frames)`);
    assert.deepEqual(r.unfilled, [], `${what}: a shown picture fills its page box`);
    assert.deepEqual(await pixelMisses(), [], `${what}: every picture is at the device pixel ratio`);
  }
  // (13) rotation: never a sideways picture, and every page drawn on screen before the turn is drawn again after it.
  // A picture is kept only for its own rotation (9c rule 3), so a turned page is blank until its redraw; how many frames
  // that takes is this machine's draw time, not a property of the app, so it is not bounded here.
  for (const item of ['Rotate right', 'Rotate left']) {
    const before = await turned(DEEP);
    const r = await kept(() => rotateMenu(item), () => afterTurn(`page ${DEEP} redrawn after ${item}`, DEEP, before, true));
    assert.deepEqual(r.sideways, [], `${item}: no frame shows a picture turned against its box`);
    try {
      await page.waitForFunction((ns) => ns.every((n) => document.querySelector(`.page[data-page="${n}"].drawn`)), r.base, { timeout: 10000 });
    } catch {
      const left = await page.evaluate((ns) => ns.filter((n) => !document.querySelector(`.page[data-page="${n}"].drawn`)), r.base);
      throw new Error(`${item}: pages drawn on screen before the turn are not drawn again: ${left.join(', ')}`);
    }
    assert.deepEqual(await pixelMisses(), [], `${item}: every picture is at the device pixel ratio`);
  }
  // (15) a second zoom step lands before the first one's redraw is done: the first picture stays up, and the final one is
  // at the final zoom (the app rounds zoom to 0.01: 1 × 1.15 × 1.15 → 1.32)
  await zoomMenu('Fit width');
  await fitted(`page ${DEEP} at fit width`, DEEP, 'width', 1);
  let early15;
  const r15 = await kept(async () => {
    early15 = await page.evaluate(async (k) => {
      const key = () => window.dispatchEvent(new KeyboardEvent('keydown', { key: '+', bubbles: true, cancelable: true }));
      key();
      await window.__v.frame();
      const redrawn = window.__v.sharp(k);
      key();
      return redrawn;
    }, DEEP);
  }, () => fitted(`page ${DEEP} at fit width × 1.32`, DEEP, 'width', 1.32));
  assert.equal(early15, false, 'the second step lands before the first redraw is done');
  assert.deepEqual(r15.missing, [], `two quick steps: no drawn page on screen loses \`drawn\` (${r15.frames} frames)`);
  assert.deepEqual(r15.unfilled, [], 'two quick steps: a shown picture fills its page box');
  assert.deepEqual(await pixelMisses(), [], 'two quick steps: every picture is at the device pixel ratio');
  // (14) at device pixel ratio 2 too; Playwright cannot change a page's ratio, so set it over CDP for this check
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1000, height: 760, deviceScaleFactor: 2, mobile: false });
  assert.equal(await page.evaluate(() => window.devicePixelRatio), 2, 'the page runs at device pixel ratio 2');
  await zoomMenu('Fit width');
  await fitted(`page ${DEEP} at fit width at ratio 2`, DEEP, 'width', 1);
  assert.deepEqual(await pixelMisses(), [], 'at ratio 2, every picture is at the device pixel ratio');
  await cdp.send('Emulation.clearDeviceMetricsOverride');
  await cdp.detach();
  await page.setViewportSize({ width: 1000, height: 760 });
  assert.equal(await page.evaluate(() => window.devicePixelRatio), 1, 'back at device pixel ratio 1');

  // (17) a second PDF over the first: its pages are mounted from its first frame, and none is drawn before a drawImage
  // made after the open has inked its canvas
  const a17 = await page.evaluate(async () => {
    const t0 = performance.now(), frames = [];
    const opened = window.__handlers['reader.open.v1']({ path: 'docs/viewer.pdf' });
    await new Promise((done, fail) => {
      const f = () => {
        if (performance.now() - t0 > 20000) return fail(new Error('timed out waiting for viewer.pdf page 1 to be drawn'));
        const all = [...document.querySelectorAll('.page[data-page]')];
        if (all.length === 5) {
          frames.push({
            mounted: all.filter((p) => p.childElementCount > 0).length,
            early: all.filter((p) => p.classList.contains('drawn') && !(window.__ink.at(p.querySelector('canvas')) > t0)).map((p) => p.dataset.page),
          });
          if (document.querySelector('.page[data-page="1"].drawn')) return done();
        }
        requestAnimationFrame(f);
      };
      requestAnimationFrame(f);
    });
    await opened;
    return frames;
  });
  assert.ok(a17.length > 0 && a17.every((f) => f.mounted > 0), `the new document's pages are mounted from its first frame ${JSON.stringify(a17)}`);
  assert.deepEqual(a17.flatMap((f) => f.early), [], 'no page of the new document is drawn before its canvas is inked after the open');
  // (16) through 12, 13, 15 and 17: no drawn page ever showed a wiped canvas
  assert.deepEqual(await page.evaluate(() => window.__ink.stop()), [], 'no drawn page shows a wiped canvas');

  // (18) viewer-fixture.pdf top to bottom: every page that ends inside the pane gets drawn, or shows its error (page 4)
  await page.evaluate(() => { document.querySelector('.stage').scrollTop = 0; });
  let seen4 = false;
  for (let step = 0; ; step++) {
    await until(`every page ending inside the pane to be drawn or show its error (step ${step})`, () => {
      const v = window.__v.view();
      return [...document.querySelectorAll('.page[data-page]')].filter((p) => { const b = p.getBoundingClientRect(); return b.bottom > v.top && b.bottom <= v.bottom; })
        .every((p) => p.classList.contains('drawn') || p.querySelector('.page-error'));
    });
    if (await page.evaluate(() => !!document.querySelector('.page[data-page="4"] .page-error'))) seen4 = true;
    const end = await page.evaluate(() => { const s = document.querySelector('.stage'), at = s.scrollTop; s.scrollTop += 300; return s.scrollTop === at; });
    if (end) break;
    await frames(2);
  }
  assert.ok(seen4, 'page 4 shows its error on the way down');
});
