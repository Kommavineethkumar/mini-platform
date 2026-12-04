// A change of scroll direction on the 300-page document (section A, case A6): switching between vertical and
// horizontal scrolling puts the reported page at the leading edge, after a jump and from the middle of a page.
const assert = require('node:assert/strict');
const { run } = require('./browser-kit.cjs');

run('axis', async ({ page, openDoc, goto, frames, topOf, until, srcConst, viewMenu, reports, edgeOf, middle }) => {
  const SLACK = srcConst('view/layout.ts', 'VISIBLE_TOLERANCE_PX');
  /** Page n is the page at the leading edge along `axis` and shows its current picture. */
  const leads = (what, n, axis) => until(`${what}, page ${n} to be at the pane's leading edge along ${axis} and drawn`,
    ([k, a]) => window.__v.lead(a) === k && window.__v.sharp(k), [n, axis]);
  const bottomOf = async (n) => { const e = await edgeOf(n); return e && e.y + e.h; };
  const endOf = async (n, axis) => { const e = await edgeOf(n); return e && (axis === 'y' ? e.y + e.h : e.x + e.w); };
  /** The pane's scroll position, both axes. */
  const scrolled = () => page.evaluate(() => { const s = document.querySelector('.stage'); return [s.scrollTop, s.scrollLeft]; });

  const size = page.viewportSize();
  try {
    await page.setViewportSize({ width: 1000, height: 760 });
    await openDoc('docs/long.pdf', 1);
    await topOf(1);
    await until('page 1 to show its picture', () => window.__v.sharp(1));
    await page.evaluate(() => document.activeElement?.blur());
    await until('A6: the 1000 × 760 window to be laid out', () => document.querySelector('.stage').clientWidth <= 1000);
    const mid = await middle();
    await page.mouse.move(mid.x, mid.y);

    // ---- A6. a change of axis puts the reported page at the leading edge ------------------------------------------
    await goto(5);
    await topOf(5);
    await reports('A6: after a jump to page 5', 5);
    // A jump leaves a sliver of page 4 at the top, under the slack: page 4 must not lead, page 5 must.
    const sliver = await bottomOf(4);
    assert.ok(sliver > 0 && sliver <= SLACK, `A6 needs page 4's bottom 0 to ${SLACK} px below the pane's top after a jump to 5; it is ${sliver}`);
    for (const [item, axis] of [['Horizontal', 'x'], ['Vertical', 'y']]) {
      await viewMenu(item);
      await leads(`A6: after a jump to 5, then "${item}"`, 5, axis);
      await reports(`A6: after a jump to 5, then "${item}"`, 5);
    }
    // Mid-page, each way: the wheel brings page 4 well into view (at least 200 px) while page 5 still shows more of
    // itself and is reported, then the axis changes. Each wheel step waits for the pane to move and then to rest for
    // three frames, so the next step starts from where this one ended.
    for (const [item, axis, from] of [['Horizontal', 'x', 'y'], ['Vertical', 'y', 'x']]) {
      for (let i = 0; i < 40 && (await endOf(4, from)) < 200; i++) {
        const before = await scrolled();
        await page.mouse.wheel(from === 'x' ? -40 : 0, from === 'y' ? -40 : 0);
        await until(`A6: the wheel step ${i + 1} along ${from} to move the pane`, ([t, l]) => {
          const s = document.querySelector('.stage');
          return s.scrollTop !== t || s.scrollLeft !== l;
        }, before);
        let last = await scrolled();
        for (let still = 0; still < 3;) {
          await frames(1);
          const now = await scrolled();
          still = now[0] === last[0] && now[1] === last[1] ? still + 1 : 0;
          last = now;
        }
      }
      await reports(`A6: after the wheel brings page 4 into view along ${from}`, 5);
      const shown4 = await endOf(4, from);
      assert.ok(shown4 >= 200, `A6 needs page 4 well in view along ${from} (at least 200 px) with page 5 reported; it shows ${shown4} px`);
      await viewMenu(item);
      await leads(`A6: mid-page, then "${item}"`, 5, axis);
      await reports(`A6: mid-page, then "${item}"`, 5);
    }
  } finally {
    await page.setViewportSize(size);
  }
});
