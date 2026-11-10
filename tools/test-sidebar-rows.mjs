// Run with node tools/test-sidebar-rows.mjs (CHROME_PATH overrides the local Chrome).
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { chromium } from "playwright-core";

const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" });
try {
  const page = await browser.newPage();
  const css = await readFile("ui/shell/src/sidebar.css", "utf8");
  await page.setContent(`<style>${css}</style><div class="sidebar"><div class="sb-scroll" style="height:100px;max-height:100px;width:252px">
    <div class="sb-slot"><div class="tm">10 AM</div><div class="bd">
      <div class="sb-item" id="parent"><button class="sb-disc" aria-expanded="true">›</button><button class="sb-r"><span class="sb-fw" style="width:16px;height:16px">●</span><span class="t">Parent</span><span class="sb-right"><span class="sb-meta">2</span></span></button><span class="sb-hov"><button class="sb-x">Close</button></span></div>
      <div class="sb-item" id="child" style="--l:1"><button class="sb-r"><span class="t">Child</span></button></div>
      <div class="sb-item" id="folder"><button class="sb-r"><span class="sb-disc in">›</span><span class="t">Folder</span></button></div>
    </div></div><div style="height:200px"></div></div></div>`);
  for (const layout of ["l-arc", "l-day", "l-stacks", "l-sites"]) {
    await page.locator(".sidebar").evaluate((e, layout) => { e.className = `sidebar ${layout}`; }, layout);
    const geometry = await page.evaluate(() => {
      const rect = (s) => document.querySelector(s).getBoundingClientRect().toJSON();
      return Object.fromEntries(["#parent", "#parent .sb-r", "#parent .sb-disc", "#parent .sb-fw", "#parent .sb-meta", "#child", "#folder", "#folder .sb-disc", ".sb-slot .tm"].map((s) => [s, rect(s)]));
    });
    assert.equal(geometry["#parent"].height, 32, layout);
    assert.equal(geometry["#parent .sb-r"].height, 32, layout);
    for (const s of ["#parent .sb-disc", "#parent .sb-fw", "#parent .sb-meta"]) assert.ok(Math.abs(geometry[s].y + geometry[s].height / 2 - (geometry["#parent"].y + 16)) < 1, `${layout} ${s}`);
    assert.ok(Math.abs(geometry["#folder .sb-disc"].y + geometry["#folder .sb-disc"].height / 2 - (geometry["#folder"].y + geometry["#folder"].height / 2)) < 1, layout);
    const timeCenter = await page.locator(".tm").evaluate((e) => { const r = document.createRange(); r.selectNodeContents(e); const b = r.getBoundingClientRect(); return b.y + b.height / 2; });
    assert.ok(Math.abs(timeCenter - (geometry["#parent"].y + 16)) < 2, `${layout} time`);
  }
  await page.locator("#parent").hover();
  assert.equal(await page.locator("#parent .sb-hov").evaluate((e) => getComputedStyle(e).display), "flex");
  assert.equal(await page.locator("#parent .sb-right").evaluate((e) => getComputedStyle(e).visibility), "hidden");
  const [row, action] = await Promise.all([page.locator("#parent").boundingBox(), page.locator("#parent .sb-x").boundingBox()]);
  assert.ok(Math.abs(row.y + row.height / 2 - action.y - action.height / 2) < 1);
  await page.mouse.move(500, 500);
  await page.locator("#parent .sb-r").focus();
  assert.equal(await page.locator("#parent .sb-hov").evaluate((e) => getComputedStyle(e).display), "flex");
  await page.locator("#parent .sb-disc").evaluate((e) => e.addEventListener("click", () => { e.setAttribute("aria-expanded", "false"); document.querySelector("#child").style.display = "none"; }));
  await page.locator("#parent .sb-disc").click();
  assert.equal(await page.locator("#parent .sb-disc").getAttribute("aria-expanded"), "false");
  assert.equal(await page.locator("#child").isVisible(), false);
  assert.ok(await page.locator(".sb-scroll").evaluate((e) => e.scrollHeight > e.clientHeight));
  console.log("Sidebar row geometry, hover, focus, disclosure and scrolling passed (synthetic DOM; real CSS).");
} finally { await browser.close(); }
