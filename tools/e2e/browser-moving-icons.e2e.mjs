// Sites with an animated favicon (CONTRACT § 3.4 `iconMotion`) in Mini's own sidebar, on the real host with the Chromium engine: the
// icon plays on the open tab only, and stands still on other rows, with motion reduced, on a private tab and when its file is too large.
// Whether a picture moves is read from the screen: the row's icon is photographed several times.
// Not in gate-list.txt: like the other scripts with real pages in it, it needs the Chromium pack to start.
//   MINI_DEV_UI=$PWD/ui/shell/dist MINI_ENGINE_NO_SANDBOX=1 CHROME=/path/to/chrome [MINI_SHOTS=dir] \
//   node tools/e2e/browser-moving-icons.e2e.mjs --binary target/debug/mini --packages-dir packages/.local
import assert from "node:assert/strict";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import zlib from "node:zlib";
import { chromePath } from "../chrome-path.mjs";
import { check, done, setup } from "./lib.mjs";

process.env.MINI_ENGINE_LOCAL_DEV_MINI_ENGINE_CHROMIUM ??= chromePath();
const argOf = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
const SHOTS = process.env.MINI_SHOTS;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const BROWSER = "dev.mini.browser", CHROMIUM = "dev.mini.engine.chromium";

// ---------------------------------------------------------------- the icons: one orange square that goes round the four corners

const SIDE = 16, FRAMES = 4, MS = 150;
/** Frame `f` as one byte a pixel: 1 for ink. */
const drawn = (f) => { const px = new Uint8Array(SIDE * SIDE), x0 = f === 1 || f === 2 ? 8 : 0, y0 = f > 1 ? 8 : 0; for (let y = 0; y < 8; y++) px.fill(1, (y0 + y) * SIDE + x0, (y0 + y) * SIDE + x0 + 8); return px; };
const u16 = (n) => [n & 255, n >> 8], ascii = (s) => [...Buffer.from(s, "latin1")];
/** A GIF whose frames are written without compression: a clear code before every pixel pair keeps codes at three bits. */
function gif(frames, pad = 0) {
  const out = [...ascii("GIF89a"), ...u16(SIDE), ...u16(SIDE), 0x80, 0, 0, 245, 246, 248, 226, 74, 51, 0x21, 0xff, 11, ...ascii("NETSCAPE2.0"), 3, 1, 0, 0, 0];
  for (let left = pad; left > 0; left -= 250) out.push(0x21, 0xfe, 250, ...new Array(250).fill(65), 0);
  for (const f of frames) {
    out.push(0x21, 0xf9, 4, 4, ...u16(MS / 10), 0, 0, 0x2c, 0, 0, 0, 0, ...u16(SIDE), ...u16(SIDE), 0, 2);
    const bits = [], code = (c) => { for (let b = 0; b < 3; b++) bits.push((c >> b) & 1); };
    drawn(f).forEach((p, i) => { if (i % 2 === 0) code(4); code(p); }); code(5);
    const bytes = []; for (let i = 0; i < bits.length; i += 8) bytes.push(bits.slice(i, i + 8).reduce((n, b, k) => n | (b << k), 0));
    for (let i = 0; i < bytes.length; i += 255) { const part = bytes.slice(i, i + 255); out.push(part.length, ...part); }
    out.push(0);
  }
  return Buffer.from([...out, 0x3b]);
}
function apng(frames) {
  const chunk = (name, data) => { const body = Buffer.concat([Buffer.from(name, "latin1"), data]), n = Buffer.alloc(4), crc = Buffer.alloc(4); n.writeUInt32BE(data.length); crc.writeUInt32BE(zlib.crc32(body)); return Buffer.concat([n, body, crc]); };
  const be = (...ns) => { const b = Buffer.alloc(ns.length * 4); ns.forEach((n, i) => { b.writeUInt32BE(n, i * 4); }); return b; };
  const pixels = (f) => { const px = drawn(f), rows = []; for (let y = 0; y < SIDE; y++) rows.push(0, ...px.subarray(y * SIDE, (y + 1) * SIDE)); return zlib.deflateSync(Buffer.from(rows)); };
  let seq = 0;
  const parts = [Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", Buffer.concat([be(SIDE, SIDE), Buffer.from([8, 3, 0, 0, 0])])), chunk("acTL", be(frames.length, 0)), chunk("PLTE", Buffer.from([245, 246, 248, 226, 74, 51]))];
  frames.forEach((f, i) => {
    parts.push(chunk("fcTL", Buffer.concat([be(seq++, SIDE, SIDE, 0, 0), Buffer.from([0, MS, 3, 232, 0, 0])])));
    parts.push(i ? chunk("fdAT", Buffer.concat([be(seq++), pixels(f)])) : chunk("IDAT", pixels(f)));
  });
  return Buffer.concat([...parts, chunk("IEND", Buffer.alloc(0))]);
}
const rounds = [0, 1, 2, 3];
const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><rect width="16" height="16" fill="#f5f6f8"/><rect width="8" height="8" fill="#e24a33"><animateTransform attributeName="transform" type="translate" values="0 0;8 0;8 8;0 8" calcMode="discrete" dur="${FRAMES * MS}ms" repeatCount="indefinite"/></rect></svg>`;
const SITES = {
  gif: { title: "Weather radar", type: "image/gif", body: gif(rounds) },
  svg: { title: "Studio radio", type: "image/svg+xml", body: svg },
  apng: { title: "Build status", type: "image/png", body: apng(rounds) },
  still: { title: "Garden notes", type: "image/gif", body: gif([0]) },
  large: { title: "Old arcade", type: "image/gif", body: gif(rounds, 40_000) },
};
const servers = [];
for (const s of Object.values(SITES)) {
  const srv = createServer((q, r) => {
    if (q.url === "/icon") { r.writeHead(200, { "content-type": s.type }); r.end(s.body); return; }
    r.writeHead(q.url.startsWith("/page") ? 200 : 404, { "content-type": "text/html; charset=utf-8" });
    r.end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${s.title}</title><link rel="icon" href="/icon"></head><body style="font:16px system-ui;margin:40px"><h1>${s.title}</h1><p>A page whose icon is made for this check.</p></body></html>`);
  });
  await new Promise((ok) => srv.listen(0, "127.0.0.1", ok));
  s.host = `127.0.0.1:${srv.address().port}`; servers.push(srv);
}

// A copy of the engine's pack dated today, for the reason watch-part.e2e.mjs gives.
const { unzipSync, zipSync, strFromU8, strToU8 } = createRequire(new URL("../../sdk/js/package.json", import.meta.url))("fflate");
const from = resolve(argOf("packages-dir", "packages/.local")), packageDir = mkdtempSync(join(tmpdir(), "mini-moving-icons-"));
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
  const row = (s) => side.locator(".sb-item", { hasText: s.title }).first();
  const go = async (s, path = "/page") => {
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: /^Address|Search or type an address/ }).first().click({ timeout: 4000 });
    const field = page.getByRole("combobox", { name: "Address and search" }).first();
    await field.waitFor({ timeout: 4000 }); await field.fill(`http://${s.host}${path}`); await page.waitForTimeout(300); await field.press("Enter");
  };
  const newTab = async () => { await page.getByRole("button", { name: /^New tab/ }).first().click(); await page.waitForTimeout(700); };
  /** The pictures the row's icon shows in a little over one round. */
  const pictures = async (r) => { const seen = new Set(), icon = r.locator(".sb-fw").first(); for (let i = 0; i < 9; i++) { seen.add((await icon.screenshot()).toString("base64")); await page.waitForTimeout(MS / 2); } return seen.size; };
  const plays = (s) => until(`${s.title}'s icon moves`, async () => (await row(s).locator(".sb-moves:visible").count()) === 1 && (await pictures(row(s))) > 1);
  const stands = async (s) => { await page.waitForTimeout(500); assert.equal(await row(s).locator(".sb-fw > img:visible").count(), 1, "one picture shows"); assert.equal(await row(s).locator(".sb-moves:visible").count(), 0); assert.equal(await pictures(row(s)), 1, `${s.title}'s icon stands still`); };
  const { gif: g, svg: v, apng: a, still, large } = SITES;

  await check("a GIF icon plays on the open tab", async () => { await go(g); await row(g).waitFor(); await plays(g); await shot("1-plays"); });
  await check("it stands still once another tab is in front, and an SVG one plays there", async () => { await newTab(); await go(v); await row(v).waitFor(); await plays(v); await stands(g); await shot("2-another-in-front"); });
  await check("an animated PNG plays, a still GIF does not", async () => { await newTab(); await go(a); await row(a).waitFor(); await plays(a); await newTab(); await go(still); await row(still).waitFor(); await stands(still); await stands(a); });
  await check("going back plays it again", async () => { await row(g).locator(".sb-r").click(); await plays(g); await stands(v); });
  await check("with the system's reduced motion it stands still at once, and plays again after", async () => {
    await page.emulateMedia({ reducedMotion: "reduce" }); await stands(g); await shot("3-reduced-motion");
    await page.emulateMedia({ reducedMotion: "no-preference" }); await plays(g);
  });
  await check("Mini's own setting decides over the system's", async () => {
    await page.evaluate(() => document.documentElement.setAttribute("data-motion", "reduced")); await stands(g);
    await page.emulateMedia({ reducedMotion: "reduce" }); await page.evaluate(() => document.documentElement.setAttribute("data-motion", "full")); await plays(g);
    await page.emulateMedia({ reducedMotion: "no-preference" }); await page.evaluate(() => document.documentElement.removeAttribute("data-motion"));
  });
  await check("the same in the dark look", async () => { await page.emulateMedia({ colorScheme: "dark" }); await plays(g); await shot("4-dark"); await page.emulateMedia({ colorScheme: "light" }); });
  await check("a file that is too large shows its first frame", async () => { await newTab(); await go(large); await row(large).waitFor(); await stands(large); });
  await check("only the row in front was given a moving icon, and the store holds stills alone", async () => {
    await row(g).locator(".sb-r").click(); await plays(g);
    const rows = (await call("GET", `/api/v1/sidebar?workspace=${encodeURIComponent(t.host.workspaceId)}`)).entries.filter((e) => e.appId === BROWSER);
    assert.deepEqual(rows.filter((e) => e.iconMotion).map((e) => e.title), [g.title]);
    for (const e of rows.filter((x) => x.url)) assert.match(e.icon, /^data:image\/(png|svg\+xml)/);
  });
  await check("a tab that was put to sleep stands still, and plays once it is open again", async () => {
    await row(v).locator(".sb-r").click(); await plays(v);
    await row(g).locator(".sb-r").click({ button: "right" });
    const sleep = page.getByRole("menuitem", { name: "Put to sleep" }); await page.waitForTimeout(400);
    if (!(await sleep.count())) await page.getByRole("menuitem", { name: "More…" }).click();
    await sleep.click();
    await until("it sleeps", async () => (await call("GET", `/api/v1/sidebar?workspace=${encodeURIComponent(t.host.workspaceId)}`)).entries.some((e) => e.title === g.title && e.subtitle === "Sleeping"));
    await stands(g); await row(g).locator(".sb-r").click(); await plays(g);
  });
  await check("a private tab keeps its plain icon", async () => {
    await frame.getByRole("button", { name: "More", exact: true }).first().click({ timeout: 2000 }).catch(() => page.getByRole("button", { name: "More", exact: true }).first().click());
    await page.waitForTimeout(400);
    await page.getByRole("menuitem", { name: /New private tab/ }).first().click(); await page.waitForTimeout(800);
    await go(g, "/page?private"); await page.waitForTimeout(2500);
    const secret = side.locator(".sb-item", { hasText: "Private tab" }).first();
    await secret.waitFor(); assert.equal(await secret.locator(".sb-moves").count(), 0); await stands(g);
  });
  await check("after a restart, a site whose still icon is kept plays again", async () => {
    await row(g).locator(".sb-r").click(); await plays(g); await page.waitForTimeout(2600); // the store is written two seconds after
    await page.close(); await t.host.stop(); await t.host.restart();
    const again = await t.open(BROWSER, { shell: "Browser", w: 1240, h: 640 }), r = again.page.getByRole("complementary", { name: "Sidebar" }).locator(".sb-item", { hasText: g.title }).first();
    if (SHOTS) await again.page.screenshot({ path: `${SHOTS}/5-after-restart.png` });
    await r.waitFor(); await r.locator(".sb-r").click();
    await until("it moves", async () => (await r.locator(".sb-moves:visible").count()) === 1);
  });
} finally {
  for (const s of servers) s.close();
  await t.close();
}
done(t.errors.filter((e) => !/WebSocket|ERR_CONNECTION_REFUSED|status of 404/.test(e)));
