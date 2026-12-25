// Screenshots of the shell widgets lab. node ui/shell/lab/widgets/shots.mjs ; env OUT, CHROME
import { createRequire } from "node:module";
const require = createRequire(`${import.meta.url}/../../../../../`);
const { chromium } = require("playwright-core");
const OUT = process.env.OUT;
const browser = await chromium.launch({ executablePath: process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" });
const errors = [];
for (const d of ["0", "1"]) {
  const p = await browser.newPage({ viewport: { width: 1440, height: 1200 } });
  p.on("pageerror", (e) => errors.push(e.message)); p.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  await p.goto(`http://localhost:5192/lab/widgets/index.html?dark=${d}`);
  await p.waitForFunction(() => window.__ready === true, null, { timeout: 15000 });
  for (const b of await p.locator(".sw-title").all()) await b.click();
  await p.waitForTimeout(500);
  const name = d === "1" ? "dark" : "light";
  await p.screenshot({ path: `${OUT}/shell-sidebar-gallery-${name}.png` });
  await p.locator(".lab-side").screenshot({ path: `${OUT}/shell-sidebar-${name}.png` });
  await p.locator("[data-testid=topbar-widgets]").screenshot({ path: `${OUT}/topbar-chip-${name}.png` }).catch((e) => errors.push(`chip: ${e.message}`));
  if (d === "0") {
    // drag a gallery card onto the sidebar (HTML drag and drop)
    const card = p.locator(".wg-card[draggable=true]").nth(4);
    await card.dragTo(p.locator(".sb-widgets"), { targetPosition: { x: 100, y: 20 } }).catch((e) => errors.push(`drag: ${e.message}`));
    await p.waitForTimeout(400);
    console.log("sidebar widgets after drop", await p.locator(".sw").count());
    await p.locator(".lab-side").screenshot({ path: `${OUT}/shell-sidebar-after-drop-light.png` });
  }
  await p.close();
}
await browser.close();
console.log(errors.length ? `errors:\n${errors.slice(0, 15).join("\n")}` : "no console errors");
