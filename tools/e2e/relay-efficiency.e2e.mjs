// Relay efficiency E2E: the real `mini` binary behind a real Cloudflare quick tunnel, driven by a real Chrome.
//
//   node tools/e2e/relay-efficiency.e2e.mjs --binary /tmp/mini-relay-efficiency/mini-baseline --out /tmp/mini-relay-efficiency/run-baseline
//   node tools/e2e/relay-efficiency.e2e.mjs --binary <treatment mini> --out <dir> --expect-rpc
//
// Flags: --binary PATH (or MINI_E2E_BINARY) · --out DIR · --expect-rpc (hello and targeted shell calls must succeed over RPC)
//        --workspace-swipes runs the workspace regression instead of the efficiency scenarios.
//        --idle-ms N (each fixed idle window, default 30000) · --packages-dir DIR (default ./packages; use the baseline set with the baseline binary) · CHROME=/path/to/chrome. Needs network, cloudflared (PATH or Homebrew) and Chrome.
// Everything runs on a disposable profile (keyfile keystore, own log dir) and ports; nothing of the real Mini profile is read or written.
// Artifacts in --out: metrics.json (per-phase wire totals), checks.json, requests.jsonl, sockets.json, summary.txt, host.log (scrubbed).
// Credentials (pairing codes, bearer tokens, cookies) are never printed or written; see redact() in relay-meter.mjs.
import { spawn, execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import https from "node:https";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { Meter, redact, rpcTargets } from "./relay-meter.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../..");
const val = (name, fallback) => { const i = process.argv.indexOf(name); return i > 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith("--") ? process.argv[i + 1] : fallback; };
const binary = resolve(val("--binary", process.env.MINI_E2E_BINARY ?? ""));
const expectRpc = process.argv.includes("--expect-rpc");
const idleMs = Number(val("--idle-ms", 30000));
const packagesDir = resolve(val("--packages-dir", resolve(root, "packages/.local")));
const out = resolve(val("--out", `/tmp/mini-relay-efficiency/run-${new Date().toISOString().replace(/[:.]/g, "-")}`));
const CHROME = process.env.CHROME ?? (process.platform === "darwin" ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" : "/usr/bin/google-chrome");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const freePort = () => new Promise((ok, no) => { const s = createServer(); s.once("error", no); s.listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => ok(port)); }); });
const say = (m) => console.log(`[relay-e2e ${new Date().toISOString().slice(11, 19)}] ${m}`);

const checks = [];
async function check(name, fn) {
  const t = Date.now();
  try { const detail = await fn(); checks.push({ name, ok: true, ms: Date.now() - t, detail: detail ?? null }); say(`ok   ${name}`); }
  catch (e) { checks.push({ name, ok: false, ms: Date.now() - t, error: redact(e.stack?.split("\n").slice(0, 4).join(" | ") ?? e) }); say(`FAIL ${name}: ${redact(e.message).slice(0, 300)}`); }
}
const must = (cond, message) => { if (!cond) throw new Error(message); };
const until = async (what, fn, ms = 20000, step = 250) => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error(`timed out waiting for ${what}`); await sleep(step); } };

// ---- host + tunnel ----
let proc = null, hostLog = "", workDir = null, originPort = 0, browser = null;
const meter = new Meter();
const contexts = [];
let local, shellToken;
const owner = async (method, path, body, { allow = [] } = {}) => {
  const r = await fetch(local + path, { method, headers: { Authorization: `Bearer ${shellToken}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text(); let json; try { json = JSON.parse(text); } catch { json = text; }
  if (!r.ok && !allow.includes(r.status)) throw new Error(`${method} ${path}: ${r.status} ${redact(text).slice(0, 200)}`);
  return { status: r.status, json };
};

async function startHost() {
  workDir = mkdtempSync(join(tmpdir(), "mini-relay-e2e-"));
  const profile = join(workDir, "profile"); mkdirSync(profile, { recursive: true });
  const port = await freePort(); originPort = await freePort();
  proc = spawn(binary, ["serve", "--dev", "--port", String(port), "--profile", profile], {
    env: { ...process.env, MINI_KEYSTORE: "keyfile", MINI_HOME: workDir, MINI_LOG_DIR: join(workDir, "logs") }, stdio: ["ignore", "pipe", "pipe"],
  });
  proc.stdout.on("data", (d) => { hostLog += d; }); proc.stderr.on("data", (d) => { hostLog += d; });
  await until("mini serve to start", () => { if (proc.exitCode !== null) throw new Error(`mini serve exited early:\n${redact(hostLog).slice(-1500)}`); return /Mini host running/.test(hostLog); }, 30000, 100);
  local = `http://127.0.0.1:${port}`;
  shellToken = (await (await fetch(`${local}/api/v1/dev/shell-token`)).json()).token;
}

async function installApps(ids) {
  for (const id of ids) {
    const { json: r } = await owner("POST", "/api/v1/apps/install", { source: { kind: "file", path: resolve(packagesDir, `${id}.minipkg`) } });
    if (r.status === "review") await owner("POST", "/api/v1/apps/install/confirm", { reviewId: r.review.id, grants: r.review.capabilities.filter((c) => !c.autoGranted).map((c) => c.id) });
  }
}

async function startTunnel() {
  const { json: snap } = await owner("GET", "/api/v1/relay");
  await owner("PUT", "/api/v1/relay", { ...snap.config, mode: "quick", originPort });
  await owner("POST", "/api/v1/relay/start", {}, { allow: [400] });
  const status = await until("the quick tunnel to run", async () => {
    const { json } = await owner("GET", "/api/v1/relay"); const s = json.status;
    if (s.state === "error") throw new Error(`relay error: ${redact(s.error ?? "")}`);
    return s.state === "running" && s.url ? s : null;
  }, 90000, 500);
  return status.url;
}

const probe = (host, ip) => new Promise((ok) => {
  const req = https.get({ host: ip ?? host, servername: host, headers: { host }, path: "/", timeout: 8000 }, (res) => {
    let body = ""; res.on("data", (d) => { if (body.length < 20000) body += d; }); res.on("end", () => ok({ status: res.statusCode, ok: res.statusCode === 200 && body.includes("Connect to Mini") }));
  });
  req.on("error", (e) => ok({ status: 0, error: e.code ?? e.message })); req.on("timeout", () => req.destroy(new Error("timeout")));
});
const doh = async (host) => {
  const r = await fetch(`https://cloudflare-dns.com/dns-query?name=${host}&type=A`, { headers: { accept: "application/dns-json" }, signal: AbortSignal.timeout(5000) }).then((x) => x.json());
  return r.Answer?.find((a) => a.type === 1)?.data ?? null;
};
/** Wait until the fresh quick-tunnel hostname answers with the pairing page. System DNS is tried first; if it has not caught up, DoH supplies the address. */
async function reach(host, ms = 120000) {
  const end = Date.now() + ms; let ip = null, attempts = 0, last = null;
  while (Date.now() < end) {
    attempts++; last = await probe(host, ip);
    if (last.ok) return { via: ip ? "doh" : "system-dns", attempts, ip };
    if (last.error === "ENOTFOUND" || last.error === "EAI_AGAIN" || last.status === 530 || last.status === 502) ip = (await doh(host).catch(() => null)) ?? ip;
    await sleep(1500);
  }
  throw new Error(`public address never answered (last: ${last?.status} ${last?.error ?? ""})`);
}

// ---- browser sessions ----
async function gotoRetry(page, url, ms = 90000) {
  const end = Date.now() + ms;
  for (;;) { try { await page.goto(url, { waitUntil: "load", timeout: 20000 }); return; } catch (e) { if (Date.now() > end) throw e; await sleep(2000); } }
}
/** A new Chrome context, paired through the real pairing page. Credentials stay inside the page and cookie jar. */
async function pairSession(label, scope, base) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } }); contexts.push(context);
  if (label === "A") await context.addInitScript(trackSockets);
  const page = await context.newPage(); meter.attach(page, label);
  const note = (what) => meter.events.push({ at: Date.now(), phase: meter.phaseName, session: label, what });
  page.on("crash", () => note("crash")); page.on("close", () => note("page-closed")); page.on("popup", () => note("popup"));
  page.on("dialog", (d) => { note(`dialog:${d.type()}`); d.dismiss().catch(() => {}); });
  page.on("framenavigated", (f) => { if (f === page.mainFrame()) note(`navigated:${redact(new URL(f.url()).pathname)}`); });
  context.on("page", () => note("context-page"));
  const { json: pair } = await owner("POST", "/api/v1/relay/pair", { scope });
  await gotoRetry(page, pair.url);
  await page.waitForSelector("#connected:not([hidden])", { timeout: 25000 });
  return { label, context, page, base };
}
async function openShell(s) {
  await s.page.click('a:has-text("Open full Mini")');
  await s.page.getByRole("complementary", { name: "Sidebar" }).waitFor({ timeout: 30000 });
  await until(`${s.label} events socket`, () => meter.openSockets(s.label, "/api/v1/events").length > 0, 20000);
  await until(`${s.label} hello frame`, () => meter.sockets.some((k) => k.session === s.label && Object.values(k.byPhase).some((b) => b.types.hello)), 20000);
}
const token = async (s) => (await (await s.context.request.get(`${s.base}/api/v1/dev/shell-token`)).json()).token;
/** An unmetered authenticated call, from the session's own cookie jar (not Chrome's page traffic). */
const apiAs = async (s, tok, method, path, body) => {
  const r = await s.context.request.fetch(`${s.base}${path}`, { method, headers: { Authorization: `Bearer ${tok}`, "content-type": "application/json" }, data: body ? JSON.stringify(body) : undefined, failOnStatusCode: false });
  return { status: r.status(), text: (await r.text()).slice(0, 20000) };
};
const appFrame = (page, id) => until(`${id} frame`, () => page.frames().filter((f) => f !== page.mainFrame() && !f.isDetached() && f.url().includes(`/apps/${id}/`)).at(-1), 30000);
// Chrome keeps an already-open WebSocket through emulated offline, so session A records its sockets to be able to drop them like a network loss would.
const trackSockets = () => { const W = window.WebSocket; window.__e2eSockets = []; window.WebSocket = new Proxy(W, { construct(t, a) { const s = new t(...a); window.__e2eSockets.push(s); return s; } }); };
const dropSockets = async (page) => { for (const f of page.frames()) await f.evaluate(() => (window.__e2eSockets ?? []).forEach((s) => { try { s.close(); } catch { /* already closed */ } })).catch(() => {}); };
const openApp = (page, name) => page.getByRole("toolbar", { name: "Favourites and apps" }).getByRole("button", { name, exact: true }).click();

// ---- run ----
const result = { meta: { binary, packagesDir, expectRpc, idleMs, startedAt: new Date().toISOString(), node: process.version }, phaseOrder: [] };
const startPhase = (name) => { result.phaseOrder.push(name); meter.phase(name); say(`phase ${name}`); };
const noteId = `RelayE2E-${Date.now().toString(36)}`;
let A, B, C, base;

scenarios: try {
  mkdirSync(out, { recursive: true });
  await check("preflight: binary, Chrome, packages, cloudflared", async () => {
    must(binary && existsSync(binary), `--binary not found: ${binary}`);
    must(existsSync(CHROME), `Chrome not found: ${CHROME}`);
    for (const id of ["dev.mini.focus", "dev.mini.notes", "dev.mini.browser"]) must(existsSync(resolve(packagesDir, `${id}.minipkg`)), `${id}.minipkg missing in ${packagesDir}`);
    const cf = ["/opt/homebrew/bin/cloudflared", "/usr/local/bin/cloudflared", "/usr/bin/cloudflared", ...(process.env.PATH ?? "").split(":").filter(Boolean).map((p) => join(p, "cloudflared"))].find((p) => existsSync(p));
    return { version: (() => { try { return execFileSync(binary, ["--version"], { timeout: 5000 }).toString().trim(); } catch { return "unknown"; } })(), cloudflared: cf ? "found" : "will download" };
  });
  await check("host starts on a disposable keyfile profile", async () => { await startHost(); return { profile: "temp", keystore: "keyfile" }; });
  await check("Focus, Notes and Browser install from packaged minipkg", () => installApps(["dev.mini.focus", "dev.mini.notes", "dev.mini.browser"]));
  await check("quick tunnel starts and its fresh hostname is reachable (DNS propagated)", async () => {
    const t0 = Date.now(); base = await startTunnel(); const runningMs = Date.now() - t0;
    const reached = await reach(new URL(base).host);
    result.meta.tunnel = { host: "*.trycloudflare.com", reachedVia: reached.via, probeAttempts: reached.attempts, runningAfterMs: runningMs, reachableAfterMs: Date.now() - t0 };
    browser = await chromium.launch({ executablePath: CHROME, args: ["--no-sandbox", ...(reached.ip ? [`--host-resolver-rules=MAP ${new URL(base).host} ${reached.ip}`] : [])] });
    result.meta.chrome = browser.version();
    browser.on("disconnected", () => meter.events.push({ at: Date.now(), phase: meter.phaseName, session: "-", what: "chrome-disconnected" }));
    return result.meta.tunnel;
  });
  must(browser, "no browser: tunnel preflight failed, nothing further can run");

  // Session A is the measured one: full shell, idle, interactions, reconnect.
  startPhase("pairing");
  await check("browser pairs through the pairing page", async () => { A = await pairSession("A", "full", base); });
  must(A, "session A did not pair");
  startPhase("shell-load");
  await check("full shell loads through the relay and the events WSS connects with hello", async () => {
    await openShell(A); await meter.quiet("A", 3000, 8000); await meter.flush();
    return { eventSockets: meter.openSockets("A", "/api/v1/events").length };
  });
  if (process.argv.includes("--workspace-swipes")) {
    startPhase("workspace-swipes");
    await check("sidebar swipes synchronize relay and host without reverting", async () => {
      const { json: before } = await owner("GET", "/api/v1/contexts");
      for (const name of ["Swipe test 1", "Swipe test 2"]) await owner("POST", "/api/v1/local/workspaces", { name });
      const { json: tree } = await owner("GET", "/api/v1/contexts");
      const start = tree.local.findIndex((ws) => ws.id === before.active.workspace);
      must(start >= 0 && tree.local.length >= 3, "expected three local workspaces");
      const next = (step) => tree.local[(start + step + tree.local.length) % tree.local.length];
      const hostPage = await browser.newPage({ viewport: { width: 1280, height: 800 } });
      const workspaceButton = (page, ws) => page.getByRole("button", { name: `Workspace: ${ws.name}. Switch workspace`, exact: true });
      const shown = async (ws) => {
        await Promise.all([workspaceButton(hostPage, ws).waitFor(), workspaceButton(A.page, ws).waitFor()]);
        must((await owner("GET", "/api/v1/contexts")).json.active.workspace === ws.id, "host did not persist the visible workspace");
      };
      const swipe = async (page, direction) => {
        await page.locator(".sidebar .ctx-btn .t").evaluate((target, dir) => {
          for (let i = 0; i < 64; i++) target.dispatchEvent(new WheelEvent("wheel", {
            deltaX: dir, deltaY: 0, bubbles: true, cancelable: true,
          }));
        }, direction);
      };
      try {
        await hostPage.goto(local);
        await shown(next(0));
        await swipe(A.page, 1);
        await shown(next(1));
        // Give delayed context events time to arrive, then verify both views still agree.
        await sleep(500);
        await shown(next(1));
        await swipe(hostPage, 1);
        await shown(next(2));
        await sleep(500);
        await shown(next(2));
        await swipe(A.page, -1);
        await shown(next(1));
      } finally {
        await owner("PUT", "/api/v1/contexts/active", before.active);
        await hostPage.close();
      }
    });
    break scenarios;
  }
  startPhase("idle-initial");
  await check(`idle ${idleMs}ms keeps the events socket connected`, async () => {
    const before = meter.openSockets("A", "/api/v1/events").length; await sleep(idleMs); await meter.flush();
    must(browser.isConnected() && !A.page.isClosed(), "browser closed during the idle measurement");
    must(meter.openSockets("A", "/api/v1/events").length === before && before > 0, "events socket dropped while idle");
  });

  startPhase("focus");
  await check("Focus: start, pause, resume, cancel", async () => {
    await openApp(A.page, "Focus"); const f = await appFrame(A.page, "dev.mini.focus");
    await f.getByLabel("What will you work on? (optional)").fill("Relay E2E");
    const start = f.getByRole("button", { name: /^Start \d+m focus$|Deep block/ });
    await start.click();
    await f.getByRole("region", { name: "Focus timer" }).waitFor();
    await f.getByRole("button", { name: "Pause" }).click(); await f.getByRole("button", { name: "Resume" }).waitFor();
    await f.getByRole("button", { name: "Resume" }).click(); await f.getByRole("button", { name: "Pause" }).waitFor();
    await f.getByRole("button", { name: "Cancel" }).click();
    await start.waitFor();
    await meter.quiet("A", 2500, 15000);
  });
  await meter.flush();

  startPhase("notes");
  await check("Notes: create two notes and read the first back; the host holds both", async () => {
    await openApp(A.page, "Notes"); const f = await appFrame(A.page, "dev.mini.notes");
    await f.waitForSelector('button[aria-label="New note"]');
    for (const n of ["one", "two"]) {
      await f.click('button[aria-label="New note"]'); await f.fill("textarea.body", `${noteId}-${n}\nbody of note ${n}`);
      await f.waitForSelector("text=Saved", { timeout: 8000 });
    }
    await f.click(`.item:has-text("${noteId}-one")`);
    await until("note one body", async () => (await f.inputValue("textarea.body")).includes("body of note one"), 8000);
    const { json } = await owner("POST", "/api/v1/actions/invoke", { action: "notes.list.v1", input: {} });
    const titles = json.output.notes.map((n) => n.title);
    must(titles.includes(`${noteId}-one`) && titles.includes(`${noteId}-two`), `host notes: ${titles.join(",")}`);
    await meter.quiet("A", 2500, 15000);
  });
  await meter.flush();

  startPhase("idle-with-apps");
  await check(`idle ${idleMs}ms with Browser, Focus and Notes views open`, async () => {
    await sleep(idleMs); await meter.flush();
    must(browser.isConnected() && !A.page.isClosed(), "browser closed during the idle measurement");
  });

  startPhase("reconnect");
  await check("disconnect then reconnect: sockets drop, reopen with hello, API works", async () => {
    const t0 = Date.now(); const before = meter.sockets.length;
    await A.context.setOffline(true);
    await dropSockets(A.page);
    await until("every socket to close", () => meter.openSockets("A").length === 0, 15000);
    await sleep(4000); await A.context.setOffline(false);
    await until("a fresh events socket", () => meter.sockets.slice(before).some((s) => s.session === "A" && s.path === "/api/v1/events" && s.closedAt === null), 60000, 500);
    await until("a hello on the new socket", () => meter.sockets.slice(before).some((s) => s.session === "A" && Object.values(s.byPhase).some((b) => b.types.hello)), 30000, 500);
    must((await apiAs(A, await token(A), "GET", "/api/v1/status")).status === 200, "status after reconnect");
    await meter.quiet("A", 3000, 25000); await meter.flush();
    return { outageMs: 4000, reconnectedAfterMs: Date.now() - t0 };
  });

  // Other sessions: read-only enforcement, revocation, and that neither disturbs the first.
  startPhase("readonly-session");
  await check("read-only session: shell loads, host denies every mutation", async () => {
    B = await pairSession("B", "read-only", base); await openShell(B);
    const tok = await token(B);
    const status = await apiAs(B, tok, "GET", "/api/v1/status");
    must(status.status === 200, `read-only GET /status ${status.status}`);
    const denied = {};
    for (const [name, method, path, body] of [
      ["action", "POST", "/api/v1/actions/invoke", { action: "notes.create.v1", input: { text: `${noteId}-denied\nreadonly` } }],
      ["storage", "POST", "/api/v1/cap/storage.kv/set", { key: "relay-e2e", value: 1 }],
      ["settings", "PUT", "/api/v1/settings/core", { relay: "e2e" }],
      ["relay-admin", "DELETE", "/api/v1/relay/sessions/anything", null],
    ]) { const r = await apiAs(B, tok, method, path, body); denied[name] = r.status; must(r.status === 403 || r.status === 401, `${name} ${method} ${path} was ${r.status}, not denied`); }
    // An app token minted from a read-only session stays read-only.
    const app = await apiAs(B, tok, "POST", "/api/v1/apps/dev.mini.notes/token");
    must(app.status === 200, `read-only app token ${app.status}`);
    const appTok = JSON.parse(app.text).token;
    const viaApp = await apiAs(B, appTok, "POST", "/api/v1/actions/invoke", { action: "notes.create.v1", input: { text: `${noteId}-denied-app\nreadonly` } });
    must(viaApp.status === 403, `read-only app token mutated: ${viaApp.status} ${redact(viaApp.text)}`);
    denied.appToken = viaApp.status;
    const { json } = await owner("POST", "/api/v1/actions/invoke", { action: "notes.list.v1", input: {} });
    must(!json.output.notes.some((n) => n.title.includes("denied")), "a denied mutation reached the host's data");
    return { readStatus: status.status, denied };
  });
  await meter.flush();

  startPhase("revocation");
  await check("revoking a session closes its socket and denies its reads; A and B are unaffected", async () => {
    C = await pairSession("C", "full", base); await openShell(C);
    const tok = await token(C), id = JSON.parse((await apiAs(C, tok, "GET", "/api/v1/status")).text).relaySession;
    must(id, "status did not report relaySession");
    must((await apiAs(C, tok, "GET", "/api/v1/apps")).status === 200, "C could not read before revocation");
    const aTok = await token(A), bTok = await token(B);
    await owner("DELETE", `/api/v1/relay/sessions/${encodeURIComponent(id)}`);
    await until("C's sockets to close", () => meter.openSockets("C").length === 0, 15000, 200);
    await sleep(6000); // the shell's backoff retries; a revoked session must not get a socket back
    must(meter.openSockets("C").length === 0, "a revoked session reopened a socket");
    const after = { status: (await apiAs(C, tok, "GET", "/api/v1/status")).status, apps: (await apiAs(C, tok, "GET", "/api/v1/apps")).status, cookieToken: (await C.context.request.get(`${base}/api/v1/dev/shell-token`, { failOnStatusCode: false })).status() };
    must(after.status === 401 && after.apps === 401 && after.cookieToken === 401, `revoked session still reads: ${JSON.stringify(after)}`);
    const { json: list } = await owner("GET", "/api/v1/relay/sessions");
    must(!list.sessions.some((s) => s.id === id), "revoked session still listed");
    must(meter.openSockets("A", "/api/v1/events").length > 0 && meter.openSockets("B", "/api/v1/events").length > 0, "revocation closed another session's socket");
    must((await apiAs(A, aTok, "GET", "/api/v1/status")).status === 200 && (await apiAs(B, bTok, "GET", "/api/v1/status")).status === 200, "another session lost read access");
    return { afterRevocation: after, remainingSessions: list.sessions.length };
  });
  await meter.flush();

  await check(expectRpc ? "treatment: /_relay/rpc carries a hello with protocol 1" : "baseline: no /_relay/rpc traffic (informational)", async () => {
    const { requests, sockets, helloProtocol1, helloShapes } = meter.rpc;
    if (expectRpc) must((requests > 0 || sockets > 0) && helloProtocol1, `rpc requests=${requests} sockets=${sockets} helloProtocol1=${helloProtocol1} shapes=${JSON.stringify(helloShapes.slice(0, 3))}`);
    return { requests, sockets, helloProtocol1 };
  });
  if (expectRpc) {
    startPhase("rpc-readiness");
    await check("target shell callers use RPC after readiness without HTTP", async () => {
      await until("session A RPC hello", () => meter.openSockets("A", "/_relay/rpc").some((s) => s.rpcReady), 30000);
      await meter.quiet("A", 2500, 15000); await meter.flush();
      startPhase("rpc-regression");
      // A pinned note publishes sidebar.changed; focusing the window refreshes protection;
      // switching apps changes the shell layout/focus and schedules a remote-state push.
      await owner("POST", "/api/v1/actions/invoke", { action: "notes.create.v1", input: { text: `${noteId}-rpc`, pinned: true } });
      await A.page.evaluate(() => window.dispatchEvent(new Event("focus")));
      await openApp(A.page, "Focus");
      const rows = () => meter.rpc.targets.filter((r) => r.session === "A" && r.phase === "rpc-regression");
      await until("successful RPC responses for all target callers", () => rpcTargets.every((target) => rows().some((r) => r.target === target && r.success > 0)), 20000);
      await meter.quiet("A", 2500, 15000); await meter.flush();
      const http = meter.http.filter((r) => r.session === "A" && r.phase === "rpc-regression" && rpcTargets.includes(`${r.method} ${r.path}`));
      must(http.length === 0, `target HTTP requests: ${JSON.stringify(http.map((r) => `${r.method} ${r.path}`))}`);
      must(rows().every((r) => r.use_http === 0 && r.error === 0 && r.requests === r.success), `target RPC failures or pending requests: ${JSON.stringify(rows())}`);
      return { targets: rows(), http: http.length };
    });
  }
} catch (e) {
  checks.push({ name: "harness", ok: false, ms: 0, error: redact(e.stack?.split("\n").slice(0, 4).join(" | ") ?? e) });
  say(`harness error: ${redact(e.message)}`);
} finally {
  startPhase("teardown");
  await meter.flush(3000).catch(() => {});
  try { await owner("POST", "/api/v1/relay/stop", {}); } catch { /* host may be gone */ }
  for (const c of contexts) await c.close().catch(() => {});
  await browser?.close().catch(() => {});
  if (proc) { proc.kill("SIGTERM"); await new Promise((r) => { proc.once("exit", r); setTimeout(r, 4000); }); proc.kill("SIGKILL"); }
  // Only this run's tunnel connector: its config lives under our disposable profile.
  try { for (const line of execFileSync("ps", ["-axo", "pid=,args="]).toString().split("\n")) if (workDir && line.includes("cloudflared") && line.includes(workDir)) process.kill(Number(line.trim().split(/\s+/)[0]), "SIGTERM"); } catch { /* none left */ }
  if (workDir) rmSync(workDir, { recursive: true, force: true });
}

// ---- artifacts ----
result.meta.finishedAt = new Date().toISOString();
const sessions = { A: meter.report("A") };
for (const s of ["B", "C"]) if (meter.http.some((r) => r.session === s)) sessions[s] = meter.report(s);
const totalsOf = (r) => r.total;
writeFileSync(join(out, "metrics.json"), JSON.stringify({ ...result, measuredSession: "A", sessions, rpc: meter.rpc, pageEvents: meter.events, problems: meter.problems.slice(0, 100) }, null, 2));
writeFileSync(join(out, "checks.json"), JSON.stringify(checks, null, 2));
writeFileSync(join(out, "requests.jsonl"), meter.http.map((r) => JSON.stringify(r)).join("\n") + "\n");
writeFileSync(join(out, "sockets.json"), JSON.stringify(meter.sockets, null, 2));
writeFileSync(join(out, "host.log"), redact(hostLog.split("\n").slice(-300).join("\n").replace(/\x1b\[[0-9;]*m/g, "")));
const kb = (n) => (n / 1024).toFixed(1).padStart(8);
const lines = [`binary ${binary}`, `phase               req  api fail   body KB  wsRx wsTx  wsKB`];
for (const [name, p] of Object.entries(sessions.A.phases)) lines.push(`${name.padEnd(18)} ${String(p.http.requests).padStart(4)} ${String(p.http.apiRequests).padStart(4)} ${String(p.http.failures).padStart(4)} ${kb(p.http.responseBodyBytes)} ${String(p.ws.rx).padStart(5)} ${String(p.ws.tx).padStart(4)} ${kb(p.ws.bytesRx + p.ws.bytesTx)}`);
lines.push("", ...checks.map((c) => `${c.ok ? "ok  " : "FAIL"} ${c.name}${c.ok ? "" : ` — ${c.error}`}`));
writeFileSync(join(out, "summary.txt"), lines.join("\n") + "\n");
console.log("\n" + lines.join("\n"));
const failed = checks.filter((c) => !c.ok).length;
console.log(`\nartifacts: ${out}\n${failed ? `${failed} check(s) failed` : "all checks passed"}`);
process.exit(failed ? 1 : 0);
