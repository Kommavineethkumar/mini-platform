import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true });
try {
  for (const width of [280, 375, 621, 1100]) {
    const page = await browser.newPage({ viewport: { width, height: 700 } });
    await page.route('**/*', (route) => new URL(route.request().url()).origin === process.env.TEST_BASE_URL ? route.continue() : route.abort());
    await page.routeWebSocket('**/*', (ws) => ws.close());
    await page.goto(`${process.env.TEST_BASE_URL}/lab/index.html?few=6`);
    await page.waitForFunction(() => window.__ready === true);
    await page.getByRole('button', { name: 'Edit', exact: true }).click();
    await page.locator('.dash-body > .cat').waitFor();
    const sizes = await page.locator('.dash-body').evaluate((body) => {
      const cat = body.querySelector('.cat').getBoundingClientRect();
      const grid = body.querySelector('.grid').getBoundingClientRect();
      return { direction: getComputedStyle(body).flexDirection, catalogWidth: cat.width, gridWidth: grid.width };
    });
    assert.ok(sizes.gridWidth >= (width <= 621 ? width - 40 : 500), JSON.stringify(sizes));
    assert.equal(sizes.direction, width <= 621 ? 'column' : 'row');
    const previewFits = await page.locator('.cat-card:has(.cat-pv)').first().evaluate((card) => {
      const preview = card.querySelector('.cat-pv').getBoundingClientRect(), bounds = card.getBoundingClientRect();
      return preview.left >= bounds.left && preview.right <= bounds.right;
    });
    assert.ok(previewFits, `catalog preview fits its card at ${width}px`);
    const before = await page.evaluate(() => window.__dash.doc.value.items.length);
    await page.locator('.cat-card[data-ok="1"] button[aria-label^="Add "]').first().click();
    await page.waitForFunction((count) => window.__dash.doc.value.items.length === count + 1, before);
    const grab = page.locator('.cat-card[data-ok="1"] .cat-grab').first();
    await grab.scrollIntoViewIfNeeded();
    const points = await page.evaluate(() => {
      const a = document.querySelector('.cat-card[data-ok="1"] .cat-grab').getBoundingClientRect();
      const c = document.querySelector('.cat').getBoundingClientRect();
      const g = document.querySelector('.grid').getBoundingClientRect();
      const s = document.querySelector('.dash-body > .scroll').getBoundingClientRect();
      return { from: { x: (a.left + a.right) / 2, y: (Math.max(a.top, c.top) + Math.min(a.bottom, c.bottom)) / 2 }, to: { x: (g.left + g.right) / 2, y: (Math.max(g.top, s.top) + Math.min(g.bottom, s.bottom)) / 2 } };
    });
    await page.mouse.move(points.from.x, points.from.y);
    await page.mouse.down();
    await page.mouse.move(points.to.x, points.to.y, { steps: 8 });
    await page.mouse.up();
    await page.waitForFunction((count) => window.__dash.doc.value.items.length === count + 2, before);
    await page.getByRole('button', { name: 'Add widget', exact: true }).click();
    assert.equal(await page.locator('.cat').count(), 0);
    await page.getByRole('button', { name: 'Add widget', exact: true }).click();
    await page.getByRole('button', { name: 'Done', exact: true }).click();
    assert.equal(await page.locator('.cat').count(), 0);
    await page.close();
  }
  console.log('Dashboard responsive catalog checks passed');
} finally { await browser.close(); }
