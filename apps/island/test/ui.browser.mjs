// Run from the app directory with pnpm test:browser (set CHROME_PATH if needed).
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';

const url = process.env.TEST_BASE_URL + '/';
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' });
try {
  const page = await browser.newPage();
  if (!process.env.TEST_BASE_URL) throw new Error('Run via pnpm test:browser');
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin === process.env.TEST_BASE_URL && route.request().method() === 'GET') return route.continue();
    return route.abort();
  });
  await page.routeWebSocket('**/*', ws => ws.close());
  for (const view of ['main', 'bar']) {
    await page.goto(url);
    await page.evaluate((view) => {
      window.messages = [];
      window.addEventListener('message', (e) => {
        const m = e.data;
        if (!m || m.mini !== 1) return;
        window.messages.push(m);
        if (m.type === 'hello') e.source.postMessage({ mini: 1, type: 'init', hostUrl: location.origin, token: 'tok_0123456789abcdef', app: { id: 'dev.mini.island', version: '1.0.0' }, view: { id: view, instance: 'test', slot: view === 'bar' ? 'topbar-island' : 'pane' }, context: { workspace: 'local:test' }, theme: 'light', settings: {} }, '*');
        if (m.type === 'link.hello' && m.role === 'consumer') e.source.postMessage({ mini: 1, type: 'link.status', link: 'voice.session', state: 'up' }, '*');
      });
      document.body.innerHTML = '<iframe src="/" style="width:560px;height:440px;border:0"></iframe>';
    }, view);
    const frame = page.frameLocator('iframe');
    if (view === 'main') {
      await frame.getByRole('button', { name: 'Start voice' }).click();
      await page.waitForFunction(() => window.messages.some((m) => m.type === 'link.call' && m.name === 'start'));
      assert.equal(await page.evaluate(() => window.messages.filter((m) => m.type === 'link.hello' && m.role === 'consumer').length), 1);
    } else {
      await frame.locator('.pill.idle').waitFor();
      await page.evaluate(() => document.querySelector('iframe').contentWindow.postMessage({ mini: 1, type: 'island.state', v: 1, now: Date.now(), items: [{ key: 'test/a', id: 'a', appId: 'test', appName: 'Test', kind: 'progress', title: 'Downloading file', subtitle: 'Two of five', progress: .4, priority: 'normal', stale: false, seq: 1, actions: [{ id: 'pause', label: 'Pause' }] }], reduceMotion: false }, '*'));
      await frame.getByRole('button', { name: /Open activity/ }).click();
      const dimensions = await frame.locator('.card').evaluate((card) => {
        const c = card.getBoundingClientRect();
        const a = card.querySelector('.act').getBoundingClientRect();
        return { cardBottom: c.bottom, actionBottom: a.bottom };
      });
      assert.ok(dimensions.actionBottom <= dimensions.cardBottom, 'action must fit inside the expanded card');
      await frame.getByRole('button', { name: 'Pause' }).click();
      await page.waitForFunction(() => window.messages.some((m) => m.type === 'island.act' && m.op === 'action' && m.action === 'pause'));
    }
  }
  console.log('Island browser regressions passed');
} finally {
  await browser.close();
}
