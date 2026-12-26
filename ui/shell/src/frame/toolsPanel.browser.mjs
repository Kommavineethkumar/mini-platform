// Runs from any directory (paths resolve from this file): node ui/shell/src/frame/toolsPanel.browser.mjs
// The side panel as the window's right column (frame/ToolsPanel.tsx), laid out by the real stylesheets:
//   the stage gives the column exactly its width and they never overlap, at every width it may have;
//   without the column the stage keeps the whole width; the closed tab sits on the window's right edge;
//   the column hides its tab while one view fills the window; light and dark both paint an opaque column.
import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';

const css = (await Promise.all(['ui/kit/src/tokens.css', 'ui/shell/src/styles.css', 'ui/shell/src/sidebar.css'].map((p) => readFile(new URL(`../../../../${p}`, import.meta.url), 'utf8')))).join('\n');
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' });
const shell = ({ tools = true, rpw = 300, sbw = 252, stage = 'full-shell', tab = false, nosb = false }) => `<div class="shell${tools ? ' has-tools' : ''}${nosb ? ' nosb' : ''}" data-stage="${stage}" style="--sbw:${nosb ? 0 : sbw}px;--rpw:${tools ? rpw : 0}px">
  <header class="topband"></header><main class="main"><div class="panes"><div class="pane" style="height:100%"></div></div></main>
  ${tools ? `<aside class="sb-panel tools-panel"><div class="tools-grip" role="separator" tabindex="0"></div><div class="tools-head"><div class="phead">Agent</div><button class="ib">H</button></div><div class="pbody"><iframe></iframe></div></aside>` : ''}
  ${tab ? '<button class="tools-tab" aria-label="Show side panel"><span></span></button>' : ''}</div>`;
const rect = (page, sel) => page.$eval(sel, (e) => { const r = e.getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom, w: r.width, h: r.height }; });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 800 } });
  for (const [width, rpw, nosb] of [[1440, 300, false], [1440, 520, false], [900, 240, false], [900, 240, true], [2560, 520, false]]) {
    await page.setViewportSize({ width, height: 800 });
    await page.setContent(`<style>${css}</style>${shell({ rpw, nosb })}`);
    const main = await rect(page, '.main'), panel = await rect(page, '.tools-panel'), body = await rect(page, '.tools-panel .pbody'), grip = await rect(page, '.tools-grip');
    assert.equal(Math.round(panel.w), rpw, `${width}px: the column is ${panel.w}px wide, asked for ${rpw}`);
    assert.ok(Math.abs(main.r - panel.l) < 0.6, `${width}px: the stage ends at ${main.r}, the column starts at ${panel.l}`);
    assert.ok(Math.abs(main.t - panel.t) < 0.6 && Math.abs(main.b - panel.b) < 0.6, `${width}px: the column is not the stage's height`);
    assert.ok(main.w >= 360, `${width}px: the stage is only ${main.w}px wide beside the column`);
    assert.ok(body.h > 600 && body.w > rpw - 4, `${width}px: the view's body is ${body.w}x${body.h}`);
    assert.ok(grip.l < panel.l && grip.r > panel.l && grip.w >= 9, `${width}px: the resize edge does not straddle the column's edge`);
    assert.ok(panel.r <= width, `${width}px: the column runs off the window`);
  }
  console.log('ok   side panel: the stage and the right column meet exactly, at every width');

  await page.setViewportSize({ width: 1440, height: 800 });
  await page.setContent(`<style>${css}</style>${shell({ tools: true })}`);
  const withTools = await rect(page, '.main');
  await page.setContent(`<style>${css}</style>${shell({ tools: false, tab: true })}`);
  const without = await rect(page, '.main'), tab = await rect(page, '.tools-tab');
  assert.equal(Math.round(without.w - withTools.w), 300, 'closing the column gives the stage its width back');
  assert.ok(tab.r <= 1440 && tab.r > 1440 - 16 && tab.h >= 44 && Math.abs((tab.t + tab.b) / 2 - 400) < 2, `the tab sits at ${JSON.stringify(tab)}`);
  console.log('ok   side panel: closed, the stage has the whole width and a tab waits on the right edge');

  for (const stage of ['full-skin', 'launcher-strip']) {
    await page.setContent(`<style>${css}</style>${shell({ tools: false, tab: true, stage })}`);
    assert.equal(await page.$eval('.tools-tab', (e) => getComputedStyle(e).display), 'none', `${stage}: the tab still shows`);
  }
  console.log('ok   side panel: one view filling the window, and the launcher strip, hide the tab');

  for (const theme of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme: theme });
    await page.setContent(`<style>${css}</style>${shell({})}`);
    await page.evaluate((t) => document.documentElement.setAttribute('data-theme', t), theme);
    const bg = await page.$eval('.tools-panel', (e) => getComputedStyle(e).backgroundColor);
    assert.ok(!/rgba\(.*, 0\)|transparent/.test(bg), `${theme}: the column paints ${bg}`);
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/tools-${theme}.png` });
  }
  console.log('ok   side panel: the column is opaque in light and dark');
} finally {
  await browser.close();
}
