// Run from apps/browser with node ../editor/test/run-browser.mjs src/core/tabImport.browser.mjs
// The tab reader and the tabs reducer in a real Chromium: a real File of an Arc sidebar export is read with file.text(), the counts
// match, and opening the chosen tabs puts the pinned ones in the pinned area, asleep, with the current tab left in front.
// The Pages window itself needs the Mini host runtime and is covered by the happy-dom tests instead.
import assert from "node:assert/strict";
import { chromium } from "playwright-core";

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
try {
  const page = await browser.newPage({ viewport: { width: 800, height: 600 } });
  await page.route("**/fixture", (route) => route.fulfill({ contentType: "text/html", body: "<!doctype html><body></body>" }));
  await page.goto(`${process.env.TEST_BASE_URL}/fixture`);
  const result = await page.evaluate(async () => {
    const imp = await import("/src/core/tabImport.ts");
    const tabs = await import("/src/core/tabs.ts");
    const item = (id, parentID, url, title) => [id, { id, parentID, data: { tab: { savedURL: url, savedTitle: title } } }];
    const sidebar = { sidebar: { containers: [{
      topAppsContainerIDs: ["fav"],
      spaces: [{ id: "s", containerIDs: ["pinned", "pin", "unpinned", "unpin"] }],
      items: [
        ...item("a", "fav", "https://fav.example/", "Fav"),
        ...item("b", "pin", "https://pinned.example/", "Pinned"),
        ...item("c", "unpin", "https://open.example/", "Open"),
        ...item("d", "unpin", "arc://boost", "Boost"),
        ...item("e", "nowhere", "https://orphan.example/", "Orphan"),
      ],
    }] } };
    const file = new File([JSON.stringify(sidebar)], "StorableSidebar.json", { type: "application/json" });
    const parsed = imp.parseTabFile(await file.text(), { existing: [] });
    const chosen = imp.selectTabs(parsed, { pinned: true, other: true });
    const start = tabs.tabsReducer(tabs.emptyTabs(), { type: "open", id: "front", url: "https://front.example/", now: 1 });
    const end = tabs.tabsReducer(start, { type: "openMany", activateLast: false, items: chosen.tabs.map((t, i) => ({ id: `i${i}`, url: t.url, title: t.title, pinned: t.pinned, sleeping: true, profile: "work", now: 2 })) });
    return {
      recognized: parsed.recognized, kind: parsed.kind, unsafe: parsed.skipped.unsafe, urls: chosen.tabs.map((t) => t.url),
      active: end.activeId, pinned: tabs.sections(end).pinned.map((t) => t.id), asleep: end.tabs.filter((t) => t.sleeping).length,
      profiles: end.tabs.filter((t) => t.id !== "front").map((t) => t.profile),
    };
  });
  assert.equal(result.recognized, true);
  assert.equal(result.kind, "arc");
  assert.equal(result.unsafe, 1);
  assert.deepEqual(result.urls, ["https://fav.example/", "https://pinned.example/", "https://open.example/"]);
  assert.equal(result.active, "front");
  assert.deepEqual(result.pinned, ["i0", "i1"]);
  assert.equal(result.asleep, 3);
  assert.deepEqual(result.profiles, ["work", "work", "work"]);
  console.log("tabImport.browser: ok");
} finally {
  await browser.close();
}
