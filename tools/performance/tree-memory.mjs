// Sustained memory of the real Mini host + shell across the full descendant process tree.
//
//   CHROME=<chrome-headless-shell> PACKAGES=<matching catalogue> MINI_E2E_BINARY=<abs target/release/mini> MINI_KEYSTORE=keyfile \
//   ROUNDS=12 DWELL_MS=3000 OUT=<file.json> pnpm --filter @mini/sdk exec node <this file>
//
// Fresh disposable profile; installs every package of PACKAGES/catalog.json through the host API, switches the
// Browser to the Chromium engine pack (MINI_ENGINE_LOCAL_… = CHROME, no download), drives the real built shell
// in headless Chrome through the shell owner API (POST /api/v1/views/open) and app actions. Each round visits
// Sysmon, Dashboard, Teamboard, Browser (a local live page that animates and polls), Agent, Notes, Terminal and
// Editor, then samples RSS of: host, engine Chromium (host descendants), PTY children (host descendants that are
// not Chromium) and the shell's Chrome (harness descendants outside the host). `ps -axo pid=,ppid=,rss=,comm=` only:
// no arguments, so no secrets. RSS double-counts shared pages; it is a trend signal, not an exact footprint.
import { spawn, execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer as httpServer } from "node:http";
import { chromium } from "playwright-core";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const BIN = process.env.MINI_E2E_BINARY;
const CHROME = process.env.CHROME;
const PACKAGES = process.env.PACKAGES;
const ROUNDS = Number(process.env.ROUNDS ?? 12);
const DWELL = Number(process.env.DWELL_MS ?? 3000);
const SETTLE = Number(process.env.SETTLE_MS ?? 30000);
const OUT = process.env.OUT ?? join(tmpdir(), "mini-sustained-tree-memory.json");
if (!BIN || !CHROME || !PACKAGES) throw new Error("MINI_E2E_BINARY, CHROME and PACKAGES are required");
if (!["darwin", "linux"].includes(process.platform)) throw new Error("This RSS harness requires macOS or Linux ps");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const freePort = () => new Promise((ok) => { const s = createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => ok(p)); }); });
const checks = [];
const check = (ok, what, detail) => { checks.push({ ok: !!ok, what, ...(ok ? {} : { detail }) }); console.log(`${ok ? "ok  " : "FAIL"}  ${what}${ok ? "" : "  " + JSON.stringify(detail ?? null).slice(0, 400)}`); };

// ---- a live page: DOM ticks every 100 ms, a canvas animates every frame, it polls the server every second
let ticks = 0;
const LIVE_HTML = `<!doctype html><meta charset=utf-8><title>Live memory page</title>
<h1 id=h>live</h1><canvas id=c width=480 height=160></canvas><ul id=l></ul><script>
let n=0;const h=document.getElementById('h'),l=document.getElementById('l'),c=document.getElementById('c').getContext('2d');
setInterval(()=>{n++;h.textContent='live '+n;const li=document.createElement('li');li.textContent='row '+n+' '+Math.random().toString(36);l.prepend(li);while(l.children.length>50)l.lastChild.remove();},100);
(function f(t){c.fillStyle='hsl('+(t/10%360)+',70%,50%)';c.fillRect(0,0,480,160);c.fillStyle='#fff';c.fillRect((t/4)%480,60,40,40);requestAnimationFrame(f);})(0);
setInterval(()=>fetch('/tick').then(r=>r.text()).then(t=>document.title='Live memory page '+t).catch(()=>{}),1000);
</script>`;
const live = httpServer((req, res) => {
  if (req.url === "/tick") { ticks++; res.writeHead(200, { "content-type": "text/plain", "cache-control": "no-store" }); res.end(String(ticks)); return; }
  res.writeHead(200, { "content-type": "text/html" }); res.end(LIVE_HTML);
});
const livePort = await freePort();
await new Promise((ok) => live.listen(livePort, "127.0.0.1", ok));
const LIVE_URL = `http://127.0.0.1:${livePort}/`;

// ---- process tree sampling
const isChrome = (comm) => /chrom|Google Chrome/i.test(basename(comm)) || comm === CHROME;
function sample(hostPid) {
  const rows = execFileSync("ps", ["-axo", "pid=,ppid=,rss=,comm="], { encoding: "utf8" }).split("\n").map((l) => l.match(/^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.+?)\s*$/)).filter(Boolean)
    .map(([, pid, ppid, rss, comm]) => ({ pid: +pid, ppid: +ppid, rss: +rss, comm }));
  const kids = new Map();
  for (const r of rows) { if (!kids.has(r.ppid)) kids.set(r.ppid, []); kids.get(r.ppid).push(r); }
  const desc = (pid) => { const out = []; const walk = (p) => { for (const k of kids.get(p) ?? []) { out.push(k); walk(k.pid); } }; walk(pid); return out; };
  const hostRow = rows.find((r) => r.pid === hostPid);
  const hostDesc = desc(hostPid);
  const hostSet = new Set([hostPid, ...hostDesc.map((r) => r.pid)]);
  const engine = hostDesc.filter((r) => isChrome(r.comm));
  const pty = hostDesc.filter((r) => !isChrome(r.comm));
  const shellBrowser = desc(process.pid).filter((r) => !hostSet.has(r.pid) && isChrome(r.comm));
  const mb = (xs) => Math.round(xs.reduce((a, r) => a + r.rss, 0) / 102.4) / 10;
  const engineRoots = engine.filter((r) => r.ppid === hostPid).map((r) => r.pid);
  const byComm = {};
  for (const r of pty) byComm[basename(r.comm)] = (byComm[basename(r.comm)] ?? 0) + 1;
  const g = { hostMB: hostRow ? Math.round(hostRow.rss / 102.4) / 10 : null, engineMB: mb(engine), engineProcs: engine.length, engineRoots,
    ptyMB: mb(pty), ptyProcs: pty.length, ptyComms: byComm, shellBrowserMB: mb(shellBrowser), shellBrowserProcs: shellBrowser.length,
    harnessNodeMB: Math.round((rows.find((r) => r.pid === process.pid)?.rss ?? 0) / 102.4) / 10 };
  g.totalMB = Math.round((g.hostMB + g.engineMB + g.ptyMB + g.shellBrowserMB) * 10) / 10;
  return g;
}

// ---- host
const tmp = mkdtempSync(join(tmpdir(), "mini-sustain-"));
const profile = join(tmp, "profile"), workspace = join(tmp, "workspace");
mkdirSync(profile, { recursive: true }); mkdirSync(workspace, { recursive: true });
const hport = await freePort();
const H = `http://127.0.0.1:${hport}`;
const host = spawn(BIN, ["serve", "--dev", "--port", String(hport), "--profile", profile], {
  env: { ...process.env, MINI_KEYSTORE: process.env.MINI_KEYSTORE ?? "keyfile", RUST_LOG: "warn", MINI_DEV_UI: process.env.MINI_DEV_UI ?? join(REPO, "ui/shell/dist"), MINI_ENGINE_LOCAL_DEV_MINI_ENGINE_CHROMIUM: CHROME },
  stdio: ["ignore", "pipe", "pipe"],
});
let hostLog = ""; host.stdout.on("data", (d) => { hostLog += d; }); host.stderr.on("data", (d) => { hostLog = (hostLog + d).slice(-20000); });
const hash = (path) => createHash("sha256").update(readFileSync(path)).digest("hex");
const result = { build: { binarySha256: hash(BIN), catalogSha256: hash(join(PACKAGES, "catalog.json")), shellIndexSha256: hash(join(process.env.MINI_DEV_UI ?? join(REPO, "ui/shell/dist"), "index.html")) }, scope: "", binary: BIN, chrome: CHROME, packages: PACKAGES, rounds: ROUNDS, dwellMs: DWELL, settleMs: SETTLE, liveUrl: LIVE_URL, platform: process.platform };
let browser;
try {
  for (let i = 0; i < 200 && !/Mini host running/.test(hostLog); i++) { if (host.exitCode !== null) throw new Error("host exited:\n" + hostLog); await sleep(100); }
  const T = (await (await fetch(H + "/api/v1/dev/shell-token")).json()).token;
  const api = async (method, path, body) => {
    const r = await fetch(H + path, { method, headers: { authorization: "Bearer " + T, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await r.text(); let json; try { json = text ? JSON.parse(text) : null; } catch { json = text; }
    if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${String(text).slice(0, 300)}`);
    return json;
  };
  const act = async (action, input = {}) => {
    const r = await api("POST", "/api/v1/actions/invoke", { action, input, waitMs: 10000, mode: "ask" });
    if (r.status !== "ok") throw new Error(`${action}: ${r.status}`);
    return r.output;
  };
  const ws = await api("POST", "/api/v1/local/workspaces", { name: "sustain", folder: workspace });
  await api("PUT", "/api/v1/contexts/active", { workspace: ws.id });
  result.hostIdle = sample(host.pid);
  console.log("host idle", JSON.stringify(result.hostIdle));

  const catalog = JSON.parse(readFileSync(join(PACKAGES, "catalog.json"), "utf8"));
  for (const app of catalog) {
    const r = await api("POST", "/api/v1/apps/install", { source: { kind: "file", path: join(PACKAGES, `${app.packageId}.minipkg`) } });
    if (r.status === "review") await api("POST", "/api/v1/apps/install/confirm", { reviewId: r.review.id, grants: r.review.capabilities.filter((c) => !c.autoGranted).map((c) => c.id) });
  }
  result.installed = catalog.length;
  const sw = await api("POST", "/api/v1/engines/switch", { to: "dev.mini.engine.chromium", migrate: false }).catch((e) => ({ error: e.message }));
  const engines = await api("GET", "/api/v1/engines");
  result.engineSwitch = { switch: sw, current: engines?.current };
  check(engines?.current === "dev.mini.engine.chromium", "Browser engine is the Chromium pack", engines);
  result.afterInstall = sample(host.pid);

  browser = await chromium.launch({ executablePath: CHROME, args: ["--no-sandbox"] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Performance.enable");
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const navs = {}; let counting = false;
  page.on("framenavigated", (f) => { if (!counting || f === page.mainFrame()) return; const m = f.url().match(/\/apps\/([^/]+)\//); if (m) navs[m[1]] = (navs[m[1]] ?? 0) + 1; });
  await page.goto(H + "/");
  await page.locator("aside.sidebar").waitFor({ timeout: 20000 });

  const APPS = [
    ["dev.mini.sysmon", "diagnostics"], ["dev.mini.dashboard", "main"], ["dev.mini.teamboard", "main"], ["dev.mini.browser", "main"],
    ["dev.mini.agent", "main"], ["dev.mini.notes", "main"], ["dev.mini.terminal", "main"], ["dev.mini.editor", "main"],
  ];
  const frameOf = async (appId, ms = 20000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      for (const el of await page.$$(`iframe[src*="/apps/${appId}/"]`)) {
        if (!(await el.isVisible().catch(() => false))) continue;
        const fr = await el.contentFrame();
        if (fr && (await fr.evaluate(() => document.readyState === "complete" && !!document.body && (document.body.innerText.trim().length > 0 || !!document.querySelector("canvas,.xterm"))).catch(() => false))) return fr;
      }
      await sleep(50);
    }
    return null;
  };
  const show = async (appId, viewId) => { const t0 = Date.now(); await api("POST", "/api/v1/views/open", { appId, viewId, slot: "pane" }); const fr = await frameOf(appId); return { fr, ms: Date.now() - t0 }; };

  // ---- warm-up (round 0): every app once, the live page opened, a Terminal session marked
  await act("notes.create.v1", { text: "Sustained memory\nround 0" });
  await act("editor.write.v1", { path: "sustain.md", content: "# round 0\n" });
  const cold = {}; const realms = {};
  for (const [id, view] of APPS) {
    const { fr, ms } = await show(id, view);
    cold[id] = fr ? ms : null;
    check(!!fr, `warm up ${id}`);
    if (fr) { realms[id] = fr; await fr.evaluate(() => { window.__sustainRealm = 7; }).catch(() => {}); }
    if (id === "dev.mini.browser") {
      // The view registers its UI action handlers after its document loads: retry until it answers.
      let o, tries = 0;
      for (; tries < 60; tries++) { o = await act("browser.open.v1", { url: LIVE_URL }).catch((e) => ({ error: e.message })); if (!o?.error) break; await sleep(500); }
      result.liveOpen = { ...o, tries: tries + 1 };
      if (o?.error) throw new Error("browser.open.v1 never answered: " + o.error);
      await sleep(4000);
    }
    await sleep(DWELL);
  }
  result.coldShowMs = cold;
  const tabs0 = await act("browser.tabs.list.v1").catch((e) => ({ error: e.message }));
  const liveTab = (tabs0?.tabs ?? []).find((t) => String(t.url ?? "").startsWith(LIVE_URL));
  check(!!liveTab, "the live page is a Browser tab", tabs0);
  const sessions0 = (await act("terminal.sessions.v1"))?.sessions ?? [];
  const term0 = sessions0.find((s) => s.status === "running");
  check(!!term0, "a running Terminal session after warm-up", sessions0);
  const ticksAtWarm = ticks;
  check(ticksAtWarm > 0, "the live page polls its server from the engine", { ticks });
  if (!liveTab || ticksAtWarm === 0) throw new Error("live page not running in the engine; a run without it is not the workload asked for");
  const enginePagesWarm = (await api("GET", "/api/v1/engines"))?.pages ?? null;
  await sleep(1500);
  const warm = sample(host.pid);
  const heap = async () => Math.round(((await cdp.send("Performance.getMetrics")).metrics.find((m) => m.name === "JSHeapUsedSize")?.value ?? 0) / 1048576);
  result.memoryByRound = [{ round: 0, phase: "warmup", ...warm, shellMainHeapMB: await heap(), liveTicks: ticks }];
  console.log("round 0", JSON.stringify(result.memoryByRound[0]));
  result.enginePagesAtWarmup = enginePagesWarm;

  // ---- sustained rounds
  counting = true;
  const showMs = [];
  const roundChecks = [];
  for (let r = 1; r <= ROUNDS; r++) {
    const t0Ticks = ticks; const rc = { round: r };
    for (const [id, view] of APPS) {
      const { fr, ms } = await show(id, view);
      if (fr) showMs.push(ms); else check(false, `round ${r}: show ${id}`);
      switch (id) {
        case "dev.mini.sysmon": await act("sysmon.snapshot.v1"); break;
        case "dev.mini.dashboard": await act("dashboard.widgets.list.v1"); break;
        case "dev.mini.teamboard": await act("teamboard.task.create.v1", { title: `Sustain round ${r}` }); break;
        case "dev.mini.browser": rc.liveTabs = ((await act("browser.tabs.list.v1").catch(() => null))?.tabs ?? []).filter((t) => String(t.url ?? "").startsWith(LIVE_URL)).map((t) => t.id ?? t.tabId); break;
        case "dev.mini.agent": await act("agent.conversations.list.v1", { limit: 20 }); break;
        case "dev.mini.notes": await act("notes.create.v1", { text: `Sustain round ${r}\n` + "x".repeat(400) }); break;
        case "dev.mini.terminal": {
          await act("terminal.input.v1", { sessionId: term0.id, data: `seq 1 3000; echo sustain-mark-${r}`, appendNewline: true });
          await sleep(1200);
          rc.terminalMark = String((await act("terminal.output.v1", { sessionId: term0.id, lines: 20 }))?.text ?? "").split(/\r?\n/).some((line) => line.trim() === `sustain-mark-${r}`);
          break;
        }
        case "dev.mini.editor": await act("editor.write.v1", { path: "sustain.md", content: `# round ${r}\n` + "line\n".repeat(200) }); await act("editor.open.v1", { path: "sustain.md" }); break;
      }
      await sleep(DWELL);
    }
    const s = (await act("terminal.sessions.v1"))?.sessions ?? [];
    const t = s.find((x) => x.id === term0.id);
    rc.terminalSession = !!t && t.status === "running" && (term0.pid === undefined || t.pid === term0.pid);
    rc.liveTicksThisRound = ticks - t0Ticks;
    roundChecks.push(rc);
    const m = { round: r, phase: "sustained", ...sample(host.pid), shellMainHeapMB: await heap(), liveTicks: ticks };
    result.memoryByRound.push(m);
    console.log(`round ${r}`, JSON.stringify({ hostMB: m.hostMB, engineMB: m.engineMB, ptyMB: m.ptyMB, shellBrowserMB: m.shellBrowserMB, totalMB: m.totalMB, heap: m.shellMainHeapMB, ...rc }));
  }
  counting = false;
  result.roundChecks = roundChecks;
  result.showMs = { n: showMs.length, median: showMs.sort((a, b) => a - b)[Math.floor(showMs.length / 2)], p90: showMs[Math.floor(showMs.length * 0.9)], max: showMs.at(-1) };

  // ---- idle settle, then a final sample
  await sleep(SETTLE);
  result.settled = { ...sample(host.pid), shellMainHeapMB: await heap(), liveTicks: ticks };
  console.log("settled", JSON.stringify(result.settled));

  // ---- preservation
  check(roundChecks.every((c) => c.terminalSession), "the warm-up Terminal session (same id, same shell pid) ran through every round", roundChecks.map((c) => c.terminalSession));
  check(roundChecks.every((c) => c.terminalMark), "every round's Terminal command produced its mark", roundChecks.map((c) => c.terminalMark));
  check(roundChecks.every((c) => c.liveTabs?.includes(liveTab?.id ?? liveTab?.tabId)), "the same live Browser tab stayed open through every round", roundChecks.map((c) => c.liveTabs));
  check(roundChecks.every((c) => c.liveTicksThisRound > 0), "the live page kept polling from the engine every round", roundChecks.map((c) => c.liveTicksThisRound));
  const roots = new Set(result.memoryByRound.slice(1).map((m) => m.engineRoots.join(",")));
  check(roots.size === 1 && result.memoryByRound.slice(1)[0].engineRoots.length > 0, "one engine browser process throughout (no relaunch)", [...roots]);
  const realmAlive = {};
  for (const [id, fr] of Object.entries(realms)) realmAlive[id] = !fr.isDetached() && (await fr.evaluate(() => window.__sustainRealm).catch(() => null)) === 7;
  result.realmAlive = realmAlive; result.frameNavigationsDuringRounds = navs;
  for (const [id] of APPS) check(realmAlive[id] && !navs[id], `${id} kept its document through every round`, { realm: realmAlive[id], navs: navs[id] ?? 0 });
  check(errors.length === 0, "no shell page errors", [...new Set(errors)].slice(0, 5));
  result.pageErrors = [...new Set(errors)].slice(0, 10);

  // ---- trend over the retained (post-warm-up) rounds
  const keys = ["hostMB", "engineMB", "ptyMB", "shellBrowserMB", "totalMB", "shellMainHeapMB"];
  const slope = (ys) => { const n = ys.length, xs = ys.map((_, i) => i), mx = (n - 1) / 2, my = ys.reduce((a, b) => a + b, 0) / n; let num = 0, den = 0; for (let i = 0; i < n; i++) { num += (xs[i] - mx) * (ys[i] - my); den += (xs[i] - mx) ** 2; } return den ? Math.round((num / den) * 100) / 100 : 0; };
  const sus = result.memoryByRound.slice(1);
  const half = sus.slice(Math.floor(sus.length / 2));
  result.trend = Object.fromEntries(keys.map((k) => {
    const ys = sus.map((m) => m[k]);
    return [k, { warmup: warm[k] ?? result.memoryByRound[0][k], first: ys[0], last: ys.at(-1), min: Math.min(...ys), max: Math.max(...ys), settled: result.settled[k],
      slopePerRound: slope(ys), secondHalfSlopePerRound: slope(half.map((m) => m[k])), firstToLast: Math.round((ys.at(-1) - ys[0]) * 10) / 10 }];
  }));
  // Bounded: over the second half of the sustained rounds the whole tree grows less than 1 % of its size per round
  // and the host less than 1 MB per round. A tighter or looser bar can be read off `trend`.
  const tot = result.trend.totalMB, h = result.trend.hostMB;
  result.bounded = { rule: "secondHalfSlope(totalMB) < 1% of last totalMB per round AND secondHalfSlope(hostMB) < 1 MB/round",
    total: tot.secondHalfSlopePerRound < tot.last * 0.01, host: h.secondHalfSlopePerRound < 1 };
  check(result.bounded.total && result.bounded.host, "retained memory growth is bounded over the second half", result.trend);
  result.scope = `Real Rust host (--dev, fresh profile) + built shell in headless Chrome; ${catalog.length} packages installed; ${ROUNDS} sustained rounds after a warm-up, each visiting ${APPS.length} views via POST /api/v1/views/open with app actions and ${DWELL} ms dwell; Browser on the Chromium engine pack showing a local live page (127.0.0.1, animated + 1 s polling), not an internet page; RSS from ps (shared pages double-counted).`;
} catch (e) {
  result.error = String(e.stack ?? e);
  console.error(e);
} finally {
  result.checks = checks;
  result.failures = checks.filter((c) => !c.ok).length + (result.error ? 1 : 0);
  writeFileSync(OUT, JSON.stringify(result, null, 2));
  console.log("wrote", OUT, "failures", result.failures);
  await browser?.close().catch(() => {});
  host.kill("SIGINT");
  await new Promise((r) => { host.once("exit", r); setTimeout(r, 4000); });
  live.close();
  if (process.env.KEEP !== "1") rmSync(tmp, { recursive: true, force: true });
}
process.exit(result.failures ? 1 : 0);
