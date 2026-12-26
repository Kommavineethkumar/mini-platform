// Screenshots of the Dashboard lab (lab/main.tsx). node apps/dashboard/lab/shots.mjs [only] ; env URL, OUT, CHROME
import { createRequire } from "node:module";
const require = createRequire(`${import.meta.url}/../../../../`);
const { chromium } = require("playwright-core");
const URL0 = process.env.URL ?? "http://127.0.0.1:5191/lab/index.html";
const OUT = process.env.OUT;
const CHROME = process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const only = process.argv[2];
const browser = await chromium.launch({ executablePath: CHROME });
const errors = [];
async function page(q, w = 1440, h = 1500) {
  const p = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 1 });
  p.on("pageerror", (e) => errors.push(`${q}: ${e.message}`));
  p.on("console", (m) => { if (m.type() === "error") errors.push(`${q}: ${m.text()} ${m.location()?.url ?? ""}`); });
  await p.goto(`${URL0}?${q}`);
  await p.waitForFunction(() => window.__ready === true, null, { timeout: 15000 });
  await p.waitForTimeout(700);
  return p;
}
const shots = {
  async builtins() { for (const d of ["0", "1"]) { const p = await page(`dark=${d}&builtins=1`, 1440, 1700); await p.screenshot({ path: `${OUT}/dashboard-builtins-${d === "1" ? "dark" : "light"}.png`, fullPage: true });
    if (d === "0") { const sc = await p.evaluate(() => [...document.querySelectorAll(".w .wg-body")].map((b) => b.scrollHeight > b.clientHeight && getComputedStyle(b).overflowY)); console.log("scrollable bodies", sc.filter(Boolean)); }
    await p.close(); } },
  async preview() {
    const p = await page(`edit=1&few=6`, 1440, 950);
    await p.locator("button", { hasText: "Preview widgets and actions" }).click(); await p.waitForTimeout(700);
    await p.screenshot({ path: `${OUT}/old-preview-dialog-light.png` });
    await p.keyboard.press("Escape"); await p.waitForTimeout(200);
    const tile = p.locator("section.w[data-kind='app']").first();
    await tile.click({ button: "right" }); await p.waitForTimeout(200);
    await p.keyboard.press("Escape"); await p.waitForTimeout(200);
    console.log("popover closed", await p.locator("[data-testid=edit-widget]").count() === 0, "still editing", await p.evaluate(() => window.__dash.editing.value));
    await p.close();
  },
  async all() { for (const d of ["0", "1"]) { const p = await page(`dark=${d}`, 1440, 2600); await p.screenshot({ path: `${OUT}/dashboard-all-${d === "1" ? "dark" : "light"}.png`, fullPage: true }); await p.close(); } },
  async states() { for (const d of ["0", "1"]) { const p = await page(`dark=${d}&states=1&few=12`, 1440, 1100); await p.screenshot({ path: `${OUT}/dashboard-states-${d === "1" ? "dark" : "light"}.png` }); await p.close(); } },
  async pin() { for (const d of ["0", "1"]) { const p = await page(`dark=${d}&pin=1&few=8`, 1440, 900); await p.screenshot({ path: `${OUT}/pinned-${d === "1" ? "light-on-dark" : "dark-on-light"}.png` }); await p.close(); } },
  async reduced() { const p = await page(`transparency=reduced&few=8`, 1440, 900); await p.screenshot({ path: `${OUT}/reduced-transparency-light.png` }); await p.close(); },
  async edit() {
    for (const d of ["0", "1"]) {
      const p = await page(`dark=${d}&edit=1&few=9`, 1440, 1000);
      await p.screenshot({ path: `${OUT}/edit-catalog-${d === "1" ? "dark" : "light"}.png` });
      if (d === "0") {
        // a real pointer drag from a catalog card onto the grid, captured mid-drag
        const card = p.locator(".cat-card[data-ok='1'] .cat-grab").nth(3);
        await card.scrollIntoViewIfNeeded();
        const b = await card.boundingBox();
        await p.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
        await p.mouse.down();
        await p.mouse.move(b.x + b.width / 2 + 40, b.y + b.height / 2, { steps: 4 });
        const g = await p.locator(".grid").boundingBox();
        await p.mouse.move(g.x + g.width * 0.55, g.y + 160, { steps: 12 });
        await p.waitForTimeout(450);
        await p.screenshot({ path: `${OUT}/drag-mid-light.png` });
        const before = await p.evaluate(() => window.__dash.doc.value.items.length);
        await p.mouse.up();
        await p.waitForTimeout(600);
        const after = await p.evaluate(() => window.__dash.doc.value.items.length);
        console.log("drop added", after - before);
        await p.screenshot({ path: `${OUT}/drag-after-drop-light.png` });
        // not available here
        const na = p.locator(".cat-card[data-ok='no'] .cat-grab").first();
        if (await na.count()) {
          await na.scrollIntoViewIfNeeded();
          const nb = await na.boundingBox();
          await p.mouse.move(nb.x + nb.width / 2, nb.y + nb.height / 2); await p.mouse.down();
          await p.mouse.move(g.x + g.width * 0.5, g.y + 200, { steps: 12 }); await p.waitForTimeout(300);
          await p.screenshot({ path: `${OUT}/drag-not-available-light.png` });
          await p.keyboard.press("Escape"); await p.mouse.up();
          console.log("still editing after Esc", await p.evaluate(() => window.__dash.editing.value));
        }
        // Edit widget popover
        const tile = p.locator("section.w[data-kind='app']").nth(1);
        await tile.click({ button: "right" });
        await p.waitForTimeout(300);
        await p.screenshot({ path: `${OUT}/edit-widget-popover-light.png` });
      }
      await p.close();
    }
  },
};
for (const [k, f] of Object.entries(shots)) if (!only || only === k) await f();
await browser.close();
console.log(errors.length ? `errors:\n${errors.slice(0, 20).join("\n")}` : "no console errors");
