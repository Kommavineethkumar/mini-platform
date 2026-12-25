// The Chromium pack as it ships, in a real Mini: it is downloaded, checked and unpacked, it is recent enough to start, pages load in
// it, and a private one closes after its last page. `pnpm chromium:update` ends with this (docs/dev/chromium-update.md).
//   node tools/e2e/chromium-pack.e2e.mjs --binary target/release/mini [--zip <the downloaded zip>] [--packages-dir packages/.local]
// Without --zip Mini fetches the file from Google (about 200 MB). It needs the packed apps, and no other browser.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { createServer as netServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(fileURLToPath(import.meta.url), "../../.."), PACK = "dev.mini.engine.chromium", BROWSER = "dev.mini.browser";
const argOf = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
const binary = resolve(argOf("binary", process.env.MINI_E2E_BINARY ?? join(ROOT, "target/release/mini"))), packages = resolve(argOf("packages-dir", join(ROOT, "packages/.local"))), zip = argOf("zip");
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const { unzipSync, strFromU8 } = createRequire(join(ROOT, "sdk/js/package.json"))("fflate");
const pinned = JSON.parse(strFromU8(unzipSync(readFileSync(join(packages, `${PACK}.minipkg`)))["manifest.json"])).engine;

const port = await new Promise((ok) => { const s = netServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => ok(p)); }); });
const web = createServer((q, r) => { r.setHeader("content-type", "text/html"); r.end(`<!doctype html><title>Page ${q.url}</title><h1 id=h>nothing yet</h1><script>h.textContent="drawn by "+navigator.userAgent</script>`); });
await new Promise((ok) => web.listen(0, "127.0.0.1", ok));
const site = `http://localhost:${web.address().port}`;
const home = mkdtempSync(join(tmpdir(), "mini-chromium-pack-"));
const env = { ...process.env, MINI_HOME: home, MINI_KEYSTORE: "keyfile", RUST_LOG: "warn", MINI_DEV_UI: join(ROOT, "ui/shell/dist") };
// The pack's own file is what is tried here, never a browser that is on this computer already.
delete env.MINI_ENGINE_LOCAL_DEV_MINI_ENGINE_CHROMIUM;
if (zip) env.MINI_ENGINE_ARTIFACT_DEV_MINI_ENGINE_CHROMIUM = `file://${resolve(zip)}`;
const host = spawn(binary, ["serve", "--port", String(port), "--profile", home, "--dev"], { env, stdio: ["ignore", "ignore", "pipe"] });
let said = "", gone;
host.stderr.on("data", (d) => { said = (said + d).slice(-4000); });
const ended = new Promise((r) => { host.once("error", (e) => { gone = e.message; r(); }); host.once("exit", (c) => { gone ??= `it ended with ${c}`; r(); }); });

const H = `http://127.0.0.1:${port}`;
let shell;
const api = async (method, path, body, token = shell) => {
  const r = await fetch(H + path, { method, headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  try { return JSON.parse(text); } catch { return text; }
};
const engine = async () => { const l = await api("GET", "/api/v1/engines"); return (l.engines ?? l).find((e) => e.id === PACK); };
const step = async (name, fn) => { try { console.log(`  ok   ${name}${(await fn()) ?? ""}`); } catch (e) { console.log(`  FAIL ${name}`); throw e; } };

try {
  for (let i = 0; !shell && i < 300; i++) {
    if (gone) throw new Error(`Mini did not start: ${gone}`);
    shell = await fetch(`${H}/api/v1/dev/shell-token`).then((r) => r.json()).then((r) => r.token).catch(() => undefined);
    if (!shell) await wait(100);
  }
  assert.ok(shell, "Mini did not answer");
  for (const id of [PACK, BROWSER]) {
    let r = await api("POST", "/api/v1/apps/install", { source: { kind: "file", path: join(packages, `${id}.minipkg`) }, scope: { kind: "user" } });
    if (r.status === "review") r = await api("POST", "/api/v1/apps/install/confirm", { reviewId: r.review.id ?? r.review.reviewId, grants: (r.review.capabilities ?? r.review.requested ?? []).map((c) => c.id ?? c.capability).filter(Boolean) });
    assert.equal(r.status, "installed", `${id}: ${JSON.stringify(r).slice(0, 300)}`);
  }
  await step(`Chrome ${pinned.version} is downloaded, checked and unpacked`, async () => {
    await api("POST", `/api/v1/engines/${PACK}/download`);
    let e;
    for (let i = 0; i < 1200; i++) { e = await engine(); if (e.downloaded || e.download?.phase === "error") break; await wait(500); }
    assert.ok(e.downloaded, e.download?.error ?? "the download did not finish");
    assert.equal(e.version, pinned.version);
  });
  await step("it is recent enough to start", async () => {
    const e = await engine();
    assert.ok(e.available && e.stale !== "refused", e.reason);
    const r = await api("POST", `/api/v1/engines/${PACK}/check`);
    assert.ok(r.ok, JSON.stringify(r));
    assert.equal(r.product, `Chrome/${pinned.version}`);
    return `, until ${e.startsUntil}`;
  });
  const chosen = await api("PUT", "/api/v1/settings", { "browser.engine": PACK });
  assert.equal(chosen.error, undefined, JSON.stringify(chosen).slice(0, 300));
  const token = (await api("POST", `/api/v1/apps/${BROWSER}/token`, { instance: "pack-e2e" })).token;
  const wv = async (op, args = {}) => { const r = await api("POST", `/api/v1/cap/host.webview/${op}`, args, token); if (r?.error) throw new Error(`${op}: ${r.error.message}`); return r; };
  const read = async (id, want) => { let v; for (let i = 0; i < 60; i++) { v = (await wv("eval", { id, script: "document.title+' | '+document.getElementById('h')?.textContent" })).result; if (String(v).startsWith(want) && String(v).includes("drawn by")) return v; await wait(250); } return v; };
  const open = async (path, more = {}) => (await wv("create", { url: site + path, bounds: { x: 0, y: 0, w: 900, h: 600 }, ...more })).id;
  const browsers = async () => (await engine()).running?.length ?? 0;
  await step("a page opens and runs its script, and so does the next one", async () => {
    const id = await open("/one");
    assert.match(await read(id, "Page /one"), new RegExp(`^Page /one \\| drawn by .*Chrome/${pinned.version.split(".")[0]}\\.`));
    await wv("navigate", { id, url: `${site}/two` });
    assert.match(await read(id, "Page /two"), /^Page \/two \| drawn by /);
    await wv("close", { id });
  });
  await step("a private page has a Chromium of its own, which closes after it", async () => {
    const before = await browsers(), id = await open("/private", { private: true });
    await read(id, "Page /private");
    assert.equal(await browsers(), before + 1);
    await wv("close", { id });
    const at = Date.now();
    while ((await browsers()) > before) { assert.ok(Date.now() - at < 90_000, "it was still there after 90 s"); await wait(1000); }
    return `, after ${Math.round((Date.now() - at) / 1000)} s`;
  });
  console.log("\nall passed");
} catch (e) {
  console.log(`       ${e.message}\n${said}\n1 failed`);
  process.exitCode = 1;
} finally {
  host.kill("SIGINT");
  await Promise.race([ended, wait(10_000)]);
  if (!gone) host.kill("SIGKILL");
  web.closeAllConnections(); web.close();
  rmSync(home, { recursive: true, force: true });
}
