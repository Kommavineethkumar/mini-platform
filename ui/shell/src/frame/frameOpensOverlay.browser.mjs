// The ?perf=1 app-open table in a real browser: drawn from the real component and CSS through the harness's Vite server, it
// sits inside the window over the page, wraps nothing, shows the click-based columns, and goes away on Hide.
// Run through the shared harness: `pnpm --filter @mini/shell test:browser` (needs Chrome, CHROME_PATH).
import assert from "node:assert/strict";
import { chromium } from "playwright-core";

const BASE = process.env.TEST_BASE_URL;
assert.ok(BASE, "TEST_BASE_URL is set by the browser harness");
const FIXTURE = `${BASE}/frame-opens-overlay.fixture.html`;
const html = `<!doctype html><html><head><link rel="stylesheet" href="/src/../../kit/src/tokens.css"></head>
<body style="margin:0"><div id="root"></div><script type="module">
import { h, render } from "/@id/preact";
import { FrameOpensOverlay } from "/src/frame/FrameOpensOverlay.tsx";
import { frameOpens } from "/src/state/frameTiming.ts";
frameOpens.value = [
  { app: "mail", instance: "a", prewarmed: false, ok: true, loadMs: 40, readyMs: 90, shownToReadyMs: 12, askToShownMs: 14, askToReadyMs: 101 },
  { app: "notes", instance: "b", prewarmed: true, ok: false, loadMs: null, readyMs: 3000, shownToReadyMs: null, askToShownMs: null, askToReadyMs: null },
];
render(h(FrameOpensOverlay, { on: true }), document.getElementById("root"));
window.__ready = true;
</script></body></html>`;

const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH || undefined });
try {
  const page = await browser.newPage({ viewport: { width: 400, height: 300 } });
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.route(FIXTURE, (route) => route.fulfill({ contentType: "text/html", body: html }));
  await page.goto(FIXTURE);
  await page.waitForFunction(() => window.__ready === true, null, { timeout: 15000 });
  const box = await page.evaluate(() => {
    const r = document.querySelector(".fo-overlay").getBoundingClientRect();
    const rows = [...document.querySelectorAll(".fo-table tbody tr")].map((tr) => [...tr.children].map((c) => c.textContent));
    const heads = [...document.querySelectorAll(".fo-table thead th")].map((c) => c.textContent);
    return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, w: innerWidth, h: innerHeight, rows, heads, pos: getComputedStyle(document.querySelector(".fo-overlay")).position };
  });
  assert.equal(box.pos, "fixed");
  assert.ok(box.left >= 0 && box.right <= box.w && box.top >= 0 && box.bottom <= box.h, `the table stays inside the window: ${JSON.stringify(box)}`);
  assert.deepEqual(box.heads, ["App", "Ask to shown", "Load (from create)", "Ready (from ask)", "Result"]);
  assert.deepEqual(box.rows, [["notes (warm)", "–", "–", "3000", "failed"], ["mail", "14", "40", "101", "ready"]]);
  await page.getByRole("button", { name: "Hide" }).click();
  assert.equal(await page.locator(".fo-overlay").count(), 0, "Hide removes the table");
  assert.deepEqual(errors, []);
  console.log("ok frame opens overlay: inside the window, click-based columns, Hide");
} finally {
  await browser.close();
}
