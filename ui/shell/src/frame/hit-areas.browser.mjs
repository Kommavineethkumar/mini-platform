// Run from the repository root: node ui/shell/src/frame/hit-areas.browser.mjs
// Hit areas the visual gate measured too small, checked by pointing at the page the way a pointer does (elementFromPoint):
//   the Browser band's text chips ("Profile: Personal", the tab count) are drawn 22px tall but must take a press anywhere in a 24px box
//   centred on them, without taking presses from the buttons beside them;
//   the sidebar's "N loose tabs" button fills its row, so it is at least 24px tall in every density.
import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';

const css = (await Promise.all(['ui/kit/src/tokens.css', 'ui/shell/src/sidebar.css', 'ui/shell/src/frame/browserBand.css'].map((p) => readFile(p, 'utf8')))).join('\n');
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' });
try {
  const page = await browser.newPage({ viewport: { width: 600, height: 300 } });
  const band = `<div class="bb-right" style="position:absolute;left:40px;top:40px">
    <span class="bb-it"><button class="ib bb-btn" aria-label="Back">B</button></span>
    <span class="bb-it"><button class="ib bb-btn chip" aria-label="Profile: Personal">Personal</button></span>
    <span class="bb-it"><button class="ib bb-btn" aria-label="Bookmark">S</button></span></div>`;
  await page.setContent(`<style>${css}</style>${band}`);
  const m = await page.evaluate(() => {
    const chip = document.querySelector('.chip'), r = chip.getBoundingClientRect(), mid = r.top + r.height / 2;
    const who = (x, y) => { const e = document.elementFromPoint(x, y); return e && (e.closest('button')?.getAttribute('aria-label') ?? e.className); };
    const out = { h: r.height, topIn: who(r.left + r.width / 2, mid - 12 + 1), botIn: who(r.left + r.width / 2, mid + 12 - 1), left: who(r.left + 1, mid), right: who(r.right - 1, mid) };
    for (const b of document.querySelectorAll('.bb-btn:not(.chip)')) {
      const q = b.getBoundingClientRect(), qmid = q.top + q.height / 2;
      out[b.getAttribute('aria-label')] = [who(q.left + q.width / 2, qmid), who(q.left + 1, qmid - 8), who(q.right - 1, qmid + 8)];
    }
    return out;
  });
  assert.equal(m.topIn, 'Profile: Personal', `a press 1px inside the top of the chip's 24px box went to ${m.topIn}`);
  assert.equal(m.botIn, 'Profile: Personal', `a press 1px inside the bottom of the chip's 24px box went to ${m.botIn}`);
  assert.equal(m.left, 'Profile: Personal');
  assert.equal(m.right, 'Profile: Personal');
  for (const n of ['Back', 'Bookmark']) assert.deepEqual(m[n], [n, n, n], `the chip's hit strip took a press from ${n}: ${JSON.stringify(m[n])}`);
  console.log(`ok   browser band: the ${Math.round(m.h)}px chip takes presses over a 24px box and leaves its neighbours alone`);

  for (const row of ['28px', '24px', '40px']) {
    await page.setContent(`<style>${css} :root { --row: ${row}; }</style><aside class="sidebar" style="width:240px"><div class="sb-loose"><span class="sb-fstack"></span>
      <button type="button" class="t">1 loose tab</button><button type="button" class="sb-tidy">Tidy</button></div></aside>`);
    const r = await page.evaluate(() => ['.sb-loose .t', '.sb-tidy'].map((s) => { const b = document.querySelector(s).getBoundingClientRect(); return { s, w: b.width, h: b.height }; }));
    for (const b of r) assert.ok(b.h >= 24, `--row ${row}: ${b.s} is ${b.h}px tall, under the 24px hit target`);
  }
  console.log('ok   sidebar: the loose-tabs button and Tidy are at least 24px tall in every row density');
} finally {
  await browser.close();
}
