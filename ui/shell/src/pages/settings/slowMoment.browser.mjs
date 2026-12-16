// "Record a slow moment" in a real Chromium: Diagnostics › More options, Record, the countdown, Stop and save, and one download
// named mini-slow-moment-*.json. The host is stubbed (System Monitor answers a snapshot), the clock is a fake one, and the
// button must stay inside its row on a phone-width window.
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 400, height: 800 }, acceptDownloads: true });
  await page.routeWebSocket('**/*', (ws) => ws.close());
  const asked = [];
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== process.env.TEST_BASE_URL) return route.abort();
    if (url.pathname === '/api/v1/actions/invoke') {
      asked.push(JSON.parse(route.request().postData() ?? '{}').action);
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ status: 'ok', invocation: 'inv', output: { cpuPercent: 21.5, memoryBytes: 900000000, diskBytes: 1, processes: 9, uptimeMs: 1000, groups: [{ name: 'Mini', cpuPercent: 12, memoryBytes: 400000000, processes: 4 }], health: 'ok', note: '' } }) });
    }
    if (url.pathname.startsWith('/api/')) return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(url.pathname === '/api/v1/relay' ? { status: { state: 'stopped', sessions: 0 } } : url.pathname === '/api/v1/settings' ? {} : []) });
    return route.continue();
  });
  await page.goto(`${process.env.TEST_BASE_URL}/lab/band/index.html`);
  await page.waitForFunction(() => window.__lab);
  await page.evaluate(async () => {
    await (await import('/src/api/client.ts')).bootstrap();
    window.__lab.store.apps.value = [{ id: 'dev.mini.sysmon', version: '1.1.1', enabled: true, source: 'local', scope: { kind: 'user' }, manifest: { name: 'System Monitor', category: 'system', capabilities: [], views: [] } }];
    window.__lab.store.openCore('settings', 'diagnostics', { section: 'diagnostics' });
  });

  const summary = page.locator('summary', { hasText: 'More options · slow-moment recording' });
  await summary.waitFor();
  const row = page.locator('[data-setting="slow-moment"]');
  assert.equal(await row.isVisible(), false, 'the row waits under More options');
  await summary.click();
  await row.waitFor();
  const record = page.getByRole('button', { name: 'Record 30 seconds' });
  await record.waitFor();
  assert.deepEqual(asked, [], 'nothing is read before the press');

  // From here the clock is a fake one that only moves when the test says.
  await page.clock.install({ time: new Date(2026, 11, 16, 14, 30, 0) });
  await record.click();
  await page.getByRole('button', { name: 'Stop and save' }).waitFor();
  assert.equal(await page.evaluate(() => document.activeElement?.textContent?.includes('Stop and save')), true, 'keyboard focus stays on the row\'s button after Record, so Stop is one key away');
  // biome-ignore lint/performance/useDomNodeTextContent: Playwright's locator innerText reads the rendered text, which is what the person sees
  assert.match(await row.innerText(), /Recording\. Do the thing that feels slow\. \d+ seconds? left\./);
  // Each answer comes over a real connection, so the fake clock moves two seconds at a time and waits for the answer.
  const until = async (n) => { for (let i = 0; i < 200 && asked.length < n; i++) await page.waitForTimeout(25); };
  await until(1);
  for (let n = 2; n <= 6; n++) { await page.clock.runFor(2000); await until(n); }
  // biome-ignore lint/performance/useDomNodeTextContent: Playwright's locator innerText reads the rendered text, which is what the person sees
  assert.match(await row.innerText(), /\b(19|20|21) seconds left/, 'the countdown follows the clock');
  assert.ok(asked.length === 6 && asked.every((a) => a === 'sysmon.snapshot.v1'), `System Monitor was asked every 2 seconds: ${asked.length}`);

  const fits = await row.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const b = [...el.querySelectorAll('button')].find((x) => x.textContent.includes('Stop and save')).getBoundingClientRect();
    return { rowRight: r.right, buttonLeft: b.left, buttonRight: b.right, width: window.innerWidth };
  });
  assert.ok(fits.buttonLeft >= 0 && fits.buttonRight <= fits.rowRight + 1 && fits.rowRight <= fits.width, `the button stays inside the card at 400 px: ${JSON.stringify(fits)}`);

  const downloading = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Stop and save' }).click();
  const file = await downloading;
  assert.equal(file.suggestedFilename(), 'mini-slow-moment-2026-12-16-1430.json');
  await page.getByText('Saved mini-slow-moment-2026-12-16-1430.json to your downloads.').waitFor();
  assert.ok(await page.getByRole('button', { name: 'Record again' }).isVisible());
  assert.equal(await page.evaluate(() => document.activeElement?.textContent?.includes('Record again')), true, 'keyboard focus is still on the row\'s button after saving');
  const path = await file.path();
  const { readFileSync } = await import('node:fs');
  const saved = JSON.parse(readFileSync(path, 'utf8'));
  assert.equal(saved.kind, 'mini-slow-moment');
  assert.ok(saved.samples.length >= 5 && saved.samples[0].memoryBytes === 900000000, 'the file holds the samples');
  assert.equal(saved.note, 'This file describes Mini only.');
} finally {
  await browser.close();
}
