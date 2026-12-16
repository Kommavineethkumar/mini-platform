// Runs from any directory: node ui/shell/src/frame/sidebar/current-tab-chip.browser.mjs
// The "Current tab" chip and the double-click on a row, with the real sidebar.css as static HTML. This covers the CSS (the list
// wrapper keeps the list's size, the chip is drawn over the list's edge and is not under its fade mask) and that a native
// double-click lands on the row button. The Preact handlers are covered by the unit tests, not here.
import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';

const css = await Promise.all(['ui/kit/src/tokens.css', 'ui/shell/src/sidebar.css'].map((p) => readFile(new URL(`../../../../../${p}`, import.meta.url), 'utf8')));
const row = (n) => `<div class="sb-item${n === 'tab-0' ? ' sel' : ''}" data-kind="tab" data-entry="${n}"><button class="sb-r" aria-label="Open ${n}"><span class="sb-fw" style="width:16px;height:16px"></span><span class="t">${n}</span></button></div>`;
const rows = Array.from({ length: 40 }, (_, i) => row(`tab-${i}`)).join('');
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' });
try {
  const page = await browser.newPage({ viewport: { width: 400, height: 500 } });
  await page.setContent(`<style>${css.join('\n')}</style><div class="shell"><aside class="sidebar" style="height:400px"><div class="sb-top" style="height:40px">top</div>
    <div class="sb-listwrap"><nav class="sb-scroll mini-scroll-fade" data-more="both">${rows}</nav><button type="button" class="sb-curtab below" aria-label="Show current tab: tab-0"><span class="sb-fw"></span><span class="t">tab-0 with a rather long title that has to be cut off before it reaches the edge of the list</span></button></div>
    <div class="sb-foot" style="height:40px">foot</div></aside></div>`);
  const box = (sel) => page.locator(sel).evaluate((e) => { const r = e.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, height: r.height }; });

  // The wrapper takes the room the list took: the list still scrolls inside it and the footer stays at the bottom.
  const wrap = await box('.sb-listwrap'), nav = await box('nav.sb-scroll'), foot = await box('.sb-foot'), top = await box('.sb-top');
  assert.ok(Math.abs(wrap.top - top.bottom) < 1 && Math.abs(wrap.bottom - foot.top) < 1, 'the list wrapper fills the space between the top and the footer');
  assert.ok(Math.abs(nav.height - wrap.height) < 1, 'the list fills its wrapper');
  assert.ok(await page.locator('nav.sb-scroll').evaluate((e) => e.scrollHeight > e.clientHeight), 'the list scrolls inside the wrapper');

  // The chip hugs the chosen edge of the list, inside it, and its long title is cut with an ellipsis rather than overflowing.
  const chip = await box('.sb-curtab');
  assert.ok(chip.bottom <= nav.bottom && nav.bottom - chip.bottom < 16, 'a chip on the lower edge sits just above the list bottom');
  assert.ok(chip.left >= nav.left && chip.right <= nav.right, 'the chip stays inside the list width');
  assert.equal(await page.locator('.sb-curtab .t').evaluate((e) => getComputedStyle(e).textOverflow), 'ellipsis');
  await page.locator('.sb-curtab').evaluate((e) => { e.classList.replace('below', 'above'); });
  const upper = await box('.sb-curtab');
  assert.ok(upper.top >= nav.top && upper.top - nav.top < 16, 'a chip on the upper edge sits just below the list top');

  // The chip is not under the list's mask, so it is drawn whole even where the list fades.
  const masked = await page.locator('.sb-curtab').evaluate((e) => { for (let n = e; n; n = n.parentElement) { const s = getComputedStyle(n); if ((s.maskImage && s.maskImage !== 'none') || (s.webkitMaskImage && s.webkitMaskImage !== 'none')) return n.className; } return null; });
  assert.equal(masked, null, 'no mask on the chip or anything around it');
  assert.equal(await page.evaluate(() => { const n = document.querySelector('nav.sb-scroll'); const s = getComputedStyle(n); return (s.maskImage !== 'none' && s.maskImage !== '') || (s.webkitMaskImage !== 'none' && s.webkitMaskImage !== ''); }), true, 'the list itself still fades');

  // A press lands on the chip, not on the row under it.
  const at = await page.locator('.sb-curtab').evaluate((e) => { const r = e.getBoundingClientRect(); return document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.closest('.sb-curtab') !== null; });
  assert.equal(at, true, 'the chip takes the press');

  // A native double-click on a row lands on its button (what the Rename handler listens to).
  await page.evaluate(() => { window.hits = []; for (const b of document.querySelectorAll('button.sb-r')) b.addEventListener('dblclick', () => window.hits.push(b.getAttribute('aria-label'))); });
  await page.locator('button.sb-r', { hasText: 'tab-1' }).first().dblclick();
  assert.deepEqual(await page.evaluate(() => window.hits), ['Open tab-1'], 'a double-click reaches the row button once');
  console.log('current-tab-chip: ok');
} finally { await browser.close(); }
