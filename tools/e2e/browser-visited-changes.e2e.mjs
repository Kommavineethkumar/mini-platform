// "Show what changed since your last visit" on the Browser's Watched pages, in Mini's own window on the real Chromium engine: off on a new
// Mini, turned on where the person finds it, the change shown on the next visit with a way on to watching the page, and off again with
// what was kept gone. It was a Labs switch (What changed on a page); Labs has no row for it any more. Needs the built shell, the packed
// apps and the Chromium the engine pack names:
//   MINI_DEV_UI=$PWD/ui/shell/dist CHROME=/path/to/chrome [MINI_SHOTS=dir] node tools/e2e/browser-visited-changes.e2e.mjs --binary target/debug/mini
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromePath } from "../chrome-path.mjs";
import { check, done, openLabsTab, setup, snap } from "./lib.mjs";

const BROWSER = "dev.mini.browser", TITLE = "Show what changed since your last visit";
let price = "12 dollars";
const para = (n) => `<p>Paragraph ${n}. The harbour keeps a ledger of every tide, and the keeper reads it aloud each evening so that nobody forgets how the water moved. It is slow work and nobody is paid for it.</p>`;
const srv = createServer((_q, s) => { s.writeHead(200, { "content-type": "text/html" }); s.end(`<!doctype html><title>The Tide Ledger</title><article><h1>The Tide Ledger</h1><p>By A. Keeper</p>${[1, 2, 3].map(para).join("")}<p>A printed copy of the ledger costs ${price} at the harbour office, and the office is open every morning.</p>${[4, 5].map(para).join("")}</article>`); });
await new Promise((ok) => srv.listen(0, "127.0.0.1", ok));
// Mini never watches an address on the person's own network, so the page needs a public name: the engine is told that it is this server.
const site = "http://ledger.example", dir = mkdtempSync(join(tmpdir(), "mini-visited-")), engine = join(dir, "chrome");
writeFileSync(engine, `#!/bin/sh\nexec "${chromePath()}" --no-proxy-server --host-resolver-rules="MAP ledger.example:80 127.0.0.1:${srv.address().port}" "$@"\n`, { mode: 0o755 });
process.env.MINI_ENGINE_LOCAL_DEV_MINI_ENGINE_CHROMIUM = engine;
const t = await setup();
const call = async (method, path, body) => {
  const r = await fetch(t.host.url + path, { method, headers: { Authorization: `Bearer ${t.host.shellToken}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const x = await r.text(); assert.ok(r.ok, `${method} ${path}: ${r.status} ${x.slice(0, 200)}`);
  return x ? JSON.parse(x) : undefined;
};
const settings = () => call("GET", `/api/v1/apps/${BROWSER}/settings`);
const waitFor = async (what, fn, ms = 15000) => { for (const end = Date.now() + ms; ;) { if (await fn()) return; if (Date.now() > end) assert.fail(`timed out: ${what}`); await new Promise((r) => setTimeout(r, 200)); } };
try {
  assert.ok(t.host.install, "browser-visited-changes.e2e.mjs needs the real host: pass --binary <path> or MINI_E2E_BINARY");
  for (const a of [BROWSER, "dev.mini.engine.chromium"]) await t.host.install(a);
  await call("PUT", "/api/v1/settings", { "browser.engine": "dev.mini.engine.chromium" });
  const { page, frame } = await t.open(BROWSER, { shell: "Browser", w: 1360, h: 840 });
  await page.getByRole("button", { name: "Skip for now" }).click({ timeout: 2500 }).catch(() => {});
  const go = async (url) => {
    await page.getByRole("button", { name: /^Address|Search or type an address/ }).first().click();
    const field = page.getByRole("combobox", { name: "Address and search" }).first();
    await field.fill(url); await page.waitForTimeout(400); await field.press("Enter");
  };
  const sw = frame.getByRole("switch", { name: TITLE });
  const chip = page.getByTestId("band-changes");

  await check("Watched pages has the switch, off on a new Mini, and says what it keeps", async () => {
    await go("mini://watched");
    await sw.waitFor();
    assert.equal(await sw.getAttribute("aria-checked"), "false");
    assert.match(await frame.locator(".wp-visited").textContent() ?? "", /keeps the text of pages you visit, on this device, for 30 days/);
    await snap(page, "visited-off");
    await sw.click();
    await waitFor("the setting to be saved", async () => (await settings()).labsLookAgain === true);
    assert.equal(await sw.getAttribute("aria-checked"), "true");
    assert.match(await frame.locator(".wp-visited").textContent() ?? "", /Turning this off deletes it/);
    await snap(page, "visited-on");
  });
  await check("the next visit says what changed, and the page can be watched from there", async () => {
    await go(`${site}/ledger`);
    await frame.locator("canvas.eng-canvas:visible").first().waitFor({ timeout: 20000 });
    await page.waitForTimeout(6000);
    assert.equal(await chip.count(), 0, "nothing on the first visit");
    price = "14 dollars";
    await page.getByRole("button", { name: /^(Reload|Look again)/ }).first().click();
    await chip.waitFor({ timeout: 20000 });
    // Reload is "Look again" on a page seen before: it opens what changed by itself, and the chip opens it otherwise.
    const panel = frame.locator(".la-panel");
    await page.waitForTimeout(1500);
    if (!(await panel.count())) await chip.click();
    await panel.waitFor();
    assert.match(await panel.textContent() ?? "", /14 dollars/);
    await snap(page, "visited-change");
    await page.setViewportSize({ width: 520, height: 840 }); await page.waitForTimeout(500);
    await snap(page, "visited-change-narrow");
    await page.setViewportSize({ width: 1360, height: 840 }); await page.waitForTimeout(500);
    await panel.getByRole("button", { name: "Watch this page…" }).click();
    const form = frame.getByRole("dialog").or(frame.locator(".wd-form")).first();
    await form.waitFor();
    assert.match(await form.textContent() ?? "", /The Tide Ledger/);
    await snap(page, "visited-watch-form");
    await page.keyboard.press("Escape");
    await form.waitFor({ state: "detached" });
    await page.waitForTimeout(400); // the page comes back to the front
  });
  await check("off: the change goes, and nothing kept is left", async () => {
    await go("mini://watched");
    await sw.waitFor(); await sw.click();
    await waitFor("the setting to be saved", async () => (await settings()).labsLookAgain === false);
    await go(`${site}/ledger`); await page.waitForTimeout(4000);
    price = "16 dollars";
    await page.getByRole("button", { name: /^Reload/ }).first().click(); await page.waitForTimeout(6000);
    assert.equal(await chip.count(), 0);
    // On again: with nothing kept from before, this visit is a first one.
    await call("PUT", `/api/v1/apps/${BROWSER}/settings`, { labsLookAgain: true }); await page.waitForTimeout(800);
    price = "18 dollars";
    await page.getByRole("button", { name: /^Reload/ }).first().click(); await page.waitForTimeout(6000);
    assert.equal(await chip.count(), 0, "no change can be shown: the earlier text was deleted");
  });
  await check("Settings › Advanced › Labs has no row for it", async () => {
    const s = await t.browser.newPage({ viewport: { width: 1280, height: 900 } });
    await s.goto(t.host.url); await s.waitForTimeout(1500);
    await s.getByRole("button", { name: "Skip for now" }).click({ timeout: 1500 }).catch(() => {});
    await openLabsTab(s);
    await s.getByRole("searchbox").or(s.getByPlaceholder(/Find a switch/)).last().fill("What changed on a page"); await s.waitForTimeout(500);
    assert.equal(await s.getByRole("switch", { name: "What changed on a page" }).count(), 0);
    await s.close();
  });
} finally { await t.close(); srv.close(); rmSync(dir, { recursive: true, force: true }); }
// Reload is pressed in Mini's bar, so Chrome does not let the Browser's frame take the keyboard for what opens. That is Chrome's note.
done(t.errors.filter((e) => !/focus-without-user-activation/.test(e)));
