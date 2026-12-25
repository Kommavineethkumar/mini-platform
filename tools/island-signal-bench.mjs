// Measures the Voice -> shell -> Island level-signal channel on the real shell (docs/INTEGRATION.md, "Level signal").
//
//   node tools/island-signal-bench.mjs [path/to/mini]      (default target/debug/mini)
//   env: CHROME=/usr/bin/google-chrome  UI=ui/shell/dist  SECONDS=8  OUT=/tmp/island-signal-bench.json  FRAMES=60  PACKAGES=packages/.local  MIC=device|synthetic
//
// Installs Voice and Island from PACKAGES/*.minipkg (needs `node tools/pack-apps.mjs` first), serves the shell from UI
// (MINI_DEV_UI) so a binary built before the latest shell still runs the latest shell, and drives headless Chrome with a fake
// microphone. The shell mounts the Island and Voice session frames only for first-party apps, and the host counts a package as
// first party only when it is byte-identical to one in the catalogue embedded in the binary (MINI_LOCAL_PACKAGES at build time):
// so PACKAGES must be that catalogue, and the bench says so when it is not. MIC=device (the default; Chrome's fake microphone) or
// MIC=synthetic: headless Chrome on macOS never answers `getUserMedia` for the fake microphone (and a request left pending poisons
// WebAudio for the page), so the shell page gets a WebAudio tone at `getUserMedia` instead, and nothing after the capture changes.
// Two runs, each counted in the Island frame (what the person's eyes get) and in the Voice frame (the source):
//   mic       the real path: the shell records the fake microphone, `mic.level` at the rate Voice asks for (levelHz 60), Voice publishes
//             each value, the broker merges to one message per animation frame, the Island receives `link.data`.
//   synthetic Voice publishes as fast as setInterval(4 ms) allows (about 200 a second): shows that the relay is bounded by the display,
//             not by the source, and that nothing queues up.
// Prints Hz, interval percentiles, the latency from a source message to the relayed one, and long tasks in the shell and the Island.
// Exits 0 when the Island got a steady stream (it reports numbers; the floor below only guards against "nothing arrives").
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const BIN = resolve(process.argv[2] ?? join(root, "target/debug/mini"));
const CHROME = process.env.CHROME ?? "/usr/bin/google-chrome";
const UI = resolve(process.env.UI ?? join(root, "ui/shell/dist"));
const SECONDS = Number(process.env.SECONDS ?? "8");
const PACKAGES = resolve(process.env.PACKAGES ?? join(root, "packages/.local"));
const MIC = process.env.MIC ?? "device";
const OUT = process.env.OUT ?? "/tmp/island-signal-bench.json";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const freePort = () => new Promise((ok) => { const s = createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => ok(p)); }); });
let failures = 0;
const check = (cond, what, detail) => { console.log(`${cond ? "ok  " : "FAIL"}  ${what}`); if (!cond) { failures++; if (detail) console.log("      " + JSON.stringify(detail).slice(0, 600)); } };

const tmp = mkdtempSync(join(tmpdir(), "mini-island-bench-"));
const hport = await freePort();
const H = `http://127.0.0.1:${hport}`;
const host = spawn(BIN, ["serve", "--port", String(hport), "--profile", join(tmp, "home"), "--dev"], {
  env: { ...process.env, MINI_HOME: join(tmp, "home"), RUST_LOG: "warn", MINI_DEV_UI: UI },
  stdio: "ignore",
});
let browser;
const result = { ui: UI, seconds: SECONDS };
try {
  for (let i = 0; i < 150; i++) { try { await fetch(H + "/api/v1/status"); break; } catch { await sleep(100); } }
  const { token: T } = await (await fetch(H + "/api/v1/dev/shell-token")).json();
  const api = async (method, path, body) => {
    const r = await fetch(H + path, { method, headers: { "content-type": "application/json", authorization: "Bearer " + T }, body: body ? JSON.stringify(body) : undefined });
    const text = await r.text();
    return { status: r.status, body: text ? JSON.parse(text) : null };
  };
  for (const id of ["dev.mini.island", "dev.mini.voice"]) {
    let r = await api("POST", "/api/v1/apps/install", { source: { kind: "file", path: join(PACKAGES, `${id}.minipkg`) }, scope: { kind: "user" } });
    if (r.body?.status === "review") {
      const rev = r.body.review;
      const caps = (rev.capabilities ?? rev.requested ?? []).map((c) => c.id ?? c.capability).filter(Boolean);
      r = await api("POST", "/api/v1/apps/install/confirm", { reviewId: rev.id ?? rev.reviewId, grants: caps });
    }
    check(r.body?.status === "installed", `install ${id}`, r.body);
    const got = await api("GET", `/api/v1/apps/${id}`);
    check(got.body?.firstParty === true, `${id} is first party (PACKAGES is byte-identical to the binary's bundled catalogue)`, { firstParty: got.body?.firstParty, source: got.body?.source });
  }

  browser = await chromium.launch({
    executablePath: CHROME,
    args: ["--no-sandbox", "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", "--autoplay-policy=no-user-gesture-required"],
  });
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, permissions: ["microphone"], reducedMotion: process.env.REDUCED ? "reduce" : "no-preference" });
  const page = await ctx.newPage();
  if (MIC === "synthetic") await page.addInitScript(() => {
    if (window !== window.top || !navigator.mediaDevices) return;
    navigator.mediaDevices.getUserMedia = async () => {
      const a = new AudioContext(), o = a.createOscillator(), g = a.createGain(), d = a.createMediaStreamDestination();
      o.frequency.value = 220; g.gain.value = 0.5; o.connect(g).connect(d); o.start();
      return d.stream;
    };
  });
  const errors = [];
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  page.on("pageerror", (e) => errors.push("pageerror: " + e.message));
  await page.goto(H + "/");
  await page.waitForSelector("aside.sidebar", { timeout: 15000 });

  const frameOf = async (sel) => {
    for (let i = 0; i < 100; i++) {
      const el = await page.$(sel);
      const fr = el && (await el.contentFrame());
      if (fr) return fr;
      await sleep(100);
    }
    return null;
  };
  const island = await frameOf('iframe[src*="/apps/dev.mini.island/"]');
  const voice = await frameOf('iframe[src*="/apps/dev.mini.voice/"][src*="view=session"]');
  check(!!island, "the Island app is mounted by the shell");
  check(!!voice, "the Voice session frame is mounted by the shell");
  if (!island || !voice) throw new Error("frames missing");
  await sleep(1500); // hello, link.open, first state

  // Counting is injected into each frame: a message listener with timestamps, plus long-task observation.
  const probe = (kind) => `(() => {
    const w = window; w.__bench = { t: [], link: [], long: 0, longMs: 0 };
    if (w.__benchInstalled) return;
    w.__benchInstalled = true;
    w.addEventListener("message", (e) => {
      const d = e.data;
      if (!d || d.mini !== 1) return;
      (w.__seen ??= {})[d.type] = ((w.__seen ??= {})[d.type] ?? 0) + 1;
      if (${JSON.stringify(kind)} === "island" && d.type === "link.data" && d.kind === "signal") w.__bench.t.push(performance.timeOrigin + performance.now());
      if (${JSON.stringify(kind)} === "island" && d.type === "island.mode" && d.phase) (w.__modes ??= []).push({ mode: d.mode, phase: d.phase, ms: d.durationMs, reduce: d.reduceMotion });
      if (${JSON.stringify(kind)} === "island" && d.type === "link.status") w.__bench.link.push(d.state + ":" + (d.reason ?? ""));
      if (${JSON.stringify(kind)} === "voice" && d.type === "mic.level") w.__bench.t.push(performance.timeOrigin + performance.now());
    });
    try { new PerformanceObserver((l) => { for (const x of l.getEntries()) { w.__bench.long++; w.__bench.longMs += x.duration; } }).observe({ entryTypes: ["longtask"] }); } catch {}
  })()`;
  const read = (fr) => fr.evaluate(() => ({ ...window.__bench }));
  const stats = (t) => {
    const iv = t.slice(1).map((x, i) => x - t[i]).sort((a, b) => a - b);
    const q = (p) => (iv.length ? +iv[Math.min(iv.length - 1, Math.floor(p * iv.length))].toFixed(1) : null);
    const span = t.length > 1 ? (t[t.length - 1] - t[0]) / 1000 : 0;
    return { n: t.length, hz: span ? +((t.length - 1) / span).toFixed(1) : 0, p50ms: q(0.5), p95ms: q(0.95), p99ms: q(0.99), maxMs: iv.length ? +iv[iv.length - 1].toFixed(1) : null };
  };
  /** For each relayed message, the time since the most recent source message (an upper bound on the relay latency). */
  const latency = (src, out) => {
    const d = []; let j = 0;
    for (const t of out) { while (j + 1 < src.length && src[j + 1] <= t) j++; if (src[j] !== undefined && src[j] <= t) d.push(t - src[j]); }
    d.sort((a, b) => a - b);
    const q = (p) => (d.length ? +d[Math.min(d.length - 1, Math.floor(p * d.length))].toFixed(1) : null);
    return { p50ms: q(0.5), p95ms: q(0.95), maxMs: d.length ? +d[d.length - 1].toFixed(1) : null };
  };
  const run = async (name, drive) => {
    await island.evaluate(probe("island"));
    await voice.evaluate(probe("voice"));
    await page.evaluate(() => {
      const b = { raf: 0, t0: performance.now(), long: 0, longMs: 0 };
      window.__shell = b;
      const tick = () => { b.raf++; if (!b.stop) requestAnimationFrame(tick); };
      requestAnimationFrame(tick);
      try { new PerformanceObserver((l) => { for (const x of l.getEntries()) { b.long++; b.longMs += x.duration; } }).observe({ entryTypes: ["longtask"] }); } catch {}
    });
    await drive.start();
    await sleep(SECONDS * 1000);
    const i = await read(island), v = await read(voice);
    const sh = await page.evaluate(() => { const b = window.__shell; b.stop = true; return { rafHz: +(b.raf / ((performance.now() - b.t0) / 1000)).toFixed(1), longTasks: b.long, longMs: Math.round(b.longMs) }; });
    await drive.stop();
    const out = { shell: sh, source: stats(v.t), island: stats(i.t), latencyFromSource: latency(v.t, i.t), islandLongTasks: i.long, islandLongMs: Math.round(i.longMs), link: i.link.slice(-3) };
    result[name] = out;
    console.log(`\n${name}: ${JSON.stringify(out)}`);
    return { i, v };
  };

  // The test Voice has no speech engine in a bare profile, so the bench stands in for Voice's session: the Voice frame (the registered
  // provider) publishes the same `voice.session` state and signal that the real provider publishes while it listens. That puts the Island
  // in its voice takeover (visible, drawing the orb), which is the load that matters. Everything after the frame's postMessage is the
  // real code: the shell's validation, the broker, the rAF merge, the Island's receive and draw.
  const listening = () => voice.evaluate(() => window.parent.postMessage({ mini: 1, type: "link.publish", link: "voice.session", kind: "state",
    data: { v: 1, n: 1, phase: "listening", face: "listening", mode: "toggle", engine: "server", status: "Listening", text: "Say something", interim: "", muted: false, shortcut: { accelerator: "Mod+Shift+Space", supported: true, registered: false } } }, "*"));
  const off = () => voice.evaluate(() => window.parent.postMessage({ mini: 1, type: "link.publish", link: "voice.session", kind: "state", data: { v: 1, n: 1, phase: "off", face: "off" } }, "*"));
  await page.bringToFront();

  // 1. the real microphone path: the shell records the fake microphone and sends `mic.level` at the rate asked for (levelHz 60); the
  //    Voice frame republishes each value as a signal, as Voice's provider does.
  const mic = await run("mic", {
    start: async () => {
      await listening();
      await voice.evaluate(() => {
        window.addEventListener("message", (e) => {
          const d = e.data;
          if (d?.mini === 1 && d.type === "mic.level" && typeof d.value === "number") window.parent.postMessage({ mini: 1, type: "link.publish", link: "voice.session", kind: "signal", data: [d.value] }, "*");
          if (d?.mini === 1 && d.type === "mic.started") window.__micStarted = true;
          if (d?.mini === 1 && d.type === "mic.error") window.__micError = d.name + ": " + d.message;
        });
        window.parent.postMessage({ mini: 1, type: "mic.start", id: "bench", maxMs: 120000, levelHz: 60 }, "*");
      });
      await sleep(1500);
    },
    stop: async () => { await voice.evaluate(() => window.parent.postMessage({ mini: 1, type: "mic.cancel", id: "bench" }, "*")); await sleep(300); },
  });
  result.islandModes = await island.evaluate(() => window.__modes ?? []);
  console.log("island.mode messages:", JSON.stringify(result.islandModes), process.env.REDUCED ? "(reduced motion)" : "");
  const micError = await voice.evaluate(() => window.__micError ?? null);
  result.mic = MIC;
  if (micError) console.log("mic error:", micError);
  const micStarted = await voice.evaluate(() => window.__micStarted ?? false);
  check(mic.v.t.length > 10 && mic.i.t.length > 10, "mic path: the Island received a steady signal", { received: mic.i.t.length, source: mic.v.t.length, micStarted, micError, hint: micStarted || micError ? undefined : "mic.pending but never mic.started: the browser's getUserMedia did not answer; try MIC=synthetic" });
  result.sourceHz = mic.v.t.length ? stats(mic.v.t).hz : 0;

  // 2. a source faster than the display: Voice publishes about 250 a second.
  const syn = await run("synthetic", {
    start: async () => {
      await voice.evaluate(() => {
        window.__benchSent = 0;
        window.__benchTimer = setInterval(() => {
          window.__benchSent++;
          window.__bench.t.push(performance.timeOrigin + performance.now());
          window.parent.postMessage({ mini: 1, type: "link.publish", link: "voice.session", kind: "signal", data: [Math.random()] }, "*");
        }, 4);
      });
    },
    stop: async () => { await voice.evaluate(() => clearInterval(window.__benchTimer)); await off(); },
  });
  const sent = await voice.evaluate(() => window.__benchSent ?? 0);
  result.syntheticSent = sent;
  console.log(`synthetic: Voice sent ${sent} publishes in ${SECONDS} s (${(sent / SECONDS).toFixed(0)} a second)`);
  check(syn.i.t.length > 10, "synthetic: the Island received a steady signal", { received: syn.i.t.length });
  check(syn.i.t.length < sent, "synthetic: the relay merged a faster source to the display rate", { received: syn.i.t.length, sent });

  check(errors.length === 0, "no console errors in the shell", errors.slice(0, 3));
} catch (e) {
  failures++;
  console.log("FAIL  " + (e?.stack ?? e));
} finally {
  writeFileSync(OUT, JSON.stringify(result, null, 2));
  console.log(`\nwrote ${OUT}`);
  await browser?.close().catch(() => {});
  host.kill();
  await sleep(300);
  rmSync(tmp, { recursive: true, force: true });
  process.exit(failures ? 1 : 0);
}
