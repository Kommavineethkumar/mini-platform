import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';

// Moving day: a person who picks Chrome gets a working Bookmarks box that takes a bookmarks file; the other boxes keep their reason.
const CHROME_FILE = JSON.stringify({
  roots: { bookmark_bar: { type: 'folder', name: 'Bookmarks bar', children: [{ type: 'url', name: 'Example', url: 'https://example.com/', date_added: '13300000000000000' }] }, other: { type: 'folder', name: 'Other bookmarks', children: [] } },
  checksum: 'x', version: 1, sync_metadata: 'ignored'
});

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
  await page.routeWebSocket('**/*', (ws) => ws.close());
  const sent = [];
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== process.env.TEST_BASE_URL) return route.abort();
    if (url.pathname === '/api/v1/actions/invoke') {
      const body = JSON.parse(route.request().postData() || '{}');
      sent.push(body);
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ status: 'ok', invocation: 'i1', output: { recognized: true, found: 1, added: 1, duplicates: 0, overCap: 0, newFolders: 1, batch: null } }) });
    }
    if (url.pathname.startsWith('/api/')) {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(url.pathname === '/api/v1/relay' ? { status: { state: 'stopped', sessions: 0 } } : []) });
    }
    return route.continue();
  });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(`${process.env.TEST_BASE_URL}/lab/band/index.html`);
  await page.waitForFunction(() => window.__lab);
  await page.evaluate(async () => {
    await (await import('/src/api/client.ts')).bootstrap();
    (await import('/src/state/labSignals.ts')).labMoving.value = true;
    (await import('/src/state/store.ts')).apps.value = [{ id: 'dev.mini.browser', enabled: true, scope: { kind: 'local' }, manifest: { id: 'dev.mini.browser', name: 'Browser', actions: [{ id: 'browser.bookmarks.import.v1' }], views: [], capabilities: [] } }];
    window.__lab.store.navigate('moving');
  });
  await page.getByRole('heading', { name: 'Move in from another browser' }).waitFor();
  await page.getByRole('tab', { name: 'Chrome', exact: true }).click();

  const bookmarks = page.locator('.mv-box[data-kind="bookmarks"]');
  await bookmarks.waitFor();
  const choose = bookmarks.getByRole('button', { name: 'Choose a file…' });
  assert.equal(await choose.isEnabled(), true, 'the Chrome Bookmarks box can take a file');
  assert.match(await page.locator('.mv-fine').textContent(), /In Chrome, open the Bookmark manager/, 'the page says how to get the file from Chrome');
  for (const kind of ['passwords', 'cookies']) {
    const box = page.locator(`.mv-box[data-kind="${kind}"]`);
    assert.equal(await box.getAttribute('data-state'), 'unavailable', `${kind} stay disabled`);
  }

  await bookmarks.locator('input[type="file"]').setInputFiles({ name: 'Bookmarks', mimeType: 'application/json', buffer: Buffer.from(CHROME_FILE) });
  // The page accepts the file and asks the Browser app for a dry run, sending the slimmed JSON (no checksum or sync data).
  await page.getByText(/1 bookmark/).first().waitFor({ timeout: 15000 });
  const dry = sent.find((r) => r.action === 'browser.bookmarks.import.v1' && r.input?.dryRun);
  assert.ok(dry, 'the file is sent to the Browser app for a dry run');
  assert.ok(!/sync_metadata|checksum/.test(dry.input.html), 'the file is slimmed before it is sent');
  assert.match(dry.input.html, /example\.com/);
  assert.deepEqual(errors, [], 'the page threw no errors');
} finally {
  await browser.close();
}
