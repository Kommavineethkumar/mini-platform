// "Add a web page" in the pane's View options menu, in a real browser with the real layout code (nothing replaced by a stub):
// the row is in the menu, pressing it puts a second Browser pane on the right and keeps the first, and a full split greys it
// with the reason and opens nothing. Run through the shared harness: `pnpm --filter @mini/shell test:browser` (needs Chrome).
import assert from "node:assert/strict";
import { chromium } from "playwright-core";

const BASE = process.env.TEST_BASE_URL;
assert.ok(BASE, "TEST_BASE_URL is set by the browser harness");
const FIXTURE = `${BASE}/split-add.fixture.html`;
const html = `<!doctype html><html><head><link rel="stylesheet" href="/src/../../kit/src/tokens.css"></head>
<body style="margin:0"><div id="root"></div><script type="module">
import { h, render } from "/@id/preact";
import { PaneMenu } from "/src/frame/ViewActions.tsx";
import { apps, layout, winW } from "/src/state/store.ts";
const app = (id, name, extra = {}) => ({ id, enabled: true, manifest: { id, name, entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots: ["pane", "dock"] }], ...extra } });
winW.value = 1800;
apps.value = [app("dev.mini.browser", "Browser"), app("dev.mini.notes", "Notes"), app("dev.mini.agent", "Agent", { category: "agent" })];
layout.value = { mode: 1, items: [{ id: "v1", appId: "dev.mini.browser", viewId: "main", slot: "pane" }] };
window.__layout = () => layout.peek().items.map((i) => i.appId + ":" + i.slot);
window.__setFull = () => { layout.value = { mode: 3, items: ["a", "b", "c"].map((id) => ({ id, appId: "dev.mini.notes", viewId: "main", slot: "pane" })) }; };
window.__show = () => { const item = layout.peek().items[0]; render(h(PaneMenu, { item, x: 40, y: 40, onClose: () => {} }), document.getElementById("root")); };
window.__ready = true;
</script></body></html>`;

const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH || undefined });
try {
  const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.route(FIXTURE, (route) => route.fulfill({ contentType: "text/html", body: html }));
  await page.goto(FIXTURE);
  await page.waitForFunction(() => window.__ready === true, null, { timeout: 30000 });
  await page.evaluate(() => window.__show());
  const add = page.getByRole("menuitem", { name: "Add a web page" });
  await add.waitFor({ timeout: 10000 });
  assert.equal(await add.isDisabled(), false, "the row is there and can be pressed");
  await add.click();
  assert.deepEqual(await page.evaluate(() => window.__layout()), ["dev.mini.browser:pane", "dev.mini.browser:pane"], "a second page joins the first");
  await page.evaluate(() => { window.__setFull(); window.__show(); });
  const full = page.getByRole("menuitem", { name: "Add a web page" });
  await full.waitFor({ timeout: 10000 });
  assert.equal(await full.isDisabled(), true, "a full split greys the row");
  assert.match(await page.locator("body").textContent(), /The split is full\. Close a pane to add another\./, "and says why");
  assert.equal((await page.evaluate(() => window.__layout())).length, 3, "nothing was opened");
  assert.deepEqual(errors, []);
  console.log("ok split add: Add a web page joins the split; a full split greys it with the reason");
} finally {
  await browser.close();
}
