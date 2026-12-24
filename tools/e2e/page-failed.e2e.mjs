// A page that cannot be opened, in the real Browser with the Chromium engine: an address nobody answers at is told at once, a slow site
// is opened without a wait and its failure is told when it comes, and trying again opens the site once it answers.
// Not in gate-list.txt: it needs the built shell, the packed apps and a Chrome:
//   MINI_DEV_UI=$PWD/ui/shell/dist MINI_KEYSTORE=keyfile MINI_ENGINE_NO_SANDBOX=1 CHROME=/path/to/chrome \
//   [MINI_SHOTS=dir] node tools/e2e/page-failed.e2e.mjs --binary target/release/mini --packages-dir packages/.local
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { createServer } from "node:net";
import { chromePath } from "../chrome-path.mjs";
import { check, done, setup } from "./lib.mjs";

process.env.MINI_ENGINE_LOCAL_DEV_MINI_ENGINE_CHROMIUM ??= chromePath();
const BROWSER = "dev.mini.browser", CHROMIUM = "dev.mini.engine.chromium", SHOTS = process.env.MINI_SHOTS;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// Takes a connection, says nothing for `hold` ms, then hangs up, or answers once `up`.
let up = false, asked = 0;
const HOLD = 6000, PAGE = "<!doctype html><title>Harbour office</title><h1>Harbour office</h1>";
const slow = createServer((s) => {
  s.on("error", () => {});
  s.once("data", async () => {
    asked++;
    if (!up) { await wait(HOLD); s.destroy(); return; }
    s.end(`HTTP/1.1 200 OK\r\ncontent-type: text/html\r\ncontent-length: ${PAGE.length}\r\nconnection: close\r\n\r\n${PAGE}`);
  });
});
await new Promise((ok) => slow.listen(0, "127.0.0.1", ok));
const slowUrl = `http://localhost:${slow.address().port}/office`;
const gone = createServer(); await new Promise((ok) => gone.listen(0, "127.0.0.1", ok));
const goneUrl = `http://localhost:${gone.address().port}/nobody`; await new Promise((ok) => gone.close(ok));

const t = await setup(process.argv.includes("--packages-dir") ? { packageDir: process.argv[process.argv.indexOf("--packages-dir") + 1] } : {});
const call = async (method, path, body) => {
  const r = await fetch(t.host.url + path, { method, headers: { Authorization: `Bearer ${t.host.shellToken}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const x = await r.text(); try { return JSON.parse(x); } catch { return x; }
};
try {
  for (const a of [BROWSER, CHROMIUM]) await t.host.install(a);
  const chosen = await call("PUT", "/api/v1/settings", { "browser.engine": CHROMIUM });
  assert.equal(chosen.error, undefined, JSON.stringify(chosen).slice(0, 300));
  const { page, frame } = await t.open(BROWSER, { shell: "Browser", w: 1200, h: 760 });
  await page.getByRole("button", { name: "Skip for now" }).click({ timeout: 1500 }).catch(() => {});
  const shot = async (name) => { if (SHOTS) { await page.waitForTimeout(400); await page.screenshot({ path: `${SHOTS}/${name}.png` }); } };
  const go = async (url) => {
    await page.keyboard.press("Escape"); await page.waitForTimeout(300);
    await page.getByRole("button", { name: /^Address|Search or type an address/ }).first().click({ timeout: 4000 });
    const field = page.getByRole("combobox", { name: "Address and search" }).first();
    await field.waitFor({ timeout: 4000 }); await field.fill(url); await page.waitForTimeout(300); await field.press("Enter");
    return Date.now();
  };
  // The Browser's own card in the page's place, with what happened and what to do.
  const card = () => frame.locator(".page-note").filter({ visible: true, hasText: "localhost" }).first();
  const again = () => card().getByRole("button", { name: "Try again" });
  // The engine is started first, so that its own start is not part of what is timed.
  up = true; await go(slowUrl); while (!asked) await wait(100); await page.waitForTimeout(2500); up = false;

  await check("an address nobody answers at is told at once", async () => {
    const at = await go(goneUrl);
    try { await again().waitFor({ timeout: 5000 }); } finally { await shot("01-nobody"); }
    console.log(`  told after ${Date.now() - at} ms: ${(await card().textContent()).trim().slice(0, 140)}`);
    assert.match(await card().textContent(), /refused|did not answer|nothing answered/i);
  });
  await check("a slow site opens without a wait, and its failure is told when it comes", async () => {
    asked = 0; await go(slowUrl); while (!asked) await wait(50);
    const at = Date.now(); await page.waitForTimeout(1500); await shot("02-slow-loading");
    assert.equal(await card().count(), 0, "nothing has failed yet");
    try { await again().waitFor({ timeout: 40000 }); } finally { await shot("03-slow-failed"); }
    console.log(`  told after ${Date.now() - at} ms: ${(await card().textContent()).trim().slice(0, 140)}`);
  });
  await check("the address stays, and trying again opens the site once it answers", async () => {
    assert.ok((await page.getByRole("button", { name: /^Address: localhost/ }).count()) > 0, "the address is still the site's");
    up = true; asked = 0;
    await again().click({ timeout: 4000 });
    await card().waitFor({ state: "hidden", timeout: 8000 });
    while (!asked) await wait(50);
    await page.waitForTimeout(1000); await shot("04-again");
  });
} catch (e) { console.log(`       ${e.message}`); } finally { slow.close(); await t.close(); }
done(t.errors.filter((e) => !/Failed to load resource|Permissions policy violation/.test(e)));
