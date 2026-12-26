// Run from ui/shell: node ../../apps/editor/test/run-browser.mjs src/frame/browserBand.browser.mjs (or alone from the repository root:
// node ui/shell/src/frame/browserBand.browser.mjs; CHROME_PATH overrides the local Chrome; BAND_SHOTS=dir saves
// a strip of the band per case). The real shell frame and CSS in Chrome, measured (docs/design/browser-chrome-in-topbar.md § 2, Phase 0):
// at every width and sidebar mode the Browser's navigation, pill and page items sit beside the island without touching it, the window keeps
// room to be dragged by, the pane-count buttons that cannot work are gone below 1100 px, Forward leaves below 1000 px, and below 720 px the
// band lets go so the app keeps its own bar.
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { chromium } from "playwright-core";
import { createServer } from "vite";

const chrome = process.env.CHROME_PATH ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const shots = process.env.BAND_SHOTS;
if (shots) mkdirSync(shots, { recursive: true });

// Through apps/editor/test/run-browser.mjs (TEST_BASE_URL) the runner's server is used: a second Vite server on the same root re-optimises
// dependencies under the first and aborts a navigation. Run on its own, the script starts a server of its own.
const server = process.env.TEST_BASE_URL ? null : await createServer({ root: new URL("../../", import.meta.url).pathname, logLevel: "error", server: { port: 0, host: "127.0.0.1", watch: null, hmr: false } });
await server?.listen();
const base = `${process.env.TEST_BASE_URL ?? `http://127.0.0.1:${server.httpServer.address().port}`}/lab/band/index.html`;

const state = {
  v: 1, url: "https://github.com/mini-platform/pull/18", text: "github.com", security: "secure", web: true, private: false, agent: false, canBack: true, canForward: true, loading: false, tabs: 7,
  items: [
    { id: "bookmark", title: "Bookmark this page", icon: "star", default: "band" }, { id: "reader", title: "Reader mode", icon: "reader", default: "menu" },
    { id: "zoom", title: "Reset zoom", icon: "search", default: "band", text: "125%" }, { id: "downloads", title: "Downloads", icon: "download", default: "menu" },
  ],
  menu: [{ id: "menu:newTab", label: "New tab", icon: "plus" }],
};

const failures = [];
// Chrome on this Mac is killed by the system roughly 30 s after launch ("Target page, context or browser has been closed"), and a long
// run outlives that. So the browser is one small helper's: a fresh one is launched before a case when the current one is older than
// MAX_AGE_MS or has disconnected, and a case that lost its browser mid-way is run once more on a fresh one. Anything else a case throws
// (a real failure) goes straight up with its message.
const MAX_AGE_MS = 15000;
const DEAD = /Target page, context or browser has been closed|browser has been closed|Browser closed|Target closed|Connection closed/i;
let browser = null;
let page = null;
let bornAt = 0;
async function freshPage() {
  await browser?.close().catch(() => {});
  browser = await chromium.launch({ executablePath: chrome, headless: true, args: ["--disable-gpu"] });
  bornAt = Date.now();
  // One page per browser (a fresh page per case exhausts headless Chrome on some Macs); a fresh navigation resets the stores.
  // The clipboard is the real one: Paste and go reads it on a press.
  const context = await browser.newContext();
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  page = await context.newPage();
  await page.route("**/apps/dev.mini.browser/**", route => route.fulfill({ contentType: "text/html", body: "<p>Page</p>" }));
  await page.route("**/api/v1/**", route => route.fulfill({ status: 404, json: {} }));
  await page.route("**/api/v1/dev/shell-token", route => route.fulfill({ json: { token: "lab" } }));
}
const stale = () => !browser?.isConnected() || Date.now() - bornAt > MAX_AGE_MS;

async function runCase(w, sb) {
  const traffic = sb.endsWith("+macOS");
  await page.setViewportSize({ width: w, height: 800 });
  await page.goto("about:blank");
  await page.goto(base, { waitUntil: "load" });
  await page.waitForFunction(() => !!window.__lab);
  await page.evaluate(({ state, sb }) => {
    const { store, toolbar, parseToolbarState } = window.__lab;
    store.sidebarHidden.value = sb.startsWith("hidden");
    store.sidebarCollapsed.value = sb.startsWith("rail");
    store.layout.value = { mode: 1, items: [{ id: "b1", appId: "dev.mini.browser", viewId: "main", slot: "pane" }] };
    toolbar.toolbarStates.value = { b1: parseToolbarState(state) };
  }, { state, sb });
  // The lab mounts the shell frame a moment after `__lab` exists: wait for the frame itself, not for a fixed time.
  await page.waitForSelector(".shell .tb-center > *");
  await page.waitForTimeout(200);
  // macOS draws traffic lights over the band when the full sidebar is not covering them: 80 px of the band are theirs.
  if (traffic) { await page.evaluate(() => document.querySelector(".shell").classList.add("traffic")); await page.waitForTimeout(200); }
  const m = await page.evaluate(() => {
    const r = (el) => { if (!el) return null; const b = el.getBoundingClientRect(); return { l: b.left, r: b.right, w: b.width }; };
    return {
      island: r(document.querySelector(".tb-center > *")), left: r(document.querySelector(".bb-left")), right: r(document.querySelector(".bb-right")), tbRight: r(document.querySelector(".tb-right")),
      pane: r(document.getElementById("pane-b1")), pill: r(document.querySelector(".bb-pill")), space: r(document.querySelector(".topband .window-drag-space")),
      pillMax: parseFloat(document.querySelector(".bb-pill")?.style.maxWidth ?? ""), layouts: !!document.querySelector(".tb-layouts"), forward: !!document.querySelector('[aria-label="Forward"]'),
      chip: !!document.querySelector('[data-testid="band-tabs"]'), items: [...document.querySelectorAll(".bb-right [data-item]")].map((e) => e.dataset.item),
    };
  });
  const at = `${w}px, ${sb} sidebar`;
  const check = (ok, what) => { if (!ok) failures.push(`${at}: ${what}`); };
  if (w < 720) { check(!m.left, "the band should let go below 720 px"); }
  else {
    check(!!m.left && !!m.right && !!m.island, "the Browser's controls are in the band");
    if (m.left && m.island) check(m.left.r <= m.island.l, `the left group (${Math.round(m.left.r)}) reaches into the island (${Math.round(m.island.l)})`);
    if (m.right && m.island) check(m.right.l >= m.island.r, `the page items (${Math.round(m.right.l)}) reach into the island (${Math.round(m.island.r)})`);
    if (m.left && m.island && m.tbRight) check((m.island.l - m.left.r) + (m.tbRight.l - m.island.r) >= 100, "less than 100 px of the band is left to drag the window by");
    check(m.layouts === (w >= 1100), "the pane-count buttons show exactly where more than one pane can exist");
    check(m.forward === (w >= 1000), "Forward is its own button from 1000 px up and lives in More below");
    check(m.pill ? m.pill.w >= 36 : false, "the address pill is there");
    // The address is as wide as what it shows (a titled tab is far short of its room) and the bare strip after it, up to the right-hand
    // group, is drag space: a press just right of the pill hits the strip, not a control, and asks the desktop to drag the window.
    if (m.pill && m.space && m.island) {
      check(m.pill.w < m.pillMax - 1 || m.pillMax < 260, `the address (${Math.round(m.pill.w)} px) should be narrower than the room it was given (${Math.round(m.pillMax)} px)`);
      check(m.space.l >= m.pill.r - 0.5 && m.space.w > 0, `the drag space (${Math.round(m.space.l)}, ${Math.round(m.space.w)} px wide) should start right of the address (${Math.round(m.pill.r)}) and not be empty`);
      const x = m.pill.r + 12;
      const hit = await page.evaluate((x) => {
        const el = document.elementFromPoint(x, 20);
        return { control: !!el?.closest("button, input, .bb-pill, .bb-left, .bb-right"), tag: el?.className || el?.tagName };
      }, x);
      check(!hit.control, `a press 12 px right of the address lands on a control (${hit.tag})`);
      await page.evaluate(() => { window.__MINI__ = { desktop: true, platform: "macos" }; window.__sent = []; window.ipc = { postMessage: (m) => window.__sent.push(m) }; });
      await page.mouse.move(x, 20);
      await page.mouse.down();
      await page.mouse.up();
      const sent = await page.evaluate(() => window.__sent.map((m) => JSON.parse(m).op));
      check(sent.join() === "startDrag", `a press 12 px right of the address should post startDrag, posted [${sent}]`);
      await page.evaluate(() => { delete window.__MINI__; delete window.ipc; });
    }
    await page.evaluate(() => window.__lab.fake("b1", () => ({ rows: [] })));
    for (const centered of [true, false]) {
      await page.evaluate(on => { window.__lab.toolbar.addressPalette.value = on; }, centered);
      await page.locator(".bb-text").click({ timeout: 3000 });
      const field = page.locator(".bb-field");
      await field.locator("input:focus").waitFor({ timeout: 3000 });
      const before = await field.boundingBox();
      await page.keyboard.type("example");
      check(await field.locator("input").inputValue({ timeout: 3000 }) === "example", "typing replaces the selected URL");
      const after = await field.boundingBox();
      check(before && after && Math.abs(before.x - after.x) <= 0.5 && Math.abs(before.width - after.width) <= 0.5 && Math.abs(before.y - after.y) <= 0.5, "typing keeps the address field still (within half a pixel)");
      if (before) {
        check(before.x >= 0 && before.x + before.width <= w, "the field fits the window");
        check(centered ? Math.abs(before.x + before.width / 2 - (m.pane.l + m.pane.r) / 2) < 1 : Math.abs(before.x - m.pill.l) < 1, "the address follows its placement setting");
      }
      await page.keyboard.press("Escape");
      await field.waitFor({ state: "detached", timeout: 3000 });
    }
    // Right-click on the pill opens a small menu inside the window; Paste and go reads the real clipboard on the press and sends it to the app.
    await page.evaluate(() => { window.__sent2 = []; window.__lab.fake("b1", (name, args) => { window.__sent2.push({ name, args }); return { rows: [] }; }); });
    await page.evaluate(() => navigator.clipboard.writeText("mini roadmap"));
    await page.locator(".bb-text").click({ button: "right", timeout: 3000 });
    const entries = page.locator('[role="menuitem"]');
    await entries.first().waitFor({ timeout: 3000 });
    check((await entries.allTextContents()).map((t) => t.trim()).join() === "Paste and go,Copy link", "right-click on the address offers Paste and go and Copy link");
    const box = await entries.first().boundingBox();
    check(!!box && box.x >= 0 && box.x + box.width <= w, "the address menu fits the window");
    await entries.first().click({ timeout: 3000 });
    await page.waitForFunction(() => window.__sent2.some((c) => c.name === "toolbar.paste"), null, { timeout: 3000 });
    const pasted = await page.evaluate(() => window.__sent2.find((c) => c.name === "toolbar.paste").args.text);
    check(pasted === "mini roadmap", `Paste and go sent the clipboard (${pasted})`);
    const closed = await entries.first().waitFor({ state: "detached", timeout: 3000 }).then(() => true, () => false);
    check(closed, "the menu closes after Paste and go");
    // A blank tab keeps a floor, so "Search or type an address" stays easy to hit.
    await page.evaluate((st) => { window.__lab.toolbar.toolbarStates.value = { b1: window.__lab.parseToolbarState({ ...st, url: "mini://newtab", text: "", title: "", web: false }) }; }, state);
    await page.waitForTimeout(200);
    const blank = await page.evaluate(() => {
      const p = document.querySelector(".bb-pill"); const b = p?.getBoundingClientRect(); const isl = document.querySelector(".tb-center > *")?.getBoundingClientRect();
      return { w: b?.width ?? 0, r: b?.right ?? 0, islandL: isl?.left ?? Infinity, max: parseFloat(p?.style.maxWidth ?? ""), blankClass: !!p?.classList.contains("blank") };
    });
    // An icon-only pill (no max width set) has no text to protect: no floor, and it never runs under the island.
    if (Number.isNaN(blank.max)) check(!blank.blankClass && blank.w <= 48 && blank.r <= blank.islandL + 0.5, `an icon-only blank address (${Math.round(blank.w)} px) takes no floor and stays left of the island`);
    else check(blank.w >= Math.min(blank.max, 220) - 1, `a blank tab's address (${Math.round(blank.w)} px) keeps at least ${Math.round(Math.min(blank.max, 220))} px`);
  }
  if (shots) await page.screenshot({ path: `${shots}/band-${w}-${sb}.png`, clip: { x: 0, y: 0, width: w, height: 120 } });
}

async function runCaseOnce(w, sb) {
  if (stale()) await freshPage();
  const mark = failures.length;
  try { await runCase(w, sb); }
  catch (e) {
    if (browser.isConnected() && !DEAD.test(String(e?.message ?? e))) throw e;
    failures.length = mark;
    await freshPage();
    await runCase(w, sb);
  }
}

try {
  for (const w of [700, 720, 800, 900, 1000, 1100, 1280, 1440]) for (const sb of ["full", "rail", "hidden", "rail+macOS", "hidden+macOS"]) await runCaseOnce(w, sb);
} finally {
  await browser?.close().catch(() => {});
  await server?.close();
}
assert.deepEqual(failures, [], `\n${failures.join("\n")}`);
console.log("browserBand.browser.mjs: ok");
