// Screenshot the real shell in light and dark, optionally with one control forced into a state.
// Usage: node shots.mjs --rt <runtime.json> --out <dir> --name <state> [options]
//   --rt     host profile runtime.json (port and shellToken). Env: MINI_RT.
//   --out    output folder, created if missing. Env: MINI_SHOTS_OUT.
//            Later tasks use docs/superpowers/specs/shots/main-theme-p1/<task>/
//   --name   state label; files are <out>/<name>-light.png and <out>/<name>-dark.png
//   --apps   comma list of app ids to open, in order (default dev.mini.files,dev.mini.notes); "none" opens none
//   --size   WxH (default 1440x900)
//   --hover  CSS selector to hover before the shot
//   --press  CSS selector to hold the mouse button down on (moves there first). The button is never released: a release over the
//            control is a click and would change the app's state (it once saved the theme). The context is closed with the button held, which fires no click.
//   --focus  CSS selector to focus (keyboard focus ring: also sends no key)
//   --click  CSS selector to click once
//   --route  shell route to open before the state is set, e.g. settings/notifications (palette dispatch, as the visual gate does)
//   --wait   extra ms to wait after the state is set (default 300)
//   --engine chromium (default) or webkit. Chromium needs CHROME_PATH (see the notes).
// Prints one line per scheme: whether the page says "could not start" and the frame count.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const gate = (f) => import(path.join(REPO, "tools/visual-gate/lib", f));
const { readRuntime, launchBrowser, newContext } = await gate("launch.mjs");
const { step, settle, dispatch } = await gate("driver.mjs");

const a = {};
for (let i = 2; i < process.argv.length; i++) if (process.argv[i].startsWith("--")) a[process.argv[i].slice(2)] = process.argv[++i];
const rtPath = a.rt || process.env.MINI_RT;
const out = a.out || process.env.MINI_SHOTS_OUT;
if (!rtPath || !out || !a.name) {
  console.error("usage: node shots.mjs --rt <runtime.json> --out <dir> --name <state> [--apps a,b] [--size WxH] [--hover sel] [--press sel] [--focus sel] [--click sel] [--route r] [--wait ms] [--engine chromium|webkit]");
  process.exit(2);
}
fs.mkdirSync(out, { recursive: true });
const [w, h] = (a.size || "1440x900").split("x").map(Number);
const apps = (a.apps ?? "dev.mini.files,dev.mini.notes").split(",").filter((x) => x && x !== "none");
const rt = readRuntime(rtPath);
const browser = await launchBrowser(a.engine || "chromium");
for (const scheme of ["light", "dark"]) {
  const ctx = await newContext(browser, rt, { w, h, scheme });
  const page = await ctx.newPage();
  await page.goto(`${rt.base}/`, { waitUntil: "load" });
  await page.waitForSelector(".shell, [data-frame]", { timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(2500);
  if (apps.length) {
    await step(page, { panes: Math.min(apps.length, 2) });
    for (const [i, appId] of apps.entries()) {
      await dispatch(page, { kind: "view", appId });
      await page.waitForTimeout(3000);
      if (i < apps.length - 1) {
        await page.mouse.click(Math.round(w * 0.8), Math.round(h * 0.55)); // focus the next pane
        await page.waitForTimeout(400);
      }
    }
  }
  if (a.route) { await dispatch(page, { kind: "route", route: a.route }); await page.waitForTimeout(1200); }
  await page.mouse.move(5, h - 5);
  await settle(page);
  if (a.focus) await page.locator(a.focus).first().focus();
  if (a.click) await page.locator(a.click).first().click();
  if (a.hover) await page.locator(a.hover).first().hover();
  if (a.press) {
    await page.locator(a.press).first().hover();
    await page.mouse.down();
  }
  await page.waitForTimeout(Number(a.wait ?? 300));
  await page.screenshot({ path: path.join(out, `${a.name}-${scheme}.png`) });
  const txt = await page.evaluate(() => document.body.textContent ?? "");
  console.log(scheme, "could-not-start:", /could not start/i.test(txt), "frames:", await page.locator("iframe, webview").count());
  await ctx.close();
}
await browser.close();
