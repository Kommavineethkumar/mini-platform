// Watch one part of a page (docs/design/page-watch.md, "One part of a page") against the real host with the Chromium engine: a person
// picks the part with real mouse and keys on the engine's own page, the watch is set up, and only that part is followed when the site
// changes. Not in gate-list.txt: it needs the built shell, the packed apps, a Chrome, and a site at a public address that belongs to
// this machine alone, because Mini watches only public pages (a second address on `lo`, Linux, as root):
//   MINI_WATCH_SITE=93.184.216.34:80 MINI_DEV_UI=$PWD/ui/shell/dist MINI_KEYSTORE=keyfile MINI_ENGINE_NO_SANDBOX=1 CHROME=/path/to/chrome \
//   [MINI_SHOTS=dir] node tools/e2e/watch-part.e2e.mjs --binary target/debug/mini --packages-dir packages/.local
import assert from "node:assert/strict";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromePath } from "../chrome-path.mjs";
import { check, done, setup } from "./lib.mjs";

const [ip, port = "80"] = (process.env.MINI_WATCH_SITE ?? "93.184.216.34:80").split(":");
for (const k of ["NO_PROXY", "no_proxy"]) process.env[k] = `${process.env[k] ?? ""},${ip},127.0.0.1,localhost`;
process.env.MINI_ENGINE_LOCAL_DEV_MINI_ENGINE_CHROMIUM ??= chromePath();
const argOf = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
const SHOTS = process.env.MINI_SHOTS;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const BROWSER = "dev.mini.browser", CHROMIUM = "dev.mini.engine.chromium";

// The site. `site` is what changes between checks.
const site = { rate: "84.91", news: 1, order: "In transit", redesign: false };
const CSS = `<style>body{font:16px/1.5 system-ui;margin:0;color:#1d2433;background:#f6f7f9}header{padding:14px 40px;background:#fff;border-bottom:1px solid #e3e6ec}main{max-width:760px;margin:24px auto;display:grid;gap:18px}section{background:#fff;border:1px solid #e3e6ec;border-radius:12px;padding:16px 24px}h2{font-size:18px;margin:0 0 8px}td,th{text-align:left;padding:6px 28px 6px 0}.v{font-size:28px}</style>`;
const news = () => `<section><h2>News</h2><p>Story ${site.news} is about the harbour and has nothing to do with rates.</p><p>The ferry runs every day of the week until the end of March.</p></section>`;
const rate = () => (site.redesign ? `<section class="k7"><div><h2>Exchange rate</h2><p>One dollar: <b>${site.rate}</b></p></div></section>` : `<section id="rates-41877"><h2>Exchange rate</h2><div class="rate"><span>One dollar:</span> <b class="v">${site.rate}</b></div></section>`);
const orders = () => site.noOrders ? "" : `<section><h2>Orders</h2><table><tr><th>Order</th><th>Item</th><th>Status</th></tr>${site.redesign ? "<tr><td>Order 90114</td><td>Kettle</td><td>Packed</td></tr>" : ""}<tr><td>Order 48213</td><td>Oak desk</td><td>Delivered</td></tr><tr><td>Order 48377</td><td>Lamp</td><td class="s">${site.order}</td></tr></table></section>`;
const html = () => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Harbour Exchange</title>${CSS}</head><body><header><b>Harbour Exchange</b></header><main>${site.redesign ? `<section><h2>Winter sale</h2><p>Half price until Sunday.</p></section>${rate()}${orders()}${news()}` : `${news()}${rate()}${orders()}`}</main></body></html>`;
const srv = createServer((q, s) => { if (q.url !== "/today") { s.writeHead(204); return s.end(); } s.writeHead(200, { "content-type": "text/html; charset=utf-8" }); s.end(html()); });
await new Promise((ok) => srv.listen(Number(port), ip, ok));
const url = `http://${ip}${port === "80" ? "" : `:${port}`}/today`;

// The host refuses to start an engine whose pack is more than some weeks behind Chrome's security updates (ER1). The engine here is
// the Chrome in CHROME, not the pack's download, and it only opens this script's own localhost pages from a profile that is thrown
// away, so the script installs a copy of the pack dated today, as crates/mini-host/tests/engines.rs does. Nothing of it is kept.
const { unzipSync, zipSync, strFromU8, strToU8 } = createRequire(new URL("../../sdk/js/package.json", import.meta.url))("fflate");
const from = resolve(argOf("packages-dir", "packages/.local")), packageDir = mkdtempSync(join(tmpdir(), "mini-watch-part-"));
process.once("exit", () => rmSync(packageDir, { recursive: true, force: true }));
for (const a of [BROWSER, "dev.mini.agent"]) copyFileSync(join(from, `${a}.minipkg`), join(packageDir, `${a}.minipkg`));
const pack = unzipSync(readFileSync(join(from, `${CHROMIUM}.minipkg`))), packManifest = JSON.parse(strFromU8(pack["manifest.json"]));
packManifest.engine.minUpstream = new Date().toISOString().slice(0, 10);
pack["manifest.json"] = strToU8(JSON.stringify(packManifest));
writeFileSync(join(packageDir, `${CHROMIUM}.minipkg`), zipSync(pack));

const t = await setup({ packageDir });
const call = async (method, path, body, token = t.host.shellToken) => {
  const r = await fetch(t.host.url + path, { method, headers: { Authorization: `Bearer ${token}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const x = await r.text();
  try { return JSON.parse(x); } catch { return x; }
};
const act = (action, input, token) => call("POST", "/api/v1/actions/invoke", { action, input, context: { workspace: t.host.workspaceId } }, token);
const until = async (what, fn, ms = 15000) => { const end = Date.now() + ms; for (;;) { const v = await fn().catch(() => null); if (v) return v; if (Date.now() > end) assert.fail(`timed out: ${what}`); await new Promise((r) => setTimeout(r, 200)); } };

try {
  for (const a of [BROWSER, CHROMIUM, "dev.mini.agent"]) await t.host.install(a);
  const chosen = await call("PUT", "/api/v1/settings", { "browser.engine": CHROMIUM });
  assert.equal(chosen.error, undefined, `the Chromium engine can be used: ${JSON.stringify(chosen).slice(0, 300)}`);
  const { page, frame } = await t.open(BROWSER, { shell: "Browser", w: 1360, h: 820 });
  await page.getByRole("button", { name: "Skip for now" }).click({ timeout: 1500 }).catch(() => {});
  const shot = async (name) => { if (SHOTS) { await page.waitForTimeout(350); await page.screenshot({ path: `${SHOTS}/${name}.png` }); } };
  const go = async () => {
    for (let n = 0; ; n++) {
      await page.keyboard.press("Escape"); await page.waitForTimeout(300);
      await page.getByRole("button", { name: /^Address|Search or type an address/ }).first().click({ timeout: 4000 });
      const field = page.getByRole("combobox", { name: "Address and search" }).first();
      await field.waitFor({ timeout: 4000 }); await field.fill(url); await page.waitForTimeout(400); await field.press("Enter");
      await frame.waitForTimeout(2500);
      if ((await page.getByRole("button", { name: new RegExp(`^Address: ${ip.replace(/\./g, "\\.")}`) }).count()) > 0) return;
      if (n === 2) { await shot("did-not-go"); assert.fail("the Browser did not go to the site"); }
    }
  };
  // The engine's page is a canvas: a press on the picture is sent on as real input. Places are read from a second Chrome page of the
  // same size, so the script never looks inside the engine.
  const canvas = () => frame.locator("canvas.eng-canvas:visible").first();
  const ruler = await t.browser.newPage();
  const at = async (pick) => {
    const box = await canvas().boundingBox();
    await ruler.setViewportSize({ width: Math.round(box.width), height: Math.round(box.height) });
    await ruler.setContent(html());
    const b = await pick(ruler).boundingBox();
    return { x: box.x + b.x + b.width / 2, y: box.y + b.y + b.height / 2 };
  };
  const press = async (pick, o = {}) => { const p = await at(pick); await page.mouse.move(p.x, p.y); await page.waitForTimeout(150); await page.mouse.click(p.x, p.y, o); await page.waitForTimeout(700); };
  const more = async (name, group = "More for this page") => {
    await page.getByRole("button", { name: "More", exact: true }).first().click(); await page.waitForTimeout(400);
    const item = page.getByRole("menuitem", { name });
    if (!(await item.count())) { await page.getByRole("menuitem", { name: "More…", exact: true }).click(); await page.waitForTimeout(400); }
    if (!(await item.count())) { await page.getByRole("menuitem", { name: group }).click(); await page.waitForTimeout(300); }
    await item.first().click({ timeout: 5000 });
  };
  const step = async (name, fn) => { let ok = false; await check(name, async () => { try { await fn(); ok = true; } catch (e) { await shot("failed-here"); throw e; } }); if (!ok) throw new Error("the parts after it were not run"); };
  const bar = frame.locator('[aria-label="Part to watch"]'), says = () => bar.locator(".cp-one").textContent();
  const watches = async () => (await act("browser.watch.list.v1", {})).output.watches;
  const look = async (id) => { const r = await act("browser.watch.check.v1", { id }); assert.ok(r.output, JSON.stringify(r)); return r.output.check; };

  await step("the part is picked with a press, named, and watched by itself", async () => {
    await go();
    await more("Watch a part of this page…");
    await bar.waitFor(); await shot("01-start");
    await press((p) => p.locator(".v"));
    await until("the part is named", async () => /One dollar/.test(await says()) && /84\.91/.test(await says()));
    await shot("02-picked");
    await bar.getByRole("button", { name: "Watch this part" }).click();
    await until("the watch is there", async () => (await watches()).length === 1);
    const [w] = await watches();
    assert.equal(w.part.name, "One dollar"); assert.equal(w.title, "Harbour Exchange"); assert.equal(w.problem, undefined, JSON.stringify(w.problem));
    await bar.waitFor({ state: "detached" }); await shot("03-watching");
  });
  await step("news on the page is not a change; a new rate after a redesign is, with both figures", async () => {
    const [w] = await watches();
    site.news = 2; assert.equal((await look(w.id)).result, "no");
    site.news = 3; site.redesign = true; site.rate = "85.02";
    const c = await look(w.id);
    assert.deepEqual([c.result, c.gone, c.added], ["match", ["84.91"], ["85.02"]], JSON.stringify(c));
    site.redesign = false; site.rate = "84.91"; await look(w.id);
    await act("browser.watch.remove.v1", { id: w.id });
  });
  await step("the keyboard alone picks and watches", async () => {
    await more("Watch a part of this page…"); await bar.waitFor(); await page.waitForTimeout(400);
    for (const k of ["ArrowDown", "ArrowRight", "ArrowDown", "ArrowRight"]) { await page.keyboard.press(k); await page.waitForTimeout(120); }
    await shot("04-keys");
    await page.keyboard.press("Enter");
    await until("the watch is there", async () => (await watches()).length === 1);
    assert.match((await watches())[0].part.says, /84\.91/);
    await act("browser.watch.remove.v1", { id: (await watches())[0].id });
    // The page has its full height again once the bar is gone, and the picture of it follows a moment later.
    await bar.waitFor({ state: "detached" }); await page.waitForTimeout(1000);
  });
  await step("a right-click starts with the part under the pointer, and the row is followed by its name", async () => {
    await press((p) => p.locator(".s"), { button: "right" });
    const row = frame.getByRole("menuitem", { name: "Watch this part of the page…" });
    if (!(await row.count())) await frame.getByRole("menuitem", { name: "More…", exact: true }).click();
    await row.click();
    await bar.waitFor(); await until("the part is there at once", async () => /In transit/.test(await says()));
    await bar.getByRole("textbox").fill("when it says “Delivered”");
    await bar.getByRole("button", { name: "Watch this part" }).click();
    await until("the watch is there", async () => (await watches()).length === 1);
    const [w] = await watches();
    assert.equal((await look(w.id)).result, "no", "the other order says Delivered already");
    site.redesign = true; site.order = "Delivered";
    assert.equal((await look(w.id)).result, "match");
  });
  await step("Escape stops it, with nothing set up and nothing left on the page", async () => {
    const before = (await watches()).length;
    await go(); await more("Watch a part of this page…"); await bar.waitFor(); await page.waitForTimeout(300);
    await page.keyboard.press("Escape"); await bar.waitFor({ state: "detached" });
    assert.equal((await watches()).length, before);
  });
  await step("a part that is gone can give way to the whole page, from its row in Watched pages, with Undo", async () => {
    const [had] = await watches(); await act("browser.watch.remove.v1", { id: had.id });
    const w = (await act("browser.watch.create.v1", { url, part: had.part, title: "Harbour Exchange" })).output.watch; site.noOrders = true;
    // The row says so, and offers it, once two checks agree.
    for (const _ of [1, 2]) assert.equal((await look(w.id)).problem, "part_gone");
    await more("Watched pages", "Your lists");
    const row = frame.getByRole("button", { name: "More for Harbour Exchange" }).first(), one = async () => (await watches())[0];
    await row.waitFor(); await row.click(); await shot("07-part-gone");
    await frame.getByRole("menuitem", { name: "Watch the whole page" }).click();
    await until("the whole page is watched", async () => !(await one()).part);
    await shot("08-whole-page");
    await frame.getByRole("button", { name: "Undo" }).last().click();
    await until("the part is back", async () => !!(await one()).part);
    site.noOrders = false; await go();
  });
  if (SHOTS) {
    await more("Watch a part of this page…"); await bar.waitFor(); await press((p) => p.locator("section b"));
    await page.emulateMedia({ colorScheme: "dark" }); await call("PUT", "/api/v1/settings", { "appearance.theme": "dark" }); await shot("05-dark");
    await page.setViewportSize({ width: 560, height: 820 }); await shot("06-narrow");
  }
} catch (e) { console.log(`       ${e.message}`); } finally {
  const mine = t.errors.filter((e) => !/Failed to load resource|Permissions policy violation/.test(e));
  await t.close();
  srv.close(); srv.closeAllConnections?.();
  done(mine);
}
