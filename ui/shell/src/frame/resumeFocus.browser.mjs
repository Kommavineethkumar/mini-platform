// From ui/shell: node ../../apps/editor/test/run-browser.mjs src/frame/resumeFocus.browser.mjs
import assert from "node:assert/strict";
import { chromium } from "playwright-core";

const base = new URL(process.env.TEST_BASE_URL ?? "");
assert.equal(base.protocol, "http:");
assert.equal(base.hostname, "127.0.0.1");
assert.ok(base.port);
assert.ok(process.env.CHROME_PATH, "An existing Chrome executable is required");
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH, headless: true,
  args: ["--disable-background-networking", "--disable-component-update", "--disable-sync", "--no-proxy-server"],
});
try {
  const context = await browser.newContext({ serviceWorkers: "block" });
  const attemptedOutside = [], attemptedApi = [];
  await context.routeWebSocket("**/*", ws => ws.close());
  await context.route("**/*", route => {
    const url = new URL(route.request().url());
    if (url.origin !== base.origin) { attemptedOutside.push(url.origin); return route.abort(); }
    if (url.pathname === "/__restore_focus") {
      return route.fulfill({ contentType: "text/html", body:
        '<!doctype html><title>Restore focus fixture</title><input id="draft" aria-label="Draft"><div id="resume"></div><script type="module" src="/src/frame/resumeFocus.fixture.tsx"></script>' });
    }
    if (url.pathname.startsWith("/api/")) { attemptedApi.push(url.pathname); return route.abort(); }
    return route.continue();
  });
  const open = async () => {
    const page = await context.newPage();
    await page.goto(new URL("/__restore_focus", base).href);
    await page.waitForFunction(() => window.restoreFixture, null, { timeout: 5000 });
    await page.getByRole("group", { name: "Session restored" }).waitFor({ timeout: 5000 });
    return page;
  };
  const announced = page => page.waitForFunction(() => window.restoreFixture.announcement() === "Restored 1 pane: Browser.", null, { timeout: 4000 });

  for (const waitForPane of [false, true]) {
    const page = await open();
    await page.evaluate(() => window.restoreFixture.begin());
    if (waitForPane) await announced(page);
    await page.getByRole("textbox", { name: "Draft" }).click();
    const typing = page.keyboard.type("keep typing", { delay: 45 });
    await page.waitForFunction(() => window.restoreFixture.trustedKeys().length > 0);
    await page.evaluate(() => window.restoreFixture.addPane());
    await typing;
    await announced(page);
    assert.equal(await page.locator("#draft").inputValue(), "keep typing");
    assert.equal(await page.evaluate(() => document.activeElement?.id), "draft");
    assert.equal(await page.evaluate(() => window.restoreFixture.trustedKeys().join("")), "keep typing");
    assert.equal(await page.evaluate(() => window.restoreFixture.announcedAtFirstKey()), waitForPane);
    await page.close();
  }

  const untouched = await open();
  await untouched.evaluate(() => window.restoreFixture.begin());
  await announced(untouched);
  await untouched.evaluate(() => window.restoreFixture.addPane());
  await untouched.waitForFunction(() => document.activeElement?.dataset.item === "fixture-browser", null, { timeout: 2000 });
  assert.deepEqual(attemptedOutside, []);
  assert.deepEqual(attemptedApi, []);
  console.log("Restore focus: real typing survived before and during delayed focus; an untouched pane received focus.");
} finally { await browser.close(); }
