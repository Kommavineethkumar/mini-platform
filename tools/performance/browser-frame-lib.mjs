// Shared helpers for the two-view frame-streaming verification.
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { createServer as netServer, createConnection } from "node:net";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createRequire } from "node:module";

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const BIN = process.env.MINI_E2E_BINARY ?? join(REPO, "target/release/mini");
const PKGS = process.env.PACKAGES;
export const CHROME = process.env.CHROME;
if (!PKGS || !CHROME) throw new Error("PACKAGES and CHROME are required");
const ENGINE = "dev.mini.engine.chromium";
export const WS = createRequire(join(REPO, "sdk/js/package.json"))("ws");
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const now = () => performance.now();
const freePort = () => new Promise((ok) => { const s = netServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => ok(p)); }); });
export const pct = (xs, p) => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b); return +s[Math.min(s.length - 1, Math.floor(p * s.length))].toFixed(2); };
export const stats = (xs) => ({ n: xs.length, p50: pct(xs, 0.5), p95: pct(xs, 0.95), max: xs.length ? +Math.max(...xs).toFixed(2) : null });

/** A local animated page: every frame differs (moving boxes, a counter, noise bars) so the host never dedupes. */
export async function animatedServer() {
  const html = (name, hue) => `<!doctype html><meta charset=utf-8><title>${name}</title><body style="margin:0;background:hsl(${hue},40%,12%)">
<canvas id=c width=400 height=300></canvas><script>
const c=document.getElementById('c'),x=c.getContext('2d');let n=0,go=true;setInterval(()=>fetch('/ctl/${name.toLowerCase()}').then(r=>r.text()).then(t=>{go=t==='1'}).catch(()=>{}),100);
(function f(t){if(!go){requestAnimationFrame(f);return;}n++;x.fillStyle='hsl(${hue},40%,'+(12+8*Math.sin(t/300))+'%)';x.fillRect(0,0,400,300);
for(let i=0;i<24;i++){x.fillStyle='hsl('+((${hue}+i*15+t/10)%360)+',80%,60%)';x.fillRect((t/4+i*37)%380,20+i*11+10*Math.sin(t/200+i),30,8);}
x.fillStyle='#fff';x.font='28px monospace';x.fillText('${name} #'+n,12,40);requestAnimationFrame(f);})(0);
</script>`;
  const idle = `<!doctype html><meta charset=utf-8><title>idle</title><body style="margin:0;background:#223"><h1 style="color:#fff">idle page</h1>`;
  const state = { a: 1, b: 1 };
  const srv = createServer((q, r) => {
    r.setHeader("content-type", "text/html");
    const ctl = q.url.match(/^\/ctl\/(a|b)/); if (ctl) { r.end(String(state[ctl[1]])); return; }
    if (q.url.startsWith("/a")) r.end(html("A", 20)); else if (q.url.startsWith("/b")) r.end(html("B", 200)); else r.end(idle);
  });
  await new Promise((ok) => srv.listen(0, "127.0.0.1", ok));
  const port = srv.address().port;
  return { port, state, url: (p) => `http://localhost:${port}${p}`, close: () => srv.close() };
}

<<<<<<< HEAD
/** Start the real release host with the headless-shell Chromium as the engine pack, Browser + engine installed. `engine: false`: without it, so pages are frames. */
export async function startHost({ ui, engine = true } = {}) {
=======
/** The engine pack as a copy dated today. The host refuses a pack that is some weeks behind Chrome's security updates (ER1); here the
 *  engine is the Chrome in CHROME, it opens only pages these scripts serve, and the profile is thrown away (as tools/e2e/labs-pagecheck.e2e.mjs). */
function packDatedToday(dir) {
  const { unzipSync, zipSync, strFromU8, strToU8 } = createRequire(join(REPO, "sdk/js/package.json"))("fflate");
  const pack = unzipSync(readFileSync(join(PKGS, `${ENGINE}.minipkg`))), manifest = JSON.parse(strFromU8(pack["manifest.json"]));
  manifest.engine.minUpstream = new Date().toISOString().slice(0, 10);
  pack["manifest.json"] = strToU8(JSON.stringify(manifest));
  const out = join(dir, `${ENGINE}.minipkg`);
  writeFileSync(out, zipSync(pack));
  return out;
}

/** Start the real release host with the headless-shell Chromium as the engine pack, Browser + engine installed.
 *  `desktop` starts the real window instead (it needs a display, such as xvfb-run) and leaves its built-in engine chosen. */
export async function startHost({ ui, desktop = false } = {}) {
>>>>>>> origin/main
  const hash = (p) => createHash("sha256").update(readFileSync(p)).digest("hex");
  const build = { binarySha256: hash(BIN), catalogSha256: hash(join(PKGS, "catalog.json")), shellIndexSha256: hash(join(resolve(ui ?? process.env.MINI_DEV_UI ?? join(REPO, "ui/shell/dist")), "index.html")) };
  const tmp = mkdtempSync(join(tmpdir(), "mini-two-views-"));
  let port = await freePort();
  const env = {
    ...process.env, MINI_HOME: join(tmp, "home"), RUST_LOG: "warn", MINI_KEYSTORE: "keyfile",
    MINI_ENGINE_LOCAL_DEV_MINI_ENGINE_CHROMIUM: CHROME,
    MINI_DEV_UI: resolve(ui ?? process.env.MINI_DEV_UI ?? join(REPO, "ui/shell/dist")),
  };
  const host = spawn(BIN, desktop ? ["--profile", join(tmp, "home")] : ["serve", "--port", String(port), "--profile", join(tmp, "home"), "--dev"], { env, stdio: ["ignore", "ignore", "pipe"] });
  let stderr = "";
  host.stderr.on("data", (d) => { stderr = (stderr + d).slice(-20000); });
  const stop = async () => {
    if (host.exitCode !== null || host.signalCode !== null) { rmSync(tmp, { recursive: true, force: true }); return; }
    await new Promise((ok, no) => {
      const timer = setTimeout(() => { host.kill("SIGKILL"); no(new Error("Host did not stop after SIGINT")); }, 10000);
      host.once("exit", () => { clearTimeout(timer); ok(); });
      host.kill("SIGINT");
    });
    rmSync(tmp, { recursive: true, force: true });
  };
  try {
    // The window takes the port it likes and writes it down, with the shell's token.
    const runtime = join(tmp, "home/runtime.json");
    if (desktop) for (let i = 0; i < 200 && !existsSync(runtime); i++) await sleep(100);
    if (desktop) port = JSON.parse(readFileSync(runtime, "utf8")).port;
    const H = `http://127.0.0.1:${port}`;
    for (let i = 0; i < 200; i++) { try { await fetch(H + "/api/v1/status"); break; } catch { await sleep(100); } }
    const shell = desktop ? JSON.parse(readFileSync(runtime, "utf8")).shellToken : (await (await fetch(H + "/api/v1/dev/shell-token")).json()).token;
    const api = async (method, path, body, tok = shell) => {
      const t0 = now();
      const r = await fetch(H + path, { method, headers: { "content-type": "application/json", authorization: "Bearer " + tok }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(15000) });
      const text = await r.text();
      let json = null; try { json = text ? JSON.parse(text) : null; } catch { json = text; }
      return { status: r.status, body: json, ms: now() - t0 };
    };
<<<<<<< HEAD
    for (const id of [...(engine ? [ENGINE] : []), "dev.mini.browser", "dev.mini.notes"]) {
      let r = await api("POST", "/api/v1/apps/install", { source: { kind: "file", path: join(PKGS, `${id}.minipkg`) }, scope: { kind: "user" } });
=======
    for (const id of desktop ? ["dev.mini.browser"] : [ENGINE, "dev.mini.browser", "dev.mini.notes"]) {
      let r = await api("POST", "/api/v1/apps/install", { source: { kind: "file", path: id === ENGINE ? packDatedToday(tmp) : join(PKGS, `${id}.minipkg`) }, scope: { kind: "user" } });
>>>>>>> origin/main
      if (r.body?.status === "review") {
        const rev = r.body.review;
        const caps = (rev.capabilities ?? rev.requested ?? []).map((c) => c.id ?? c.capability).filter(Boolean);
        r = await api("POST", "/api/v1/apps/install/confirm", { reviewId: rev.id ?? rev.reviewId, grants: caps });
      }
      if (r.body?.status !== "installed") throw new Error(`install ${id}: ${JSON.stringify(r.body).slice(0, 400)}`);
    }
<<<<<<< HEAD
    const set = engine ? await api("PUT", "/api/v1/settings", { "browser.engine": ENGINE }) : { status: 200 };
=======
    const set = desktop ? { status: 200 } : await api("PUT", "/api/v1/settings", { "browser.engine": ENGINE });
>>>>>>> origin/main
    if (set.status !== 200) throw new Error("set engine: " + JSON.stringify(set.body));
    return { H, port, shell, api, host, stop, tmp, build, stderr: () => stderr };
  } catch (e) { await stop(); throw e; }
}

/** A TCP proxy in front of the host. An events socket opened with `probe=<id>` can have its host->client direction stalled, which is a
 *  genuinely slow reader as far as the host is concerned: its send buffer fills and its frame ring overflows. */
export async function proxy(hostPort) {
  const socks = new Map();
  const srv = netServer((c) => {
    let head = Buffer.alloc(0);
    const up = createConnection(hostPort, "127.0.0.1");
    const onData = (d) => {
      head = Buffer.concat([head, d]);
      const end = head.indexOf("\r\n\r\n");
      if (end < 0) return;
      c.off("data", onData);
      const m = head.subarray(0, end).toString().match(/probe=([^&\s]+)/);
      if (m && /\/api\/v1\/events/.test(head.subarray(0, 200).toString())) socks.set(m[1], { up, c, bytes: 0 });
      up.write(head);
      c.pipe(up);
      up.once("data", (b) => { if (process.env.PXDEBUG) console.log("PX", m?.[1], JSON.stringify(b.subarray(0, 60).toString())); });
      up.on("data", (b) => { const s = m && socks.get(m[1]); if (s && s.up === up) s.bytes += b.length; });
      up.pipe(c);
    };
    c.on("data", onData);
    c.on("error", () => up.destroy()); up.on("error", () => c.destroy());
    c.on("close", () => up.destroy()); up.on("close", () => c.destroy());
  });
  await new Promise((ok, no) => { srv.once("error", no); srv.listen(hostPort, "::1", ok); });
  return {
    port: srv.address().port, socks,
    stall: (id) => socks.get(id)?.up.pause(), release: (id) => socks.get(id)?.up.resume(),
    close: () => { for (const { up, c } of socks.values()) { up.destroy(); c.destroy(); } srv.close(); },
  };
}
