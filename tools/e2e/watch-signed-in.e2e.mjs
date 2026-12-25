// Watching a page behind a sign-in (docs/design/watch-signed-in.md) against the real host with the Chromium engine: a person signs in to
// a made-up shop with real mouse and keys, says yes to the site, and hears of a change while another tab is in front. The shop writes
// down every request, so the script sees that Mini sends none of its own but the hourly refresh that was ticked.
// Not in gate-list.txt, for the same needs as watch-part.e2e.mjs (a site at a public address that belongs to this machine alone). Mini
// warns of a sign-in at a bare number, so the address also needs a name: `93.184.216.34 lamps.example` in /etc/hosts.
//   MINI_WATCH_SITE=93.184.216.34:80 MINI_DEV_UI=$PWD/ui/shell/dist MINI_KEYSTORE=keyfile MINI_ENGINE_NO_SANDBOX=1 CHROME=/path/to/chrome \
//   [MINI_SHOTS=dir] node tools/e2e/watch-signed-in.e2e.mjs --binary target/debug/mini --packages-dir packages/.local
import assert from "node:assert/strict";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromePath } from "../chrome-path.mjs";
import { check, done, setup } from "./lib.mjs";

const [ip, port = "80"] = (process.env.MINI_WATCH_SITE ?? "93.184.216.34:80").split(":"), NAME = process.env.MINI_WATCH_NAME ?? "lamps.example";
for (const k of ["NO_PROXY", "no_proxy"]) process.env[k] = `${process.env[k] ?? ""},${ip},${NAME},127.0.0.1,localhost`;
process.env.MINI_ENGINE_LOCAL_DEV_MINI_ENGINE_CHROMIUM ??= chromePath();
const argOf = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
const SHOTS = process.env.MINI_SHOTS;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const BROWSER = "dev.mini.browser", CHROMIUM = "dev.mini.engine.chromium";

// The shop. Its order page asks for the state of the order every second by its own script, as many do.
const shop = { status: "Packed", session: null, asked: [] };
const CSS = `<style>body{font:16px/1.5 system-ui;margin:0;color:#1d2433;background:#f6f7f9}header{padding:14px 40px;background:#fff;border-bottom:1px solid #e3e6ec}main{max-width:720px;margin:24px auto;background:#fff;border:1px solid #e3e6ec;border-radius:12px;padding:20px 28px}input{display:block;margin:6px 0 14px;padding:10px;width:280px;font:inherit}button{padding:10px 18px;font:inherit}.s{font-size:24px}</style>`;
const html = (title, body) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title>${CSS}</head><body><header><b>Lamp and Desk</b></header><main>${body}</main></body></html>`;
const LOGIN = () => html("Sign in", `<h1>Sign in</h1><form method="post" action="/login"><label>Name<input name="user" id="u"></label><label>Password<input name="pass" id="p" type="password"></label><button>Sign in</button></form>`);
const ORDER = () => html("Your order", `<h1>Order 4711</h1><p>Hello Asha, this is what you bought from us on 3 December.</p><p>Oak desk with two drawers, in the light finish</p><p>Status</p><p class="s" id="s">${shop.status}</p><p>We send you a message when it leaves the warehouse.</p><script>setInterval(()=>fetch("/state").then(r=>r.ok?r.text():null).then(t=>{if(t)document.getElementById("s").textContent=t}),1000)</script>`);
const srv = createServer((q, s) => {
  const path = q.url.split("?")[0], inside = !!shop.session && (q.headers.cookie ?? "").includes(`sid=${shop.session}`);
  let body = ""; q.on("data", (d) => { body += d; });
  q.on("end", () => {
    if (path !== "/state" && path !== "/favicon.ico") shop.asked.push({ method: q.method, path, inside, body });
    const send = (code, text, headers = {}) => { s.writeHead(code, { "content-type": "text/html; charset=utf-8", ...headers }); s.end(text); };
    if (path === "/login" && q.method === "POST") { shop.session = String(Math.random()).slice(2); return send(302, "", { location: "/orders/4711", "set-cookie": `sid=${shop.session}; Path=/; HttpOnly` }); }
    if (path === "/login") return send(200, LOGIN());
    if (path === "/state") return inside ? send(200, shop.status) : send(401, "");
    if (path === "/orders/4711") return inside ? send(200, ORDER()) : send(302, "", { location: "/login?next=/orders/4711" });
    if (path === "/news") return send(200, html("News", "<h1>News</h1><p>The shop on Hill Road is open again after the winter break.</p>"));
    return send(404, "");
  });
});
await new Promise((ok) => srv.listen(Number(port), ip, ok));
const SITE = `http://${NAME}${port === "80" ? "" : `:${port}`}`;

// A copy of the engine's pack dated today, for the reason watch-part.e2e.mjs gives.
const { unzipSync, zipSync, strFromU8, strToU8 } = createRequire(new URL("../../sdk/js/package.json", import.meta.url))("fflate");
const from = resolve(argOf("packages-dir", "packages/.local")), packageDir = mkdtempSync(join(tmpdir(), "mini-watch-signed-"));
process.once("exit", () => rmSync(packageDir, { recursive: true, force: true }));
for (const a of [BROWSER, "dev.mini.agent"]) copyFileSync(join(from, `${a}.minipkg`), join(packageDir, `${a}.minipkg`));
const pack = unzipSync(readFileSync(join(from, `${CHROMIUM}.minipkg`))), packManifest = JSON.parse(strFromU8(pack["manifest.json"]));
packManifest.engine.minUpstream = new Date().toISOString().slice(0, 10);
pack["manifest.json"] = strToU8(JSON.stringify(packManifest));
writeFileSync(join(packageDir, `${CHROMIUM}.minipkg`), zipSync(pack));

const t = await setup({ packageDir });
const call = async (method, path, body) => { const r = await fetch(t.host.url + path, { method, headers: { Authorization: `Bearer ${t.host.shellToken}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined }); const x = await r.text(); try { return JSON.parse(x); } catch { return x; } };
const act = (action, input) => call("POST", "/api/v1/actions/invoke", { action, input, context: { workspace: t.host.workspaceId } });
const until = async (what, fn, ms = 15000) => { const end = Date.now() + ms; for (;;) { const v = await fn().catch(() => null); if (v) return v; if (Date.now() > end) assert.fail(`timed out: ${what}`); await new Promise((r) => setTimeout(r, 200)); } };
const said = [], socket = new WebSocket(`${t.host.url.replace(/^http/, "ws")}/api/v1/events?token=${encodeURIComponent(t.host.shellToken)}`);
socket.onmessage = (m) => { try { const e = JSON.parse(m.data); if (e.type === "toast") said.push(e.text); } catch { /* not ours */ } };
const orders = () => shop.asked.filter((a) => a.path === "/orders/4711" && a.inside).length;

try {
  for (const a of [BROWSER, CHROMIUM, "dev.mini.agent"]) await t.host.install(a);
  await call("PUT", "/api/v1/settings", { "browser.engine": CHROMIUM });
  // The script moves the clock ahead, so in the evening it would run into quiet hours, when no notice comes.
  await call("PUT", `/api/v1/apps/${BROWSER}/settings`, { updatesQuiet: false });
  const { page, frame } = await t.open(BROWSER, { shell: "Browser", w: 1360, h: 860 });
  await page.getByRole("button", { name: "Skip for now" }).click({ timeout: 1500 }).catch(() => {});
  const shot = async (name) => { if (SHOTS) { await page.waitForTimeout(400); await page.screenshot({ path: `${SHOTS}/${name}.png` }); } };
  const go = async (path) => {
    await page.keyboard.press("Escape"); await page.waitForTimeout(300);
    await page.getByRole("button", { name: /^Address|Search or type an address/ }).first().click({ timeout: 4000 });
    const field = page.getByRole("combobox", { name: "Address and search" }).first();
    await field.waitFor({ timeout: 4000 }); await field.fill(path.startsWith("mini:") ? path : `${SITE}${path}`); await page.waitForTimeout(400); await field.press("Enter"); await frame.waitForTimeout(2500);
  };
  const ruler = await t.browser.newPage(), canvas = () => frame.locator("canvas.eng-canvas:visible").first();
  const press = async (content, sel) => {
    const box = await canvas().boundingBox();
    await ruler.setViewportSize({ width: Math.round(box.width), height: Math.round(box.height) }); await ruler.setContent(content);
    const b = await ruler.locator(sel).boundingBox();
    await page.mouse.click(box.x + b.x + b.width / 2, box.y + b.y + b.height / 2); await page.waitForTimeout(400);
  };
  const more = async (name) => {
    await page.getByRole("button", { name: "More", exact: true }).first().click(); await page.waitForTimeout(400);
    const item = page.getByRole("menuitem", { name });
    for (const open of ["More…", "More for this page"]) if (!(await item.count())) { await page.getByRole("menuitem", { name: open }).first().click().catch(() => {}); await page.waitForTimeout(400); }
    await item.first().click({ timeout: 5000 });
  };
  const step = async (name, fn) => { let ok = false; await check(name, async () => { try { await fn(); ok = true; } catch (e) { await shot("failed-here"); throw e; } }); if (!ok) throw new Error("the parts after it were not run"); };
  const dialog = frame.getByRole("dialog"), signIn = async () => { await press(LOGIN(), "#u"); await page.keyboard.type("asha"); await press(LOGIN(), "#p"); await page.keyboard.type("made-up-word"); await page.keyboard.press("Enter"); await until("signed in", async () => orders() > 0 && !!shop.session, 8000); await page.waitForTimeout(1500); };
  /** Hours go by for the Browser; its timers go on as they are. */
  let ahead = 0;
  const later = async (hours) => { ahead += hours * 3_600_000; await page.clock.setSystemTime(Date.now() + ahead); };

  await step("the ordinary form says that the page needs a sign-in, and leads to the yes", async () => {
    await go("/orders/4711"); await signIn();
    await more("Watch this page…"); await dialog.waitFor();
    await until("it says so", async () => /Mini checks pages without yours/.test(await dialog.textContent()));
    await shot("1-needs-sign-in");
    await dialog.getByRole("button", { name: "Use my sign-in…" }).first().click();
    await until("the yes is asked", async () => (await dialog.textContent()).includes(`Allow Mini to read this page on ${NAME}?`));
    await shot("2-allow");
    if (SHOTS) for (const [n, theme, w] of [["2-allow-dark", "dark", 1360], ["2-allow-narrow", "light", 480], ["2-allow-narrow-dark", "dark", 480]]) { await page.emulateMedia({ colorScheme: theme }); await page.setViewportSize({ width: w, height: 860 }); await shot(n); }
    await page.emulateMedia({ colorScheme: "light" }); await page.setViewportSize({ width: 1400, height: 1020 }); await page.waitForTimeout(500);
    await dialog.getByRole("checkbox", { name: "Refresh the tab every hour" }).check({ force: true });
    await dialog.getByRole("button", { name: "Allow and watch" }).click(); await dialog.waitFor({ state: "detached" });
  });
  await step("reading it makes no request, and no action, agent or app can list it", async () => {
    const before = shop.asked.length; await page.waitForTimeout(6000);
    assert.equal(shop.asked.length, before);
    assert.deepEqual((await act("browser.watch.list.v1", {})).output.watches, []);
    assert.deepEqual((await act("browser.watch.updates.v1", {})).output.updates, []);
  });
  await step("a change in a tab behind another is told once, without the page's words", async () => {
    await page.keyboard.press("Control+t").catch(() => {}); await go("/news");
    const loads = orders(); shop.status = "Out for delivery";
    await until("the notice", async () => said.length > 0, 75_000);
    assert.deepEqual(said, [`Something changed on a page you watch at ${NAME}.`]);
    assert.equal(orders(), loads, "the page was not loaded again for it");
  });
  await step("the list has it under a heading of its own", async () => {
    await go("mini://watched");
    const row = frame.getByRole("region", { name: "With your sign-in" }); await row.waitFor();
    await until("the row says so", async () => /Something changed/.test(await row.textContent()));
    await shot("3-list");
    if (SHOTS) for (const [n, theme, w] of [["3-list-dark", "dark", 1360], ["3-list-narrow", "light", 480], ["3-list-narrow-dark", "dark", 480]]) { await page.emulateMedia({ colorScheme: theme }); await page.setViewportSize({ width: w, height: 860 }); await shot(n); }
    await page.emulateMedia({ colorScheme: "light" }); await page.setViewportSize({ width: 1400, height: 1020 }); await page.waitForTimeout(500);
  });
  await step("an hour later the tab is loaded again, once, by a plain GET", async () => {
    const at = shop.asked.length; await later(1.1);
    await until("the refresh", async () => shop.asked.length > at, 75_000); await page.waitForTimeout(3000);
    assert.deepEqual(shop.asked.slice(at).map((a) => [a.method, a.path, a.inside]), [["GET", "/orders/4711", true]]);
  });
  await step("after they looked it can be told again, and Open goes back to that tab", async () => {
    const heard = said.length, loads = orders(), bar = () => page.getByRole("button", { name: /^Address|Search or type an address/ }).first();
    const front = () => until("its tab is in front", async () => (await bar().textContent()).includes("Your order"), 8000);
    await frame.getByRole("region", { name: "With your sign-in" }).getByRole("button", { name: /Your order/ }).first().click(); await front(); await page.waitForTimeout(6000);
    await page.keyboard.press("Control+t").catch(() => {}); await go("/news"); shop.status = "Left at the door";
    await until("the second notice", async () => said.length > heard, 75_000);
    await page.getByRole("button", { name: "Open", exact: true }).last().click({ timeout: 5000 }); await front();
    await page.waitForTimeout(1000); assert.equal(orders(), loads, "neither press loaded it again");
    await page.keyboard.press("Control+t").catch(() => {}); await go("mini://watched");
  });
  await step("signed out by the site: said on the row, no notice, no other try, and nothing typed into the form", async () => {
    const heard = said.length, at = shop.asked.length; shop.session = null; await later(1.1);
    await until("the refresh is led to the sign-in", async () => shop.asked.slice(at).some((a) => a.path === "/login"), 75_000);
    const row = frame.getByRole("region", { name: "With your sign-in" });
    await until("the row says so", async () => /You’re signed out there/.test(await row.textContent()), 20_000);
    await shot("4-signed-out");
    const seen = shop.asked.length; await later(3); await page.waitForTimeout(62_000);
    assert.equal(shop.asked.length, seen); assert.equal(said.length, heard);
    assert.ok(shop.asked.slice(at).every((a) => a.method === "GET"));
  });
  await step("with its tab closed the row says that nobody checks it, and opens it again", async () => {
    const row = frame.getByRole("region", { name: "With your sign-in" }), side = page.getByRole("button", { name: /^Close (tab )?.?Your order/ }).first();
    await page.getByText("Your order", { exact: true }).first().hover(); await side.click({ timeout: 5000 });
    await until("the row says so", async () => /Not being checked: its tab is closed/.test(await row.textContent()), 8000);
    await shot("5-closed");
    await row.getByRole("button", { name: "Open page: Your order" }).click();
    await until("it is open again", async () => (await page.getByRole("button", { name: /^Address|Search or type an address/ }).first().textContent()).includes(NAME), 8000);
    await page.keyboard.press("Control+t").catch(() => {}); await go("mini://watched");
  });
  await step("stopping it takes the yes back", async () => {
    await frame.getByRole("button", { name: /^More for Your order/ }).click(); await frame.getByRole("menuitem", { name: /^Stop watching/ }).click();
    await until("the row is gone", async () => (await frame.getByRole("region", { name: "With your sign-in" }).count()) === 0);
  });
} catch (e) { await check("the whole of it ran", () => { throw e; }); } finally {
  const mine = t.errors.filter((e) => !/Failed to load resource|Permissions policy violation/.test(e));
  socket.close(); await t.close();
  srv.close(); srv.closeAllConnections?.();
  done(mine);
}
