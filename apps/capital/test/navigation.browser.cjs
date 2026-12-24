const { chromium } = require('playwright-core');
const assert = require('node:assert/strict');

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 375, height: 700 } });
    await page.route('**/*', (route) => {
      const url = new URL(route.request().url());
      return url.origin === process.env.TEST_BASE_URL && route.request().method() === 'GET' ? route.continue() : route.abort();
    });
    await page.routeWebSocket('**/*', (ws) => ws.close());
    await page.route('**/sdk/js/src/index.ts', (route) => route.fulfill({ contentType: 'text/javascript', body: `
      export const mini = { context: { workspace: 'fixture' }, view: { params: {} }, ui: { setTitle() {} },
        ready: async () => {}, on: () => () => {},
        call: async () => ({ hours: [], backlog: [], tasks: [] }) };
    ` }));
    await page.goto(process.env.TEST_BASE_URL);
    await page.getByRole('button', { name: 'More', exact: true }).click(); // nothing kept yet: the rarer sections wait here
    for (const dark of [false, true]) {
      await page.evaluate((dark) => { document.documentElement.dataset.material = 'liquid'; document.documentElement.classList.toggle('dark', dark); }, dark);
      const within = await page.locator('nav.sections').evaluate((nav) => {
        const r = nav.getBoundingClientRect();
        return [...nav.querySelectorAll('button')].map((b) => { const x = b.getBoundingClientRect(); return { label: b.textContent, fits: x.left >= r.left && x.right <= r.right }; });
      });
      assert.ok(within.every((b) => b.fits), `all section buttons must be visible: ${JSON.stringify(within)}`);
      await page.getByRole('button', { name: 'History & backup' }).click();
      await page.getByRole('heading', { name: 'History & backup' }).waitFor();
      await page.getByRole('button', { name: 'Today', exact: true }).click();
    }
    console.log('Capital narrow navigation checks passed');
  } finally { await browser.close(); }
})().catch((err) => { console.error(err); process.exitCode = 1; });
