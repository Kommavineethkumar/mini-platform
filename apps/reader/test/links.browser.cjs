// Page links (Task 12): only the checks that need real links on a real page. viewer.pdf's page 1 has three link
// annotations, in this order: https://example.com/a at [72 640 260 660], a destination to page 3 at [72 600 260 620],
// and javascript:alert(1) at [72 560 260 580]. Its one line of text, "Alpha needle one", sits at y 700, above them all.
const assert = require('node:assert/strict');
const { run } = require('./browser-kit.cjs');

/** A PDF rect on page 1 (612 x 792, no /Rotate) as fractions of the page box at rotation 0. */
const frac = ([x1, y1, x2, y2]) => ({ x: x1 / 612, y: (792 - y2) / 792, w: (x2 - x1) / 612, h: (y2 - y1) / 792 });
const HTTPS = frac([72, 640, 260, 660]), TO_PAGE_3 = frac([72, 600, 260, 620]), SCRIPT = frac([72, 560, 260, 580]);

run('links', async ({ page, openDoc, until, viewMenu, rotateMenu, reports, K }) => {
  /** Page 1's links as fractions of the page box, in DOM order, plus the box itself (CSS px, viewport). */
  const links = () => page.evaluate(() => {
    const p = window.__v.pageEl(1), b = p.getBoundingClientRect();
    return {
      page: { left: b.left, top: b.top, right: b.right, bottom: b.bottom, w: b.width, h: b.height },
      boxes: [...p.querySelectorAll('.linkLayer a')].map((a) => {
        const r = a.getBoundingClientRect();
        return { x: (r.left - b.left) / b.width, y: (r.top - b.top) / b.height, w: r.width / b.width, h: r.height / b.height,
          left: r.left, top: r.top, right: r.right, bottom: r.bottom };
      }),
    };
  });
  const centre = (b) => ({ x: (b.left + b.right) / 2, y: (b.top + b.bottom) / 2 });
  /** Wait until two frames have run since now. A follow starts in the click's own handler and the shell's mock answers
   *  at once, so by then any send, second send or toast the gesture was going to cause has been recorded. */
  const handled = async (what) => {
    await page.evaluate(() => { window.__handled = false; requestAnimationFrame(() => requestAnimationFrame(() => { window.__handled = true; })); });
    await until(`two frames after ${what}, by which anything it was to send or toast is recorded`, () => window.__handled === true);
  };
  const near = (a, b, what) => {
    for (const k of ['x', 'y', 'w', 'h']) assert.ok(Math.abs(a[k] - b[k]) < 0.01, `${what}: ${k} is ${a[k].toFixed(4)}, expected ${b[k].toFixed(4)}`);
  };
  const sent = () => page.evaluate(() => window.__sent.slice());
  const clearSent = () => page.evaluate(() => { window.__sent.length = 0; });
  const tool = () => page.evaluate(() => document.querySelector('.pages')?.dataset.tool);
  const stageTop = () => page.evaluate(() => document.querySelector('.stage').scrollTop);
  const home = async () => {
    await page.evaluate(() => { document.querySelector('.stage').scrollTop = 0; });
    await until('page 1 to be back at the top', () => document.querySelector('.stage').scrollTop === 0 && window.__v.sharp(1));
    await reports('back on page 1', 1);
  };

  await openDoc('docs/viewer.pdf', 1);
  await until('page 1 to be drawn with its links', () => window.__v.sharp(1) && document.querySelectorAll('.page[data-page="1"] .linkLayer a').length >= 2);
  await reports('opened', 1);

  // ---- page 1 shows exactly the two links it may follow -------------------------------------------------------
  let l = await links();
  assert.equal(l.boxes.length, 2, 'page 1 shows exactly 2 links');
  near(l.boxes[0], HTTPS, 'the https link');
  near(l.boxes[1], TO_PAGE_3, 'the page-3 link');
  for (const [i, b] of l.boxes.entries()) {
    assert.ok(b.y + b.h <= SCRIPT.y + 0.001 || b.y >= SCRIPT.y + SCRIPT.h - 0.001, `link ${i} does not lie over the javascript: rectangle`);
  }

  // ---- the link layer clips to its page: a link pushed past the page's right edge cannot be hit beyond it ------
  const clip = await page.evaluate(() => {
    const p = window.__v.pageEl(1), a = p.querySelector('.linkLayer a'), old = a.style.left;
    try {
      a.style.left = '90%';
      const pr = p.getBoundingClientRect(), ar = a.getBoundingClientRect();
      const x = pr.right + 4, y = (ar.top + ar.bottom) / 2;
      return { spills: ar.right > x, onScreen: x < window.innerWidth, hit: document.elementFromPoint(x, y) === a };
    } finally { a.style.left = old; }
  });
  assert.ok(clip.spills && clip.onScreen, `the moved link reaches past the page's right edge, on screen (${JSON.stringify(clip)})`);
  assert.equal(clip.hit, false, 'beyond the page\'s right edge the moved link is not what a pointer hits');

  // ---- a click on the page-3 link goes to page 3 --------------------------------------------------------------
  await clearSent();
  let c = centre(l.boxes[1]);
  await page.mouse.click(c.x, c.y);
  await reports('a click on the page-3 link', 3);
  await until('page 3 on screen and drawn', () => window.__v.inView(window.__v.pageEl(3)) && window.__v.sharp(3));
  assert.deepEqual(await sent(), [], 'following a destination sends nothing and toasts nothing');
  await home();

  // ---- a click on the https link sends open.url once ----------------------------------------------------------
  l = await links();
  c = centre(l.boxes[0]);
  await page.mouse.click(c.x, c.y);
  await until('open.url to be sent', () => window.__sent.some(([i]) => i === 'open.url'));
  await handled('the click on the https link'); // nothing else is to arrive: no second send, no toast
  assert.deepEqual(await sent(), [['open.url', { url: 'https://example.com/a' }]], 'one open.url with the link, and no toast');
  await clearSent();

  // ---- Tab reaches a link, its focus ring shows, Enter follows it ---------------------------------------------
  await page.evaluate(() => document.activeElement?.blur());
  let ring = null;
  for (let i = 0; i < 40 && !ring; i++) {
    await page.keyboard.press('Tab');
    ring = await page.evaluate(() => {
      const a = document.activeElement;
      if (!a?.matches('.page[data-page="1"] .linkLayer a')) return null;
      const s = getComputedStyle(a);
      return { index: [...a.parentElement.children].indexOf(a), outline: s.outlineStyle !== 'none' ? parseFloat(s.outlineWidth) : 0, shadow: s.boxShadow };
    });
  }
  assert.ok(ring, 'Tab reaches a link on page 1');
  assert.ok(ring.outline > 0 || (ring.shadow && ring.shadow !== 'none'), `the focused link shows a ring (outline ${ring.outline} px, shadow ${ring.shadow})`);
  // Chrome starts the Tab walk from the last clicked point (the https link), so the first link reached may be either.
  if (ring.index === 0) await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(() => [...document.activeElement.parentElement.children].indexOf(document.activeElement)), 1, 'Tab moves to the page-3 link');
  await page.keyboard.press('Enter');
  await reports('Enter on the page-3 link', 3);
  // The link's destination is /Fit: page 3 leads the pane, its top PAD below the visible area's top edge (the padding
  // a jump keeps above a page, read from layout.ts; see jumpOffsets), and the page is drawn.
  await until(`page 3 at the pane's leading edge, ${K.PAD} px below its top, and drawn after Enter`, (pad) => {
    const v = window.__v.view(), r = window.__v.pageEl(3).getBoundingClientRect(), d = r.top - v.top;
    return window.__v.lead('y') === 3 && Math.abs(d - pad) <= 1 && window.__v.sharp(3);
  }, K.PAD);
  assert.deepEqual(await sent(), [], 'Enter on a destination sends nothing');
  await page.evaluate(() => document.activeElement?.blur());
  await home();

  // ---- Shift+H toggles the hand tool --------------------------------------------------------------------------
  assert.equal(await tool(), 'select', 'the select tool to start with');
  try {
    await page.keyboard.press('Shift+H');
    await until('Shift+H to turn the hand tool on', () => document.querySelector('.pages')?.dataset.tool === 'hand');
    await page.keyboard.press('Shift+H');
    await until('Shift+H again to turn it off', () => document.querySelector('.pages')?.dataset.tool === 'select');

    // ---- with the hand tool, a click on a link follows it and a drag from a link pans --------------------------
    await viewMenu('Hand tool');
    await until('the hand tool to be on', () => document.querySelector('.pages')?.dataset.tool === 'hand');
    l = await links();
    c = centre(l.boxes[1]);
    await page.mouse.click(c.x, c.y);
    await reports('a plain click on the page-3 link with the hand tool', 3);
    await home();
    await clearSent();
    l = await links();
    c = centre(l.boxes[0]);
    const t0 = await stageTop();
    await page.mouse.move(c.x, c.y);
    await page.mouse.down();
    await page.mouse.move(c.x, c.y - 100, { steps: 10 });
    await page.mouse.up();
    await until('a 100 px drag up from the https link to pan the pane 100 px', (want) => Math.abs(document.querySelector('.stage').scrollTop - want) <= 1, t0 + 100);
    await handled('the drag from the https link'); // a follow, were one to come, would have arrived
    assert.deepEqual(await sent(), [], 'a drag that starts on a link follows nothing');
  } finally {
    if ((await tool()) === 'hand') await viewMenu('Hand tool');
  }
  await until('the select tool to be back', () => document.querySelector('.pages')?.dataset.tool === 'select');
  await home();

  // ---- text beside a link still selects with a drag ------------------------------------------------------------
  const line = await page.evaluate(() => {
    const s = [...window.__v.pageEl(1).querySelectorAll('.textLayer span')].find((e) => e.textContent.includes('Alpha needle one'));
    const r = s?.getBoundingClientRect();
    return r ? { left: r.left, right: r.right, y: (r.top + r.bottom) / 2 } : null;
  });
  assert.ok(line, 'page 1 has its text line in the text layer');
  await page.evaluate(() => window.getSelection().removeAllRanges());
  await page.mouse.move(line.left + 1, line.y);
  await page.mouse.down();
  await page.mouse.move(line.right - 1, line.y, { steps: 10 });
  await page.mouse.up();
  const picked = await page.evaluate(() => window.getSelection().toString());
  assert.match(picked, /needle/, `a drag along the line above the links selects its text (got "${picked}")`);
  await page.evaluate(() => window.getSelection().removeAllRanges());

  // ---- after Rotate right, the links turn with the page --------------------------------------------------------
  // The links cover no text in this fixture, so what is compared is (a) each link's box against its rect turned 90°
  // clockwise, (b) each box lies inside the page box, and (c) the text line keeps its place beside the https link:
  // above it before the turn, to its right after (with their spans across the other axis overlapping both times).
  const before = await links();
  const relation = async () => page.evaluate(() => {
    const p = window.__v.pageEl(1);
    const s = [...p.querySelectorAll('.textLayer span')].find((e) => e.textContent.includes('Alpha needle one'))?.getBoundingClientRect();
    const a = p.querySelector('.linkLayer a')?.getBoundingClientRect();
    return s && a ? { s: { l: s.left, t: s.top, r: s.right, b: s.bottom }, a: { l: a.left, t: a.top, r: a.right, b: a.bottom } } : null;
  });
  const rel0 = await relation();
  assert.ok(rel0.s.b <= rel0.a.t + 1 && rel0.s.l < rel0.a.r && rel0.s.r > rel0.a.l, 'before the turn, the text line is above the https link, across it');
  try {
    await rotateMenu('Rotate right');
    await until('page 1 to be redrawn turned, with its links', ([w, h]) => {
      const p = window.__v.pageEl(1), b = p?.getBoundingClientRect();
      return !!b && Math.abs(b.width / b.height - h / w) < 0.005 && window.__v.sharp(1)
        && p.querySelectorAll('.linkLayer a').length === 2
        && [...p.querySelectorAll('.textLayer span')].some((e) => e.textContent.includes('Alpha needle one'));
    }, [before.page.w, before.page.h]);
    const after = await links();
    const turn = (f) => ({ x: 1 - (f.y + f.h), y: f.x, w: f.h, h: f.w });
    near(after.boxes[0], turn(HTTPS), 'the https link after Rotate right');
    near(after.boxes[1], turn(TO_PAGE_3), 'the page-3 link after Rotate right');
    for (const [i, b] of after.boxes.entries()) {
      const P = after.page;
      assert.ok(b.left >= P.left - 0.5 && b.top >= P.top - 0.5 && b.right <= P.right + 0.5 && b.bottom <= P.bottom + 0.5, `link ${i} lies inside page 1's box after the turn`);
    }
    const rel1 = await relation();
    assert.ok(rel1.s.l >= rel1.a.r - 1 && rel1.s.t < rel1.a.b && rel1.s.b > rel1.a.t, 'after the turn, the text line is right of the https link, across it');
  } finally {
    await rotateMenu('Rotate left');
  }
  await until('page 1 back upright', ([w, h]) => {
    const b = window.__v.pageEl(1)?.getBoundingClientRect();
    return !!b && Math.abs(b.width / b.height - w / h) < 0.005 && window.__v.sharp(1);
  }, [before.page.w, before.page.h]);
});
