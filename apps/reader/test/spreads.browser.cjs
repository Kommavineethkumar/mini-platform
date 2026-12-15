// Spreads on the 300-page document (section B): pages paired in rows, the cover alone, the choice shown as unavailable
// in a narrow window, the steps of one page mode by row and its ends, and the reported page kept through a regroup.
const assert = require('node:assert/strict');
const { run } = require('./browser-kit.cjs');

run('spreads', async ({ page, openDoc, goto, topOf, until, widthOf, zoomMenu, settledFrom, srcConst, viewMenu, reports, edgeOf, leadPage, DEEP, pinPageView, swipeRest, middle, row }) => {
  const GAP = srcConst('view/layout.ts', 'GAP');
  const LAST = 300;
  const WIDE = { width: 1300, height: 760 }, NARROW = { width: 600, height: 760 };
  const size = page.viewportSize();
  /** Pages a and b share a row: the same top (their heights match on this document) and b to the right of a. */
  const pair = async (a, b) => {
    const pa = await edgeOf(a), pb = await edgeOf(b);
    return !!pa && !!pb && Math.abs(pa.y - pb.y) <= 1 && pb.x > pa.x + pa.w;
  };
  /** The Side by side row of the open Appearance popover: whether it says it needs a wider window, and each choice's
   *  text, disabled and checked state. */
  const spreadsGroup = async () => {
    await page.evaluate(() => { if (!document.querySelector('.appearance')) document.querySelector('button[aria-label="Appearance"]').click(); });
    await until('the Appearance popover to open', () => !!document.querySelector('.appearance'));
    const g = await page.evaluate(() => {
      const group = document.querySelector('.appearance [role="radiogroup"][aria-label="Side by side"]');
      return {
        why: [...document.querySelectorAll('.appearance .hint')].some((e) => e.textContent.trim() === 'Needs a wider window'),
        items: [...group.querySelectorAll('[role="radio"]')].map((b) => ({ text: b.textContent.trim(), disabled: b.disabled, checked: b.getAttribute('aria-checked') === 'true' })),
      };
    });
    await page.keyboard.press('Escape');
    await until('the Appearance popover to close on Escape', () => !document.querySelector('.appearance'));
    return g;
  };
  const shows = (what, n) => until(`${what}, page ${n} to be shown and drawn`, (k) => !!window.__v.pageEl(k) && window.__v.sharp(k), n);
  const button = (label) => page.evaluate((l) => document.querySelector(`button[aria-label="${l}"]`).disabled, label);

  await openDoc('docs/long.pdf', 1);
  await topOf(1);
  await until('page 1 to show its picture', () => window.__v.sharp(1));
  await pinPageView();

  try {
    // ---- B1. pairs, and the cover alone ------------------------------------------------------------------
    await page.setViewportSize(WIDE);
    await viewMenu('Two pages');
    await until('B1: pages 1 and 2 to share a row', () => {
      const a = window.__v.pageEl(1)?.getBoundingClientRect(), b = window.__v.pageEl(2)?.getBoundingClientRect();
      return !!a && !!b && Math.abs(a.top - b.top) <= 1 && b.left > a.right;
    });
    assert.ok(await pair(1, 2), `B1: "Two pages" puts 1 and 2 in a row ${JSON.stringify([await edgeOf(1), await edgeOf(2)])}`);
    assert.ok(await pair(3, 4), `B1: "Two pages" puts 3 and 4 in a row ${JSON.stringify([await edgeOf(3), await edgeOf(4)])}`);
    assert.ok((await edgeOf(3)).y > (await edgeOf(1)).y + (await edgeOf(1)).h, 'B1: the row of 3 and 4 is below the row of 1 and 2');
    await viewMenu('Cover first');
    await until('B1: with the cover alone, pages 2 and 3 to share a row', () => {
      const a = window.__v.pageEl(2)?.getBoundingClientRect(), b = window.__v.pageEl(3)?.getBoundingClientRect();
      return !!a && !!b && Math.abs(a.top - b.top) <= 1 && b.left > a.right;
    });
    const c1 = await edgeOf(1), c2 = await edgeOf(2), c3 = await edgeOf(3);
    assert.ok(c2.y > c1.y + c1.h, `B1: page 1 is alone on the first row, above 2 and 3 ${JSON.stringify({ c1, c2 })}`);
    // layout.ts: a lone cover takes the right slot (only.dx = only.w + GAP), so it lines up with page 3, not page 2.
    assert.ok(Math.abs(c1.x - c3.x) <= 1 && Math.abs(c1.x - (c2.x + c2.w + GAP)) <= 1,
      `B1: the cover sits in the right slot, over page 3 ${JSON.stringify({ c1, c2, c3, GAP })}`);

    // ---- B2. a narrow window shows the choice as unavailable --------------------------------------------
    await viewMenu('Two pages');
    await until('B2: pages 1 and 2 to share a row', () => {
      const a = window.__v.pageEl(1)?.getBoundingClientRect(), b = window.__v.pageEl(2)?.getBoundingClientRect();
      return !!a && !!b && Math.abs(a.top - b.top) <= 1;
    });
    await page.setViewportSize(NARROW);
    await until('B2: in a 600 px window, page 2 to be below page 1', () => {
      const a = window.__v.pageEl(1)?.getBoundingClientRect(), b = window.__v.pageEl(2)?.getBoundingClientRect();
      return !!a && !!b && b.top >= a.bottom;
    });
    assert.equal(await pair(1, 2), false, 'B2: in 600 px pages 1 and 2 do not share a row');
    const narrow = await spreadsGroup();
    assert.equal(narrow.why, true, `B2: the row says it needs a wider window in 600 px ${JSON.stringify(narrow)}`);
    assert.deepEqual(narrow.items.map((i) => i.disabled), [true, true, true], `B2: the three Side by side choices are disabled ${JSON.stringify(narrow)}`);
    assert.deepEqual(narrow.items.filter((i) => i.checked).map((i) => i.text), ['Two pages'], `B2: the tick stays on "Two pages" ${JSON.stringify(narrow)}`);
    await page.setViewportSize(WIDE);
    await until('B2: back at 1300 px, pages 1 and 2 to share a row again', () => {
      const a = window.__v.pageEl(1)?.getBoundingClientRect(), b = window.__v.pageEl(2)?.getBoundingClientRect();
      return !!a && !!b && Math.abs(a.top - b.top) <= 1 && b.left > a.right;
    });
    const wide = await spreadsGroup();
    assert.equal(wide.why, false, `B2: the row says nothing about the window in 1300 px ${JSON.stringify(wide)}`);
    assert.deepEqual(wide.items.map((i) => i.disabled), [false, false, false], `B2: the three Side by side choices are enabled ${JSON.stringify(wide)}`);

    // ---- B3. one page mode steps by what is shown -----------------------------------------------------
    await viewMenu('One page');
    let w = await widthOf(1);
    await zoomMenu('Fit page');
    await settledFrom(1, w);
    /** From page 1, each way of stepping forward shows page `to`, then Home goes back. */
    const steps = async (where, to) => {
      const mid = await middle();
      const ways = [
        ['N', () => page.keyboard.press('n')],
        ['the bar\'s Next button', () => page.click('button[aria-label="Next page"]')],
        ['a wheel swipe down', async () => { await page.mouse.move(mid.x, mid.y); await swipeRest(); await page.mouse.wheel(0, 100); }],
      ];
      for (const [how, act] of ways) {
        await page.evaluate(() => document.activeElement?.blur());
        await act();
        await reports(`B3: ${where}, ${how} from page 1`, to);
        await shows(`B3: ${where}, ${how} from page 1`, to);
        await page.evaluate(() => document.activeElement?.blur());
        await page.keyboard.press('Home');
        await reports(`B3: ${where}, Home`, 1);
        await shows(`B3: ${where}, Home`, 1);
      }
    };
    await page.setViewportSize(NARROW);
    await until('B3: in 600 px one page mode, page 1 to be shown alone', () => [...document.querySelectorAll('.page[data-page]')].map((p) => p.dataset.page).join() === '1');
    await steps('600 px, "Two pages" saved', 2);
    await page.setViewportSize(WIDE);
    await until('B3: in 1300 px one page mode, pages 1 and 2 to be shown', () => [...document.querySelectorAll('.page[data-page]')].map((p) => p.dataset.page).join() === '1,2');
    await steps('1300 px, "Two pages"', 3);

    // ---- B4. the cover's last row, and the ends in one page mode -------------------------------------
    await viewMenu('Cover first');
    await until('B4: with the cover alone in one page mode, page 1 to be shown alone', () => [...document.querySelectorAll('.page[data-page]')].map((p) => p.dataset.page).join() === '1');
    assert.equal(await button('Previous page'), true, 'B4: on the first row, Previous is disabled');
    await goto(LAST);
    await reports(`B4: after a jump to page ${LAST}`, LAST);
    await shows(`B4: after a jump to page ${LAST}`, LAST);
    assert.deepEqual(await row(), [LAST], `B4: with the cover alone the last row holds page ${LAST} alone`);
    assert.equal(await button('Next page'), true, 'B4: on the last row, Next is disabled');
    await page.evaluate(() => document.activeElement?.blur());
    await page.keyboard.press('n');
    await page.waitForTimeout(300); // shows nothing happens
    assert.deepEqual(await row(), [LAST], 'B4: N on the last row changes nothing');
    await reports('B4: N on the last row', LAST);
    w = await widthOf(LAST);
    await zoomMenu('Fit width');
    await settledFrom(LAST, w);
    await viewMenu('Vertical');
    await until(`B4: page ${LAST} to be laid out in vertical mode`, (k) => !!window.__v.pageEl(k) && window.__v.sharp(k), LAST);
    await viewMenu('Off');
    await until('B4: with spreads off, each page laid out on a row of its own and the pages on screen drawn', () => {
      const tops = [...document.querySelectorAll('.page[data-page]')].map((p) => Math.round(p.getBoundingClientRect().top));
      return tops.length > 1 && new Set(tops).size === tops.length && window.__v.allSharp();
    });

    // ---- B5. a change of spread keeps the reported page in the row at the leading edge -------------------
    /** The pages level with the page at the pane's leading edge: the row there. */
    const leadRow = () => page.evaluate(() => {
      const top = window.__v.pageEl(window.__v.lead('y'))?.getBoundingClientRect().top;
      return [...document.querySelectorAll('.page[data-page]')]
        .filter((p) => Math.abs(p.getBoundingClientRect().top - top) <= 1).map((p) => Number(p.dataset.page));
    });
    /** After `what`, page n is drawn, on screen in the row at the pane's leading edge, and reported. */
    const keeps = async (what, n) => {
      await until(`${what}, page ${n} to be on screen in the row at the pane's leading edge and drawn`, (k) => {
        const lead = window.__v.pageEl(window.__v.lead('y'))?.getBoundingClientRect(), p = window.__v.pageEl(k), r = p?.getBoundingClientRect();
        return !!lead && !!r && Math.abs(r.top - lead.top) <= 1 && window.__v.inView(p) && window.__v.sharp(k);
      }, n).catch(async (e) => { throw new Error(`${e.message}: the row there holds ${JSON.stringify(await leadRow())}`); });
      await reports(what, n);
    };
    await goto(DEEP);
    await topOf(DEEP);
    await reports(`B5: after a jump to page ${DEEP}`, DEEP);
    for (const item of ['Off', 'Two pages', 'Cover first', 'Off']) {
      await viewMenu(item);
      await keeps(`B5: after "${item}"`, DEEP);
    }
    assert.equal(await leadPage('y'), DEEP, `B5: with spreads off, page ${DEEP} is at the pane's leading edge`);
    // The same sequence while scrolling horizontally: the reading position is noted along x.
    await viewMenu('Horizontal');
    try {
      await goto(DEEP);
      await until(`B5: horizontal, page ${DEEP} at the pane's leading edge`, (k) => window.__v.lead('x') === k && window.__v.sharp(k), DEEP);
      await reports(`B5: horizontal, after a jump to page ${DEEP}`, DEEP);
      for (const item of ['Two pages', 'Cover first', 'Off']) {
        await viewMenu(item);
        await until(`B5: horizontal, after "${item}", page ${DEEP} to be at the pane's leading edge along x and drawn`,
          (k) => window.__v.lead('x') === k && window.__v.inView(window.__v.pageEl(k)) && window.__v.sharp(k), DEEP)
          .catch(async (e) => { throw new Error(`${e.message}: page ${await leadPage('x')} leads along x`); });
        await reports(`B5: horizontal, after "${item}"`, DEEP);
        assert.equal(await leadPage('x'), DEEP, `B5: horizontal, after "${item}", page ${DEEP} is at the pane's leading edge`);
      }
    } finally {
      await viewMenu('Vertical');
    }

    // ---- B6. a resize across the narrow width keeps the second page of a row ------------------------------
    await viewMenu('Two pages');
    await goto(DEEP);
    await keeps(`B6: "Two pages", after a jump to page ${DEEP}`, DEEP);
    assert.deepEqual(await leadRow(), [DEEP - 1, DEEP], `B6: page ${DEEP} is the second page of the row at the leading edge`);
    try {
      await page.setViewportSize(NARROW);
      await keeps('B6: resized to 600 px', DEEP);
    } finally {
      await page.setViewportSize(WIDE);
    }
    await keeps('B6: back at 1300 px', DEEP);

    // ---- B7. the page a scroll reports is the one a later resize keeps ----------------------------------
    // From page 150 at the leading edge, a wheel that cuts both pages of the row reports the lower one, 149 (a tie). The
    // last reading the scroll noted was taken before that report arrived; the resize that follows, with no scroll in
    // between, must still keep 149, not the 150 reported when the scroll began. The scroll is one step, so one scroll
    // event: nothing after the report notes the reading again. It starts once the 1300 px layout is on screen (the row
    // at the edge is a pair again), so no relayout lands between the step and the report. What it guards is the order
    // in Chrome: the regroup (spreads off under 640 px) reaches the scroller as its own layout before the pane changes,
    // so the reading is noted afresh then. It passes with or without `spotFor` ignoring a second anchor noted for
    // another page, which covers the other order (test/layout.test.ts).
    await until(`B7: the row at the leading edge to be [${DEEP - 1},${DEEP}] at 1300 px`, (k) => {
      const a = window.__v.pageEl(k - 1)?.getBoundingClientRect(), b = window.__v.pageEl(k)?.getBoundingClientRect();
      return window.__v.lead('y') === k - 1 && !!a && !!b && Math.abs(a.top - b.top) <= 1 && a.right <= b.left;
    }, DEEP);
    await page.evaluate(() => {
      const el = document.querySelector('.stage');
      window.__steps = 0;
      window.__step = () => { window.__steps++; };
      el.addEventListener('scroll', window.__step, { passive: true });
    });
    try {
      // A placement just before (the jump, the restore after "Two pages") can leave its own scroll event still to
      // fire; wait until three frames in a row pass with no scroll event and the same `scrollTop`, then count from 0.
      await until('B7: three frames in a row with no scroll event and the same scrollTop before the step', () => new Promise((done) => {
        const el = document.querySelector('.stage');
        let still = 0, last = el.scrollTop, seen = window.__steps;
        const f = () => {
          const quiet = window.__steps === seen && el.scrollTop === last;
          still = quiet ? still + 1 : 0;
          seen = window.__steps; last = el.scrollTop;
          if (still >= 3) done(true); else requestAnimationFrame(f);
        };
        requestAnimationFrame(f);
      }));
      const step = await page.evaluate(() => {
        const el = document.querySelector('.stage');
        window.__steps = 0;
        el.scrollTop += 60;
        return el.scrollTop;
      });
      await reports('B7: after a one-step scroll into the row', DEEP - 1);
      const after = await page.evaluate(() => ({ top: document.querySelector('.stage').scrollTop, steps: window.__steps }));
      assert.deepEqual(after, { top: step, steps: 1 }, `B7: the scroll was one step and did not move again before the report ${JSON.stringify(after)}`);
      await page.setViewportSize(NARROW);
      await keeps('B7: resized to 600 px after the scroll', DEEP - 1);
    } finally {
      await page.setViewportSize(WIDE);
      await page.evaluate(() => {
        document.querySelector('.stage').removeEventListener('scroll', window.__step);
        delete window.__step;
      });
    }
  } finally {
    await page.setViewportSize(size);
  }
});
