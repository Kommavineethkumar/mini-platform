// Runs from any directory (paths resolve from this file): node ui/shell/src/frame/sidebar/rail-fit.browser.mjs
// Found by the visual gate (tools/visual-gate): two pieces of chrome that a short or macOS window pushed out of reach.
//   The rail in a short window: the pinned apps give up height (they scroll, with a fade) so the footer's buttons stay inside it.
//   The Themes desk under macOS's window buttons: its title starts after their room.
import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';

const css = await Promise.all(['ui/kit/src/tokens.css', 'ui/shell/src/sidebar.css', 'ui/shell/src/pages/themes/themes.css'].map((p) => readFile(new URL(`../../../../../${p}`, import.meta.url), 'utf8')));
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' });
const pinned = Array.from({ length: 12 }, (_, i) => `<button class="app-btn">${i}</button>`).join('');
const rail = (height) => `<div class="shell rail traffic"><aside class="sidebar rail" style="display:flex;flex-direction:column;height:${height}px;overflow:hidden">
  <div class="drag" style="height:48px;flex-shrink:0"></div>
  <div class="sb-top" style="display:flex;flex-direction:column"><div class="app-row" style="display:flex">${pinned}</div></div>
  <nav class="sb-scroll" style="flex:1;min-height:0;overflow:auto"></nav>
  <div class="sb-env rail" style="height:37px"></div>
  <div class="sb-foot" style="display:flex"><button class="ib">Spark</button><button class="ib">Library</button><button class="ib">Settings</button><button class="ib">You</button></div>
</aside></div>`;
try {
  const page = await browser.newPage();
  for (const height of [700, 520]) {
    await page.setContent(`<style>${css.join('\n')}</style>${rail(height)}`);
    const m = await page.evaluate(() => {
      const top = document.querySelector('.sb-top'), foot = document.querySelector('.sb-foot');
      return { footBottom: Math.max(...[...foot.children].map((b) => b.getBoundingClientRect().bottom)), scrolls: top.scrollHeight > top.clientHeight, mask: getComputedStyle(top).webkitMaskImage || getComputedStyle(top).maskImage };
    });
    assert.ok(m.footBottom <= height, `rail ${height}px: the footer's last button ends at ${m.footBottom}px, outside the window`);
    assert.ok(m.scrolls, `rail ${height}px: the pinned apps should scroll when they do not fit`);
    assert.match(m.mask, /gradient/, `rail ${height}px: the scrolled pinned apps need a fade at their bottom edge`);
  }
  console.log('ok   rail: footer inside a 700px and a 520px window, pinned apps scroll under a fade');

  for (const traffic of [true, false]) {
    // --traffic-w is the shell's (styles.css :root, 80px), which this page does not load
    await page.setContent(`<style>${css.join('\n')} :root { --traffic-w: 80px; }</style><div class="shell${traffic ? ' traffic' : ''}"><section class="th-desk"><header class="th-top"><h1>Themes</h1></header></section></div>`);
    const x = await page.$eval('.th-top h1', (e) => e.getBoundingClientRect().x);
    if (traffic) assert.ok(x >= 80, `Themes title starts at ${x}px, inside the 80px window-button room`);
    else assert.equal(x, 28, 'without window buttons the Themes title keeps its 28px inset');
  }
  console.log('ok   themes: title clears the macOS window buttons, keeps its inset elsewhere');
} finally {
  await browser.close();
}
