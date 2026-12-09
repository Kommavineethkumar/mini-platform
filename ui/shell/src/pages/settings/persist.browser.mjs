import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true });
try {
  const context = await browser.newContext({ viewport: { width: 1200, height: 700 } });
  const page = await context.newPage();
  await page.routeWebSocket('**/*', (ws) => ws.close());
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== process.env.TEST_BASE_URL) return route.abort();
    if (url.pathname.startsWith('/api/')) return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(url.pathname === '/api/v1/relay' ? { status: { state: 'stopped', sessions: 0 } } : url.pathname === '/api/v1/settings' ? { 'appearance.look': 'liquid' } : []) });
    return route.continue();
  });
  const open = async () => {
    await page.goto(`${process.env.TEST_BASE_URL}/lab/band/index.html`);
    await page.waitForFunction(() => window.__lab);
    await page.evaluate(async () => {
      await (await import('/src/api/client.ts')).bootstrap();
      window.__lab.store.navigate('settings');
    });
    await page.getByRole('heading', { name: 'General', exact: true }).waitFor();
    await page.getByRole('button', { name: 'Appearance', exact: true }).click();
    await page.getByRole('heading', { name: 'Appearance', exact: true }).waitFor();
  };
  const fontSize = () => page.evaluate(() => getComputedStyle(document.documentElement).fontSize + '|' + (document.documentElement.getAttribute('data-density') ?? ''));
  await open();
  const before = await fontSize();
  const group = page.locator('[aria-label="Text size"]');
  await group.getByRole('tab', { name: 'Larger', exact: true }).or(group.getByRole('button', { name: 'Larger', exact: true })).click();
  const after = await fontSize();
  const stored = await page.evaluate(() => JSON.stringify(Object.entries(localStorage)));
  assert.match(stored, /larger/i, `text size choice is stored locally: ${stored}`);
  await open();
  const reopened = await group.getByText('Larger', { exact: true }).evaluate((el) => (el.closest('[aria-checked],[aria-pressed],[aria-selected]') ?? el).outerHTML);
  assert.match(reopened, /aria-(checked|pressed|selected)="true"/, `Larger is still selected after reload: ${reopened}`);
  console.log('Settings persistence checks passed', { before, after });
} finally {
  await browser.close();
}
