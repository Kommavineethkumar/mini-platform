// Rotation (section C).
const assert = require('node:assert/strict');
const { run } = require('./browser-kit.cjs');

run('rotation', async ({ page, openDoc, goto, readerInfo, topPage, topOf, until, rotateMenu, DEEP, turned, afterTurn }) => {
  // ---- C. rotation --------------------------------------------------------------------------------------------
  await openDoc('docs/long.pdf', DEEP);
  await goto(DEEP);
  await topOf(DEEP);
  await until(`page ${DEEP} to show its picture`, (k) => window.__v.sharp(k), DEEP);
  // (10) right, then left: the reported page and the page under the top stay; the box swaps its sides; the text lines up.
  // "Page n" is set near the top-left of the unrotated page (72, 700 of 612 × 792 pt), so turned right it sits top-right.
  const c0 = await turned(DEEP);
  for (const [item, side] of [['Rotate right', 'right'], ['Rotate left', 'left']]) {
    const before = await turned(DEEP);
    await rotateMenu(item);
    const after = await afterTurn(`page ${DEEP} to be redrawn turned ${side}`, DEEP, before, true);
    assert.equal((await readerInfo()).page, DEEP, `${item} keeps page ${DEEP} reported`);
    assert.equal(await topPage(), DEEP, `${item} keeps page ${DEEP} under the top of the pane`);
    assert.ok(after.layer <= 1, `${item}: the text layer covers the page box (${after.layer} px off)`);
    assert.ok(after.line.y < 0.5 && (side === 'right' ? after.line.x > 0.5 : after.line.x < 0.5), `${item}: "Page ${DEEP}" sits ${side === 'right' ? 'top-right' : 'top-left'} ${JSON.stringify(after)}`);
  }
  assert.ok(Math.abs((await turned(DEEP)).w - c0.w) < 0.05, 'right then left is back to the unrotated box');
  // (11) Shift+R turns right like the menu item; plain r is the reading view's key and never rotates
  await page.evaluate(() => document.activeElement?.blur());
  const before11 = await turned(DEEP);
  await page.keyboard.press('Shift+R');
  const after11 = await afterTurn(`Shift+R to redraw page ${DEEP} turned right`, DEEP, before11, true);
  assert.equal((await readerInfo()).page, DEEP, `Shift+R keeps page ${DEEP} reported`);
  assert.equal(await topPage(), DEEP, `Shift+R keeps page ${DEEP} under the top of the pane`);
  assert.ok(after11.layer <= 1 && after11.line.x > 0.5 && after11.line.y < 0.5, `Shift+R turns the text with the page ${JSON.stringify(after11)}`);
  await page.keyboard.press('r'); // plain r is the reading view's key
  await page.waitForSelector('article.reflow', { timeout: 10000 });
  await page.keyboard.press('r'); // and back to the page view with the same key
  await page.waitForSelector('article.reflow', { state: 'detached', timeout: 10000 });
  assert.equal(await page.evaluate(() => document.querySelector('.reader').dataset.view), 'page', 'r again goes back to the page view');
  await topOf(DEEP);
  await afterTurn(`page ${DEEP} to be shown again after r`, DEEP, after11, false);
  assert.equal((await readerInfo()).page, DEEP, `back from the reading view, page ${DEEP} is reported`);
  assert.equal(await topPage(), DEEP, `back from the reading view, page ${DEEP} is under the top of the pane`);
  await page.waitForTimeout(400); // proves no rotation arrives late
  assert.ok(Math.abs((await turned(DEEP)).w - after11.w) < 0.05, 'plain r does not rotate');
  await rotateMenu('Rotate left');
  await afterTurn(`page ${DEEP} to be redrawn unrotated`, DEEP, after11, true);
});
