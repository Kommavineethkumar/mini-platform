// Sites that change their icon while the page is open, such as an unread count, in Mini's own sidebar on the real host with the
// Chromium engine: a tab's row follows its own page, also behind another tab and beside a second tab of the same site, and the count is
// never kept as the site's icon. What a row shows is read from the screen: the colour of its icon.
// Not in gate-list.txt: like the other scripts with real pages in it, it needs the Chromium pack to start.
//   MINI_DEV_UI=$PWD/ui/shell/dist MINI_ENGINE_NO_SANDBOX=1 CHROME=/path/to/chrome [MINI_SHOTS=dir] \
//   node tools/e2e/browser-changing-icons.e2e.mjs --binary target/debug/mini --packages-dir packages/.local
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
const BROWSER = "dev.mini.browser", CHROMIUM = "dev.mini.engine.chromium";

// ---------------------------------------------------------------- the sites
// A mail site whose page draws the number of unread letters on its icon, a build page that swaps one file for another and keeps its
// title, and a page that turns its icon without end. Each page asks its server what to show.

const svg = (color) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><rect width="16" height="16" fill="${color}"/></svg>`;
const BLUE = "#2050d0", RED = "#d02020", GREEN = "#20a040", GREY = "#909090";
const DRAW = `const link=document.querySelector('link[rel=icon]'),plain=link.href;
function draw(n){const c=document.createElement('canvas');c.width=c.height=32;const x=c.getContext('2d');x.fillStyle='${RED}';x.fillRect(0,0,32,32);x.fillStyle='#fff';x.font='bold 14px sans-serif';x.fillText(n,1,30);return c.toDataURL('image/png');}`;
const SITES = {
  mail: { title: "Letters", icon: BLUE, state: {}, script: `${DRAW}let was=0;setInterval(async()=>{const n=await (await fetch('/state'+location.search)).json();if(n===was)return;was=n;link.href=n?draw(n):plain;document.title=(n?'('+n+') ':'')+'Letters'+location.search.slice(1);},200);` },
  build: { title: "Release build", icon: GREY, state: {}, script: `const link=document.querySelector('link[rel=icon]');setInterval(async()=>{const ok=await (await fetch('/state'+location.search)).json();link.href=ok?'/passed':'/icon';},200);` },
  spin: { title: "Endless sync", icon: GREY, state: {}, script: `${DRAW}let i=0;setInterval(()=>{link.href=draw(++i%100);},120);` },
};
const servers = [];
for (const s of Object.values(SITES)) {
  const srv = createServer((q, r) => {
    const u = new URL(q.url, "http://x");
    if (u.pathname === "/state") { r.writeHead(200, { "content-type": "application/json" }); r.end(JSON.stringify(s.state[u.search] ?? 0)); return; }
    if (["/icon", "/favicon.ico", "/passed"].includes(u.pathname)) { r.writeHead(200, { "content-type": "image/svg+xml" }); r.end(svg(u.pathname === "/passed" ? GREEN : s.icon)); return; }
    r.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    r.end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${s.title}${u.search.slice(1)}</title><link rel="icon" href="/icon"></head><body style="font:16px system-ui;margin:40px"><h1>${s.title}</h1><p>A page made for this check.</p><script>${s.script}</script></body></html>`);
  });
  await new Promise((ok) => srv.listen(0, "127.0.0.1", ok));
  s.host = `127.0.0.1:${srv.address().port}`; servers.push(srv);
}

// A copy of the engine's pack dated today, for the reason watch-part.e2e.mjs gives.
const { unzipSync, zipSync, strFromU8, strToU8 } = createRequire(new URL("../../sdk/js/package.json", import.meta.url))("fflate");
const from = resolve(argOf("packages-dir", "packages/.local")), packageDir = mkdtempSync(join(tmpdir(), "mini-changing-icons-"));
process.once("exit", () => rmSync(packageDir, { recursive: true, force: true }));
copyFileSync(join(from, `${BROWSER}.minipkg`), join(packageDir, `${BROWSER}.minipkg`));
const pack = unzipSync(readFileSync(join(from, `${CHROMIUM}.minipkg`))), manifest = JSON.parse(strFromU8(pack["manifest.json"]));
manifest.engine.minUpstream = new Date().toISOString().slice(0, 10);
pack["manifest.json"] = strToU8(JSON.stringify(manifest));
writeFileSync(join(packageDir, `${CHROMIUM}.minipkg`), zipSync(pack));

const t = await setup({ packageDir });
const call = async (method, path, body) => { const r = await fetch(t.host.url + path, { method, headers: { Authorization: `Bearer ${t.host.shellToken}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined }); const x = await r.text(); try { return JSON.parse(x); } catch { return x; } };
const until = async (what, fn, ms = 12000) => { const end = Date.now() + ms; for (;;) { const v = await fn().catch(() => null); if (v) return v; if (Date.now() > end) assert.fail(`timed out: ${what}`); await new Promise((r) => setTimeout(r, 150)); } };

try {
  for (const a of [BROWSER, CHROMIUM]) await t.host.install(a);
  await call("PUT", "/api/v1/settings", { "browser.engine": CHROMIUM });
  const { page, frame } = await t.open(BROWSER, { shell: "Browser", w: 1240, h: 640 });
  await page.getByRole("button", { name: "Skip for now" }).click({ timeout: 1500 }).catch(() => {});
  const side = page.getByRole("complementary", { name: "Sidebar" });
  const shot = async (name) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }); };
  const row = (title) => side.locator(".sb-item", { hasText: title }).first();
  const go = async (s, query = "") => {
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: /^Address|Search or type an address/ }).first().click({ timeout: 4000 });
    const field = page.getByRole("combobox", { name: "Address and search" }).first();
    await field.waitFor({ timeout: 4000 }); await field.fill(`http://${s.host}/page${query}`); await page.waitForTimeout(300); await field.press("Enter");
  };
  const newTab = async () => { await page.getByRole("button", { name: /^New tab/ }).first().click(); await page.waitForTimeout(700); };
  /** The colour near the top left corner of the row's icon, as one of the names above. */
  const colour = async (title) => {
    const src = await row(title).locator(".sb-fw img:visible").first().getAttribute("src");
    const [r, g, b] = await page.evaluate(async (u) => { const i = new Image(); i.src = u; await i.decode(); const c = document.createElement("canvas"); c.width = c.height = 32; const x = c.getContext("2d"); x.drawImage(i, 0, 0, 32, 32); return [...x.getImageData(8, 6, 1, 1).data]; }, src);
    const near = (hex) => [1, 3, 5].every((at, k) => Math.abs(Number.parseInt(hex.slice(at, at + 2), 16) - [r, g, b][k]) < 24);
    return Object.entries({ blue: BLUE, red: RED, green: GREEN, grey: GREY }).find(([, hex]) => near(hex))?.[0] ?? `${r},${g},${b}`;
  };
  const is = (title, want, ms) => until(`${title} is ${want}`, async () => (await colour(title)) === want, ms);
  const { mail, build, spin } = SITES;

  await check("a count on the open tab's icon shows in its row, and goes again", async () => {
    await go(mail, "?-work"); await row("Letters-work").waitFor(); await is("Letters-work", "blue"); await shot("1-plain");
    mail.state["?-work"] = 3; await is("Letters-work", "red", 6000); await shot("2-count");
    mail.state["?-work"] = 0; await is("Letters-work", "blue", 6000);
  });
  await check("a tab behind follows its own page, and a second tab of the same site its own", async () => {
    await newTab(); await go(mail, "?-home"); await row("Letters-home").waitFor(); await is("Letters-home", "blue");
    mail.state["?-work"] = 5; await is("Letters-work", "red", 14000);
    assert.equal(await colour("Letters-home"), "blue"); await shot("3-two-tabs");
  });
  await check("a page that changes its icon and not its title is seen too", async () => {
    await newTab(); await go(build); await row(build.title).waitFor(); await is(build.title, "grey");
    build.state[""] = 1; await is(build.title, "green", 6000);
  });
  await check("the count is not kept as the site's icon", async () => {
    await page.waitForTimeout(2600); // the store is written two seconds after
    const rows = (await call("GET", `/api/v1/sidebar?workspace=${encodeURIComponent(t.host.workspaceId)}`)).entries.filter((e) => e.appId === BROWSER && e.url);
    const work = rows.find((e) => e.title.includes("-work")), home = rows.find((e) => e.title.includes("-home"));
    assert.ok(work && home); assert.notEqual(work.icon, home.icon);
    const kept = await frame.evaluate(() => window.mini?.kv?.get?.("browser.icons") ?? null).catch(() => null);
    if (kept) assert.equal(kept[mail.host], home.icon);
  });
  await check("a page that turns its icon without end changes its row a few times and then hardly", async () => {
    await newTab(); await go(spin); await row(spin.title).waitFor(); await page.waitForTimeout(16_000);
    const icon = row(spin.title).locator(".sb-fw img:visible").first(), seen = new Set();
    for (let i = 0; i < 40; i++) { seen.add(await icon.getAttribute("src")); await page.waitForTimeout(500); }
    assert.ok(seen.size <= 2, `${seen.size} pictures in 20 seconds`);
  });
  await check("a tab that was put to sleep shows the site's icon, and its count again once it is open", async () => {
    await is("Letters-work", "red", 14000);
    await row("Letters-work").locator(".sb-r").click({ button: "right" });
    const sleep = page.getByRole("menuitem", { name: "Put to sleep" }); await page.waitForTimeout(400);
    if (!(await sleep.count())) await page.getByRole("menuitem", { name: "More…" }).click();
    await sleep.click();
    await is("Letters-work", "blue"); await row("Letters-work").locator(".sb-r").click(); await is("Letters-work", "red");
  });
  await check("a private tab keeps its plain icon", async () => {
    await frame.getByRole("button", { name: "More", exact: true }).first().click({ timeout: 2000 }).catch(() => page.getByRole("button", { name: "More", exact: true }).first().click());
    await page.waitForTimeout(400);
    await page.getByRole("menuitem", { name: /New private tab/ }).first().click(); await page.waitForTimeout(800);
    await go(mail, "?-secret"); const secret = row("Private tab"); await secret.waitFor();
    const before = await secret.locator(".sb-fw").first().screenshot(); mail.state["?-secret"] = 9; await page.waitForTimeout(5000);
    assert.ok(before.equals(await secret.locator(".sb-fw").first().screenshot()));
  });
  await check("after a restart the row starts from the site's icon, and has the count once its page is open", async () => {
    await page.close(); await t.host.stop(); mail.state["?-work"] = 0; await t.host.restart();
    const again = await t.open(BROWSER, { shell: "Browser", w: 1240, h: 640 }), r = again.page.getByRole("complementary", { name: "Sidebar" }).locator(".sb-item", { hasText: "Letters-home" }).first();
    await r.waitFor(); if (SHOTS) await again.page.screenshot({ path: `${SHOTS}/4-after-restart.png` });
    const work = again.page.getByRole("complementary", { name: "Sidebar" }).locator(".sb-item", { hasText: "-work" }).first().locator(".sb-fw img:visible").first(), home = r.locator(".sb-fw img:visible").first();
    assert.equal(await work.getAttribute("src"), await home.getAttribute("src"));
    const plain = await home.getAttribute("src"); mail.state["?-home"] = 2; await r.locator(".sb-r").click();
    await until("the count comes back", async () => (await home.getAttribute("src")) !== plain);
  });
} finally {
  for (const s of servers) s.close();
  await t.close();
}
done(t.errors.filter((e) => !/WebSocket|ERR_CONNECTION_REFUSED|status of 404/.test(e)));
