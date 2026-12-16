// Live check of Glide (lab `labs.glide`) with keyboard focus inside an app's frame, in a running Mini. A person is almost
// always focused in an app, so Control+Tab has to open Glide from there, and letting go of Control has to land, whichever
// frame hears the key. With the lab off the app gets Ctrl+Tab untouched.
//
// Build the shell and the apps first (pnpm build:ui; pnpm build:apps), then:
//   MINI_DEV_UI=$PWD/ui/shell/dist CHROME=/path/to/chrome-headless-shell MINI_SHOTS=$PWD/.labs-live/shots \
//     node tools/e2e/labs-glide-frame.e2e.mjs --binary /path/to/mini
import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { chromium } from "playwright-core";
import { startRealHost, openLabsMore } from "./lib.mjs";

const arg = (key, fallback) => { const i = process.argv.indexOf(key); return i < 0 ? fallback : process.argv[i + 1]; };
const shots = process.env.MINI_SHOTS ?? "/tmp/mini-sdk-shots";
mkdirSync(shots, { recursive: true });

const NOTES = "dev.mini.notes", TERMINAL = "dev.mini.terminal";
const GLIDE = "[data-testid='glide']";

const host = await startRealHost(resolve(arg("--binary", "target/release/mini")));
const browser = await chromium.launch({ executablePath: process.env.CHROME, args: ["--no-sandbox"] });
const results = [];
const errors = [];
// A page that asks about an app that is not installed gets a 404 from the host; that is the shell's own baseline noise.
const NOISE = [/Failed to load resource: the server responded with a status of 404/];

const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
page.on("console", (m) => { if (m.type() === "error" && !NOISE.some((n) => n.test(m.text()))) errors.push(`console: ${m.text().slice(0, 300)}`); });
page.on("pageerror", (e) => errors.push(`pageerror: ${String(e).slice(0, 300)}`));

const check = async (name, fn) => {
  try { await fn(); results.push({ name, ok: true }); console.log(`ok   ${name}`); }
  catch (e) { results.push({ name, ok: false }); console.log(`FAIL ${name}\n     ${String(e?.message ?? e).split("\n").slice(0, 4).join("\n     ")}`); }
};
const expect = (cond, what) => { if (!cond) throw new Error(what); };
const snap = (name) => page.screenshot({ path: join(shots, `${name}.png`) });
const sleep = (ms) => page.waitForTimeout(ms);
const shown = async (sel) => (await page.locator(sel).count()) > 0;
const until = async (what, fn, ms = 8000) => {
  const end = Date.now() + ms;
  for (;;) { if (await fn()) return; if (Date.now() > end) throw new Error(`timed out: ${what}`); await sleep(100); }
};

const boot = async () => {
  await page.waitForFunction(() => document.querySelectorAll("button").length > 3, null, { timeout: 30000 });
  await sleep(700);
  const skip = page.locator(".setup-band").getByRole("button", { name: "Skip for now", exact: true });
  if (await skip.count()) { await skip.click(); await page.waitForFunction(() => !document.querySelector(".setup-band"), null, { timeout: 30000 }); }
  await sleep(800);
};
const closeOverlays = async () => { for (let i = 0; i < 2; i++) { if (await shown(".palette")) await page.keyboard.press("Escape"); await sleep(100); } };
const labSwitch = page.locator('[data-setting="lab-glide"] [role="switch"]');
const isOn = async () => (await labSwitch.getAttribute("aria-checked")) === "true";
/** Flip the lab on the real Labs page (Settings > Labs), and wait for the switch to say so. */
const setLab = async (on) => {
  await closeOverlays();
  if (!(await shown("input[aria-label='Search settings']"))) {
    // From the shell's own chrome, so the shortcut does not depend on what an app frame forwards.
    await page.getByRole("complementary", { name: "Sidebar" }).click({ position: { x: 6, y: 300 } }).catch(() => {});
    await page.keyboard.press("Meta+Comma");
    await page.waitForSelector("input[aria-label='Search settings']", { timeout: 10000 });
  }
  let t = page.getByRole("tab", { name: "Labs", exact: true });
  if (!(await t.count())) t = page.getByRole("button", { name: "Labs", exact: true });
  if (!(await t.count())) t = page.getByText("Labs", { exact: true });
  await t.first().click({ timeout: 10000 });
  await openLabsMore(page);
  await labSwitch.waitFor({ timeout: 10000 });
  await labSwitch.scrollIntoViewIfNeeded();
  if ((await isOn()) !== on) {
    await until("the glide switch to be ready", async () => !(await labSwitch.isDisabled()));
    await labSwitch.click();
  }
  await until(`labs.glide to read ${on ? "on" : "off"}`, async () => (await isOn()) === on);
  await sleep(500);
};

const appFrame = (app) => page.frames().find((f) => !f.isDetached() && f.url().includes(`/apps/${app}/`) && new URL(f.url()).searchParams.get("view") === "main");
/** Open an app the way a person does: its button in the sidebar, or in All apps when it is not pinned. */
const openApp = async (app, name) => {
  await host.install(app);
  await closeOverlays();
  const pinned = page.getByRole("toolbar", { name: "Favourites and apps" }).getByRole("button", { name, exact: true });
  if (await pinned.count()) await pinned.first().click({ timeout: 15000 });
  else {
    await page.getByRole("button", { name: /All apps/ }).first().click();
    await page.getByRole("dialog").getByRole("button", { name, exact: true }).first().click({ timeout: 15000 });
  }
  await until(`${name}'s frame`, async () => !!appFrame(app), 30000);
  await appFrame(app).waitForSelector("#app > *", { timeout: 15000 });
  await sleep(600);
};
/** Which app's frame has the keyboard, as the shell's document sees it ("" when the shell itself has it). */
const focusedApp = () => page.evaluate(() => {
  const a = document.activeElement;
  return a instanceof HTMLIFrameElement ? (/\/apps\/([^/]+)\//.exec(a.src)?.[1] ?? "frame") : "";
});
/** Click inside the app's frame, so keyboard focus is in the app and not in the shell. */
const focusInside = async (app) => {
  const el = page.locator(`iframe[src*="/apps/${app}/"]`).first();
  const box = await el.boundingBox();
  expect(box && box.width > 50 && box.height > 50, `${app}: its frame is not on screen`);
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await sleep(250);
  expect((await focusedApp()) === app, `${app}: clicking in its frame did not move keyboard focus there (focus is in "${await focusedApp()}")`);
};
/** Record every keydown the app's own page gets (a bubble listener on its window, like an app's own). */
const watchKeys = (app) => appFrame(app).evaluate(() => {
  window.__keys = [];
  window.addEventListener("keydown", (e) => { window.__keys.push({ key: e.key, ctrl: e.ctrlKey, prevented: e.defaultPrevented }); });
});
const keysSeen = (app) => appFrame(app).evaluate(() => window.__keys ?? []);
const chosen = () => page.locator(".gl-rail [aria-selected='true']").first().textContent().catch(() => "");
const releaseAll = async () => { await page.keyboard.up("Control").catch(() => {}); await page.keyboard.up("Shift").catch(() => {}); };

try {
  await page.goto(host.url);
  await boot();
  // Glide needs two views to glide between: two panes, the Terminal in one and Notes in the other.
  const two = page.getByRole("button", { name: "2 panes", exact: true });
  if (await two.count()) { await two.first().click(); await sleep(500); }
  await openApp(TERMINAL, "Terminal");
  await openApp(NOTES, "Notes");
  await watchKeys(NOTES);

  await check("lab off: Ctrl+Tab in an app's frame reaches the app untouched and opens nothing", async () => {
    await setLab(false);
    await openApp(NOTES, "Notes");
    await focusInside(NOTES);
    await page.keyboard.down("Control");
    await page.keyboard.press("Tab");
    await sleep(400);
    const open = await shown(GLIDE);
    await releaseAll();
    const tab = (await keysSeen(NOTES)).find((k) => k.key === "Tab" && k.ctrl);
    expect(!open, "Glide opened with the lab off");
    expect(tab, "the app never got the Ctrl+Tab keydown");
    expect(!tab.prevented, "Ctrl+Tab was kept from the app with the lab off");
  });

  await setLab(true);
  await openApp(NOTES, "Notes");

  await check("lab on: Control+Tab with focus inside an app's frame opens Glide", async () => {
    await watchKeys(NOTES);
    await focusInside(NOTES);
    await page.keyboard.down("Control");
    await page.keyboard.press("Tab");
    await sleep(600);
    const open = await shown(GLIDE);
    await snap("labs-glide-from-frame");
    if (!open) await releaseAll();
    expect(open, "Control+Tab did nothing while keyboard focus was inside the Notes frame");
  });

  await check("lab on: letting go of Control lands on the chosen app", async () => {
    expect(await shown(GLIDE), "Glide is not open");
    const pick = await chosen();
    await page.keyboard.up("Control");
    await until("Glide to close after Control was let go", async () => !(await shown(GLIDE)), 4000);
    await sleep(300);
    const now = await focusedApp();
    await snap("labs-glide-landed");
    expect(now && now !== NOTES, `landing did not move to the chosen view "${pick.replace(/\s+/g, " ")}": the keyboard is in "${now}"`);
  });
  await releaseAll();

  await check("lab on: a quick tap (Control up before the shell has the keyboard) never leaves Glide open", async () => {
    await openApp(NOTES, "Notes");
    await focusInside(NOTES);
    const before = await focusedApp();
    await page.keyboard.down("Control");
    await page.keyboard.down("Tab");
    await page.keyboard.up("Control");
    await page.keyboard.up("Tab");
    // Glide may not be up yet when the keys are already over, so wait for where the keyboard ends up, then for the canvas.
    let now = "";
    await until("the keyboard to reach the other app after a quick tap", async () => { now = await focusedApp(); return !!now && now !== before; }, 5000)
      .catch(() => {});
    await snap("labs-glide-quick-tap");
    expect(now && now !== before, `a quick tap did not switch apps: the keyboard is in "${now}"`);
    await sleep(400);
    expect(!(await shown(GLIDE)), "Glide stayed open after a quick tap");
  });
  await releaseAll();

  await check("lab on: a second Tab while it is open moves on, and Escape goes back to the app you were in", async () => {
    await openApp(NOTES, "Notes");
    await focusInside(NOTES);
    await page.keyboard.down("Control");
    await page.keyboard.press("Tab");
    await sleep(500);
    expect(await shown(GLIDE), "Glide did not open");
    const first = await chosen();
    await page.keyboard.press("Tab");
    await sleep(400);
    const second = await chosen();
    await page.keyboard.press("Escape");
    await page.keyboard.up("Control");
    await until("Glide to close after Escape", async () => !(await shown(GLIDE)), 4000);
    await sleep(300);
    expect(first !== second, `the second Tab did not move the choice (still "${first.replace(/\s+/g, " ")}")`);
    expect((await focusedApp()) === NOTES, `Escape did not give the keyboard back to Notes (it is in "${await focusedApp()}")`);
  });
  await releaseAll();

  await check("lab on: the chord stays with the shell in the Terminal too", async () => {
    await openApp(TERMINAL, "Terminal");
    await focusInside(TERMINAL);
    await page.keyboard.down("Control");
    await page.keyboard.press("Tab");
    await sleep(600);
    const open = await shown(GLIDE);
    await snap("labs-glide-from-terminal");
    await page.keyboard.up("Control");
    await until("Glide to close", async () => !(await shown(GLIDE)), 4000);
    expect(open, "Control+Tab did nothing while keyboard focus was inside the Terminal");
  });
  await releaseAll();

  await check("off again: the app gets Ctrl+Tab back", async () => {
    await setLab(false);
    await openApp(NOTES, "Notes");
    await watchKeys(NOTES);
    await focusInside(NOTES);
    await page.keyboard.down("Control");
    await page.keyboard.press("Tab");
    await sleep(400);
    const open = await shown(GLIDE);
    await releaseAll();
    const tab = (await keysSeen(NOTES)).find((k) => k.key === "Tab" && k.ctrl);
    expect(!open, "Glide opened after the lab was turned off");
    expect(tab && !tab.prevented, "the app did not get an untouched Ctrl+Tab after the lab was turned off");
  });

  await check("no console or page error", async () => { expect(!errors.length, errors.join("\n")); });
} catch (e) {
  await snap("labs-glide-frame-stopped").catch(() => {});
  results.push({ name: "the run", ok: false });
  console.log(`FAIL the run stopped early\n     ${String(e?.message ?? e).split("\n").slice(0, 6).join("\n     ")}`);
} finally {
  await browser.close();
  await host.close();
}

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length} of ${results.length} checks passed; screenshots in ${shots}`);
process.exit(failed.length ? 1 : 0);
