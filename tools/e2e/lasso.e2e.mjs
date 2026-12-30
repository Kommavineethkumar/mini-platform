// Lasso in the real shell: select text in an app, the panel appears beside it, follows it, runs a shortcut and closes.
// Build the shell first, then run:
//   MINI_DEV_UI=$PWD/ui/shell/dist node tools/e2e/lasso.e2e.mjs --binary target/release/mini
import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { chromePath } from "../chrome-path.mjs";
import { pressApp, startRealHost } from "./lib.mjs";

const CHROME = chromePath();

const arg = (key, fallback) => { const i = process.argv.indexOf(key); return i < 0 ? fallback : process.argv[i + 1]; };
const PANEL = '[aria-label="Shortcuts for your selection"]';
const PROBE = "Hello brave world from Lasso";

const host = await startRealHost(arg("--binary", "target/release/mini"));
let browser, failed = 0;
const step = async (name, fn) => {
  try { await fn(); console.log(`ok   ${name}`); }
  catch (e) { failed++; console.log(`FAIL ${name}\n     ${String(e.message ?? e).split("\n").slice(0, 6).join("\n     ")}`); }
};

try {
  await host.install("dev.mini.notes");
  browser = await chromium.launch({ executablePath: CHROME, args: ["--no-sandbox", "--no-proxy-server"] });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: host.url });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e.message)));
  await page.goto(host.url);
  await page.getByRole("complementary", { name: "Sidebar" }).waitFor({ timeout: 30000 });
  await pressApp(page, "Notes");
  const frameEl = page.locator('iframe[src*="/apps/dev.mini.notes/"]').first();
  await frameEl.waitFor({ timeout: 30000 });
  const frame = await (await frameEl.elementHandle()).contentFrame();
  await frame.waitForLoadState("load");
  await page.waitForTimeout(1500);

  // A paragraph of known text inside the app, selected the way a person's drag ends: a real range in the app's own document.
  const select = (from = 0, to = PROBE.length) => frame.evaluate(([text, a, b]) => {
    let p = document.getElementById("lasso-probe");
    if (!p) {
      p = document.createElement("p"); p.id = "lasso-probe"; p.textContent = text;
      p.style.cssText = "position:fixed;left:120px;top:160px;margin:0;z-index:99999;background:#fff;color:#000;font:16px sans-serif;user-select:text";
      document.body.appendChild(p);
    }
    const r = document.createRange(); r.setStart(p.firstChild, a); r.setEnd(p.firstChild, b);
    const s = getSelection(); s.removeAllRanges(); s.addRange(r);
    const box = r.getBoundingClientRect();
    return { x: box.x, y: box.y, w: box.width, h: box.height };
  }, [PROBE, from, to]);
  const panelBox = async () => { const el = page.locator(PANEL); await el.waitFor({ timeout: 5000 }); await page.waitForTimeout(250); return el.boundingBox(); };
  const selBoxInShell = async (r) => { const f = await frameEl.boundingBox(); return { x: f.x + r.x, y: f.y + r.y, w: r.w, h: r.h }; };

  let rect;
  await step("selecting text in an app opens the panel", async () => {
    rect = await select();
    await page.locator(`${PANEL}[data-ready="1"]`).waitFor({ timeout: 5000 });
    assert.match(await page.locator(`${PANEL} .ls-chip`).textContent(),/28 characters/);
  });

  await step("the panel sits beside the selection, inside the window, not over it", async () => {
    const p = await panelBox(), s = await selBoxInShell(rect);
    assert.ok(p.x >= 0 && p.y >= 0 && p.x + p.width <= 1440 && p.y + p.height <= 900, `panel outside the window: ${JSON.stringify(p)}`);
    const overlap = p.x < s.x + s.w && s.x < p.x + p.width && p.y < s.y + s.h && s.y < p.y + p.height;
    assert.ok(!overlap, `panel ${JSON.stringify(p)} covers the selection ${JSON.stringify(s)}`);
    const gap = Math.min(Math.abs(p.y - (s.y + s.h)), Math.abs(s.y - (p.y + p.height)), Math.abs(p.x - (s.x + s.w)), Math.abs(s.x - (p.x + p.width)));
    assert.ok(gap <= 24, `panel is ${gap}px from the selection: panel ${JSON.stringify(p)}, selection ${JSON.stringify(s)}`);
  });

  await step("a different selection updates what the panel will send", async () => {
    rect = await select(0, 5);
    await page.waitForTimeout(400);
    assert.match(await page.locator(`${PANEL} .ls-chip`).textContent(),/5 characters/);
  });

  await step("Copy puts the selected text on the clipboard", async () => {
    await page.locator(`${PANEL} [role="option"]`, { hasText: "Copy" }).first().click();
    await page.waitForTimeout(400);
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), "Hello");
  });

  await step("typing a question keeps the panel open while the app loses focus", async () => {
    rect = await select();
    await page.locator(`${PANEL}[data-ready="1"]`).waitFor({ timeout: 5000 });
    await page.locator(`${PANEL} input`).click();
    await page.keyboard.type("what is this");
    await page.waitForTimeout(500);
    assert.equal(await page.locator(`${PANEL} input`).inputValue(), "what is this");
    assert.ok(await page.locator(PANEL).isVisible());
  });

  await step("Escape closes the panel", async () => {
    await page.keyboard.press("Escape");
    await page.locator(PANEL).waitFor({ state: "detached", timeout: 3000 });
  });

  await step("double-clicking the same word after Escape brings the panel back", async () => {
    const f = await frameEl.boundingBox();
    const word = () => page.mouse.dblclick(f.x + 132, f.y + 169);
    await word();
    await page.locator(`${PANEL}[data-ready="1"]`).waitFor({ timeout: 5000 });
    assert.match(await page.locator(`${PANEL} .ls-chip`).textContent(),/5 characters/);
    await page.keyboard.press("Escape");
    await page.locator(PANEL).waitFor({ state: "detached", timeout: 3000 });
    await word();
    await page.locator(`${PANEL}[data-ready="1"]`).waitFor({ timeout: 5000 });
  });

  await step("clearing the selection closes the panel", async () => {
    await frame.evaluate(() => getSelection().removeAllRanges());
    await page.waitForTimeout(400);
    await select();
    await page.locator(PANEL).waitFor({ timeout: 5000 });
    await frame.evaluate(() => getSelection().removeAllRanges());
    await page.locator(PANEL).waitFor({ state: "detached", timeout: 3000 });
  });

  await step("no page errors", async () => assert.deepEqual(errors, []));
  await page.screenshot({ path: "/tmp/mini-lasso-e2e.png" });
} finally {
  await browser?.close();
  await host.close();
}
if (failed) { console.log(`${failed} failed`); process.exit(1); }
console.log("lasso: all passed");
