// Settings › General › Tabs against the real host and the built shell: the rows a person sees, a change that is kept over a
// reload, the host's stored settings under the Browser's own keys, the Browser's Library settings page leaving the tab rows to this page, the Tidy line's choice
// under More options, and Settings search lighting a row (also one inside the closed fold). Build the shell and the apps first (`pnpm build`), then:
// MINI_DEV_UI=$PWD/ui/shell/dist MINI_KEYSTORE=keyfile CHROME=/path/to/chrome \
// node tools/e2e/settings-tabs.e2e.mjs --binary target/debug/mini --packages-dir packages/.local
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { chromium } from "playwright-core";
import { chromePath } from "../chrome-path.mjs";
import { check as plainCheck, done, openLibrary, openSettingsTab, snap, startRealHost } from "./lib.mjs";

const arg = (key, fallback) => { const i = process.argv.indexOf(key); return i < 0 ? fallback : process.argv[i + 1]; };
const packages = resolve(arg("--packages-dir", "packages/.local"));
const BROWSER = "dev.mini.browser";

const host = await startRealHost(resolve(arg("--binary", "target/debug/mini")), packages);
const api = async (method, path, body) => {
  const r = await fetch(host.url + path, { method, headers: { authorization: `Bearer ${host.shellToken}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  assert(r.ok, `${method} ${path}: ${r.status} ${text.slice(0, 200)}`);
  return text ? JSON.parse(text) : null;
};

const errors = [];
let browser, page;
// A failed step leaves a picture of the page it failed on (MINI_SHOTS), so the cause can be seen rather than guessed.
const check = (name, fn) => plainCheck(name, async () => {
  try { await fn(); } catch (e) { await snap(page, `settings-tabs-fail-${name.replace(/\W+/g, "-").slice(0, 40)}`).catch(() => {}); throw e; }
});
try {
  await host.install(BROWSER);
  browser = await chromium.launch({ executablePath: process.env.CHROME || chromePath(), args: ["--no-sandbox"] });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  page = await context.newPage();
  page.setDefaultTimeout(8000);
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message.slice(0, 200)}`));
  page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource|focus-without-user-activation/.test(m.text())) errors.push(m.text().slice(0, 200)); });
  page.on("response", (r) => { if (r.status() >= 500) errors.push(`HTTP ${r.status()} ${r.url().replace(host.url, "")}`); });

  const settle = (ms = 500) => page.waitForTimeout(ms);
  const boot = async () => {
    await page.waitForSelector("aside.sidebar");
    await settle(800);
    const skip = page.getByRole("button", { name: "Skip for now" });
    if (await skip.count()) { await skip.click(); await settle(); }
  };
  const row = (id) => page.locator(`.set-layout:visible [data-setting="${id}"]`);
  const openTabs = async () => { await openSettingsTab(page, "General", "Tabs"); await row("tab-layout").waitFor(); };
  const storedSettings = () => api("GET", `/api/v1/apps/${BROWSER}/settings`);
  const MORE_ROWS = ["tab-memory", "tab-tidy-offer"];

  await page.goto(host.url);
  await boot();
  await openTabs();
  await snap(page, "settings-tabs-1");

  await check("the card shows five rows and a More options fold holding the rest", async () => {
    const visible = ["tab-layout", "tab-new-top", "tab-new-group", "tab-sleep", "tab-tidy-days"];
    for (const id of visible) assert(await row(id).isVisible(), `${id} is in view`);
    const fold = page.locator('.set-layout:visible details.set-disc');
    assert.equal(await fold.count(), 1, "one fold");
    assert.match((await fold.locator("summary").textContent()) ?? "", /More options/);
    for (const id of MORE_ROWS) assert.equal(await fold.locator(`[data-setting="${id}"]`).count(), 1, `${id} is under More options`);
    assert.equal(await page.locator('.set-layout:visible [data-setting^="tab-"]').count(), visible.length + MORE_ROWS.length);
  });

  await check("Sleep idle tabs and Tab layout save when changed and are kept over a reload", async () => {
    await row("tab-sleep").locator("select").selectOption({ label: "15 minutes" });
    await row("tab-layout").locator("select").selectOption({ label: "Top bar" });
    await settle(800);
    await page.reload(); await boot(); await openTabs();
    assert.equal(await row("tab-sleep").locator("select").inputValue(), "15");
    assert.equal(await row("tab-layout").locator("select").inputValue(), "always");
  });

  await check("the host stores exactly what the card shows, under the Browser's own keys", async () => {
    const s = await storedSettings();
    assert.equal(s.sleepAfterMinutes, 15);
    assert.equal(s.tabStrip, "always");
  });

  await check("a number of days brings the switch that tidies by itself, and Never takes it away again", async () => {
    const days = row("tab-tidy-days").locator("select");
    assert.equal(await row("tab-tidy-auto").count(), 0, "nothing counts as inactive yet");
    await days.selectOption({ label: "14 days" });
    await row("tab-tidy-auto").waitFor();
    await settle(500);
    assert.equal((await storedSettings()).tidyAfterDays, 14);
    await days.selectOption({ label: "Never" });
    await settle(500);
    assert.equal((await storedSettings()).tidyAfterDays, 0);
    assert.equal(await row("tab-tidy-auto").count(), 0);
  });

  await check("the Browser's Library settings page shows the other rows once and leaves the tab rows to Settings > Tabs", async () => {
    await openLibrary(page);
    // The Library's Apps tab is only what can be added; an app that is here is on the Installed tab, and its page has its settings on it.
    await page.getByRole("tab", { name: /^Installed/ }).click();
    await page.getByRole("row", { name: /^Browser/ }).getByText("Browser", { exact: true }).click();
    await page.getByRole("heading", { name: "Browser", exact: true }).waitFor();
    // The page is open once a row that stays there shows.
    await page.locator('[data-app-setting="searchEngine"]').first().waitFor();
    for (const key of ["sleepAfterMinutes", "maxLiveTabs", "tidyAfterDays", "autoTidy", "tabStrip", "newTabsOnTop", "newTabsInGroup"]) {
      assert.equal(await page.locator(`[data-app-setting="${key}"]`).count(), 0, `${key} is on Settings > Tabs only`);
    }
    // The four rarely used rows sit under More options on that page.
    const more = page.locator("details", { has: page.locator('[data-app-setting="linkSafety"]') });
    assert.equal(await more.count(), 1, "linkSafety is inside a fold");
    await snap(page, "settings-tabs-library");
    await page.keyboard.press("Escape");
    await page.goto(host.url); await boot();
  });

  await check("the Tidy line's choice sits under More options, offers Off, 10, 20 and 30 tabs, and is kept over a reload", async () => {
    await openTabs();
    assert.equal(await row("tab-tidy-offer").locator("xpath=ancestor::details").count(), 1, "inside the fold");
    assert.equal(await row("tab-tidy-offer").locator("select").isVisible(), false, "the fold is closed at first");
    await page.locator(".set-layout:visible details.set-disc > summary").click();
    const sel = row("tab-tidy-offer").locator("select");
    assert.deepEqual(await sel.locator("option").allTextContents(), ["Off", "10 tabs", "20 tabs", "30 tabs"]);
    assert.equal(await sel.inputValue(), "10");
    await sel.selectOption({ label: "20 tabs" });
    await settle(800);
    await page.reload(); await boot(); await openTabs();
    await page.locator(".set-layout:visible details.set-disc > summary").click();
    assert.equal(await row("tab-tidy-offer").locator("select").inputValue(), "20");
    // It is a shell setting: the Browser's stored settings do not carry it.
    assert.equal("sidebar.tidyOfferMin" in (await storedSettings()), false);
  });

  await check("Settings search for 'tab layout' lights the row", async () => {
    await page.goto(host.url); await boot();
    await page.getByRole("button", { name: "Settings", exact: true }).first().click();
    const search = page.locator('input[aria-label="Search settings"]');
    await search.fill("tab layout");
    await settle(600);
    await search.press("Enter");
    await page.locator('.set-layout:visible [data-setting="tab-layout"].set-flash').waitFor();
  });

  await check("Settings search for 'untouched' finds the Tidy line's choice inside the closed fold", async () => {
    await page.goto(host.url); await boot();
    await page.getByRole("button", { name: "Settings", exact: true }).first().click();
    const search = page.locator('input[aria-label="Search settings"]');
    await search.fill("untouched");
    await settle(600);
    await search.press("Enter");
    await page.locator('.set-layout:visible [data-setting="tab-tidy-offer"].set-flash').waitFor();
    assert.equal(await row("tab-tidy-offer").locator("select").isVisible(), true, "the fold was opened for it");
  });

  await snap(page, "settings-tabs-2");
} catch (e) {
  errors.push(`script: ${e.stack?.split("\n").slice(0, 3).join(" | ")}`);
} finally {
  await browser?.close().catch(() => {});
  await host.close().catch(() => {});
}
done(errors);
