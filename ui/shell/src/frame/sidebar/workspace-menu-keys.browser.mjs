// Runs from any directory: node ui/shell/src/frame/sidebar/workspace-menu-keys.browser.mjs
// The key hint beside a workspace in the switcher menu, with the real tokens.css and sidebar.css as static HTML (the rows are
// built the way WorkspaceMenuItem builds them). A 60-character name is cut with an ellipsis, the hint stays whole inside the
// row, and a row with a hint is no taller than one without. It cannot press keys through the real shell: the key behaviour is
// covered by workspaceJumpKeys.ui.test.ts and shortcuts.numpad.test.ts.
import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';

const css = await Promise.all(['ui/kit/src/tokens.css', 'ui/shell/src/sidebar.css'].map((p) => readFile(new URL(`../../../../../${p}`, import.meta.url), 'utf8')));
const long = 'Quarterly planning for the whole product organisation 2026';
const row = (name, hint, check) => `<button type="button" role="menuitem" class="mi ws-mi"><span class="mi-ic"></span><span class="t">${name}</span>${check ? '<span class="mi-ic">✓</span>' : ''}${hint ? `<span class="mi-k" aria-hidden="true">${hint}</span>` : ''}</button>`;
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' });
try {
  const page = await browser.newPage({ viewport: { width: 400, height: 400 } });
  await page.setContent(`<style>${css.join('\n')}</style><div style="width:284px;padding:6px;box-sizing:border-box"><div class="mini-menu-rows" role="menu">
    ${row('Home', '', false)}${row('Home', 'Ctrl+1', false)}${row(long, 'Ctrl+2', false)}${row(long, 'Ctrl+3', true)}${row('Projects', '', false)}</div></div>`);
  const rows = page.locator('.mini-menu-rows > .mi');
  const box = (loc) => loc.evaluate((e) => { const r = e.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, width: r.width, height: r.height }; });

  // A hint does not change the row's height.
  const plain = await box(rows.nth(0)), hinted = await box(rows.nth(1));
  assert.ok(Math.abs(plain.height - hinted.height) < 0.5, `a row with a key is as tall as one without (${plain.height} vs ${hinted.height})`);

  for (const i of [1, 2, 3]) {
    const r = await box(rows.nth(i)), k = await box(rows.nth(i).locator('.mi-k'));
    assert.ok(k.left >= r.left && k.right <= r.right && k.top >= r.top && k.bottom <= r.bottom, `row ${i}: the key sits fully inside the row`);
    assert.ok(k.width > 0 && k.height > 0, `row ${i}: the key is visible`);
    assert.ok(await rows.nth(i).locator('.mi-k').evaluate((e) => e.scrollWidth <= e.clientWidth + 1), `row ${i}: the key text is not cut`);
    assert.ok(Math.abs(r.height - plain.height) < 0.5, `row ${i}: a long name or a check does not make the row taller`);
  }

  // The long name gives way: it ends in an ellipsis and the key keeps its place at the right edge.
  for (const i of [2, 3]) {
    const t = rows.nth(i).locator('.t');
    assert.equal(await t.evaluate((e) => getComputedStyle(e).textOverflow), 'ellipsis');
    assert.ok(await t.evaluate((e) => e.scrollWidth > e.clientWidth), `row ${i}: the 60-character name is cut`);
  }
  const k2 = await box(rows.nth(2).locator('.mi-k')), k1 = await box(rows.nth(1).locator('.mi-k'));
  assert.ok(Math.abs(k2.right - k1.right) < 0.5, 'the key keeps the same right edge whatever the name length');
  console.log('workspace-menu-keys: ok');
} finally { await browser.close(); }
