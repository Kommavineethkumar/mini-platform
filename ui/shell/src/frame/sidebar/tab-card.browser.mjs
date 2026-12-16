// Runs from any directory: node ui/shell/src/frame/sidebar/tab-card.browser.mjs (CHROME_PATH overrides the local Chrome).
// The tab card in real Chrome (lab page lab/tabcard): it opens after the pointer rests, sits below its row on the overlay layer,
// shows the title cut to three lines and the picture, is not opened by a pointer sweeping past, closes on Escape, is not drawn
// where a native page covers every place, and a row that hides itself (private) has no card and keeps its title.
import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { createServer } from "vite";

const chrome = process.env.CHROME_PATH ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const server = process.env.TEST_BASE_URL ? null : await createServer({ root: new URL("../../../", import.meta.url).pathname, logLevel: "error", server: { port: 0, host: "127.0.0.1", hmr: false } });
await server?.listen();
const base = `${process.env.TEST_BASE_URL ?? `http://127.0.0.1:${server.httpServer.address().port}`}/lab/tabcard/index.html`;

const browser = await chromium.launch({ executablePath: chrome, headless: true, args: ["--disable-gpu"] });
let failed = false;
try {
  const page = await browser.newPage({ viewport: { width: 700, height: 800 } });
  await page.route("**/api/v1/**", (route) => route.fulfill({ status: 404, json: {} }));
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(base, { waitUntil: "load" });
  await page.waitForFunction(() => window.__ready === true);
  const card = () => page.evaluate(() => {
    const c = document.querySelector(".mini-hovercard");
    if (!c) return null;
    const r = c.getBoundingClientRect();
    const s = getComputedStyle(c);
    const t = c.querySelector(".mini-hovercard-title");
    return { x: r.x, y: r.y, w: r.width, h: r.height, z: s.zIndex, vis: s.visibility, role: c.getAttribute("role"), text: c.textContent, img: !!c.querySelector("img.mini-hovercard-thumb"), titleH: t ? t.getBoundingClientRect().height : 0, lineH: t ? parseFloat(getComputedStyle(t).lineHeight) : 0, inOverlay: !!c.closest("#mini-overlay-root") };
  });
  const rowBox = (id) => page.evaluate((i) => { const r = document.getElementById(`row-${i}`).getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; }, id);

  // 1. A sweep across all rows opens nothing.
  const a = await rowBox("one");
  const b = await rowBox("two");
  await page.mouse.move(a.x + 20, a.y + 10);
  await page.waitForTimeout(150);
  await page.mouse.move(b.x + 20, b.y + 10);
  await page.waitForTimeout(150);
  await page.mouse.move(600, 600);
  await page.waitForTimeout(900);
  assert.equal(await card(), null, "a pointer sweeping past opens no card");

  // 2. Rest on the first row: the card opens below it.
  await page.mouse.move(a.x + 20, a.y + 10);
  await page.waitForTimeout(300);
  assert.equal(await card(), null, "not before it rests");
  await page.waitForFunction(() => !!document.querySelector('.mini-hovercard[data-ready="1"]'), null, { timeout: 3000 });
  const c1 = await card();
  assert.ok(c1, "card open");
  assert.equal(c1.role, "tooltip");
  assert.equal(c1.vis, "visible");
  assert.ok(c1.inOverlay, "drawn in the overlay root");
  assert.equal(c1.z, "100", "on the tooltip layer");
  assert.ok(Math.abs(c1.y - (a.y + a.h + 8)) < 1, `below its row (card at ${c1.y}, row bottom ${a.y + a.h})`);
  assert.ok(c1.img, "shows the picture");
  assert.ok(c1.titleH <= c1.lineH * 3 + 1, `title cut at three lines (${c1.titleH} / ${c1.lineH})`);
  assert.match(c1.text, /example\.com/, "shows the site");
  assert.equal(await page.evaluate(() => document.getElementById("row-one").getAttribute("aria-describedby")), await page.evaluate(() => document.querySelector(".mini-hovercard").id));
  assert.equal(await page.evaluate(() => document.getElementById("row-one").getAttribute("title")), null, "the card replaces the native title");

  // 3. The card takes no pointer and no focus (it covers the next rows); Escape closes it.
  assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector(".mini-hovercard")).pointerEvents), "none");
  assert.notEqual(await page.evaluate(() => document.activeElement?.closest?.(".mini-hovercard") ? 1 : 0), 1);
  await page.keyboard.press("Escape");
  assert.equal(await card(), null, "Escape closes");

  // 4. The next row sits under the open card; moving onto it hands over faster than the first rest.
  await page.mouse.move(600, 600);
  await page.mouse.move(a.x + 20, a.y + 10);
  await page.waitForFunction(() => !!document.querySelector(".mini-hovercard"), null, { timeout: 3000 });
  await page.mouse.move(b.x + 20, b.y + 10);
  await page.waitForFunction(() => document.querySelector(".mini-hovercard")?.textContent?.includes("Second"), null, { timeout: 1000 });
  assert.equal(await page.evaluate(() => document.querySelectorAll(".mini-hovercard").length), 1);

  // 5. A native page over every place: no card.
  await page.mouse.move(600, 600);
  await page.waitForTimeout(400);
  await page.evaluate(() => window.__cover(true));
  await page.mouse.move(a.x + 20, a.y + 10);
  await page.waitForTimeout(1200);
  assert.equal(await card(), null, "no clear place, no card");
  await page.evaluate(() => window.__cover(false));

  // 6. A private row has no card and keeps its title.
  const p = await rowBox("three");
  await page.mouse.move(600, 600);
  await page.mouse.move(p.x + 20, p.y + 10);
  await page.waitForTimeout(1200);
  assert.equal(await card(), null, "a private row opens no card");
  assert.equal(await page.evaluate(() => document.getElementById("row-three").getAttribute("title")), "Hidden");

  // 7. Keyboard: focus-visible opens after a rest; a key press closes it.
  await page.mouse.move(600, 600);
  await page.keyboard.press("Tab");
  await page.waitForFunction(() => !!document.querySelector('.mini-hovercard[data-ready="1"]'), null, { timeout: 3000 });
  await page.keyboard.press("ArrowDown");
  assert.equal(await card(), null, "a key press closes");

  assert.deepEqual(errors, [], "no page errors");
  console.log("ok tab card: rest, placement, layer, hand-over, native page, private row, keyboard");
} catch (e) {
  failed = true;
  console.error(e);
} finally {
  await browser.close().catch(() => {});
  await server?.close();
}
process.exit(failed ? 1 : 0);
