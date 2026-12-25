#!/usr/bin/env node
// Terminal benchmark: throughput and frame time of the Terminal app against the real `mini` binary (real host PTY path).
//
//   node tools/terminal-bench.mjs [--bin target/debug/mini] [--label after] [--out /tmp/bench.json]
//        [--mb 24] [--phase ws|browser|both] [--only "cat,colour"] [--set minContrast=1,fontSize=14] [--css ".xterm{...}"] [--renderer auto|dom|webgl] [--dsf 2] [--cols 140 --rows 40] [--quick]
//   env: CHROME=/usr/bin/google-chrome   (headless Chromium/Chrome; WebGL runs on SwiftShader when there is no GPU)
//
// Two phases, so a host problem is not mistaken for a renderer problem:
//   ws       a raw WebSocket client on /api/v1/ws/pty/{id}: bytes, WebSocket frames and wall time per workload
//            (this is the host: PTY read size, coalescing, framing). No browser involved.
//   browser  the real shell and the real Terminal app in headless Chrome: wall time until the xterm buffer holds the
//            end marker, requestAnimationFrame frame times and long tasks inside the app frame while it renders.
// Workloads: cat of a large text file, `yes | head -n 200000`, a colourful SGR/truecolour file, a captured `ls -R`,
// a synthetic full-screen redraw (TUI-like), and `top` when it is installed. Everything runs in a temp profile.
// See tools/README.md. The numbers are only comparable on the same machine and renderer; do not compare across machines.
import { spawn, spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : d; };
const flag = (n) => process.argv.includes(`--${n}`);
const BIN = resolve(arg("bin", join(root, "target/debug/mini")));
const LABEL = arg("label", "run");
const OUT = arg("out", "");
const QUICK = flag("quick");
const MB = Number(arg("mb", QUICK ? 4 : 24));
const PHASE = arg("phase", "both");
const RENDERER = arg("renderer", "auto");
const DSF = Number(arg("dsf", 1));
const COLS = Number(arg("cols", 140)), ROWS = Number(arg("rows", 40));
// --set minContrast=1,renderer=dom : Terminal app settings applied before the browser phase
const SETTINGS = Object.fromEntries(arg("set", "").split(",").filter(Boolean).map((kv) => { const [k, ...v] = kv.split("="); const x = v.join("="); return [k, x === "true" ? true : x === "false" ? false : x !== "" && !Number.isNaN(Number(x)) ? Number(x) : x]; }));
const PROFILE = flag("profile"); // print the top self-time functions of the app frame for each workload (minified names, methods keep theirs)
const CSS = arg("css", ""); // CSS injected into the Terminal frame before the workloads (to try a style change without rebuilding)
const CHROME = process.env.CHROME ?? "/usr/bin/google-chrome";
const require = createRequire(join(root, "sdk/js/package.json"));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const freePort = () => new Promise((ok) => { const s = createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => ok(p)); }); });

// ---------------------------------------------------------------- fixtures
const tmp = mkdtempSync(join(tmpdir(), "mini-tbench-"));
const fx = join(tmp, "fx");
mkdirSync(fx, { recursive: true });
function makeFixtures() {
  // Plain text: ~80 columns, varying width, a few unicode characters.
  const words = "lorem ipsum dolor sit amet consectetur adipiscing elit sed do eiusmod tempor incididunt ut labore et dolore magna aliqua".split(" ");
  let seed = 7; const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  const chunks = []; let size = 0, n = 0;
  while (size < MB * 1024 * 1024) {
    let line = `${String(n++).padStart(8, "0")} `; const w = 6 + Math.floor(rnd() * 10);
    for (let i = 0; i < w; i++) line += words[Math.floor(rnd() * words.length)] + " ";
    if (n % 97 === 0) line += "→ ✓ 日本語 é";
    line += "\n"; chunks.push(line); size += line.length;
  }
  writeFileSync(join(fx, "text.txt"), chunks.join(""));
  // Colour: 16 / 256 / truecolour SGR, bold, dim, underline, reverse, resets.
  const col = []; size = 0;
  while (size < Math.min(MB, 8) * 1024 * 1024) {
    let line = "";
    for (let i = 0; i < 12; i++) {
      const k = Math.floor(rnd() * 5);
      const sgr = k === 0 ? `\x1b[${30 + Math.floor(rnd() * 8)};${1 + Math.floor(rnd() * 2) * 3}m` : k === 1 ? `\x1b[38;5;${Math.floor(rnd() * 256)}m` : k === 2 ? `\x1b[38;2;${Math.floor(rnd() * 256)};${Math.floor(rnd() * 256)};${Math.floor(rnd() * 256)}m\x1b[48;5;${Math.floor(rnd() * 24 + 232)}m` : k === 3 ? `\x1b[7;4m` : `\x1b[1;38;5;${Math.floor(rnd() * 256)}m`;
      line += sgr + words[Math.floor(rnd() * words.length)].padEnd(8) + "\x1b[0m ";
    }
    line += "\n"; col.push(line); size += line.length;
  }
  writeFileSync(join(fx, "colour.txt"), col.join(""));
  // A captured colourful `ls -R`.
  const ls = spawnSync("sh", ["-c", "ls -R --color=always /usr/lib /usr/share /usr/bin 2>/dev/null | head -n 100000"], { encoding: "buffer", maxBuffer: 1 << 28 });
  writeFileSync(join(fx, "ls.txt"), ls.stdout);
  // A full-screen redraw: home, then ROWS lines of coloured cells, 240 frames (like a TUI under load).
  writeFileSync(join(fx, "redraw.py"), `import sys, random
random.seed(3)
cols, rows = ${COLS}, ${ROWS}
out = sys.stdout
out.write("\\x1b[?25l\\x1b[2J")
for f in range(240):
    buf = ["\\x1b[H"]
    for r in range(rows):
        row = []
        for c in range(0, cols, 10):
            row.append("\\x1b[38;5;%dm\\x1b[48;5;%dm%s" % (random.randint(16, 255), random.randint(232, 255), ("%-10d" % (f * rows + r))[:10]))
        buf.append("".join(row) + "\\x1b[0m\\x1b[K\\r\\n" if r < rows - 1 else "".join(row) + "\\x1b[0m")
    out.write("".join(buf)); out.flush()
out.write("\\x1b[?25h\\x1b[0m\\r\\n")
`);
}

const hasTop = spawnSync("sh", ["-c", "command -v top"]).status === 0;
const ONLY = arg("only", "").split(",").map((x) => x.trim().toLowerCase()).filter(Boolean);
const ALL_WORK = [
  { name: "cat text", cmd: `cat ${join(fx, "text.txt")}`, big: true },
  { name: "yes | head -n 200000", cmd: "yes | head -n 200000" },
  { name: "colour SGR file", cmd: `cat ${join(fx, "colour.txt")}`, big: true },
  { name: "ls -R --color (captured)", cmd: `cat ${join(fx, "ls.txt")}` },
  { name: "full-screen redraw x240", cmd: `python3 ${join(fx, "redraw.py")}` },
  ...(hasTop ? [{ name: "top (3 s, TUI)", cmd: "TERM=xterm-256color top -d 0.2", timed: 3000, keys: "q" }] : []),
];
const WORK = ONLY.length ? ALL_WORK.filter((w) => ONLY.some((o) => w.name.toLowerCase().includes(o))) : ALL_WORK;

// ---------------------------------------------------------------- host
// A fresh profile and host per phase: the app reattaches to sessions that already exist, so phases must not share them.
let host, port, H, runNo = 0;
async function startHost() {
  port = await freePort(); H = `http://127.0.0.1:${port}`;
  const home = join(tmp, `home${runNo++}`);
  const env = { ...process.env, MINI_HOME: home, RUST_LOG: "warn", MINI_KEYSTORE: "keyfile" };
  host = spawn(BIN, ["serve", "--port", String(port), "--profile", home, "--dev"], { env, stdio: "ignore" });
  for (let i = 0; i < 150; i++) { try { await fetch(H + "/api/v1/status"); return; } catch { await sleep(100); } }
  throw new Error("the host did not start: " + BIN);
}
async function stopHost() { try { host?.kill("SIGTERM"); } catch { /* ignore */ } await sleep(400); }
const api = async (method, path, body, tok) => {
  const r = await fetch(H + path, { method, headers: { "content-type": "application/json", ...(tok ? { authorization: "Bearer " + tok } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  return { status: r.status, body: text ? JSON.parse(text) : null };
};
let shellTok, appTok;
async function setupApp() {
  shellTok = (await (await fetch(H + "/api/v1/dev/shell-token")).json()).token;
  let r = await api("POST", "/api/v1/apps/install", { source: { kind: "catalog", from: "local", packageId: "dev.mini.terminal" }, scope: { kind: "user" } }, shellTok);
  if (r.body?.status === "review") {
    const rev = r.body.review;
    const caps = (rev.capabilities ?? rev.requested ?? []).map((c) => c.id ?? c.capability).filter(Boolean);
    r = await api("POST", "/api/v1/apps/install/confirm", { reviewId: rev.id ?? rev.reviewId, grants: caps }, shellTok);
  }
  if (r.body?.status !== "installed") throw new Error("could not install the Terminal app: " + JSON.stringify(r.body).slice(0, 300));
  appTok = (await api("POST", "/api/v1/apps/dev.mini.terminal/token", { instance: "bench" }, shellTok)).body.token;
}
const cap = async (op, args) => { const r = await api("POST", `/api/v1/cap/host.pty/${op}`, args, appTok); if (r.status >= 300) throw new Error(`host.pty/${op}: ${JSON.stringify(r.body)}`); return r.body; };

const pct = (a, p) => { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))]; };
const log = (...a) => console.error("  ..", ...a);
const r1 = (x) => Math.round(x * 10) / 10;

// ---------------------------------------------------------------- ws phase
async function wsPhase(list = WORK.filter((x) => !x.timed)) {
  const { WebSocket } = require("ws");
  const s = await cap("spawn", { cols: COLS, rows: ROWS });
  const ws = new WebSocket(`ws://127.0.0.1:${port}/api/v1/ws/pty/${s.id}?token=${appTok}`);
  ws.binaryType = "nodebuffer";
  await new Promise((ok, no) => { ws.on("open", ok); ws.on("error", no); });
  let frames = 0, bytes = 0, tail = "", marker = null, onMarker = null, sizes = [];
  const ctl = [];
  ws.on("message", (d, isBinary) => {
    if (!isBinary) { ctl.push(String(d)); return; }
    frames++; bytes += d.length; sizes.push(d.length);
    if (marker) { tail = (tail + d.toString("latin1")).slice(-4096); if (tail.includes(marker)) { const f = onMarker; marker = null; f?.(); } }
  });
  const run = (cmd, n) => new Promise((ok) => {
    frames = 0; bytes = 0; sizes = []; tail = ""; marker = `BENCH-END-${n}`;
    const t0 = performance.now();
    onMarker = () => ok({ ms: performance.now() - t0, frames, bytes, sizes: [...sizes] });
    ws.send(Buffer.from(`${cmd}; printf 'BENCH-END-%s\\n' ${n}\n`));
  });
  await sleep(500);
  await run("true", 1); // warm the shell
  // keystroke echo latency on an idle shell
  const echo = [];
  for (let i = 0; i < 20; i++) {
    const t0 = performance.now();
    await new Promise((ok) => { marker = `Z${i}Z`; tail = ""; onMarker = ok; ws.send(Buffer.from(`\x15printf 'Z%sZ' ${i}\n`)); });
    echo.push(performance.now() - t0); await sleep(30);
  }
  const rows = [];
  let n = 100;
  for (const w of list) {
    log("ws", w.name);
    const r = await Promise.race([run(w.cmd, n++), sleep(120000).then(() => null)]);
    if (!r) { rows.push({ name: w.name, error: "timeout" }); continue; }
    rows.push({ name: w.name, bytes: r.bytes, mb: r1(r.bytes / 1048576), ms: Math.round(r.ms), mbps: r1(r.bytes / 1048576 / (r.ms / 1000)), frames: r.frames, avgKB: r1(r.bytes / Math.max(1, r.frames) / 1024), p50KB: r1(pct(r.sizes, 50) / 1024), maxKB: r1(Math.max(0, ...r.sizes) / 1024) });
    await sleep(200);
  }
  ws.close();
  await cap("kill", { id: s.id }).catch(() => {});
  for (let i = 0; i < 50; i++) { const l = await cap("list", {}); if (l.sessions.find((x) => x.id === s.id)?.status === "exited") break; await sleep(100); }
  return { echoMs: { p50: r1(pct(echo, 50)), p95: r1(pct(echo, 95)), max: r1(Math.max(...echo)) }, workloads: rows, controlFrames: [...new Set(ctl)].slice(0, 4) };
}

// ---------------------------------------------------------------- browser phase
async function browserPhase(expected = {}) {
  const { chromium } = require("playwright-core");
  const settings = { ...(RENDERER !== "auto" ? { renderer: RENDERER } : {}), ...SETTINGS };
  if (Object.keys(settings).length) {
    const r = await api("PUT", "/api/v1/apps/dev.mini.terminal/settings", settings, shellTok);
    if (r.status >= 300) log("settings were not accepted (older Terminal build?):", JSON.stringify(r.body).slice(0, 120));
  }
  const browser = await chromium.launch({ executablePath: CHROME, args: ["--no-sandbox", "--ignore-gpu-blocklist", "--enable-unsafe-swiftshader", "--use-angle=swiftshader", "--enable-webgl",
    // Set for the whole browser: emulating it per page does not reach the app's (out-of-process) iframe.
    `--force-device-scale-factor=${DSF}`] });
  const page = await browser.newPage({ viewport: { width: 1500, height: 940 }, colorScheme: "dark" });
  const errors = [];
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  page.on("pageerror", (e) => errors.push("pageerror: " + e.message));
  // Count the bytes the app's PTY socket actually receives: a host that drops output for a slow client shows up here.
  await page.addInitScript(() => {
    const O = window.WebSocket;
    if (!O || window.top === window) return;
    window.WebSocket = class extends O {
      constructor(...a) { super(...a); this.addEventListener("message", (e) => { const d = e.data; window.__rx = (window.__rx || 0) + (typeof d === "string" ? 0 : d.byteLength || d.size || 0); }); }
    };
  });
  await page.goto(H + "/");
  await page.waitForSelector("aside.sidebar", { timeout: 15000 });
  await page.click('button.app-btn[aria-label="Terminal"]');
  let frame;
  for (let i = 0; i < 100 && !frame; i++) { frame = page.frames().find((f) => f.url().includes("/apps/dev.mini.terminal/")); if (!frame) await sleep(100); }
  if (!frame) throw new Error("the Terminal frame never appeared");
  await frame.waitForSelector(".xterm", { timeout: 15000 });
  if (CSS) await frame.addStyleTag({ content: CSS });
  await sleep(1200);
  let id;
  for (let i = 0; i < 100 && !id; i++) { const l = await cap("list", {}); id = l.sessions.filter((x) => x.status === "running").sort((a, b) => b.startedAt - a.startedAt)[0]?.id; if (!id) await sleep(100); }
  if (!id) throw new Error("the Terminal app did not start a session");
  const info = await frame.evaluate(() => {
    const c = document.querySelector(".xterm-screen canvas");
    let gl = "";
    try { const t = document.createElement("canvas").getContext("webgl2"); const e = t?.getExtension("WEBGL_debug_renderer_info"); gl = e ? t.getParameter(e.UNMASKED_RENDERER_WEBGL) : t ? "webgl2" : "none"; } catch { gl = "none"; }
    return { renderer: c ? "canvas/webgl" : document.querySelector(".xterm-rows") ? "dom" : "unknown", gl, dpr: devicePixelRatio, cols: document.querySelectorAll(".xterm-rows > div").length };
  });
  // Main-thread CPU time of the app frame (CDP Performance metrics): unlike wall time it does not move when other processes load the machine.
  let cdp = null;
  try { cdp = await page.context().newCDPSession(frame); await cdp.send("Performance.enable"); } catch { cdp = null; }
  const cpu = async () => {
    if (!cdp) return null;
    const m = Object.fromEntries((await cdp.send("Performance.getMetrics")).metrics.map((x) => [x.name, x.value]));
    return { task: m.TaskDuration, script: m.ScriptDuration, layout: m.LayoutDuration, style: m.RecalcStyleDuration };
  };
  const text = async (lines = 8) => { const r = await api("POST", "/api/v1/actions/invoke", { action: "terminal.output.v1", input: { lines } }, shellTok); return r.body?.output?.text ?? ""; };
  await cap("resize", { id, cols: COLS, rows: ROWS }).catch(() => {});
  const write = (data) => cap("write", { id, data });
  const instrument = () => frame.evaluate(() => {
    const b = { t: [], lt: [], on: true, t0: performance.now() };
    window.__tb = b;
    const loop = (ts) => { if (!b.on) return; b.t.push(ts); requestAnimationFrame(loop); };
    requestAnimationFrame(loop);
    try { b.po = new PerformanceObserver((l) => { for (const e of l.getEntries()) b.lt.push(e.duration); }); b.po.observe({ entryTypes: ["longtask"] }); } catch { /* no longtask */ }
  });
  const collect = () => frame.evaluate(() => {
    const b = window.__tb; b.on = false; try { b.po?.disconnect(); } catch { /* ignore */ }
    const d = []; for (let i = 1; i < b.t.length; i++) d.push(b.t[i] - b.t[i - 1]);
    return { d, lt: b.lt, wall: performance.now() - b.t0, heap: performance.memory ? performance.memory.usedJSHeapSize : 0 };
  });

  await write("\x15clear\n"); await sleep(500);
  const rows = [];
  let n = 500;
  for (const w of WORK) {
    log("browser", w.name);
    await write("\x15clear\n"); await sleep(400);
    await frame.evaluate(() => { window.__rx = 0; });
    await instrument();
    if (PROFILE && cdp) { await cdp.send("Profiler.enable"); await cdp.send("Profiler.setSamplingInterval", { interval: 500 }); await cdp.send("Profiler.start"); }
    const c0 = await cpu();
    const t0 = performance.now();
    let ok = true;
    if (w.timed) {
      await write(w.cmd + "\n"); await sleep(w.timed); await write(w.keys); await sleep(300);
    } else {
      const m = `BENCH-END-${n++}`;
      await write(`${w.cmd}; printf 'BENCH-END-%s\\n' ${n - 1}\n`);
      ok = false;
      const end = Date.now() + 180000;
      while (Date.now() < end) { await sleep(120); if ((await text(6)).includes(m)) { ok = true; break; } }
    }
    const ms = performance.now() - t0;
    const rxBytes = await frame.evaluate(() => window.__rx || 0);
    const c1 = await cpu();
    if (PROFILE && cdp) {
      const { profile } = await cdp.send("Profiler.stop");
      const self = new Map(); const byId = new Map(profile.nodes.map((n) => [n.id, n]));
      profile.samples.forEach((id, i) => { const f = byId.get(id).callFrame; const k = (f.functionName || "(anon)") + " " + f.url.split("/").pop() + ":" + f.lineNumber; self.set(k, (self.get(k) ?? 0) + (profile.timeDeltas[i] ?? 0)); });
      const total = [...self.values()].reduce((a, b) => a + b, 0);
      console.log(`\n  profile ${w.name}: ${[...self].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([k, v]) => `${Math.round(v / 1000)}ms ${k}`).join("\n    ")}\n    total ${Math.round(total / 1000)}ms`);
    }
    const c = await collect();
    const jank = c.d.filter((x) => x > 33.4).length;
    const want = expected[w.name];
    rows.push({ name: w.name, ok, ms: Math.round(ms), rxMB: r1(rxBytes / 1048576), delivered: want && !w.timed ? `${Math.min(100, Math.round((rxBytes / want) * 100))}%` : "", frames: c.d.length, fps: r1(c.d.length / (c.wall / 1000)), frameP50: r1(pct(c.d, 50)), frameP95: r1(pct(c.d, 95)), frameMax: r1(Math.max(0, ...c.d)), jank33: jank, cpuMs: c0 && c1 ? Math.round((c1.task - c0.task) * 1000) : "", scriptMs: c0 && c1 ? Math.round((c1.script - c0.script) * 1000) : "", layoutStyleMs: c0 && c1 ? Math.round((c1.layout - c0.layout + c1.style - c0.style) * 1000) : "", longTasks: c.lt.length, longTaskMs: Math.round(c.lt.reduce((a, b) => a + b, 0)), heapMB: r1(c.heap / 1048576) });
    await sleep(500);
  }
  await page.screenshot({ path: join(tmp, "last.png") }).catch(() => {});
  await browser.close();
  return { info, workloads: rows, errors: [...new Set(errors)].slice(0, 5) };
}

// ---------------------------------------------------------------- report
const table = (rows, cols) => {
  const w = cols.map(([h, k]) => Math.max(h.length, ...rows.map((r) => String(r[k] ?? "").length)));
  const line = (vals) => vals.map((v, i) => String(v).padEnd(w[i])).join("  ");
  console.log(line(cols.map(([h]) => h))); console.log(w.map((x) => "-".repeat(x)).join("  "));
  rows.forEach((r) => console.log(line(cols.map(([, k]) => r[k] ?? ""))));
};
const result = { label: LABEL, bin: BIN, date: new Date().toISOString(), mb: MB, cols: COLS, rows: ROWS, dsf: DSF, rendererSetting: RENDERER };
try {
  makeFixtures(); log("fixtures ready");
  // The ws phase always runs (its byte counts are what the browser phase is judged against), on its own host and profile.
  await startHost(); await setupApp(); log("host up (ws)");
  const wsRes = await wsPhase();
  if (PHASE === "ws" || PHASE === "both") {
    result.ws = wsRes;
    console.log(`\n== ${LABEL}: host WebSocket (no browser)   echo p50 ${wsRes.echoMs.p50} ms, p95 ${wsRes.echoMs.p95} ms   control frames: ${JSON.stringify(wsRes.controlFrames)}`);
    table(wsRes.workloads, [["workload", "name"], ["MB", "mb"], ["ms", "ms"], ["MB/s", "mbps"], ["frames", "frames"], ["avg KB", "avgKB"], ["p50 KB", "p50KB"], ["max KB", "maxKB"]]);
  }
  await stopHost();
  if (PHASE === "browser" || PHASE === "both") {
    await startHost(); await setupApp(); log("host up (browser)");
    result.browser = await browserPhase(Object.fromEntries(wsRes.workloads.filter((x) => x.bytes).map((x) => [x.name, x.bytes])));
    console.log(`\n== ${LABEL}: Terminal app in headless Chrome   ${JSON.stringify(result.browser.info)}`);
    table(result.browser.workloads, [["workload", "name"], ["done", "ok"], ["ms", "ms"], ["MB rx", "rxMB"], ["delivered", "delivered"], ["frames", "frames"], ["fps", "fps"], ["p50 ms", "frameP50"], ["p95 ms", "frameP95"], ["max ms", "frameMax"], ["jank>33", "jank33"], ["cpu ms", "cpuMs"], ["script", "scriptMs"], ["layout+style", "layoutStyleMs"], ["longtasks", "longTasks"], ["lt ms", "longTaskMs"], ["heap MB", "heapMB"]]);
    if (result.browser.errors.length) console.log("browser console errors:\n  " + result.browser.errors.join("\n  "));
  }
  if (OUT) writeFileSync(OUT, JSON.stringify(result, null, 2));
} catch (e) {
  console.error("benchmark failed:", e.stack ?? e);
  process.exitCode = 1;
} finally {
  await stopHost();
  if (!process.env.KEEP) rmSync(tmp, { recursive: true, force: true }); else console.log("kept", tmp);
}
process.exit(process.exitCode ?? 0);
