// Canvas frame-time harness: does "Canvas 2D with a uniform-grid spatial index stays at 60 fps for a few thousand shapes"
// (docs/design/collaboration-framework.md) hold? One `mini serve --dev` host, the personal (local) workspace, no portal.
//
//   node tools/e2e/canvas-perf.mjs [--shapes 2000] [--repeats 5] [--dpr 2] [--headed] [--chrome PATH] [--binary target/debug/mini] [--out DIR]
//
// One N per run (one host, one room): run it at 500, 2000 and 5000 with separate --out dirs.
//   1. Seed N shapes into the personal "canvas" room with the real SDK room (sdk/js/src/collab.ts createCollabRoom +
//      personalDriver, bundled with esbuild like collab.e2e.mjs loadSdk) over the host's real kv, as the app's own token.
//      A second fresh room must load exactly N entries.
//   2. Open the real shell in Chrome (playwright-core), click Canvas, require the canvas aria-label to say N shapes.
//   3. Instrument the app frame without touching its source: wrap window.requestAnimationFrame (App.tsx's raf() looks it
//      up on every call) to time each rAF callback, and wrap canvas.getContext on the instance to mark which callbacks are
//      paints. A separate rAF loop (the original rAF) records frame-to-frame deltas; PerformanceObserver records long tasks
//      and long animation frames.
//   4. Scenarios, each --repeats times: idle (3 s, must paint 0 times), pan (5 s diagonal across the whole document at
//      100 %, wheel events dispatched per frame), fit (zoom to fit, 5 s of 2 px wheel jiggle so every frame redraws with
//      nothing culled), drag (marquee-select a 10x5 block = 50 shapes, drag it 5 s with real CDP mouse events).
//   5. Untimed diagnostic passes: canvas call counts per paint (fill/stroke/fillText/measureText/save) and a CDP CPU profile
//      per moving scenario, top self time mapped to bundle snippets.
// Artifacts in --out: metrics.json, summary.txt, *.png, profile-*.cpuprofile, run.log.
import { execFileSync, spawn } from "node:child_process";
import { appendFileSync, chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { cpus, homedir, tmpdir, totalmem, release } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { zoomRow } from "./canvas-rig.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../..");
const val = (name, fallback) => { const i = process.argv.indexOf(name); return i > 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith("--") ? process.argv[i + 1] : fallback; };
const binary = resolve(val("--binary", process.env.MINI_E2E_BINARY ?? join(root, "target/debug/mini")));
const N = Number(val("--shapes", 2000));
const REPEATS = Number(val("--repeats", 5));
const DPR = Number(val("--dpr", 2));
const HEADED = process.argv.includes("--headed");
const out = resolve(val("--out", join(tmpdir(), `mini-canvas-perf/n${N}-${new Date().toISOString().replace(/[:.]/g, "-")}`)));
const APP = "dev.mini.canvas", ROOM = "canvas";
const VIEWPORT = { width: 1440, height: 900 };
const SPACING = 100; // world px per grid cell; every shape (rotation included) stays inside its cell
const PAN_MS = 5000, FIT_MS = 5000, DRAG_MS = 5000, IDLE_MS = 3000;
// On the machine this was written on, headless branded Google Chrome 157 exited by itself ~30 s after launch (exit code 0,
// any page, with or without this host; cause unknown), so headless runs prefer Chrome for Testing (the copy Mini's chromium engine downloads). --chrome or CHROME= wins.
const STABLE = process.platform === "darwin" ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" : "/usr/bin/google-chrome";
const cftEngine = () => {
  const base = join(homedir(), "Library/Application Support/Mini/engines/dev.mini.engine.chromium");
  try { for (const v of readdirSync(base).filter((d) => /^\d+\./.test(d)).sort().reverse()) { const exe = join(base, v, "chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing"); if (existsSync(exe)) return exe; } } catch { /* none */ }
  return null;
};
const CHROME = val("--chrome", process.env.CHROME) ?? (HEADED ? STABLE : cftEngine() ?? STABLE);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const now = () => performance.now();
const freePort = () => new Promise((ok, no) => { const s = createServer(); s.once("error", no); s.listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => ok(port)); }); });
mkdirSync(out, { recursive: true });
const say = (m) => { const line = `[canvas-perf ${new Date().toISOString().slice(11, 19)}] ${m}`; console.log(line); appendFileSync(join(out, "run.log"), line + "\n"); };
const must = (cond, message, detail) => { if (!cond) { const e = new Error(message); e.detail = detail; throw e; } };
const until = async (what, fn, ms = 20000, step = 100) => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error(`timed out after ${ms} ms waiting for ${what}`); await sleep(step); } };
const pct = (xs, p) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.max(0, Math.ceil((p / 100) * s.length) - 1))] : null; };
const median = (xs) => pct(xs.filter((x) => x != null), 50);
const r2 = (x) => (x == null ? null : Math.round(x * 100) / 100);
const uptime = () => { try { return execFileSync("uptime").toString().trim(); } catch { return "unknown"; } };

// ---- the seeded document: deterministic, a dense design-file mix
function rng(seed) { return () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const B62 = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
const pos = (i) => { let s = ""; for (let k = 0, n = i; k < 3; k++, n = Math.floor(n / 62)) s = B62[n % 62] + s; return s + "V"; }; // fixed width, sorts by i, never ends in "0"
const WORDS = "button header card label input price total sign in submit cancel avatar menu search filter settings profile notes draft review ship".split(" ");
const FILLS = ["neutral", "accent", "ok", "progress", "danger", "private"];
const cols = Math.ceil(Math.sqrt(N * 1.5));
function makeShapes() {
  const rand = rng(42), shapes = [];
  for (let i = 0; i < N; i++) {
    const c = i % cols, r = Math.floor(i / cols), k = rand();
    const kind = k < 0.5 ? "rect" : k < 0.8 ? "ellipse" : "text";
    const cx = c * SPACING + 50 + (rand() - 0.5) * 10, cy = r * SPACING + 50 + (rand() - 0.5) * 10;
    let w, h, rot = 0, text;
    if (kind === "text") { w = 60 + Math.round(rand() * 20); h = 24 + Math.round(rand() * 20); text = `${Array.from({ length: 2 + Math.floor(rand() * 5) }, () => WORDS[Math.floor(rand() * WORDS.length)]).join(" ")} ${i}`; }
    else { w = 16 + Math.round(rand() * 40); h = 16 + Math.round(rand() * 40); if (rand() < 0.1) rot = (rand() - 0.5) * 1.2; }
    const fill = FILLS[Math.floor(rand() * FILLS.length)];
    const shape = { kind, parent: { id: "root", pos: pos(i + 1) }, x: Math.round(cx - w / 2), y: Math.round(cy - h / 2), w, h, rot, fill: kind === "text" ? "none" : fill, stroke: kind === "text" ? "none" : rand() < 0.3 ? "none" : fill };
    if (text) shape.text = text;
    shapes.push({ id: `perf:${i + 1}`, value: shape });
  }
  return shapes;
}
const SHAPES = makeShapes();
const DOC = { w: cols * SPACING, h: Math.ceil(N / cols) * SPACING };

// ---- host
const tmpRoot = mkdtempSync(join(tmpdir(), "mini-canvas-perf-"));
let host = null, RUN_BIN = binary, RUN_PKG = null;
async function startHost() {
  const dir = join(tmpRoot, "host"), profile = join(dir, "profile");
  mkdirSync(profile, { recursive: true });
  const port = await freePort();
  const p = { log: "", proc: spawn(RUN_BIN, ["serve", "--dev", "--port", String(port), "--profile", profile], { env: { ...process.env, MINI_KEYSTORE: "keyfile", MINI_HOME: dir, MINI_LOG_DIR: join(dir, "logs") }, stdio: ["ignore", "pipe", "pipe"] }) };
  p.proc.stdout.on("data", (d) => { p.log += d; }); p.proc.stderr.on("data", (d) => { p.log += d; });
  await until("mini serve to start", () => { if (p.proc.exitCode !== null) throw new Error(`mini serve exited early:\n${p.log.slice(-1500)}`); return /Mini host running/.test(p.log); }, 30000);
  const url = `http://127.0.0.1:${port}`;
  const shell = await until("the dev shell token", async () => (await fetch(`${url}/api/v1/dev/shell-token`).then((r) => r.json()).catch(() => null))?.token, 10000, 200);
  const h = { url, p, shell, appToken: null };
  h.call = async (method, path, body, token = shell) => {
    const r = await fetch(url + path, { method, headers: { Authorization: `Bearer ${token}`, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await r.text(); let json; try { json = JSON.parse(text); } catch { json = text; }
    if (!r.ok) throw new Error(`${method} ${path.split("?")[0]}: ${r.status} ${text.slice(0, 300)}`);
    return json;
  };
  return h;
}
const stopHost = async () => { const pr = host?.p.proc; if (!pr || pr.exitCode !== null) return; pr.kill("SIGTERM"); await new Promise((r) => { pr.once("exit", r); setTimeout(r, 4000); }); };

// ---- the real SDK room in Node, personal scope, over the host's kv
async function loadSdk() {
  const req = createRequire(createRequire(join(root, "package.json")).resolve("vite"));
  const esbuild = req("esbuild");
  const entry = `export { createCollabRoom } from "./src/collab.ts"; export { HostClient, readJson } from "./src/http.ts"; export { makeKv } from "./src/caps.ts"; export { personalCollabScope } from "@mini/types";`;
  const built = await esbuild.build({ stdin: { contents: entry, resolveDir: join(root, "sdk/js"), loader: "ts", sourcefile: "canvas-perf-entry.ts" }, bundle: true, format: "esm", platform: "node", write: false, logLevel: "silent" });
  const file = join(tmpRoot, "sdk-collab.mjs");
  writeFileSync(file, built.outputFiles[0].text);
  return import(pathToFileURL(file).href);
}
async function personalRoom(sdk, workspace) {
  const scope = sdk.personalCollabScope(workspace, { workspace: "Personal" });
  // kv writes are idempotent puts: retry a dropped keep-alive socket ("fetch failed") instead of failing the seed
  const retrying = async (u, i) => { for (let n = 0; ; n++) { try { return await fetch(u, i); } catch (e) { if (n >= 4) throw e; metrics.seed.retries = (metrics.seed.retries ?? 0) + 1; await sleep(50 * (n + 1)); } } };
  const client = new sdk.HostClient(host.url, host.appToken, retrying);
  const request = async (method, path, body) => sdk.readJson(await client.raw(method, path, body));
  const caller = { request, cap: (c, op, args) => request("POST", `/api/v1/cap/${c}/${op}`, args ?? {}), capStream() { throw new Error("not used"); }, fetch: (p, i) => client.fetch(p, i) };
  const kv = sdk.makeKv(caller);
  const h = { kv, scope: () => scope, onScope: () => () => {}, workspace: () => workspace, appId: () => APP, request, post: () => {}, onLocal: () => () => {}, hostEvent: () => () => {}, onVisibility: () => () => {} };
  return { room: await sdk.createCollabRoom(h, ROOM, { presenceMs: 0 }), kv };
}

// ---- in-frame instrumentation (runs inside the Canvas app frame)
function installProbe() {
  if (window.__perf) return true;
  const canvas = document.querySelector("canvas[role=application]");
  if (!canvas) return false;
  const P = { origRaf: window.requestAnimationFrame.bind(window), rec: null, count: null, inPaint: false };
  window.__perf = P;
  const origGet = canvas.getContext.bind(canvas);
  canvas.getContext = (...a) => {
    P.inPaint = true;
    const g = origGet(...a);
    if (P.count && !P.count.wrapped) {
      P.count.wrapped = true;
      for (const m of ["fill", "stroke", "fillText", "measureText", "save", "fillRect", "strokeRect", "clip"]) {
        const proto = CanvasRenderingContext2D.prototype[m];
        g[m] = function (...x) { if (P.count?.cur) P.count.cur[m] = (P.count.cur[m] ?? 0) + 1; return proto.apply(this, x); };
      }
      P.count.ctx = g;
    }
    if (P.count) P.count.cur = {};
    return g;
  };
  window.requestAnimationFrame = (cb) => P.origRaf((ts) => {
    P.inPaint = false;
    const t0 = performance.now();
    try { cb(ts); } finally {
      const dt = performance.now() - t0;
      if (P.rec) (P.inPaint ? P.rec.paints : P.rec.otherRaf).push(dt);
      if (P.inPaint && P.count?.cur) { P.count.per.push(P.count.cur); P.count.cur = null; }
      P.inPaint = false;
    }
  });
  P.start = () => {
    const rec = { deltas: [], paints: [], otherRaf: [], longtasks: [], loaf: [], last: null };
    P.rec = rec;
    const loop = (ts) => { if (P.rec !== rec) return; if (rec.last != null) rec.deltas.push(ts - rec.last); rec.last = ts; P.origRaf(loop); };
    P.origRaf(loop);
    rec.obs = [];
    for (const [type, key] of [["longtask", "longtasks"], ["long-animation-frame", "loaf"]]) {
      try { const o = new PerformanceObserver((l) => { for (const e of l.getEntries()) rec[key].push({ dur: e.duration, blocking: e.blockingDuration ?? null }); }); o.observe({ type }); rec.obs.push(o); } catch { /* unsupported */ }
    }
    rec.heap0 = performance.memory?.usedJSHeapSize ?? null;
  };
  P.stop = async () => {
    const rec = P.rec;
    await new Promise((r) => P.origRaf(() => P.origRaf(r))); // let observers flush
    P.rec = null;
    for (const o of rec.obs) { for (const e of o.takeRecords()) rec.longtasks.push({ dur: e.duration }); o.disconnect(); }
    return { deltas: rec.deltas, paints: rec.paints, otherRaf: rec.otherRaf, longtasks: rec.longtasks, loaf: rec.loaf, heapDelta: rec.heap0 == null ? null : performance.memory.usedJSHeapSize - rec.heap0 };
  };
  P.countOn = () => { P.count = { per: [], cur: null, wrapped: false }; };
  P.countOff = () => {
    const c = P.count; P.count = null;
    if (c?.ctx) for (const m of ["fill", "stroke", "fillText", "measureText", "save", "fillRect", "strokeRect", "clip"]) delete c.ctx[m];
    return c?.per ?? [];
  };
  /** Wheel events, one per frame, time-based so dropped frames do not shorten the path (a trackpad fling does the same). */
  P.wheel = (ms, fx, fy, jiggle) => new Promise((done) => {
    let t0 = null, sentX = 0, sentY = 0, n = 0;
    const tick = (ts) => {
      t0 ??= ts;
      const f = Math.min(1, (ts - t0) / ms);
      let dx, dy;
      if (jiggle) { dx = n % 2 ? -jiggle : jiggle; dy = 0; } else { dx = fx * f - sentX; dy = fy * f - sentY; }
      sentX += dx; sentY += dy; n++;
      canvas.dispatchEvent(new WheelEvent("wheel", { deltaX: dx, deltaY: dy, bubbles: true, cancelable: true, clientX: 10, clientY: 10 }));
      if (f < 1) P.origRaf(tick); else done(n);
    };
    P.origRaf(tick);
  });
  return true;
}

function frameStats(raw, intervalMs) {
  const d = raw.deltas;
  const over = (t) => (d.length ? (100 * d.filter((x) => x > t).length) / d.length : null);
  return {
    frames: d.length, p50: r2(pct(d, 50)), p95: r2(pct(d, 95)), p99: r2(pct(d, 99)), max: r2(Math.max(...d)),
    pctOver16_7: r2(over(16.7)), pctOver16_7j: r2(over(17.7)), pctDropped: r2(over(intervalMs * 1.5)),
    paints: raw.paints.length, paintP50: r2(pct(raw.paints, 50)), paintP95: r2(pct(raw.paints, 95)), paintP99: r2(pct(raw.paints, 99)), paintMax: r2(raw.paints.length ? Math.max(...raw.paints) : null),
    otherRafP95: r2(pct(raw.otherRaf, 95)),
    longTasks: raw.longtasks.length, longTaskMs: r2(raw.longtasks.reduce((s, x) => s + x.dur, 0)), longTaskMax: r2(raw.longtasks.length ? Math.max(...raw.longtasks.map((x) => x.dur)) : 0),
    loaf: raw.loaf.length, heapDeltaMB: raw.heapDelta == null ? null : r2(raw.heapDelta / 1048576),
  };
}
const agg = (runs) => {
  const keys = Object.keys(runs[0] ?? {});
  return Object.fromEntries(keys.map((k) => { const xs = runs.map((r) => r[k]).filter((x) => x != null); return [k, { median: r2(median(xs)), min: r2(xs.length ? Math.min(...xs) : null), max: r2(xs.length ? Math.max(...xs) : null) }]; }));
};

// ---- main
const metrics = { meta: { N, repeats: REPEATS, dpr: DPR, headed: HEADED, viewport: VIEWPORT, spacing: SPACING, cols, doc: DOC, binary, node: process.version, os: `${process.platform} ${release()}`, cpu: cpus()[0]?.model, cores: cpus().length, memGB: Math.round(totalmem() / 2 ** 30), startedAt: new Date().toISOString(), uptimeBefore: uptime() }, seed: {}, scenarios: {}, counts: {}, profiles: {}, errors: [] };
const kinds = {};
for (const { value } of SHAPES) kinds[value.kind] = (kinds[value.kind] ?? 0) + 1;
metrics.meta.kinds = kinds;
metrics.meta.rotated = SHAPES.filter((s) => s.value.rot).length;
metrics.meta.notes = [
  ...(N > 2000 ? [`N=${N} is over COLLAB_LIMITS.roomEntries (2000): a team room refuses it; the personal driver does not enforce the cap. A stress point, not a shippable doc.`] : []),
  ...(kinds.text > 2000 ? ["more text shapes than render.ts's 2000-entry layout cache: it thrashes"] : []),
];
let browser = null, exitCode = 0;
try {
  must(existsSync(binary), `--binary not found: ${binary}`);
  must(existsSync(resolve(root, "packages/.local", `${APP}.minipkg`)), `packages/.local/${APP}.minipkg is missing: run pnpm build`);
  must(existsSync(CHROME), `Chrome not found at ${CHROME} (set CHROME=)`);
  const sdk = await loadSdk();
  // Snapshot the binary and package: other work in this checkout may rebuild or repack them mid-run.
  const pkg = join(tmpRoot, `${APP}.minipkg`), bin = join(tmpRoot, "mini");
  copyFileSync(resolve(root, "packages/.local", `${APP}.minipkg`), pkg); copyFileSync(binary, bin); chmodSync(bin, 0o755);
  const sha = (f) => createHash("sha256").update(readFileSync(f)).digest("hex").slice(0, 16);
  metrics.meta.packageSha256 = sha(pkg); metrics.meta.packageMtime = statSync(resolve(root, "packages/.local", `${APP}.minipkg`)).mtime.toISOString();
  metrics.meta.binaryMtime = statSync(binary).mtime.toISOString();
  metrics.meta.gitHead = (() => { try { return execFileSync("git", ["rev-parse", "--short", "HEAD"], { cwd: root }).toString().trim(); } catch { return null; } })();
  RUN_BIN = bin; RUN_PKG = pkg;
  host = await startHost();
  say(`host ${host.url}`);
  const ctx = await host.call("GET", "/api/v1/contexts");
  must(!ctx.accounts?.length && ctx.active?.workspace?.startsWith("local:"), "expected a fresh host with only the local workspace", ctx);
  const workspace = ctx.active.workspace;
  const inst = await host.call("POST", "/api/v1/apps/install", { source: { kind: "file", path: RUN_PKG } });
  if (inst.status === "review") await host.call("POST", "/api/v1/apps/install/confirm", { reviewId: inst.review.id, grants: inst.review.capabilities.filter((c) => !c.autoGranted).map((c) => c.id) });
  host.appToken = (await host.call("POST", `/api/v1/apps/${APP}/token`, {})).token;

  // 1. seed through the real SDK room, then prove a fresh room loads exactly N
  {
    const t0 = now();
    const { room } = await personalRoom(sdk, workspace);
    await room.batch(SHAPES.map((s) => ({ op: "set", id: s.id, value: s.value, ifSeq: 0 })));
    const wrote = room.entries().length;
    room.close();
    const seedMs = now() - t0;
    const { room: check, kv } = await personalRoom(sdk, workspace);
    const loaded = check.entries().length;
    check.close();
    Object.assign(metrics.seed, { wrote, loaded, ms: Math.round(seedMs), opsPerRequest: 50 });
    must(loaded === N, `a fresh room loaded ${loaded} entries, expected ${N}`, metrics.seed);
    host.kvShape = async (id) => (await kv.get(`collab/v1/p/${ROOM}/e/${id}`, workspace))?.value;
    say(`seeded ${N} shapes in ${Math.round(seedMs)} ms (${JSON.stringify(kinds)})`);
  }

  // 2. the shell, Canvas, N shapes on screen
  const { chromium } = await import("playwright-core");
  browser = await chromium.launch({ executablePath: CHROME, headless: !HEADED, args: ["--no-sandbox", `--force-device-scale-factor=${DPR}`, "--disable-renderer-backgrounding", "--disable-backgrounding-occluded-windows", "--disable-background-timer-throttling"] });
  const context = await browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: DPR });
  const page = await context.newPage();
  page.on("pageerror", (e) => metrics.errors.push(`pageerror: ${e.message}`));
  page.on("crash", () => { metrics.errors.push("page crashed"); say("page crashed"); });
  page.on("console", (m) => { if (m.type() === "error") metrics.errors.push(`console: ${m.text().slice(0, 300)}`); });
  page.on("requestfailed", (r) => metrics.errors.push(`requestfailed: ${r.failure()?.errorText} ${r.method()} ${r.url().replace(/token=[^&]+/, "token=…").slice(0, 160)}`));
  await page.goto(host.url);
  await page.getByRole("complementary", { name: "Sidebar" }).waitFor({ timeout: 30000 });
  await page.getByRole("toolbar", { name: "Favourites and apps" }).getByRole("button", { name: "Canvas", exact: true }).click({ timeout: 15000 });
  const frame = () => page.frames().filter((x) => x !== page.mainFrame() && !x.isDetached() && x.url().includes(`/apps/${APP}/`)).at(-1);
  await until("the Canvas frame", () => frame(), 30000);
  await frame().waitForSelector("canvas[role=application]", { timeout: 20000 });
  const label = () => frame().getAttribute("canvas[role=application]", "aria-label");
  await until(`the canvas to say ${N} shapes`, async () => new RegExp(`with ${N} shapes`).test((await label()) ?? ""), 30000, 200);
  await sleep(1500); // fonts, palette, first paint
  must(await frame().evaluate(installProbe), "probe: no canvas in the frame");
  const f = frame();
  const env = await f.evaluate(() => {
    const c = document.querySelector("canvas[role=application]");
    let gpu = null;
    try { const gl = document.createElement("canvas").getContext("webgl"); const ext = gl.getExtension("WEBGL_debug_renderer_info"); gpu = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER); } catch { /* none */ }
    return { dpr: devicePixelRatio, stage: { w: c.clientWidth, h: c.clientHeight }, backing: { w: c.width, h: c.height }, gpu, ua: navigator.userAgent, capNote: document.querySelector(".cap-note")?.textContent ?? null };
  });
  metrics.meta.browser = { executable: CHROME, version: browser.version(), headless: !HEADED, ...env };
  say(`browser ${browser.version()} ${HEADED ? "headed" : "headless"} dpr ${env.dpr} stage ${env.stage.w}x${env.stage.h} gpu ${env.gpu}`);
  const box = await (await f.$("canvas[role=application]")).boundingBox();
  const run = async (fn) => { await f.evaluate(() => window.__perf.start()); const extra = await fn(); const raw = await f.evaluate(() => window.__perf.stop()); return { raw, extra }; };
  const zoomText = async () => (await f.getByRole("button", { name: /^Zoom, now/ }).getAttribute("aria-label")) ?? "";

  // (a) idle: the noise floor and the refresh interval
  const idle = [];
  for (let i = 0; i < REPEATS; i++) { const { raw } = await run(() => sleep(IDLE_MS)); idle.push(raw); }
  const interval = median(idle.map((r) => pct(r.deltas, 50)));
  metrics.meta.refreshMs = r2(interval);
  metrics.meta.refreshHz = r2(1000 / interval);
  metrics.scenarios.idle = { runs: idle.map((r) => frameStats(r, interval)) };
  must(idle.every((r) => r.paints.length === 0), `idle painted: ${idle.map((r) => r.paints.length)}`);
  await page.screenshot({ path: join(out, `n${N}-home.png`) });

  // (d) drag 50 shapes, at 100 % from HOME (x=-40, y=-40): marquee from the empty gutter around the 10x5 block at the top left
  must(cols >= 11 && N >= cols * 6, `the drag scenario needs at least 11 columns and 6 rows (N=${N})`);
  must(/now 100%/.test(await zoomText()), `expected 100 % at start, got "${await zoomText()}"`);
  const toScreen = (wx, wy) => ({ x: box.x + (wx + 40), y: box.y + (wy + 40) });
  {
    await f.getByRole("tab", { name: "Select" }).click();
    const a = toScreen(-20, -20), b = toScreen(10 * SPACING - 5, 5 * SPACING - 5);
    await page.mouse.move(a.x, a.y); await page.mouse.down(); await page.mouse.move(b.x, b.y, { steps: 10 }); await page.mouse.up();
    await until("50 selected", async () => /, 50 selected/.test((await label()) ?? ""), 5000, 50).catch(async () => { throw new Error(`marquee did not select 50: "${await label()}"`); });
  }
  // diagnostics, not reported as timings: canvas calls per paint, and a CPU profile, each in its own pass after the timed runs
  const counted = async (name, fn) => {
    await f.evaluate(() => window.__perf.countOn()); await fn(); const per = await f.evaluate(() => window.__perf.countOff());
    const keys = [...new Set(per.flatMap((p) => Object.keys(p)))];
    // drawShape() saves once per shape and once more (with one clip) per text shape: shapes drawn = save - clip (+ outlines' saves while selected)
    metrics.counts[name] = { paints: per.length, shapesDrawnMedian: median(per.map((p) => (p.save ?? 0) - (p.clip ?? 0))), perPaintMedian: Object.fromEntries(keys.map((k) => [k, median(per.map((p) => p[k] ?? 0))])) };
  };
  let cdp; try { cdp = await context.newCDPSession(f); metrics.meta.profileTarget = "frame (OOPIF)"; } catch { cdp = await context.newCDPSession(page); metrics.meta.profileTarget = "page (frame shares its renderer)"; }
  await cdp.send("Profiler.enable"); await cdp.send("Profiler.setSamplingInterval", { interval: 100 });
  const bundle = new Map();
  const snippet = async (url, line, col) => {
    if (!url) return "";
    if (!bundle.has(url)) bundle.set(url, await f.evaluate((u) => fetch(u).then((r) => r.text()).catch(() => ""), url).catch(() => ""));
    return (bundle.get(url).split("\n")[line] ?? "").slice(col, col + 70);
  };
  const profiled = async (name, fn) => {
    await cdp.send("Profiler.start"); await fn(); const { profile } = await cdp.send("Profiler.stop");
    writeFileSync(join(out, `profile-n${N}-${name}.cpuprofile`), JSON.stringify(profile));
    const self = new Map(), byId = new Map(profile.nodes.map((n) => [n.id, n]));
    profile.samples.forEach((id, i) => self.set(id, (self.get(id) ?? 0) + (profile.timeDeltas[i] ?? 0)));
    const total = [...self.values()].reduce((a, b) => a + b, 0);
    const group = new Map();
    for (const [id, us] of self) { const cf = byId.get(id).callFrame; const k = `${cf.functionName || "(anonymous)"}|${cf.url}|${cf.lineNumber}|${cf.columnNumber}`; group.set(k, (group.get(k) ?? 0) + us); }
    const idle = [...group].filter(([k]) => k.startsWith("(idle)|")).reduce((s, [, v]) => s + v, 0), busy = total - idle;
    const top = [];
    for (const [k, us] of [...group].filter(([k]) => !k.startsWith("(idle)|")).sort((a, b) => b[1] - a[1]).slice(0, 15)) {
      const [fn, url, line, col] = k.split("|");
      top.push({ fn, ms: r2(us / 1000), pctOfBusy: r2((100 * us) / busy), at: url ? `${url.split("/").pop()}:${line}:${col}` : "", code: await snippet(url, Number(line), Number(col)) });
    }
    metrics.profiles[name] = { wallMs: r2(total / 1000), busyMs: r2(busy / 1000), busyPct: r2((100 * busy) / total), top };
  };

  const s0 = SHAPES[0].value; let grab = toScreen(s0.x + s0.w / 2, s0.y + s0.h / 2);
  const dragOnce = async (probeKv) => {
    // Re-aim each press: a drag out and back can leave the shape a few px off its start, and a
    // fixed grab point eventually presses empty canvas, which clears the selection.
    const cur = await host.kvShape(SHAPES[0].id); if (cur) grab = toScreen(cur.x + s0.w / 2, cur.y + s0.h / 2);
    await page.mouse.move(grab.x, grab.y); await page.mouse.down();
    const t0 = now(); let moves = 0, mid = null;
    for (;;) {
      const t = now() - t0;
      if (t >= DRAG_MS) break;
      const phase = t / DRAG_MS, d = 300 * (phase < 0.5 ? phase * 2 : 2 - phase * 2); // out 300 px and back
      await page.mouse.move(grab.x + d, grab.y + d * 0.4); moves++;
      if (probeKv && !mid && phase > 0.45) mid = host.kvShape(SHAPES[0].id); // a write must have landed mid-drag
      await sleep(Math.max(0, moves * interval - (now() - t0))); // one pointer move per display frame, like a trackpad
    }
    await page.mouse.move(grab.x, grab.y); await page.mouse.up();
    return { moves, midX: mid ? (await mid)?.x : undefined };
  };
  const drag = [];
  for (let i = 0; i < REPEATS; i++) {
    const { raw, extra } = await run(() => dragOnce(i === 0));
    drag.push({ raw, extra });
    if (i === 0) { metrics.drag = { startX: s0.x, midDragKvX: extra.midX, movesPerRun: extra.moves }; must(extra.midX != null && extra.midX !== s0.x, `no drag write reached kv mid-drag (x ${s0.x} -> ${extra.midX})`); }
    await sleep(600);
  }
  must(/, 50 selected/.test((await label()) ?? ""), `selection changed during the drags: "${await label()}"`);
  metrics.drag.endKvX = (await host.kvShape(SHAPES[0].id))?.x;
  metrics.scenarios.drag = { runs: drag.map((d) => ({ ...frameStats(d.raw, interval), moves: d.extra.moves })) };
  must(drag.every((d) => d.raw.paints.length > Math.min(d.extra.moves, d.raw.deltas.length) * 0.8), `drag: paints ${drag.map((d) => d.raw.paints.length)} vs moves ${drag.map((d) => d.extra.moves)}`);
  await counted("drag", () => dragOnce(false)); await sleep(600);
  await profiled("drag", () => dragOnce(false)); await sleep(600);
  await page.keyboard.press("Escape"); // clear the selection (canvas has focus)
  if (await until("selection cleared", async () => !/selected/.test((await label()) ?? ""), 2000, 50).then(() => false, () => true)) {
    const g = toScreen(-20, -20); await page.mouse.click(g.x, g.y); // a click on empty canvas clears it too
    await until("selection cleared by a click", async () => !/selected/.test((await label()) ?? ""), 3000, 50);
  }

  // (b) pan the whole document diagonally at 100 %, alternating direction (an even number of passes ends where it began)
  const panX = Math.max(0, DOC.w + 80 - env.stage.w), panY = Math.max(0, DOC.h + 80 - env.stage.h);
  const panPass = (ms, sign) => f.evaluate(([t, x, y]) => window.__perf.wheel(t, x, y, 0), [ms, sign * panX, sign * panY]);
  const pan = [];
  for (let i = 0; i < REPEATS; i++) {
    const { raw } = await run(() => panPass(PAN_MS, i % 2 ? -1 : 1));
    pan.push(raw);
    if (i === 0) await page.screenshot({ path: join(out, `n${N}-pan-end.png`) });
  }
  metrics.scenarios.pan = { panPx: { x: panX, y: panY }, runs: pan.map((r) => frameStats(r, interval)) };
  must(pan.every((r) => r.paints.length > r.deltas.length * 0.8), `pan: paints ${pan.map((r) => r.paints.length)} vs frames ${pan.map((r) => r.deltas.length)}`);
  const back = REPEATS % 2 ? -1 : 1;
  await counted("pan", () => panPass(PAN_MS, back));
  await profiled("pan", () => panPass(PAN_MS, -back));

  // (c) zoom to fit, then a 2 px jiggle each frame: every frame redraws everything
  await zoomRow(f, "Zoom to fit");
  await sleep(500);
  metrics.meta.fitZoom = /now (\d+)%/.exec(await zoomText())?.[1];
  await page.screenshot({ path: join(out, `n${N}-fit.png`) });
  const jiggle = (ms) => f.evaluate(([t]) => window.__perf.wheel(t, 0, 0, 2), [ms]);
  const fit = [];
  for (let i = 0; i < REPEATS; i++) { const { raw } = await run(() => jiggle(FIT_MS)); fit.push(raw); }
  metrics.scenarios.fit = { runs: fit.map((r) => frameStats(r, interval)) };
  must(fit.every((r) => r.paints.length > r.deltas.length * 0.8), "fit: not every frame painted");
  await counted("fit", () => jiggle(2000));
  // A pan is drawn from the kept picture of the board (viewportCache.ts): either no shape is drawn again, or all of them are.
  must([0, N].includes(metrics.counts.fit.shapesDrawnMedian), `fit is not the nothing-culled case: ${metrics.counts.fit.shapesDrawnMedian} of ${N} shapes drawn per paint`, metrics.counts.fit);
  await profiled("fit", () => jiggle(FIT_MS));
  metrics.meta.notes.push("call counts and CPU profiles come from separate passes; their timings are not in the tables (instrumented)");
  const fatal = metrics.errors.filter((e) => !/favicon|404/.test(e));
  must(fatal.length === 0, `page errors: ${fatal.slice(0, 3).join(" | ")}`);
} catch (e) {
  exitCode = 1;
  metrics.failure = { message: e.message, detail: e.detail ?? null, stack: e.stack?.split("\n").slice(0, 5).join(" | ") };
  say(`FAIL ${e.message}`);
  try { for (const [i, p] of (browser?.contexts() ?? []).flatMap((c) => c.pages()).entries()) await p.screenshot({ path: join(out, `fail-${i}.png`) }); } catch { /* none */ }
} finally {
  await browser?.close().catch(() => {});
  await stopHost();
  if (host) writeFileSync(join(out, "host.log"), host.p.log.replace(/\x1b\[[0-9;]*m/g, "").split("\n").slice(-300).join("\n"));
  rmSync(tmpRoot, { recursive: true, force: true });
}

// ---- artifacts
metrics.meta.uptimeAfter = uptime();
metrics.meta.finishedAt = new Date().toISOString();
for (const s of Object.values(metrics.scenarios)) s.summary = agg(s.runs);
writeFileSync(join(out, "metrics.json"), JSON.stringify(metrics, null, 2));
const M = metrics.meta, b = M.browser ?? {};
const fmt = (a, k) => (a?.[k] ? `${a[k].median}` + (a[k].min !== a[k].max ? ` [${a[k].min}-${a[k].max}]` : "") : "-");
const lines = [
  `canvas-perf N=${N} (${JSON.stringify(M.kinds)}, ${M.rotated} rotated)  doc ${DOC.w}x${DOC.h} world px  ${exitCode ? "FAILED: " + metrics.failure?.message : "ok"}`,
  `machine ${M.cpu} ${M.cores} cores ${M.memGB} GB, ${M.os}; load before: ${M.uptimeBefore}`,
  `browser ${b.executable?.split("/").pop()} ${b.version} ${b.headless ? "headless" : "headed"}, DPR ${b.dpr}, gpu ${b.gpu}; stage ${b.stage?.w}x${b.stage?.h} css px (backing ${b.backing?.w}x${b.backing?.h}); refresh ${M.refreshMs} ms (${M.refreshHz} Hz); fit zoom ${M.fitZoom}%`,
  `package sha256 ${M.packageSha256} (mtime ${M.packageMtime}), binary mtime ${M.binaryMtime}, git ${M.gitHead}`,
  `seed ${metrics.seed.wrote} written, ${metrics.seed.loaded} loaded by a fresh room, ${metrics.seed.ms} ms`,
  `median over ${REPEATS} runs [min-max]. frame = rAF-to-rAF delta; paint = the app's paint() rAF callback (main thread JS incl. canvas command recording)`,
  "",
  "scenario | frames | frame p50 | frame p95 | frame p99 | % >16.7ms (strict) | % >17.7ms (1 ms vsync jitter) | % dropped (>1.5x refresh) | paint p50 | paint p95 | paint p99 | long tasks | LoAF",
];
for (const [name, s] of Object.entries(metrics.scenarios)) {
  const a = s.summary;
  lines.push(`${name} | ${fmt(a, "frames")} | ${fmt(a, "p50")} | ${fmt(a, "p95")} | ${fmt(a, "p99")} | ${fmt(a, "pctOver16_7")} | ${fmt(a, "pctOver16_7j")} | ${fmt(a, "pctDropped")} | ${fmt(a, "paintP50")} | ${fmt(a, "paintP95")} | ${fmt(a, "paintP99")} | ${fmt(a, "longTasks")} | ${fmt(a, "loaf")}`);
}
lines.push("", "canvas calls per paint (median, separate instrumented pass):");
for (const [name, c] of Object.entries(metrics.counts)) lines.push(`  ${name}: ~${c.shapesDrawnMedian} shapes drawn; ${JSON.stringify(c.perPaintMedian)} over ${c.paints} paints`);
if (metrics.drag) lines.push(`drag: shape x ${metrics.drag.startX} -> ${metrics.drag.midDragKvX} in kv mid-drag -> ${metrics.drag.endKvX} after; ${metrics.drag.movesPerRun} mouse moves per run`);
lines.push("", "CPU profile, top self time (separate pass):");
for (const [name, p] of Object.entries(metrics.profiles)) {
  lines.push(`  ${name}: main thread busy ${p.busyMs} of ${p.wallMs} ms (${p.busyPct}%)`);
  for (const t of p.top.slice(0, 12)) lines.push(`    ${String(t.pctOfBusy).padStart(6)}%  ${t.ms} ms  ${t.fn}  ${t.at}  ${t.code ? "`" + t.code.replace(/\s+/g, " ") + "`" : ""}`);
}
for (const n of M.notes) lines.push(`note: ${n}`);
lines.push(`load after: ${M.uptimeAfter}`);
writeFileSync(join(out, "summary.txt"), lines.join("\n") + "\n");
say(`wrote ${join(out, "summary.txt")}`);
process.exit(exitCode);
