// CHROME="$(node tools/chrome-path.mjs)" PACKAGES="$PWD/packages" node tools/performance/browser-sidebar.mjs
// Measure sidebar selection and removal, not page load. The site, profile and tabs are disposable.
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { resolve } from "node:path";
import { chromium } from "playwright-core";
import { startRealHost } from "../e2e/lib.mjs";
import { CHROME, stats } from "./browser-frame-lib.mjs";

const appId = "dev.mini.browser";
const rate = Number(process.env.CPU_RATE ?? 4);
const count = 500;
const titleOf = i => i === 498 ? "Reference" : `Fixture ${i}`;
const site = createServer((req, res) => {
  res.setHeader("Content-Type", "text/html");
  res.end(`<!doctype html><title>${titleOf(Number(req.url.slice(1)))}</title><h1>Local</h1>`);
});
let host, browser;
try {
  site.listen(0, "127.0.0.1");
  await once(site, "listening");
  host = await startRealHost(resolve(process.env.MINI_E2E_BINARY ?? "target/release/mini"), process.env.PACKAGES);
  await host.install(appId);
  const post = async (path, body, token = host.shellToken) => {
    const response = await fetch(`${host.url}/api/v1/${path}`, {
      method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }, body: JSON.stringify(body),
    });
    assert.ok(response.ok, `${path} returned ${response.status}`);
    return response.json();
  };
  const { token } = await post(`apps/${appId}/token`, {});
  const now = Date.now();
  const tabs = Array.from({ length: count }, (_, i) => ({
    id: `f${i}`, title: titleOf(i), url: `http://127.0.0.1:${site.address().port}/${i}`,
    lastActive: now + i, private: false, agent: false, pinned: false, sleeping: i < count - 1,
  }));
  await post("cap/storage.kv/set", { key: "browser.tabs", value: { tabs, groups: [], activeId: tabs.at(-1).id, rev: 1 } }, token);
  browser = await chromium.launch({ executablePath: CHROME });
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setCPUThrottlingRate", { rate });
  await page.goto(host.url);
  await page.locator("aside.sidebar").waitFor();
  await post("views/open", { appId, viewId: "main", slot: "full-page" });
  const selector = '.sb-item[data-kind="tab"]';
  await page.locator(`${selector}.sel`).waitFor();
  assert.equal(await page.locator(selector).count(), count);
  await cdp.send("Performance.enable");
  const metrics = async () => Object.fromEntries((await cdp.send("Performance.getMetrics")).metrics.map(m => [m.name, m.value]));
  const before = await metrics();
  const { switches, closes } = await page.evaluate(async (selector) => {
    const rows = () => Array.from(document.querySelectorAll(selector));
    const ids = () => rows().map(row => row.dataset.entry);
    const expected = ids();
    const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
    const switches = [], closes = [];
    const check = () => {
      if (ids().join() !== expected.join()) throw new Error("Unexpected sidebar order");
    };
    for (const i of [1, 2, 4, 1, 3, 2, 0, 1, 0, 4, ...Array(6).fill(null)]) {
      const close = i === null;
      const row = rows()[i ?? 2];
      const id = row.dataset.entry;
      if (close) expected.splice(2, 1);
      const start = performance.now();
      row.querySelector(close ? 'button[aria-label^="Close "]' : ".sb-r").click();
      do {
        await frame();
        if (performance.now() - start > 3000) throw new Error("Sidebar update timed out");
        if (close) check();
      } while (close ? rows().length > expected.length : document.querySelector(`${selector}.sel`)?.dataset.entry !== id);
      if (!close) await frame();
      (close ? closes : switches).push(performance.now() - start);
      check();
      await new Promise(resolve => setTimeout(resolve, close ? 225 : 120));
      check();
    }
    return { switches, closes };
  }, selector);
  const after = await metrics();
  const layouts = after.LayoutCount - before.LayoutCount;
  console.log(JSON.stringify({ count, rate, switchMs: stats(switches), closeMs: stats(closes), layouts,
    styleMs: Math.round(1000 * (after.RecalcStyleDuration - before.RecalcStyleDuration)) }));
  assert.ok(layouts < count, "Reordering forced at least one layout per tab");

  // Exercise both ways to search after sampling, so the additional rendering stays outside the timing window.
  page.setDefaultTimeout(8000);
  const remaining = count - closes.length;
  const active = page.locator(`${selector}.sel`);
  const waitForRows = n => page.waitForFunction(({ selector, n }) => document.querySelectorAll(selector).length === n, { selector, n });
  await page.locator(".th-tab-search").click();
  const search = page.getByRole("searchbox", { name: "Search tabs" });
  await search.fill("Reference");
  await waitForRows(1);
  await search.press("Enter");
  await active.filter({ hasText: "Reference" }).waitFor();
  await waitForRows(remaining);
  await search.waitFor({ state: "hidden" });

  // Reopen while the sidebar close may still be refreshing shared tabs. Older history must stay closed.
  const tabIds = () => page.locator(selector).evaluateAll(rows => rows.map(row => row.dataset.entry));
  const reference = await active.getAttribute("data-entry");
  const others = (await tabIds()).filter(id => id !== reference);
  await active.locator('button[aria-label^="Close "]').evaluate(button => button.click());
  await waitForRows(remaining - 1);
  await page.keyboard.press("Meta+Shift+t");
  await active.filter({ hasText: "Reference" }).waitFor();
  await waitForRows(remaining);
  assert.equal(await active.getAttribute("data-entry"), reference);
  assert.deepEqual((await tabIds()).filter(id => id !== reference), others);

  const address = page.locator(".bb-field input");
  await page.keyboard.press("Meta+t");
  await address.waitFor();
  await waitForRows(remaining + 1);
  const position = await address.boundingBox();
  await address.fill("draft");
  await address.press("Meta+t");
  await address.press("x");
  assert.equal(await address.inputValue(), "draftx");
  assert.deepEqual(await address.boundingBox(), position);
  await address.fill("@tabs Fixture 1");
  await page.locator(".bb-sug [role=option]").first().getByText("Fixture 1", { exact: true }).waitFor();
  await address.press("Enter");
  await active.filter({ hasText: /^Fixture 1$/ }).waitFor();
  assert.equal(await page.locator(selector).count(), remaining + 1);

  await page.setViewportSize({ width: 1024, height: 800 });
  await waitForRows(0);
  const frame = page.frames().find(f => f.url().includes(appId));
  assert.ok(frame);
  const strip = frame.locator(".br-tabs-row");
  await strip.waitFor();
  await page.keyboard.press("Meta+t");
  await address.waitFor();
  await strip.getByRole("tab").first().click();
  await address.waitFor({ state: "hidden" });
  await page.setViewportSize({ width: 1280, height: 800 });
  await strip.waitFor({ state: "hidden" });
  await waitForRows(remaining + 2);
} finally {
  site.close();
  await Promise.all([browser?.close(), host?.close()]);
}
