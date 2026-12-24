import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 1200, height: 700 } });
  await page.routeWebSocket('**/*', (ws) => ws.close());
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== process.env.TEST_BASE_URL) return route.abort();
    if (url.pathname.startsWith('/api/')) return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(url.pathname === '/api/v1/relay' ? { status: { state: 'stopped', sessions: 0 } } : url.pathname === '/api/v1/settings' ? {} : []) });
    return route.continue();
  });
  await page.goto(`${process.env.TEST_BASE_URL}/lab/band/index.html`);
  await page.waitForFunction(() => window.__lab);
  await page.evaluate(async () => {
    await (await import('/src/api/client.ts')).bootstrap();
    window.__lab.store.navigate('requests');
  });
  await page.getByRole('heading', { name: 'Requests', exact: true }).waitFor();
  await page.getByText('Nothing waiting', { exact: true }).waitFor();
  assert.ok(await page.getByText('When an app or the agent needs you', { exact: false }).isVisible(), 'empty queue explains where requests show up');
  assert.ok(await page.getByText('Nothing to decide', { exact: true }).isVisible(), 'detail pane prompts for a selection when nothing is open');
  // leaving the page and coming back keeps the empty state (no stale rows)
  await page.evaluate(() => { window.__lab.store.navigate('settings'); });
  await page.getByRole('heading', { name: 'General', exact: true }).waitFor();
  assert.equal(await page.getByText('Nothing waiting', { exact: true }).count(), 0, 'requests empty state is gone after navigating away');
  await page.evaluate(() => { window.__lab.store.navigate('requests'); });
  await page.getByText('Nothing waiting', { exact: true }).waitFor();
  console.log('Requests empty-state browser checks passed');
} finally {
  await browser.close();
}
