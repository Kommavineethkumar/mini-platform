// Calls this page makes (Labs, the Browser's `labsPageCalls`) against the real host with the Chromium engine: a small shop whose page
// has a failing, a slow and a repeated call. A person opens the list, sees the trouble first, watches what one press sends, looks at
// one call, copies it, opens it in Tests (which is not there at first), and sees a page check name the call that failed. Not in
// gate-list.txt: it needs the built shell, the packed apps and a Chrome:
//   MINI_DEV_UI=$PWD/ui/shell/dist MINI_KEYSTORE=keyfile MINI_ENGINE_NO_SANDBOX=1 CHROME=/path/to/chrome [MINI_SHOTS=dir] \
//   node tools/e2e/labs-pagecalls.e2e.mjs --binary target/debug/mini --packages-dir packages/.local
import assert from "node:assert/strict";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromePath } from "../chrome-path.mjs";
import { check, done, setup } from "./lib.mjs";

process.env.MINI_ENGINE_LOCAL_DEV_MINI_ENGINE_CHROMIUM ??= chromePath();
const argOf = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
const SHOTS = process.env.MINI_SHOTS;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const BROWSER = "dev.mini.browser", CHROMIUM = "dev.mini.engine.chromium", TESTS = "dev.mini.testing";

// The shop. Its page asks for the cart, then what depends on it, one after another; Save sends an order the server can't take.
const MADE_UP = "sk_test_4242madeUPkey000ABC";
const CSS = `body{font:16px/1.5 system-ui;margin:0;color:#1d2433;background:#f6f7f9}header{padding:14px 40px;background:#fff;border-bottom:1px solid #e3e6ec;display:flex;gap:24px;align-items:center}main{min-height:900px;max-width:620px;margin:20px auto;background:#fff;border:1px solid #e3e6ec;border-radius:12px;padding:16px 28px}h1{font-size:22px;margin:0 0 8px}button{margin-right:10px;padding:9px 16px;font:600 15px system-ui;border:0;border-radius:8px;background:#2454d6;color:#fff}`;
const html = (title, body) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title><link rel="stylesheet" href="/shop.css"></head><body><header><b>Harbour Books</b></header><main>${body}</main></body></html>`;
const shop = () => html("Your order", `<h1>Your order</h1><p id="say">Two books, 38 euro</p><button id="save">Save order</button><button id="count">Count</button><img src="/book.png" alt="" width="1" height="1"><img src="/gone.png" alt="" width="1" height="1">
<script>
const get = (u, o) => fetch(u, o).then((r) => r.text()).catch(() => "");
(async () => { await get("/api/cart"); await Promise.all([get("/api/stock?book=7"), get("/api/profile?access_token=${MADE_UP}")]); await get("/api/shipping"); for (let i = 0; i < 6; i++) await get("/api/prices"); get("${other}/rates"); })();
document.getElementById("save").onclick = async () => { await get("/api/orders", { method: "POST", body: "{}" }); await get("/api/cart"); document.getElementById("say").textContent = "Saved"; };
document.getElementById("count").onclick = (e) => { e.target.textContent = "Counted"; };
</script>`);
let orders = 0;
const serve = async (q, s) => {
  const p = new URL(q.url, "http://x").pathname, send = (code, body, type = "application/json") => { s.writeHead(code, { "content-type": type, "access-control-allow-origin": "*" }); s.end(body); };
  const after = (ms) => new Promise((r) => setTimeout(r, ms));
  if (p === "/") return send(200, shop(), "text/html");
  if (p === "/calm") return send(200, html("Opening hours", "<h1>Opening hours</h1><p>Monday to Friday, 9 to 17</p>"), "text/html");
  if (p === "/save") return send(200, html("Your address", `<h1>Your address</h1><button id="save">Save address</button><p id="say"></p><script>document.getElementById("save").onclick = async () => { await fetch("/api/orders", { method: "POST" }); document.getElementById("say").textContent = "Saved"; }</script>`), "text/html");
  if (p === "/busy") return send(200, html("Big report", `<h1>Big report</h1><button id="work">Work it out</button><input id="name" aria-label="Name"><script>document.getElementById("work").onclick = () => { let n = 0; const go = () => { const end = Date.now() + 1500; while (Date.now() < end); if (++n < 5) setTimeout(go, 0); }; setTimeout(go, 600); }</script>`), "text/html");
  if (p === "/shop.css") return send(200, CSS, "text/css");
  if (p === "/book.png") return send(200, Buffer.alloc(180_000, 1), "image/png");
  if (p === "/api/cart") { await after(120); return send(200, "[]"); }
  if (p === "/api/stock") { await after(60); return send(404, "{}"); }
  if (p === "/api/profile") { await after(200); return send(200, "{}"); }
  if (p === "/api/shipping") { await after(1400); return send(200, "{}"); }
  if (p === "/api/prices") { await after(40); return send(200, "{}"); }
  if (p === "/api/orders") { orders++; await after(180); return send(500, "{}"); }
  if (p === "/rates") { await after(90); return send(200, "{}"); }
  send(404, "no", "text/plain");
};
const listen = async () => { const x = createServer(serve); await new Promise((ok) => x.listen(0, "127.0.0.1", ok)); return x; };
const srv = await listen(), srv2 = await listen();
const base = `http://localhost:${srv.address().port}`, other = `http://127.0.0.1:${srv2.address().port}`;

// The host refuses to start an engine whose pack is more than some weeks behind Chrome's security updates (ER1). The engine here is
// the Chrome in CHROME, not the pack's download, and it only opens this script's own localhost pages from a profile that is thrown
// away, so the script installs a copy of the pack dated today, as crates/mini-host/tests/engines.rs does. Nothing of it is kept.
const { unzipSync, zipSync, strFromU8, strToU8 } = createRequire(new URL("../../sdk/js/package.json", import.meta.url))("fflate");
const from = resolve(argOf("packages-dir", "packages/.local")), packageDir = mkdtempSync(join(tmpdir(), "mini-pagecalls-"));
process.once("exit", () => rmSync(packageDir, { recursive: true, force: true }));
for (const a of [BROWSER, TESTS, "dev.mini.agent"]) copyFileSync(join(from, `${a}.minipkg`), join(packageDir, `${a}.minipkg`));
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
const until = async (what, fn, ms = 15000) => { const end = Date.now() + ms; for (;;) { const v = await fn().catch(() => null); if (v) return v; if (Date.now() > end) assert.fail(`timed out: ${what}`); await new Promise((r) => setTimeout(r, 200)); } };

try {
  for (const a of [BROWSER, CHROMIUM, "dev.mini.agent"]) await t.host.install(a);
  const chosen = await call("PUT", "/api/v1/settings", { "browser.engine": CHROMIUM });
  assert.equal(chosen.error, undefined, `the Chromium engine can be used: ${JSON.stringify(chosen).slice(0, 300)}`);
  const { page, frame } = await t.open(BROWSER, { shell: "Browser", w: 1360, h: 860 });
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]).catch(() => {});
  await page.getByRole("button", { name: "Skip for now" }).click({ timeout: 1500 }).catch(() => {});
  const shot = async (name) => { if (SHOTS) { await page.waitForTimeout(350); await page.screenshot({ path: `${SHOTS}/${name}.png` }); } };
  const set = async (v) => { await call("PUT", `/api/v1/apps/${BROWSER}/settings`, v); await frame.waitForTimeout(1200); };
  const go = async (u) => {
    for (let n = 0; ; n++) {
      await page.keyboard.press("Escape"); await page.waitForTimeout(300);
      await page.getByRole("button", { name: /^Address|Search or type an address/ }).first().click({ timeout: 4000 });
      const field = page.getByRole("combobox", { name: "Address and search" }).first();
      await field.waitFor({ timeout: 4000 }); await field.fill(u); await page.waitForTimeout(400); await field.press("Enter");
      await frame.waitForTimeout(3000);
      if ((await page.getByRole("button", { name: /^Address: localhost/ }).count()) > 0) return;
      if (n === 2) { await shot("did-not-go"); assert.fail(`the Browser did not go to ${u}`); }
    }
  };
  // The engine's page is a canvas: a press is a press on the picture, sent on as real input. Positions are read from a second Chrome
  // page of the same size, so the script never looks inside the engine.
  const canvas = () => frame.locator("canvas.eng-canvas:visible").first();
  const ruler = await t.browser.newPage();
  const at = async (path, pick) => {
    const box = await canvas().boundingBox();
    await ruler.setViewportSize({ width: Math.round(box.width), height: Math.round(box.height) });
    await ruler.goto(base + path);
    const b = await pick(ruler).boundingBox();
    // The engine sends no new picture for a page that a new height leaves as it was, so the old one can stand here pressed flat. A
    // press goes where a person would see the button.
    const flat = await canvas().evaluate((c, r) => (r.height * c.width) / (c.height * r.width), box);
    return { x: box.x + b.x + b.width / 2, y: box.y + (b.y + b.height / 2) * flat };
  };
  const press = async (path, pick) => { const p = await at(path, pick); await page.mouse.move(p.x, p.y); await page.mouse.click(p.x, p.y); await page.waitForTimeout(450); };
  const more = async (name) => {
    await page.getByRole("button", { name: "More", exact: true }).first().click(); await page.waitForTimeout(400);
    const item = page.getByRole("menuitem", { name });
    if (!(await item.count())) { await page.getByRole("menuitem", { name: "More…", exact: true }).click(); await page.waitForTimeout(400); }
    await item.first().click({ timeout: 5000 });
  };
  /** Each part builds on the one before, so the first that fails ends the run. */
  const step = async (name, fn) => { let ok = false; await check(name, async () => { try { await fn(); ok = true; } catch (e) { await shot("failed-here"); throw e; } }); if (!ok) throw new Error("the parts after it were not run"); };
  const dock = frame.locator(".pc-dock"), said = async () => (await dock.locator(".pc-said").textContent()) ?? "";
  const rows = async () => (await dock.locator(".pn-row").evaluateAll((all) => all.map((r) => `${r.querySelector(".pn-name").textContent} | ${r.querySelector(".pn-said").textContent}`)));
  const row = (name) => dock.locator(".pn-row", { hasText: name });
  const clip = () => page.evaluate(() => navigator.clipboard.readText()).catch(() => "");

  await step("off, nothing of it is there", async () => {
    await go(`${base}/`);
    await page.getByRole("button", { name: "More", exact: true }).first().click(); await page.waitForTimeout(400);
    assert.equal(await page.getByRole("menuitem", { name: /calls/i }).count() + await frame.getByRole("menuitem", { name: /calls/i }).count(), 0);
    await page.keyboard.press("Escape");
  });

  await step("a page without calls says so", async () => {
    await set({ labsPageCalls: true, labsPageChecks: true });
    await go(`${base}/calm`);
    await more("Calls this page makes");
    await dock.getByText("No calls yet").waitFor();
    await shot("01-empty");
  });

  await step("the trouble comes first in words, the files are one line, the same call is one row", async () => {
    await go(`${base}/`); // Escape puts the panel away
    await more("Calls this page makes");
    await until("the calls", async () => (await rows()).some((r) => r.includes("/rates")), 20000);
    assert.equal(await said(), "1 call failed and 1 was slow since the page opened.");
    await shot("02-list");
    const all = await rows();
    assert.ok(all.some((r) => /^GET\/api\/stock\?book=7 \| Failed, 404$/.test(r)), all.join("\n"));
    assert.ok(all.some((r) => /^GET\/api\/shipping \| Slow, 1\.\d s$/.test(r)), all.join("\n"));
    assert.ok(all.some((r) => /^GET\/api\/prices6 times \| OK, /.test(r)), all.join("\n"));
    assert.ok(all.some((r) => r.includes(`${new URL(other).host}/rates`)), "another site is named");
    assert.match(await dock.textContent(), /GET \/api\/prices went out 6 times\./);
    assert.match(await dock.textContent(), /\d files, \d+ kB, 1 missing/);
    assert.ok(!(await dock.innerHTML()).includes(MADE_UP), "a key in an address is covered");
  });

  await step("Show these leaves the calls that went wrong; a row tells more and can be copied", async () => {
    await dock.getByRole("button", { name: "Show these" }).click();
    assert.equal((await rows()).length, 2);
    await row("/api/stock").click();
    await dock.getByText("The server has nothing at this address.").waitFor();
    await shot("03-problems-open");
    await dock.getByRole("button", { name: "Copy as curl" }).click(); await page.waitForTimeout(300);
    assert.equal(await clip(), `curl '${base}/api/stock?book=7'`);
    await dock.getByRole("button", { name: "Copy for a bug report" }).click(); await page.waitForTimeout(300);
    const report = await clip();
    assert.match(report, /^1 call failed and 1 was slow since the page opened\.\n\nPage: http:\/\/localhost/);
    assert.match(report, /- GET \/api\/stock\?book=7: Failed, 404 after \d+ ms/);
    assert.match(report, /Browser engine: Chromium/);
    await dock.getByRole("button", { name: "Show all calls" }).click();
  });

  await step("Watch what this does: only what the press sent", async () => {
    await dock.getByRole("button", { name: "Watch what this does" }).click();
    await dock.getByText(/Do one thing on the page now/).waitFor();
    await shot("04-watching");
    await press("/", (p) => p.locator("#save"));
    await until("the calls of the press", async () => (await rows()).length === 2);
    await shot("05-watching-calls");
    await dock.getByRole("button", { name: "Done" }).click();
    await until("the result", async () => (await said()) === "That sent 2 calls. 1 failed.");
    assert.equal(orders, 1);
    const seen = await rows();
    assert.match(seen[0], /^POST\/api\/orders \| Failed, 500$/);
    assert.match(seen[1], /^GET\/api\/cart \| OK, /);
    await shot("06-watched");
    await dock.getByRole("button", { name: "Watch again" }).click(); await frame.waitForTimeout(500);
    await press("/", (p) => p.locator("#count"));
    await dock.getByRole("button", { name: "Done" }).click();
    await dock.getByText("That sent no calls").waitFor();
    await shot("07-watched-none");
    await dock.getByRole("button", { name: "Show all calls" }).click();
  });

  await step("Open in Tests offers the Library while Tests is not here, and fills in how and where once it is", async () => {
    await row("/api/orders").click();
    await dock.getByRole("button", { name: "Open in Tests" }).click();
    await dock.getByText("Tests is not here yet.").waitFor();
    await shot("08-get-tests");
    await dock.getByRole("button", { name: "Not now" }).click();
    await t.host.install(TESTS); await frame.waitForTimeout(800);
    await dock.getByRole("button", { name: "Open in Tests" }).click();
    await until("the person is told what is missing, or Tests shows", async () => /Add the headers, sign-in and body before/.test(await page.locator("body").textContent()), 12000).catch(async (e) => { await shot("09-tests-not-seen"); throw e; });
    await shot("09-in-tests");
  });

  const bar = frame.locator(".pc-bar");
  await step("a busy page: the bar says Getting ready until the page listens, and Recording only then; what is typed after is kept", async () => {
    await page.getByRole("button", { name: /^Browser/ }).first().click(); await page.waitForTimeout(800);
    await go(`${base}/busy`);
    await press("/busy", (p) => p.locator("#work"));
    await more("Record a page check");
    await bar.getByText("Getting ready").waitFor({ timeout: 3000 });
    assert.ok(!/Recording/.test(await bar.textContent()));
    await shot("10-getting-ready");
    await bar.getByText("Recording", { exact: true }).waitFor({ timeout: 25000 });
    await press("/busy", (p) => p.locator("#name")); await page.keyboard.type("Ada", { delay: 15 });
    await bar.getByRole("button", { name: "Stop" }).click();
    await dock.getByText("Look through the steps").waitFor();
    assert.ok((await frame.locator(".pc-say").allTextContents()).includes("Type “Ada” in Name"));
    await dock.getByRole("button", { name: "Throw away" }).click();
  });

  await step("a page check can say that no call may fail, names the one that did, and leads to it", async () => {
    await go(`${base}/save`);
    await more("Record a page check");
    await bar.getByText("Recording", { exact: true }).waitFor({ timeout: 15000 }); await frame.waitForTimeout(800);
    await press("/save", (p) => p.locator("#save"));
    await until("the press is a step", async () => /Save address/.test(await bar.textContent()));
    await bar.getByRole("button", { name: "Stop" }).click();
    await dock.getByText("Look through the steps").waitFor();
    await dock.locator("label", { hasText: "No call may fail" }).click();
    await shot("11-no-call-may-fail");
    await dock.getByRole("button", { name: "Save check" }).click();
    await dock.getByRole("button", { name: "Run", exact: true }).click();
    await until("a result", async () => /^(Passed|Failed)/.test(await said()) && !(await dock.getByRole("button", { name: "Stop" }).count()), 40000);
    assert.match(await said(), /^Failed at step \d: 1 call failed: POST \/api\/orders, 500$/);
    await shot("12-check-result");
    await dock.getByRole("button", { name: "Copy report" }).click(); await page.waitForTimeout(300);
    assert.match(await clip(), /Calls to a server that failed during the run\n- POST \/api\/orders, 500/);
    await dock.getByRole("button", { name: "See the calls" }).click();
    await until("the calls of that page", async () => (await rows()).some((r) => /^POST\/api\/orders \| Failed, 500$/.test(r)));
    await shot("13-from-the-check");
    await dock.getByRole("button", { name: "Back to the page check" }).click();
    // Without the rule the check passes, and its result still names the call.
    await dock.getByRole("button", { name: "More", exact: true }).click(); await frame.getByRole("menuitem", { name: "Edit steps" }).click();
    await dock.getByRole("button", { name: "Delete step 4" }).click(); await frame.waitForTimeout(400);
    await dock.getByRole("button", { name: "No call may fail" }).waitFor(); // and can be given back
    await dock.getByRole("button", { name: "Done" }).click();
    await dock.getByRole("button", { name: "Run", exact: true }).click();
    await until("a pass", async () => /^Passed/.test(await said()), 40000);
    await dock.getByText("During this run 1 call failed: POST /api/orders, 500").waitFor();
    await shot("18-passed-with-a-failed-call");
    await dock.getByRole("button", { name: "Close", exact: true }).click();
  });

  await step("the list with its files open, dark, narrow and at 360 px", async () => {
    await go(`${base}/`);
    await more("Calls this page makes");
    await until("the calls", async () => (await rows()).some((r) => r.includes("/rates")), 20000);
    await dock.getByRole("button", { name: /files, / }).click(); await frame.waitForTimeout(400);
    await dock.getByText("/gone.png").waitFor();
    await dock.locator(".pc-body").evaluate((e) => { e.scrollTop = e.scrollHeight; });
    await shot("14-files");
    await dock.locator(".pc-body").evaluate((e) => { e.scrollTop = 0; });
    await page.emulateMedia({ colorScheme: "dark" }); await page.waitForTimeout(1000);
    await row("/api/stock").click();
    await shot("15-dark");
    await page.setViewportSize({ width: 620, height: 900 }); await page.waitForTimeout(900);
    await shot("16-narrow");
    await page.setViewportSize({ width: 360, height: 800 }); await page.waitForTimeout(900);
    await shot("17-360");
    assert.equal(await dock.locator(".pc-body").evaluate((e) => e.scrollWidth <= e.clientWidth), true, "nothing runs off the side");
  });

  await step("a private tab has its calls too, and closing the panel forgets them", async () => {
    await page.setViewportSize({ width: 1360, height: 860 }); await page.waitForTimeout(600);
    await dock.getByRole("button", { name: "Close", exact: true }).click();
    assert.equal(await dock.count(), 0);
    await more("New private tab"); await frame.waitForTimeout(800);
    await go(`${base}/`);
    await more("Calls this page makes");
    await until("the calls", async () => (await rows()).some((r) => r.includes("/rates")), 20000);
    const { token } = await call("POST", `/api/v1/apps/${BROWSER}/token`, {});
    const kept = JSON.stringify(await call("POST", "/api/v1/cap/storage.kv/getPrefix", { prefix: "", limit: 1000, workspace: t.host.workspaceId }, token));
    assert.ok(kept.includes("browser.pageChecks.item."), `the Browser's storage can be read: ${kept.slice(0, 300)}`);
    assert.ok(!kept.includes("/api/stock"), "nothing of the calls is stored");
  });
} catch (e) { console.log(`       ${e.message}`); } finally {
  const mine = t.errors.filter((e) => !/Failed to load resource|Permissions policy violation/.test(e));
  await t.close();
  srv.close(); srv2.close();
  done(mine);
}
