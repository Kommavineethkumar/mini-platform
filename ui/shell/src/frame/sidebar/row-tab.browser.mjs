// Runs from any directory: node ui/shell/src/frame/sidebar/row-tab.browser.mjs
// A sidebar row's Snooze and Close buttons are drawn only while the row is hovered or has focus. Tab reached them (the row's own
// button had focus, so they were drawn) and Shift+Tab skipped them (the row before had neither, so they were display: none).
// Real key presses, the real sidebar.css: both directions must stop on the same controls, in reverse.
import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';

const css = await Promise.all(['ui/kit/src/tokens.css', 'ui/shell/src/sidebar.css'].map((p) => readFile(new URL(`../../../../../${p}`, import.meta.url), 'utf8')));
const row = (n) => `<div class="sb-item" data-kind="tab" data-entry="tab:${n}"><button class="sb-r" aria-label="Open ${n}"><span class="sb-fw" style="width:16px;height:16px"></span><span class="t">${n}</span><span class="sb-right"></span></button>
  <span class="sb-hov"><button class="sb-x" aria-label="Snooze ${n}">z</button><button class="sb-x" aria-label="Close ${n}">x</button></span></div>`;
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' });
try {
  const page = await browser.newPage({ viewport: { width: 400, height: 400 } });
  await page.setContent(`<style>${css.join('\n')}</style><div class="shell"><aside class="sidebar"><nav class="sb-scroll"><button id="before">before</button>${row('a')}${row('b')}${row('c')}<button id="after">after</button></nav></aside></div>`);
  const name = () => page.evaluate(() => document.activeElement?.getAttribute('aria-label') || document.activeElement?.id || document.activeElement?.tagName);
  const visit = async (key, from, n) => { await page.focus(from); const out = []; for (let i = 0; i < n; i++) { await page.keyboard.press(key); out.push(await name()); } return out; };
  const forward = await visit('Tab', '#before', 11);
  const backward = await visit('Shift+Tab', '#after', 11);
  const want = ['Open a', 'Snooze a', 'Close a', 'Open b', 'Snooze b', 'Close b', 'Open c', 'Snooze c', 'Close c', 'after', 'BODY'];
  assert.deepEqual(forward.slice(0, 10), want.slice(0, 10), 'Tab visits each row, then its Snooze and Close');
  assert.deepEqual(backward.slice(0, 10), ['Close c', 'Snooze c', 'Open c', 'Close b', 'Snooze b', 'Open b', 'Close a', 'Snooze a', 'Open a', 'before'], 'Shift+Tab visits the same stops, in reverse');
  // At rest they are not drawn and take no press: a click on the row's right side lands on the row.
  await page.mouse.move(380, 390);
  await page.evaluate(() => document.activeElement?.blur());
  const rest = await page.evaluate(() => { const x = document.querySelector('.sb-hov .sb-x'); return { opacity: getComputedStyle(x.parentElement).opacity, hit: document.elementFromPoint(x.getBoundingClientRect().x + 4, x.getBoundingClientRect().y + 4)?.closest('button')?.className }; });
  assert.equal(rest.opacity, '0', 'not drawn at rest');
  assert.notEqual(rest.hit, 'sb-x', 'a hidden Snooze takes no press');
  // Session rows use the same keyboard actions but keep the badge's space reserved.
  const first = page.locator('.sb-item').first();
  await first.evaluate(row => { row.dataset.kind = 'session'; });
  const styles = () => first.evaluate(row => {
    const actions = getComputedStyle(row.querySelector('.sb-hov'));
    return [actions.opacity, actions.pointerEvents, getComputedStyle(row.querySelector('.sb-right')).visibility];
  });
  await page.focus('#before');
  await page.keyboard.press('Tab');
  assert.deepEqual(await styles(), ['1', 'auto', 'hidden']);
  await page.keyboard.press('Tab');
  assert.deepEqual(await styles(), ['1', 'auto', 'hidden']);
  await page.focus('#after');
  assert.deepEqual(await styles(), ['0', 'none', 'visible']);
  await first.hover();
  assert.deepEqual(await styles(), ['1', 'auto', 'hidden']);
  await page.mouse.move(380, 390);
  await first.evaluate(row => { row.dataset.kind = 'tab'; });
  const positions = (selected) => page.evaluate((index) => {
    const rows = [...document.querySelectorAll('.sb-item')];
    rows.forEach((row, i) => { row.classList.toggle('sel', i === index); });
    return rows.map(row => ['.sb-fw', '.t'].map(selector => row.querySelector(selector).getBoundingClientRect().left));
  }, selected);
  const initial = await positions(-1);
  for (const selected of [0, 1, 2, 0]) {
    assert.deepEqual(await positions(selected), initial, 'switching tabs keeps favicon and title aligned');
  }
  console.log('ok   sidebar row: Tab and Shift+Tab stop on the same controls');
} finally { await browser.close().catch(() => {}); }
