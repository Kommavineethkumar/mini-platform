// Run from anywhere: node ui/shell/src/frame/sidebar/sidebar-geometry.browser.mjs (the stylesheets are read relative to this file).
import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';

const css = await Promise.all(['../../../../kit/src/tokens.css', '../../sidebar.css'].map(p => readFile(new URL(p, import.meta.url), 'utf8')));
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' });
try {
  const page = await browser.newPage({ reducedMotion: 'reduce' });
  await page.setContent(`<style>${css.join('\n')}</style><div class="sidebar"><div class="sb-scroll"><div class="sb-item" id="row"><button class="sb-r"><span class="t">Entry</span><span class="sb-right">2</span></button><span class="sb-hov"><button class="sb-x">Close</button></span></div><div class="sb-item sel" id="selected"><button class="sb-r" aria-current="true">Selected</button></div><div class="sb-item" style="--l: 1"><button class="sb-r" id="nested">Nested</button></div></div><button class="upd-btn">Update</button><div class="sb-grip"></div></div>`);
  await page.addStyleTag({ content: ':root { --sbw: 250px; --dur-fast: 0s; --dur-base: 0s; --dur-layout: 0s; }' });
  const get = (selector, property) => page.$eval(selector, (e, p) => getComputedStyle(e)[p], property);
  for (const dark of [false, true]) for (const glass of [false, true]) {
    await page.evaluate(({ dark, glass }) => { document.documentElement.classList.toggle('dark', dark); document.querySelector('.sidebar').classList.toggle('glass', glass); }, { dark, glass });
    await page.mouse.move(500, 500);
    const row = page.locator('#row');
    assert.equal((await row.boundingBox()).height, 32);
    assert.equal((await page.locator('#row .sb-r').boundingBox()).height, 32);
    assert.equal(await get('#nested', 'paddingLeft'), '24px');
    assert.equal(await get('#row .sb-r', 'cursor'), 'default');
    assert.equal(await get('.upd-btn', 'cursor'), 'default');
    assert.equal(await get('.sb-grip', 'cursor'), 'col-resize');
    const idle = await get('#row', 'backgroundColor');
    const selected = await get('#selected', 'backgroundColor');
    await row.hover();
    const hover = await get('#row', 'backgroundColor');
    assert.notEqual(hover, idle);
    assert.notEqual(hover, selected);
    assert.equal(await get('#row .sb-hov', 'display'), 'flex');
    await page.mouse.down();
    assert.notEqual(await get('#row', 'backgroundColor'), hover);
    await page.mouse.up();
    await page.mouse.move(500, 500);
    await page.locator('#selected .sb-r').focus();
    // ee970b321: the row's Close stays in the tab order while unseen (opacity, not display: none), so Shift+Tab from the next row lands on it,
    // draws it, and one more Shift+Tab reaches the row's own button.
    await page.keyboard.press('Shift+Tab');
    assert.equal(await page.evaluate(() => document.activeElement.className), 'sb-x');
    assert.equal(await get('#row .sb-hov', 'display'), 'flex');
    assert.equal(await get('#row .sb-hov', 'opacity'), '1');
    assert.equal(await get('#row .sb-hov', 'pointerEvents'), 'auto');
    await page.keyboard.press('Shift+Tab');
    assert.equal(await page.evaluate(() => document.activeElement.className), 'sb-r');
    assert.equal(await get('#row .sb-r', 'outlineStyle'), 'solid');
    assert.equal(await get('#row .sb-hov', 'display'), 'flex');
    assert.equal(await get('#row .sb-hov', 'opacity'), '1');
    await row.evaluate(e => e.dataset.drop = 'into');
    assert.notEqual(await get('#row', 'boxShadow'), 'none');
    await row.evaluate(e => delete e.dataset.drop);
  }
  console.log('Sidebar geometry and state checks passed (light/dark × solid/glass, reduced motion).');
} finally { await browser.close(); }
