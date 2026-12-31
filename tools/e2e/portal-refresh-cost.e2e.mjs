#!/usr/bin/env node
// What one Portal live refresh costs in requests, measured on the real binary (wave 2, Task 7).
//
//   node tools/e2e/portal-refresh-cost.e2e.mjs [--binary target/debug/mini] [--pkg packages/.local/dev.mini.portal.minipkg] [--out DIR] [--runs 3]
//
// A disposable Portal (loopback) and one person, Alice, with an org and a workspace. `mini serve --dev` is connected
// to her account with Portal installed, and Chrome (playwright-core) opens Portal's Home screen in the host's shell.
// Every GET the page and its frames send is recorded with Playwright `page.on("request")`. Each run launches its own
// Chrome and opens Home afresh, because system Chrome on this Mac gets SIGTERM about 30 s after launch (EVIDENCE.md
// SH-28); the run's Home first load is outside its window (the quiet period comes after it).
//
// How a GET is tied to a flush: before each change the script waits for a quiet period (no GET at all for QUIET_MS),
// then makes the change from a second session (Alice's own Portal API token, not the host), and counts the GETs sent
// in a fixed window of WINDOW_MS from the first change (for the burst: from the first change to WINDOW_MS after the
// last). The script then checks that the following LATE_MS stay quiet, so nothing the change caused is missed.
//
// Scenarios, each run `--runs` times (default 3): one change (a task assigned to Alice), and 10 such changes in 2 s
// (one every 200 ms). Each run reports every GET by path, so a resource fetched twice shows by name.
//
// Upper bounds (Step 4 of the task): the per-run count of GETs from the Portal app may not exceed MAX_ONE / MAX_BURST, and
// Mini's own inbox around it (ui/shell/src/state/inbox.ts) has MAX_SHELL_ONE / MAX_SHELL_BURST of its own. A bound of
// null only records. Exit code 0 when every check passed. Results: <out>/report.json.
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// The after-fix counts on the real binary (docs/release/wave-2-log.md, Task 7): one change 4, 4, 4; 10 changes 13, 16, 13.
const MAX_ONE = 4;
// The Portal gathers what comes within 400 ms (apps/portal/src/live.ts) and reads once for it. Ten changes over 1.8 s can so be
// split in five at most, each costing what one change does; how many it is on a run depends on where the first one falls.
const GATHER_MS = 400;
const MAX_BURST = MAX_ONE * (Math.floor(((10 - 1) * 200) / GATHER_MS) + 1);
// The shell reads the person's notifications once for what comes together, and at least every 2 s while changes keep coming.
const MAX_SHELL_ONE = 1;
const MAX_SHELL_BURST = 2;
const QUIET_MS = 2000, WINDOW_MS = 3000, LATE_MS = 2000, BURST = 10, BURST_SPACING_MS = 200;

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../..");
const val = (name, fallback) => { const i = process.argv.indexOf(name); return i > 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith("--") ? process.argv[i + 1] : fallback; };
const binary = resolve(val("--binary", process.env.MINI_E2E_BINARY ?? join(root, "target/debug/mini")));
const pkg = resolve(val("--pkg", join(root, "packages/.local/dev.mini.portal.minipkg")));
const out = resolve(val("--out", join(tmpdir(), `mini-portal-refresh-cost-e2e/run-${new Date().toISOString().replace(/[:.]/g, "-")}`)));
const RUNS = Math.max(1, Number(val("--runs", "3")) || 3);
const CHROME = process.env.CHROME ?? (process.platform === "darwin" ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" : "/usr/bin/google-chrome");
const PORTAL = "dev.mini.portal";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const run = Date.now().toString(36);
const say = (m) => console.log(`[portal-refresh-cost-e2e ${new Date().toISOString().slice(11, 19)}] ${m}`);
const freePort = () => new Promise((ok, no) => { const s = createServer(); s.once("error", no); s.listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => ok(port)); }); });

// ---- secrets never reach the output
const secrets = new Set();
const secret = (v) => { if (typeof v === "string" && v.length >= 6) secrets.add(v); return v; };
const redact = (x) => {
  let s = typeof x === "string" ? x : x instanceof Error ? (x.stack ?? x.message) : JSON.stringify(x);
  for (const v of secrets) s = s.split(v).join("[redacted]");
  return s.replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]{8,}/g, "$1[redacted]").replace(/(Setup code:\s*)\S+/g, "$1[redacted]");
};

// ---- checks
const checks = [];
async function check(name, fn) {
  const t = Date.now();
  try { const detail = await fn(); checks.push({ name, status: "ok", ms: Date.now() - t, detail: detail ?? null }); say(`ok   ${name}`); return true; }
  catch (e) {
    checks.push({ name, status: "fail", ms: Date.now() - t, message: redact(e.message ?? String(e)), detail: e.detail ? JSON.parse(redact(JSON.stringify(e.detail))) : null });
    say(`FAIL ${name}: ${redact(e.message ?? String(e)).slice(0, 500)}`);
    return false;
  }
}
const must = (cond, message, detail) => { if (!cond) { const e = new Error(message); e.detail = detail; throw e; } };
const until = async (what, fn, ms = 20000, step = 150) => { const end = Date.now() + ms; for (;;) { const v = await fn().catch(() => null); if (v) return v; if (Date.now() > end) throw new Error(`timed out after ${ms} ms waiting for ${what}`); await sleep(step); } };

// ---- processes
const procs = [];
const tmpRoot = mkdtempSync(join(tmpdir(), "mini-portal-refresh-cost-e2e-"));
function spawnMini(label, args, home, env = {}) {
  mkdirSync(home, { recursive: true });
  const p = { label, log: "", proc: null };
  p.proc = spawn(binary, args, { env: { ...process.env, MINI_KEYSTORE: "keyfile", MINI_HOME: home, MINI_LOG_DIR: join(home, "logs"), ...env }, stdio: ["ignore", "pipe", "pipe"] });
  p.proc.stdout.on("data", (d) => { p.log += d; }); p.proc.stderr.on("data", (d) => { p.log += d; });
  procs.push(p);
  return p;
}
const started = (p, what, re) => until(what, async () => { if (p.proc.exitCode !== null) throw Object.assign(new Error(`${what}: exited early\n${redact(p.log).slice(-1500)}`), { fatal: true }); return re.test(p.log); }, 60000);
async function stopAll() {
  await Promise.all(procs.map((p) => new Promise((r) => { if (p.proc.exitCode !== null || p.proc.signalCode) return r(); p.proc.once("exit", r); p.proc.kill("SIGTERM"); setTimeout(r, 4000); })));
}

async function startPortal() {
  const port = await freePort();
  const fp = { host: `127.0.0.1:${port}`, url: `http://127.0.0.1:${port}` };
  fp.p = spawnMini("portal", ["portal", "--data", join(tmpRoot, "portal-data"), "--listen", fp.host], join(tmpRoot, "portal-home"), { MINI_PORTAL_RATE_LIMIT: "off" });
  await started(fp.p, "portal", /Mini portal running at/);
  const code = /Setup code:\s*([A-Z0-9-]{20,})/.exec(fp.p.log)?.[1];
  if (code) {
    secret(code);
    await pcall(fp, "POST", "/auth/register", null, { email: `op-${run}@refresh-cost-e2e.test`, name: "Operator", password: secret(randomBytes(12).toString("base64url")), setupCode: code });
  }
  return fp;
}
async function pcall(fp, method, path, token, body) {
  const r = await fetch(`${fp.url}/portal/v1${path}`, { method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text(); let json; try { json = JSON.parse(text); } catch { json = text; }
  if (!r.ok) throw new Error(`portal ${method} ${path.split("?")[0]}: ${r.status} ${redact(text).slice(0, 300)}`);
  return json;
}

/** `mini serve --dev` connected to `who`'s account, in workspace `ws` of their org, with Portal installed. */
async function startHost(fp, who, ws) {
  const dir = join(tmpRoot, "host"), profile = join(dir, "profile");
  mkdirSync(profile, { recursive: true });
  const port = await freePort();
  const p = spawnMini("host", ["serve", "--dev", "--port", String(port), "--profile", profile], dir);
  await started(p, "host", /Mini host running/);
  const url = `http://127.0.0.1:${port}`;
  const shell = secret((await (await fetch(`${url}/api/v1/dev/shell-token`)).json()).token);
  const call = async (method, path, body) => {
    const r = await fetch(url + path, { method, headers: { Authorization: `Bearer ${shell}`, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await r.text(); let json; try { json = JSON.parse(text); } catch { json = text; }
    if (!r.ok) throw new Error(`host ${method} ${path}: ${r.status} ${redact(text).slice(0, 300)}`);
    return json;
  };
  const acct = await call("POST", "/api/v1/accounts", { portalUrl: fp.url, email: who.email, password: who.password, name: who.name });
  const wsId = `${acct.id}/${ws}`;
  await until("Alice's account online with workspace", async () => {
    const ctx = await call("GET", "/api/v1/contexts");
    const a = ctx.accounts.find((x) => x.id === acct.id);
    return a?.status === "online" && a.orgs.some((o) => o.id === who.org && o.workspaces.some((w) => w.id === wsId));
  }, 30000, 300);
  await call("PUT", "/api/v1/contexts/active", { account: acct.id, org: who.org, workspace: wsId });
  const r = await call("POST", "/api/v1/apps/install", { source: { kind: "file", path: pkg } });
  if (r.status === "review") await call("POST", "/api/v1/apps/install/confirm", { reviewId: r.review.id, grants: r.review.capabilities.filter((c) => !c.autoGranted).map((c) => c.id) });
  return { url, acct: acct.id };
}

async function openPortalHome(page, host) {
  await page.goto(host.url);
  await page.getByRole("complementary", { name: "Sidebar" }).waitFor({ timeout: 30000 });
  const fav = page.getByRole("toolbar", { name: "Favourites and apps" }).getByRole("button", { name: "Portal", exact: true });
  if (await fav.count()) await fav.click({ timeout: 15000 });
  else { await page.getByRole("button", { name: /All apps/ }).first().click(); await page.getByRole("dialog").getByRole("button", { name: "Portal", exact: true }).first().click({ timeout: 15000 }); }
  const f = await until("the Portal frame", async () => page.frames().filter((x) => x !== page.mainFrame() && !x.isDetached() && x.url().includes(`/apps/${PORTAL}/`)).at(-1), 30000, 100);
  const nav = f.getByRole("button", { name: "Home", exact: true }).first();
  for (let i = 0; (await nav.getAttribute("aria-current", { timeout: 30000 })) !== "page"; i++) {
    must(i < 5, "Portal's Home section did not open after 5 clicks");
    if (i) await sleep(300 * i);
    await nav.click({ timeout: 15000 }).catch(() => {});
    await sleep(300);
  }
  await f.getByText("Your work").first().waitFor({ timeout: 30000 });
  return f;
}

// ---- request log
/** Every GET the page and its frames send: { t, path } with the account id replaced by {account}. */
const gets = [];
const ids = []; // [value, placeholder]: the account, org and workspace ids, so paths read the same on every run
const norm = (u) => { const x = new URL(u); let p = x.pathname + x.search; for (const [v, name] of ids) p = p.split(encodeURIComponent(v)).join(name).split(v).join(name); return p; };
const isPortalApi = (p) => p.startsWith("/api/v1/portal/");
const between = (a, b) => gets.filter((g) => g.t >= a && g.t < b);
/** Waits until no Portal API GET has been sent for QUIET_MS (gives up after 30 s). The shell's own polls do not count. */
const quiet = () => until(`${QUIET_MS} ms without a Portal GET`, async () => Date.now() - (gets.filter((g) => isPortalApi(g.path)).at(-1)?.t ?? 0) >= QUIET_MS, 30000, 100);
const tally = (list) => { const m = new Map(); for (const g of list) m.set(g.path, (m.get(g.path) ?? 0) + 1); return Object.fromEntries([...m].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))); };
function summarise(t0, tEnd) {
  const inWindow = between(t0, tEnd), fromShell = (g) => isPortalApi(g.path) && g.from === "/";
  const late = between(tEnd, tEnd + LATE_MS).filter((g) => isPortalApi(g.path));
  const portal = inWindow.filter((g) => isPortalApi(g.path) && !fromShell(g)), shell = inWindow.filter(fromShell), other = inWindow.filter((g) => !isPortalApi(g.path));
  const byPath = tally(portal);
  return { portalGets: portal.length, shellGets: shell.length, shellByPath: tally(shell), distinctPaths: Object.keys(byPath).length, fetchedMoreThanOnce: Object.entries(byPath).filter(([, n]) => n > 1).map(([p, n]) => `${p} x${n}`), byPath, otherGets: tally(other), lateGets: tally(late), timeline: portal.map((g) => `+${g.t - t0} ms ${g.path} (frame ${g.from})`) };
}

async function main() {
  mkdirSync(out, { recursive: true });
  const ok = await check("preflight: binary, Portal package, Chrome", async () => {
    must(existsSync(binary), `no binary at ${binary} (cargo build -p mini)`);
    must(existsSync(pkg), `no Portal package at ${pkg} (node tools/pack-apps.mjs --apps portal)`);
    must(existsSync(CHROME), `Chrome not found at ${CHROME} (set CHROME=)`);
  });
  if (!ok) return {};
  const { chromium } = await import("playwright-core");

  // System Chrome is sent SIGTERM about 30 s after launch on this Mac (EVIDENCE.md SH-28, sender not traced), so every
  // run gets its own Chrome: launch, open Home, wait for quiet, measure, close. Each run ends well inside 30 s.
  let fp, alice, ws, host, browser, homeLoad;
  const openHome = async () => {
    await browser?.close().catch(() => {});
    browser = await chromium.launch({ executablePath: CHROME, args: ["--no-sandbox"] });
    const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
    page.on("request", (r) => { if (r.method() === "GET" && r.url().startsWith(host.url)) { let from = "?"; try { from = norm(r.frame().url()).split("?")[0]; } catch { /* the frame is gone */ } gets.push({ t: Date.now(), path: norm(r.url()), from }); } });
    const t0 = Date.now();
    const frame = await openPortalHome(page, host);
    await quiet();
    return { frame, load: tally(between(t0, Date.now()).filter((g) => isPortalApi(g.path))) };
  };
  if (!(await check("setup: a Portal, Alice with an org and a workspace, a host with Portal, Home open in Chrome", async () => {
    fp = await startPortal();
    const email = `alice-${run}@refresh-cost-e2e.test`, password = secret(randomBytes(12).toString("base64url"));
    const reg = await pcall(fp, "POST", "/auth/register", null, { email, name: "Alice", password });
    alice = { email, password, name: "Alice", token: secret(reg.token), user: reg.user.id };
    alice.org = (await pcall(fp, "POST", "/orgs", alice.token, { name: `acme-${run}`, slug: `acme-${run}` })).org.id;
    ws = (await pcall(fp, "POST", `/orgs/${alice.org}/workspaces`, alice.token, { name: "Research" })).workspace.id;
    host = await startHost(fp, alice, ws);
    ids.push([host.acct, "{account}"], [alice.org, "{org}"], [ws, "{ws}"]);
    homeLoad = (await openHome()).load;
    return { homeFirstLoadPortalGets: homeLoad };
  }))) return { browser };

  const task = (title) => pcall(fp, "POST", `/workspaces/${ws}/tasks`, alice.token, { title, assignee: `user:${alice.user}` });
  const results = { one: [], burst: [] };

  for (let i = 1; i <= RUNS; i++) {
    await check(`one change (a task assigned to Alice), run ${i}/${RUNS}: GETs in the ${WINDOW_MS} ms window`, async () => {
      const { frame } = await openHome();
      const title = `Cost one ${run}-${i}`;
      const t0 = Date.now();
      await task(title);
      await sleep(WINDOW_MS + LATE_MS - (Date.now() - t0));
      const s = summarise(t0, t0 + WINDOW_MS);
      results.one.push(s);
      say(`  one change run ${i}: ${s.portalGets} portal GETs, ${s.distinctPaths} distinct, and ${s.shellGets} from the shell; twice or more: ${s.fetchedMoreThanOnce.join(", ") || "none"}`);
      must(await frame.getByText(title).count(), "the new task should be on the open Home screen (live refresh)", s);
      must(!Object.keys(s.lateGets).length, `Portal GETs arrived after the ${WINDOW_MS} ms window; the window is too short`, s);
      must(s.shellGets <= MAX_SHELL_ONE, `one change caused ${s.shellGets} GETs from Mini's own inbox, above the bound ${MAX_SHELL_ONE}`, s);
      if (MAX_ONE !== null) must(s.portalGets <= MAX_ONE, `one change caused ${s.portalGets} portal GETs, above the bound ${MAX_ONE}`, s);
      return s;
    });
  }
  for (let i = 1; i <= RUNS; i++) {
    await check(`${BURST} changes in ${(BURST * BURST_SPACING_MS) / 1000} s, run ${i}/${RUNS}: GETs from the first change to ${WINDOW_MS} ms after the last`, async () => {
      const { frame } = await openHome();
      const t0 = Date.now();
      for (let k = 0; k < BURST; k++) {
        await sleep(t0 + k * BURST_SPACING_MS - Date.now());
        await task(`Cost burst ${run}-${i}-${k}`);
      }
      const tLast = Date.now();
      await sleep(WINDOW_MS + LATE_MS);
      const s = { ...summarise(t0, tLast + WINDOW_MS), spreadMs: tLast - t0 };
      results.burst.push(s);
      say(`  burst run ${i}: ${s.portalGets} portal GETs over ${s.spreadMs} ms of changes, ${s.distinctPaths} distinct, and ${s.shellGets} from the shell; twice or more: ${s.fetchedMoreThanOnce.join(", ") || "none"}`);
      must(await frame.getByText(`Cost burst ${run}-${i}-${BURST - 1}`).count(), "the last task of the burst should be on the open Home screen", s);
      must(!Object.keys(s.lateGets).length, `Portal GETs arrived after the ${WINDOW_MS} ms window; the window is too short`, s);
      must(s.shellGets <= MAX_SHELL_BURST, `${BURST} changes caused ${s.shellGets} GETs from Mini's own inbox, above the bound ${MAX_SHELL_BURST}`, s);
      if (MAX_BURST !== null) must(s.portalGets <= MAX_BURST, `${BURST} changes caused ${s.portalGets} portal GETs, above the bound ${MAX_BURST}`, s);
      return s;
    });
  }
  say(`counts: one change ${results.one.map((s) => s.portalGets).join(", ")}; ${BURST} changes ${results.burst.map((s) => s.portalGets).join(", ")}`);
  return { browser, homeLoad, counts: { one: results.one.map((s) => s.portalGets), burst: results.burst.map((s) => s.portalGets) } };
}

let result = {};
try { result = (await main()) ?? {}; }
catch (e) { checks.push({ name: "harness", status: "fail", message: redact(e.stack ?? String(e)) }); say(`FAIL harness: ${redact(e.message)}`); }
finally {
  await result.browser?.close().catch(() => {});
  await stopAll();
  const failed = checks.filter((c) => c.status !== "ok");
  writeFileSync(join(out, "report.json"), JSON.stringify({ run, bounds: { one: MAX_ONE, burst: MAX_BURST, shellOne: MAX_SHELL_ONE, shellBurst: MAX_SHELL_BURST }, window: { QUIET_MS, WINDOW_MS, LATE_MS, BURST, BURST_SPACING_MS }, homeLoad: result.homeLoad ?? null, counts: result.counts ?? null, checks }, null, 2));
  if (failed.length) for (const p of procs) writeFileSync(join(out, `${p.label}.log`), redact(p.log));
  say(`${checks.length - failed.length}/${checks.length} checks ok; report in ${out}`);
  rmSync(tmpRoot, { recursive: true, force: true });
  process.exitCode = failed.length ? 1 : 0;
}
