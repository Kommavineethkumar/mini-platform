// The Browser's joined Labs switches (apps/browser/src/core/joinedSwitches.ts) in Mini's own window, on the real Chromium engine: what a
// person had set before stays as it was, one press on Reader extras or Check your website moves every part, and the switches are found
// in Settings > Labs. Needs the built shell, the packed apps and the Chromium the engine pack names:
//   MINI_DEV_UI=$PWD/ui/shell/dist CHROME=/path/to/chrome [MINI_SHOTS=dir] node tools/e2e/labs-joined.e2e.mjs --binary target/debug/mini
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { chromePath } from "../chrome-path.mjs";
import { browserMenuRow, check, done, openLabsTab, setup, snap } from "./lib.mjs";

process.env.MINI_ENGINE_LOCAL_DEV_MINI_ENGINE_CHROMIUM ??= chromePath();
const BROWSER = "dev.mini.browser";
const para = (n) => `<p>Paragraph ${n}. The harbour keeps a ledger of every tide, and the keeper reads it aloud each evening so that nobody forgets how the water moved. It is slow work and nobody is paid for it.</p>`;
const srv = createServer((_q, s) => { s.writeHead(200, { "content-type": "text/html" }); s.end(`<!doctype html><title>The Tide Ledger</title><article><h1>The Tide Ledger</h1><p>By A. Keeper</p>${[1, 2, 3, 4, 5, 6].map(para).join("")}</article>`); });
await new Promise((ok) => srv.listen(0, "127.0.0.1", ok));
const site = `http://localhost:${srv.address().port}/ledger`;
const t = await setup();
const call = async (method, path, body) => {
  const r = await fetch(t.host.url + path, { method, headers: { Authorization: `Bearer ${t.host.shellToken}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const x = await r.text(); assert.ok(r.ok, `${method} ${path}: ${r.status} ${x.slice(0, 200)}`);
  return x ? JSON.parse(x) : undefined;
};
const waitFor = async (what, fn, ms = 12000) => { for (const end = Date.now() + ms; ;) { if (await fn()) return; if (Date.now() > end) assert.fail(`timed out: ${what}`); await new Promise((r) => setTimeout(r, 200)); } };
try {
  assert.ok(t.host.install, "labs-joined.e2e.mjs needs the real host: pass --binary <path> or MINI_E2E_BINARY");
  for (const a of [BROWSER, "dev.mini.engine.chromium"]) await t.host.install(a);
  await call("PUT", "/api/v1/settings", { "browser.engine": "dev.mini.engine.chromium" });
  // As an older Mini left it: only one of the three Reader switches on.
  await call("PUT", `/api/v1/apps/${BROWSER}/settings`, { labsZoom: true });
  const { page, frame } = await t.open(BROWSER, { shell: "Browser", w: 1360, h: 840 });
  await page.getByRole("button", { name: "Skip for now" }).click({ timeout: 2500 }).catch(() => {});
  const set = (patch) => call("PUT", `/api/v1/apps/${BROWSER}/settings`, patch);
  const more = async (name) => { await page.getByRole("button", { name: "More", exact: true }).first().click(); await page.waitForTimeout(400); return browserMenuRow(page, name); };
  await page.getByRole("button", { name: /^Address|Search or type an address/ }).first().click();
  const field = page.getByRole("combobox", { name: "Address and search" }).first();
  await field.fill(site); await page.waitForTimeout(400); await field.press("Enter");
  await frame.locator("canvas.eng-canvas:visible").first().waitFor({ timeout: 20000 });
  await page.waitForTimeout(1500);
  const zoom = frame.locator(".zoom-control"), typeset = frame.locator(".typeset"), rewrite = frame.getByText(/Rewrite for me/);

  await check("a person who had only one Reader switch on keeps just that one", async () => {
    await (await more(/^Reader mode/)).click();
    await zoom.first().waitFor();
    assert.equal(await typeset.count(), 0, "no typeset page");
    assert.equal(await rewrite.count(), 0, "no rewriting");
    await snap(page, "joined-one-kept");
  });
  await check("the one switch moves all three, on and off", async () => {
    await set({ labsReaderExtras: true });
    await typeset.first().waitFor();
    await waitFor("rewriting", async () => (await rewrite.count()) > 0);
    await snap(page, "joined-reader-on");
    await set({ labsReaderExtras: false });
    await waitFor("the plain Reader", async () => (await typeset.count()) + (await zoom.count()) + (await rewrite.count()) === 0);
    assert.equal(await frame.locator(".reader").count(), 1);
  });
  await check("Check your website brings both of its tools, and takes both away", async () => {
    for (const on of [true, false]) {
      await set({ labsSiteChecks: on }); await page.waitForTimeout(500);
      const record = await more(/^Record a page check/);
      const calls = await browserMenuRow(page, /^Calls this page makes/);
      assert.deepEqual([!!record, !!calls], [on, on]);
      if (on) await snap(page, "joined-site-checks");
      await page.keyboard.press("Escape"); await page.waitForTimeout(300);
    }
  });
  await check("Settings shows one switch for each, on while an older one still is, and one press turns the parts off", async () => {
    await set({ labsReaderExtras: null, labsSiteChecks: null });
    const s = await t.browser.newPage({ viewport: { width: 1280, height: 900 } });
    await s.goto(t.host.url); await s.waitForTimeout(1500);
    await s.getByRole("button", { name: "Skip for now" }).click({ timeout: 1500 }).catch(() => {});
    await openLabsTab(s);
    const find = s.getByRole("searchbox").or(s.getByPlaceholder(/Find a switch/)).last(); await find.fill("Rewrite an article");
    const sw = s.getByRole("switch", { name: "Reader extras" }).first();
    await sw.waitFor(); assert.equal(await sw.getAttribute("aria-checked"), "true", "it reads on: the older switch is");
    await snap(s, "joined-settings");
    await sw.click();
    await waitFor("the choice to be saved", async () => (await call("GET", `/api/v1/apps/${BROWSER}/settings`)).labsReaderExtras === false);
    for (const gone of ["Pinch to shorten in Reader", "What an extension would do in Mini", "See what a page asks its server for"]) assert.equal(await s.getByRole("switch", { name: gone }).count(), 0, gone);
    await s.close();
  });
} finally { await t.close(); srv.close(); }
done(t.errors);
