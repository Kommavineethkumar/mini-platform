// Runs from any directory: node ui/shell/src/frame/panes-tab.browser.mjs
// Tab between panes follows where the panes are drawn, not their ids: the engine keeps the panes in the DOM in id order (moving a node
// would restart the settle animation and drop focus), so Chromium is told to follow the grid with `reading-flow`. Engines without it
// (WebKit) keep id order; this checks Chromium, and only that the rule is there where the engine knows it.
import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';

const css = await readFile(new URL('../../src/styles.css', import.meta.url), 'utf8');
const rule = css.match(/\.panes \{[^}]*\}/)?.[0] ?? '';
assert.match(rule, /reading-flow: grid-rows/, 'the pane grid asks to be read as drawn');
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' });
try {
  const page = await browser.newPage({ viewport: { width: 900, height: 500 } });
  // Three columns whose ids sort a, b, c but which are drawn c, a, b (a swap), with the grips between them and a dock below.
  await page.setContent(`<style>${rule.replace('position: absolute; inset: 0;', 'position: absolute; inset: 0; grid-template-columns: 1fr 8px 1fr 8px 1fr; grid-template-rows: 1fr 100px;')}</style>
    <div class="panes">
      <section style="grid-column:3;grid-row:1"><button>a</button></section>
      <section style="grid-column:5;grid-row:1"><button>b</button></section>
      <section style="grid-column:1;grid-row:1"><button>c</button></section>
      <section style="grid-column:1 / -1;grid-row:2"><button>dock</button></section>
      <div tabindex="0" style="grid-column:2;grid-row:1" aria-label="grip 1"></div><div tabindex="0" style="grid-column:4;grid-row:1" aria-label="grip 2"></div>
    </div>`);
  const supported = await page.evaluate(() => CSS.supports('reading-flow', 'grid-rows'));
  if (!supported) { console.log('skip panes tab order: this engine has no reading-flow'); }
  else {
    await page.evaluate(() => document.body.focus());
    const order = [];
    for (let i = 0; i < 6; i++) { await page.keyboard.press('Tab'); order.push(await page.evaluate(() => document.activeElement?.getAttribute('aria-label') || document.activeElement?.textContent)); }
    assert.deepEqual(order, ['c', 'grip 1', 'a', 'grip 2', 'b', 'dock'], 'Tab follows the drawn order: c, a, b with the grips between them, then the dock');
    console.log('ok   panes: Tab follows the drawn order');
  }
} finally { await browser.close().catch(() => {}); }
