// The first week's "Suggested" group in a real browser: the real Palette and CSS through the harness's Vite server, the host's
// models answered "none". The empty bar leads with the step and "Not now"; Enter does the step and closes the bar; "Not now" takes
// the group away for good, also after the bar is opened again.
// Run through the shared harness: `pnpm --filter @mini/shell test:browser` (needs Chrome, CHROME_PATH).
import assert from "node:assert/strict";
import { chromium } from "playwright-core";

const BASE = process.env.TEST_BASE_URL;
assert.ok(BASE, "TEST_BASE_URL is set by the browser harness");
const FIXTURE = `${BASE}/first-week.fixture.html`;
const html = `<!doctype html><html><head><link rel="stylesheet" href="/src/../../kit/src/tokens.css"></head>
<body style="margin:0"><div id="root"></div><script type="module">
import { h, render } from "/@id/preact";
import { Palette } from "/src/frame/Palette.tsx";
import { wireFirstWeek, theWeekStep } from "/src/state/firstWeek.ts";
import { paletteOpen, route } from "/src/state/store.ts";
wireFirstWeek(() => false);
window.__lab = { paletteOpen, route, theWeekStep };
render(h(Palette, {}), document.getElementById("root"));
paletteOpen.value = true;
window.__ready = true;
</script></body></html>`;

const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH || undefined });
try {
  const page = await browser.newPage({ viewport: { width: 900, height: 700 } });
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.route(FIXTURE, (route) => route.fulfill({ contentType: "text/html", body: html }));
  await page.route("**/api/v1/dev/shell-token", (route) => route.fulfill({ json: { token: "lab" } }));
  await page.route("**/api/v1/models/providers", (route) => route.fulfill({ json: [] }));
  await page.route("**/api/v1/models/acp", (route) => route.fulfill({ json: [] }));
  await page.route("**/api/v1/**", (route) => (route.request().url().match(/models\/(providers|acp)$/) ? route.fallback() : route.fulfill({ status: 404, json: {} })));
  await page.goto(FIXTURE);
  await page.waitForFunction(() => window.__ready === true, null, { timeout: 15000 });
  const group = "[role='group'][aria-label='Suggested']";
  await page.waitForSelector(group, { timeout: 10000 });
  const titles = () => page.$$eval(`${group} .pal-item .a`, (els) => els.map((e) => e.textContent));
  assert.deepEqual(await titles(), ["Connect a model", "Hide: Connect a model"]);
  const box = await page.$eval(group, (el) => { const r = el.getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom, w: innerWidth, h: innerHeight }; });
  assert.ok(box.l >= 0 && box.r <= box.w && box.t >= 0 && box.b <= box.h, `the group stays inside the window: ${JSON.stringify(box)}`);

  // Not now: gone, and still gone when the bar is opened again.
  await page.click(`${group} .pal-item:has-text("Hide: Connect a model")`);
  await page.waitForSelector(group, { state: "detached", timeout: 5000 });
  await page.evaluate(() => { window.__lab.paletteOpen.value = false; });
  await page.waitForTimeout(100);
  await page.evaluate(() => { window.__lab.paletteOpen.value = true; });
  await page.waitForSelector(".pal-item", { timeout: 5000 });
  await page.waitForTimeout(300);
  assert.equal(await page.$(group), null, "Not now holds after the bar is reopened");
  assert.deepEqual(errors, []);
  console.log("firstWeek.browser: ok");
} finally {
  await browser.close();
}
