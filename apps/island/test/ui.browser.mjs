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
        if (view === 'bar' && m.type === 'link.hello' && m.role === 'consumer') e.source.postMessage({ mini: 1, type: 'link.status', link: 'voice.session', state: 'up' }, '*');
      });
      document.body.innerHTML = '<iframe src="/" style="width:560px;height:440px;border:0"></iframe>';
    }, view);
    const frame = page.frameLocator('iframe');
    if (view === 'main') {
      const status = frame.getByRole('status');
      await status.waitFor();
      assert.equal(await status.textContent(), 'Checking whether Voice is available…', 'an unanswered link is not a missing app');
      assert.equal(await frame.getByRole('button', { name: 'Start voice' }).count(), 0);
      const reply = (value) => page.evaluate((value) => document.querySelector('iframe').contentWindow.postMessage({ mini: 1, type: 'link.status', link: 'voice.session', ...value }, location.origin), value);
      await reply({ state: 'down', reason: 'no_provider' });
      await status.getByText('No installed app offers Voice here, so the island shows activities only.', { exact: true }).waitFor();
      await reply({ state: 'down', reason: 'incompatible' });
      await status.getByText('This version of Voice is not compatible with the Island.', { exact: true }).waitFor();
      await reply({ state: 'up' });
      await frame.getByRole('button', { name: 'Start voice' }).click();
      await page.waitForFunction(() => window.messages.some((m) => m.type === 'link.call' && m.name === 'start'));
      assert.equal(await page.evaluate(() => window.messages.filter((m) => m.type === 'link.hello' && m.role === 'consumer').length), 1);
    } else {
      await frame.locator('.pill.idle').waitFor();
      // The pill is a glass capsule under Liquid Glass: nothing is reported in Classic, then one 32 px capsule with a drop shadow.
      assert.equal(await page.evaluate(() => window.messages.filter((m) => m.type === 'glass.panels').length), 0);
      const send = (material) => page.evaluate((material) => document.querySelector('iframe').contentWindow.postMessage({ mini: 1, type: 'theme', theme: 'light', ...(material ? { material } : {}) }, '*'), material);
      await send('liquid');
      await page.waitForFunction(() => window.messages.some((m) => m.type === 'glass.panels' && m.panels.length === 1));
      const [capsule] = await page.evaluate(() => window.messages.filter((m) => m.type === 'glass.panels' && m.panels.length === 1).at(-1).panels);
      assert.deepEqual({ id: capsule.id, h: capsule.h, radius: capsule.radius, depth: capsule.depth }, { id: 'pill', h: 32, radius: 16, depth: 1 });
      const idle = await frame.locator('.pill.idle').evaluate((el) => ({ color: getComputedStyle(el).color, ink: getComputedStyle(document.documentElement).getPropertyValue('--ink').trim(), bg: getComputedStyle(el.parentElement).backgroundColor }));
      assert.equal(idle.bg, 'rgba(0, 0, 0, 0)', 'the glass is the capsule surface');
      const probe = await frame.locator('.pill.idle').evaluate((el, ink) => { const p = document.createElement('i'); p.style.color = ink; el.append(p); const c = getComputedStyle(p).color; p.remove(); return c; }, idle.ink);
      assert.equal(idle.color, probe, 'the resting label is written in the full ink');
      await send();
      await page.waitForFunction(() => window.messages.filter((m) => m.type === 'glass.panels').at(-1).panels.length === 0);
      await page.evaluate(() => document.querySelector('iframe').contentWindow.postMessage({ mini: 1, type: 'island.state', v: 1, now: Date.now(), items: [{ key: 'test/a', id: 'a', appId: 'test', appName: 'Test', kind: 'progress', title: 'Downloading file', subtitle: 'Two of five', progress: .4, priority: 'normal', stale: false, seq: 1, actions: [{ id: 'pause', label: 'Pause' }] }], reduceMotion: false }, '*'));
      await page.evaluate(() => { document.querySelector('iframe').style.width = '140px'; });
      await frame.getByRole('button', { name: /Open activity/ }).click();
      await page.waitForFunction(() => window.messages.some((m) => m.type === 'island.dock' && m.w >= 420 && m.h > 48));
      await page.evaluate(() => { document.querySelector('iframe').style.width = '359px'; });
      const horizontal = await frame.locator('.card').evaluate((card) => {
        const frameWidth = innerWidth;
        const box = card.getBoundingClientRect();
        return box.left >= 0 && box.right <= frameWidth && [...card.querySelectorAll('.act, .x')].every((button) => { const r = button.getBoundingClientRect(); return r.left >= 0 && r.right <= frameWidth; });
      });
      assert.ok(horizontal, 'expanded activity controls fit when the shell clamps the frame to a narrow window');
      const dimensions = await frame.locator('.card').evaluate((card) => {
        const c = card.getBoundingClientRect();
        const a = card.querySelector('.act').getBoundingClientRect();
        return { cardBottom: c.bottom, actionBottom: a.bottom };
      });
      assert.ok(dimensions.actionBottom <= dimensions.cardBottom, 'action must fit inside the expanded card');
      await frame.getByRole('button', { name: 'Pause' }).click();
      await page.waitForFunction(() => window.messages.some((m) => m.type === 'island.act' && m.op === 'action' && m.action === 'pause'));
      await page.waitForFunction(() => { const reports = window.messages.filter((m) => m.type === 'island.dock'); return reports.at(-1)?.h <= 48 && reports.at(-1)?.w < 420; });
      await page.evaluate(() => document.querySelector('iframe').contentWindow.postMessage({ mini: 1, type: 'island.state', v: 1, now: Date.now(), items: [{ key: 'test/long', id: 'long', appId: 'test', appName: 'Test', kind: 'progress', title: 'Long activity title '.repeat(30), priority: 'normal', stale: false, seq: 2 }], reduceMotion: false }, '*'));
      await frame.getByRole('button', { name: /Open activity/ }).click();
      await frame.getByRole('button', { name: /Close activity/ }).click();
      await page.waitForFunction(() => { const reports = window.messages.filter((m) => m.type === 'island.dock'); return reports.at(-1)?.h <= 48 && reports.at(-1)?.w > 359; });
      // The card at rest: six rows and "Show 2 more"; a row shows its first action, the rest (Cancel, Dismiss, the details
      // toggle) appear on hover or keyboard focus; detail is open on the first row only and opens in place on the others.
      const simple = Array.from({ length: 7 }, (_, i) => ({ key: `test/s${i}`, id: `s${i}`, appId: 'test', appName: 'Test', kind: 'generic', title: `Entry ${i}`, priority: 'normal', stale: false, seq: 4 + i, ...(i === 0 ? { expanded: { body: 'Detail text' } } : {}) }));
      await page.evaluate((simple) => document.querySelector('iframe').contentWindow.postMessage({ mini: 1, type: 'island.state', v: 1, now: Date.now(), items: [{ key: 'test/a', id: 'a', appId: 'test', appName: 'Test', kind: 'progress', title: 'Downloading file', progress: .4, priority: 'normal', stale: false, seq: 3, actions: [{ id: 'pause', label: 'Pause' }, { id: 'cancel', label: 'Cancel' }] }, ...simple], reduceMotion: false }, '*'), simple);
      await frame.getByRole('button', { name: /Downloading file.*Open activity/ }).click();
      await frame.locator('.card').waitFor();
      assert.equal(await frame.locator('.row').count(), 6, 'the card shows six rows at rest');
      await frame.getByRole('button', { name: 'Show 2 more' }).click();
      await page.waitForFunction(() => document.querySelector('iframe').contentDocument.querySelectorAll('.row').length === 8);
      assert.equal(await frame.locator('.row-body').count(), 0, 'detail of the second row is closed at rest');
      await frame.getByRole('button', { name: 'Show details for Entry 0' }).click();
      await frame.locator('.row-body', { hasText: 'Detail text' }).waitFor();
      await frame.getByRole('button', { name: 'Hide details for Entry 0' }).waitFor();
      const quiet = (want) => page.waitForFunction((want) => {
        const d = document.querySelector('iframe').contentDocument;
        const row = d.querySelector('.row');
        const cancel = [...row.querySelectorAll('button')].find((b) => b.textContent === 'Cancel');
        return [cancel, row.querySelector('.x')].every((el) => d.defaultView.getComputedStyle(el).opacity === want);
      }, want);
      await page.mouse.move(900, 700);
      await quiet('0');
      await frame.locator('.row').first().hover();
      await quiet('1');
      await page.mouse.move(900, 700);
      await quiet('0');
      await frame.locator('.row').first().locator('.x').focus();
      await quiet('1');
      await frame.getByRole('button', { name: 'Cancel' }).click();
      await page.waitForFunction(() => window.messages.some((m) => m.type === 'island.act' && m.op === 'action' && m.action === 'cancel'));
      await frame.locator('.card').waitFor({ state: 'detached' });
      // Escape closes the open card, as it does for any dialog.
      await frame.getByRole('button', { name: /Open activity/ }).click();
      await frame.locator('.card').waitFor();
      await page.keyboard.press('Escape');
      await frame.locator('.card').waitFor({ state: 'detached' });
      // ... also when it comes the instant the card is in the document (before any passive effect or paint).
      const quick = await page.locator('iframe').evaluate((f) => new Promise((done) => {
        const doc = f.contentDocument, win = f.contentWindow;
        const seen = new MutationObserver(() => {
          if (!doc.querySelector('.card')) return;
          seen.disconnect();
          win.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
          setTimeout(() => done(!!doc.querySelector('.card')), 400);
        });
        seen.observe(doc.body, { childList: true, subtree: true });
        [...doc.querySelectorAll('button')].find((b) => /Open activity/.test(b.getAttribute('aria-label') || ''))?.click();
      }));
      assert.equal(quick, false, 'Escape sent as soon as the card appears closes it');
    }
  }
  console.log('Island browser regressions passed');
} finally {
  await browser.close();
}
