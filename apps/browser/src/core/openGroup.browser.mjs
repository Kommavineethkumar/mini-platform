// Run from apps/browser with node ../editor/test/run-browser.mjs src/core/openGroup.browser.mjs
// The tabs reducer in a real Chromium: "createGroup" plus "openMany" in one go makes a new group at the end of the strip
// whose tabs sit together in order, asleep, with the current tab left in front and an older group untouched. The Pages
// window itself needs the Mini host runtime and is covered by the happy-dom tests instead.
import assert from "node:assert/strict";
import { chromium } from "playwright-core";

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
try {
  const page = await browser.newPage({ viewport: { width: 800, height: 600 } });
  await page.route("**/fixture", (route) => route.fulfill({ contentType: "text/html", body: "<!doctype html><body></body>" }));
  await page.goto(`${process.env.TEST_BASE_URL}/fixture`);
  const result = await page.evaluate(async () => {
    const tabs = await import("/src/core/tabs.ts");
    const names = await import("/src/core/groupName.ts");
    let s = tabs.tabsReducer(tabs.emptyTabs(), { type: "open", id: "front", url: "https://front.example/", now: 1 });
    s = tabs.tabsReducer(s, { type: "createGroup", id: "old", name: "Trip", tabId: "front" });
    s = tabs.tabsReducer(s, { type: "open", id: "loose", url: "https://loose.example/", activate: false, now: 2 });
    const name = names.uniqueGroupName("Trip", s.groups.map((g) => g.name));
    const items = ["a", "b", "c"].map((n) => ({ id: n, url: `https://${n}.example/`, group: "new", sleeping: true, profile: "work", now: 3 }));
    s = tabs.tabsReducer(s, { type: "createGroup", id: "new", name });
    s = tabs.tabsReducer(s, { type: "openMany", items, activateLast: false });
    return {
      name, groups: s.groups.map((g) => g.id), active: s.activeId, order: s.tabs.map((t) => t.id),
      grouped: s.tabs.filter((t) => t.group === "new").map((t) => t.id), asleep: s.tabs.filter((t) => t.sleeping).length,
      oldHas: s.tabs.filter((t) => t.group === "old").map((t) => t.id),
    };
  });
  assert.equal(result.name, "Trip 2");
  assert.deepEqual(result.groups, ["old", "new"]);
  assert.equal(result.active, "front");
  assert.deepEqual(result.grouped, ["a", "b", "c"]);
  assert.deepEqual(result.order.slice(-3), ["a", "b", "c"]);
  assert.equal(result.asleep, 3);
  assert.deepEqual(result.oldHas, ["front"]);
  console.log("openGroup.browser: ok");
} finally {
  await browser.close();
}
