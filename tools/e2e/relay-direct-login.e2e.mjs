#!/usr/bin/env node
// Browser sign-in over a direct Relay, on the real binary: an accounts server ("mini portal") with one registered user,
// a headless host (`mini serve --dev`) connected to it, and the Relay in direct mode at https://localhost:<port> behind a
// Node TLS reverse proxy (the deployer's own HTTPS proxy, Host unchanged) that forwards to the gateway on 127.0.0.1.
//
// Usage: node tools/e2e/relay-direct-login.e2e.mjs [--binary target/release/mini] [--out DIR]
// Needs: the Mini binary (it also runs the accounts server, `mini portal`), Chrome (CHROME env, else tools/chrome-path.mjs) and
// /usr/bin/openssl for the proxy's self-signed certificate. A missing one stops the run with one line saying what to supply.
// No network and no Cloudflare: the proxy and both servers listen on loopback only.
// Exit code 0 when every check passes. Results: <out>/report.json. Passwords, cookies and tokens never reach the output.
//
// Checks (numbered in the output):
//  1 a wrong password is refused (401 denied) and the page shows the refusal
//  2 the right password in the page opens the full Mini shell in Chrome
//  3 a request straight to the gateway (loopback Host), a wrong Host and a wrong Origin are all refused, and sign in is not given
//  4 /api/v1/relay is 403 through the gateway, even with a full session
//  5 six wrong passwords end in 429 with Retry-After while the right password is also held back
//  6 the page tells the person how long to wait
//  7 a `mini relay pair` code still opens a session during the lockout
//  8 the accounts server lists no new device after all of the sign-ins
import { spawn, execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import https from "node:https";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromePath } from "../chrome-path.mjs";
import { selfSigned, startEdge } from "./lib.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const argv = process.argv;
const val = (name, fallback) => { const i = argv.indexOf(name); return i >= 0 && !argv[i + 1]?.startsWith("--") ? argv[i + 1] : fallback; };
const binary = resolve(val("--binary", process.env.MINI_E2E_BINARY ?? join(here, "../../target/release/mini")));
const outDir = resolve(val("--out", join(tmpdir(), `mini-relay-direct-login-e2e-${new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19)}`)));
const CHROME = chromePath();
const OPENSSL = "/usr/bin/openssl";
const keepTmp = Boolean(process.env.MINI_KEEP_TMP);

// ---- reporting: nothing secret ever printed
const secrets = new Set();
const secret = (v) => { if (typeof v === "string" && v.length >= 6) secrets.add(v); return v; };
const redact = (v) => {
  let s = typeof v === "string" ? v : v instanceof Error ? String(v.stack ?? v) : JSON.stringify(v) ?? "";
  for (const x of secrets) s = s.split(x).join("[redacted]");
  return s.replace(/(Bearer\s+)[A-Za-z0-9_.~+/=-]+/g, "$1[redacted]").replace(/mpair_[A-Za-z0-9_-]+/g, "[redacted]").replace(/(mini-relay=)[^;\s]+/g, "$1[redacted]");
};
const checks = [];
let n = 0;
const must = (cond, message, detail) => { if (!cond) throw Object.assign(new Error(message), { detail }); };
async function check(name, fn) {
  const label = `${++n}. ${name}`, t0 = Date.now();
  try {
    const detail = await fn();
    checks.push({ name: label, status: "ok", ms: Date.now() - t0, detail: detail ?? null });
    console.log(`ok     ${label}`);
    return true;
  } catch (e) {
    checks.push({ name: label, status: "fail", ms: Date.now() - t0, message: redact(e.message ?? e), detail: e.detail === undefined ? null : JSON.parse(redact(JSON.stringify(e.detail))) });
    console.log(`FAIL   ${label}\n         ${redact(e.message ?? e).slice(0, 600)}${e.detail === undefined ? "" : `\n         ${redact(JSON.stringify(e.detail)).slice(0, 600)}`}`);
    return false;
  }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** Poll `fn` until it returns something truthy; throws with `what` on timeout. */
async function until(what, fn, ms = 20000, step = 150) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn().catch((e) => { if (Date.now() >= end) throw e; return null; });
    if (v) return v;
    if (Date.now() > end) throw new Error(`timed out after ${ms} ms waiting for ${what}`);
    await sleep(step);
  }
}

// ---- prerequisites, checked before anything is started (so a miss leaves no process and no temp directory behind)
{
  const missing = [];
  if (!existsSync(binary)) missing.push(`the Mini binary is not at ${binary} (build it with cargo build --release -p mini, or pass --binary / MINI_E2E_BINARY)`);
  else {
    // The accounts server is the same binary's `portal` subcommand: a build without it cannot run this script.
    try { execFileSync(binary, ["portal", "--help"], { stdio: "ignore", timeout: 20000 }); }
    catch { missing.push(`${binary} cannot run \`mini portal\` (the accounts server); use a build that includes it, or pass --binary`); }
  }
  if (!existsSync(CHROME)) missing.push(`Chrome is not at ${CHROME} (set CHROME=/path/to/chrome)`);
  if (!existsSync(OPENSSL)) missing.push(`${OPENSSL} is missing (the proxy's self-signed certificate needs it)`);
  if (missing.length) { console.error(`PREREQUISITE MISSING: ${missing.join("; ")}`); process.exit(1); }
}

// ---- processes and cleanup
const procs = [];
const tmpRoot = mkdtempSync(join(tmpdir(), "mini-relay-direct-login-"));
let browser = null, edge = null;
function spawnMini(label, args, home, env = {}) {
  mkdirSync(home, { recursive: true });
  const proc = spawn(binary, args, { env: { ...process.env, MINI_KEYSTORE: "keyfile", MINI_HOME: home, MINI_LOG_DIR: join(home, "logs"), ...env }, stdio: ["ignore", "pipe", "pipe"] });
  const p = { label, proc, home, log: "" };
  const add = (d) => { p.log += d; if (p.log.length > 200000) p.log = p.log.slice(-100000); };
  proc.stdout.on("data", add); proc.stderr.on("data", add);
  procs.push(p);
  return p;
}
const stopOne = (p) => new Promise((ok) => {
  if (p.proc.exitCode !== null || p.proc.signalCode) return ok();
  p.proc.once("exit", ok); p.proc.kill("SIGTERM");
  setTimeout(() => { if (p.proc.exitCode === null) p.proc.kill("SIGKILL"); }, 8000).unref();
  setTimeout(ok, 10000).unref();
});
async function cleanup() {
  await browser?.close().catch(() => undefined);
  await Promise.resolve(edge?.close()).catch(() => undefined);
  await Promise.all(procs.map(stopOne));
  if (!keepTmp) rmSync(tmpRoot, { recursive: true, force: true });
}
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => { cleanup().finally(() => process.exit(130)); });
process.on("uncaughtException", (e) => { console.error(redact(e)); cleanup().finally(() => process.exit(2)); });
process.on("unhandledRejection", (e) => { console.error(redact(e)); cleanup().finally(() => process.exit(2)); });

const freePort = () => new Promise((ok, no) => {
  const s = createServer();
  s.once("error", no);
  s.listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => ok(port)); });
});
const startedWith = (p, re, ms = 90000) => until(`${p.label} to start`, async () => {
  if (p.proc.exitCode !== null) throw new Error(`${p.label} exited: ${redact(p.log).slice(-800)}`);
  return re.test(p.log);
}, ms, 200);

// ---- HTTP helpers
/** One request with node's http(s); `fetch` cannot set Host, nor skip a self-signed certificate. */
function request(mod, opts, body) {
  return new Promise((ok, no) => {
    const req = mod.request(opts, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => {
        const text = Buffer.concat(chunks).toString("utf8");
        let json = null; try { json = JSON.parse(text); } catch { /* not JSON */ }
        ok({ status: res.statusCode, headers: res.headers, text, json, cookie: (res.headers["set-cookie"] ?? []).map((c) => c.split(";")[0]).join("; ") });
      });
    });
    req.on("error", no);
    req.setTimeout(20000, () => req.destroy(new Error(`${opts.method} ${opts.path} timed out`)));
    req.end(body);
  });
}
const insecure = new https.Agent({ rejectUnauthorized: false });
let gatewayPort = 0, publicUrl = "", publicHost = "";
/** A request as a visitor's browser sends it through the HTTPS proxy: the public Host and Origin, JSON body. */
function viaProxy(method, path, { body, cookie, headers = {} } = {}) {
  const data = body === undefined ? undefined : JSON.stringify(body);
  return request(https, {
    host: "127.0.0.1", port: edge.port, servername: "localhost", agent: insecure, method, path,
    headers: { host: publicHost, ...(method === "GET" ? {} : { origin: publicUrl }), ...(data ? { "content-type": "application/json", "content-length": Buffer.byteLength(data) } : {}), ...(cookie ? { cookie } : {}), ...headers },
  }, data);
}
/** A request straight to the gateway's loopback port, skipping the proxy. */
function direct(method, path, { body, headers = {} } = {}) {
  const data = body === undefined ? undefined : JSON.stringify(body);
  return request(http, {
    host: "127.0.0.1", port: gatewayPort, method, path,
    headers: { ...(data ? { "content-type": "application/json", "content-length": Buffer.byteLength(data) } : {}), ...headers },
  }, data);
}
/** A host API call as a signed-in browser makes it: the cookie fetches the shell's bearer token, the token authorizes the call. */
async function asSession(cookie, path) {
  const t = await viaProxy("GET", "/api/v1/dev/shell-token", { cookie });
  const token = t.json?.token;
  if (!token) return { status: t.status, json: null };
  secret(token);
  return viaProxy("GET", path, { cookie, headers: { authorization: `Bearer ${token}` } });
}
const login = (email, password, extra = {}) => viaProxy("POST", "/_relay/login", { body: { email, password, deviceName: "e2e", ...extra } });

// ---- setup: accounts server, user, host, connection
const portalPort = await freePort();
const portalUrl = `http://127.0.0.1:${portalPort}`;
const PW = secret(randomBytes(12).toString("base64url"));
const WRONG = secret(randomBytes(12).toString("base64url"));
const EMAIL = `e2e-${randomBytes(4).toString("hex")}@relay-direct-login.test`;
let host = null, accountId = "", userToken = "", deviceCount = 0;

async function portal(method, path, token, body) {
  const r = await fetch(`${portalUrl}/portal/v1${path}`, { method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text(); let json; try { json = JSON.parse(text); } catch { json = text; }
  if (!r.ok) throw new Error(`portal ${method} ${path}: ${r.status} ${redact(text).slice(0, 300)}`);
  return json;
}
/** The number of devices the accounts server lists for the user; fails here, with the body, if the answer has no list. */
async function deviceTotal() {
  const list = await portal("GET", "/me/devices", userToken);
  must(Array.isArray(list?.devices), "GET /me/devices returned no devices list", list);
  return list.devices.length;
}
async function hostCall(method, path, body, allow = []) {
  const r = await fetch(host.url + path, { method, headers: { Authorization: `Bearer ${host.shell}`, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text(); let json; try { json = JSON.parse(text); } catch { json = text; }
  if (!r.ok && !allow.includes(r.status)) throw new Error(`host ${method} ${path}: ${r.status} ${redact(text).slice(0, 300)}`);
  return { status: r.status, json };
}
const cli = (...args) => {
  try { return { code: 0, out: execFileSync(binary, [...args, "--profile", host.profile], { encoding: "utf8", env: { ...process.env, MINI_KEYSTORE: "keyfile", MINI_HOME: host.p.home, MINI_LOG_DIR: join(host.p.home, "logs") }, timeout: 60000, stdio: ["ignore", "pipe", "pipe"] }) }; }
  catch (e) { return { code: e.status ?? 1, out: `${e.stdout ?? ""}${e.stderr ?? ""}` }; }
};

async function setup() {
  const portalProc = spawnMini("portal", ["portal", "--data", join(tmpRoot, "portal-data"), "--listen", `127.0.0.1:${portalPort}`], join(tmpRoot, "portal-home"), { MINI_PORTAL_RATE_LIMIT: "off" }); // off on purpose: the throttle under test is the host's, so a 429 can never come from the accounts server's own limiter
  await startedWith(portalProc, /Mini portal running at/);
  const setupCode = secret(/Setup code:\s*([A-Z0-9-]{20,})/.exec(portalProc.log)?.[1]);
  must(setupCode, "the accounts server printed no setup code");
  const reg = await portal("POST", "/auth/register", null, { email: EMAIL, name: "E2E", password: PW, setupCode });
  userToken = secret(reg.token);
  must(userToken, "registering returned no token");

  gatewayPort = await freePort();
  const hostPort = await freePort();
  const profile = join(tmpRoot, "host", "profile");
  mkdirSync(profile, { recursive: true });
  const p = spawnMini("host", ["serve", "--dev", "--port", String(hostPort), "--profile", profile], join(tmpRoot, "host"));
  await startedWith(p, /Mini host running/);
  const url = `http://127.0.0.1:${hostPort}`;
  const shell = secret((await (await fetch(`${url}/api/v1/dev/shell-token`)).json()).token);
  host = { p, url, shell, profile };
  const account = (await hostCall("POST", "/api/v1/accounts", { portalUrl, email: EMAIL, password: PW })).json;
  accountId = account.id;
  must(accountId, "connecting the host to the accounts server returned no account id", account);

  // The deployer's HTTPS proxy: a TLS server on a free port that forwards to the gateway with Host unchanged.
  const { key, cert } = selfSigned("localhost");
  edge = await startEdge({ target: { host: "127.0.0.1", port: gatewayPort }, key, cert });
  publicHost = `localhost:${edge.port}`;
  publicUrl = `https://${publicHost}`;

  const cfg = (await hostCall("GET", "/api/v1/relay")).json.config;
  await hostCall("PUT", "/api/v1/relay", { ...cfg, mode: "direct", publicUrl, signInAccount: accountId, originPort: gatewayPort });
  await hostCall("POST", "/api/v1/relay/start", {});
  await until("the direct Relay to run", async () => {
    const s = (await hostCall("GET", "/api/v1/relay")).json.status;
    if (s.state === "error") throw Object.assign(new Error(`relay error: ${redact(s.error ?? "")}`), { fatal: true });
    return s.state === "running";
  }, 30000, 200);
  deviceCount = await deviceTotal();
}

const chromeArgs = ["--no-sandbox", "--ignore-certificate-errors"];
/** Console lines every session on this build shows, pairing link or sign-in alike (checked against a `mini relay pair` session on the same binary):
 *  the browser asking for /favicon.ico (the gateway has none) and the shell asking /api/v1/relay, which is 403 through the gateway on purpose (check 4). */
const KNOWN_RESOURCE_NOISE = [
  { path: "/favicon.ico", status: /\b(401|404)\b/ },
  { path: "/api/v1/relay", status: /\b403\b/ },
];
const isKnownNoise = (text, url) => text.startsWith("Failed to load resource:") && KNOWN_RESOURCE_NOISE.some((n) => url && new URL(url).pathname === n.path && n.status.test(text));

/** What the page reports about itself: uncaught errors, console errors, and any message about Content-Security-Policy. */
function watchPage(page) {
  const problems = [];
  page.on("pageerror", (e) => problems.push(`pageerror: ${e.message ?? e}`));
  page.on("console", (m) => {
    const text = m.text();
    if ((m.type() === "error" || /Content[- ]Security[- ]Policy|Refused to/i.test(text)) && !isKnownNoise(text, m.location()?.url)) problems.push(`console.${m.type()}: ${text}${m.location()?.url ? ` (${m.location().url})` : ""}`);
  });
  return problems;
}
async function newVisitor() {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, ignoreHTTPSErrors: true });
  const page = await context.newPage();
  const problems = watchPage(page); // attached before any navigation
  page.setDefaultTimeout(15000);
  return { context, page, problems };
}
const signInPage = async (page) => {
  await page.goto(`${publicUrl}/`, { waitUntil: "domcontentloaded" });
  await page.locator("#email").waitFor({ state: "visible", timeout: 20000 });
};
const fillAndSubmit = async (page, password) => {
  await page.locator("#email").fill(EMAIL);
  await page.locator("#password").fill(password);
  await page.locator("#signin-go").click();
};

let failed = false;
try {
  await setup();
  console.log(`direct Relay at ${publicUrl} -> 127.0.0.1:${gatewayPort}; accounts server ${portalUrl}`);
  const { chromium } = await import("playwright-core");
  browser = await chromium.launch({ executablePath: CHROME, args: chromeArgs, headless: true });
  let session = null;

  await check("a wrong password is refused with 401 and the page shows the refusal", async () => {
    const r = await login(EMAIL, WRONG);
    must(r.status === 401 && r.json?.error?.code === "denied", `API: ${r.status} ${redact(r.text).slice(0, 200)}`);
    must(r.json.error.message === "Email or password is incorrect.", "refusal text", r.json);
    must(!r.cookie, "a refused sign-in set a cookie");
    const { page, context } = await newVisitor();
    await signInPage(page);
    await fillAndSubmit(page, WRONG);
    await page.locator("#signin-status", { hasText: "Email or password is incorrect." }).waitFor({ timeout: 15000 });
    const held = (await context.cookies(publicUrl)).map((k) => k.name);
    must(!held.includes("__Host-mini-relay"), "the browser holds a session cookie after a wrong password", held);
    must(await page.locator("#connected").isHidden(), "the connected panel shows after a wrong password");
    must((await page.locator("#password").inputValue()) === "", "the password field keeps the wrong password");
    return { status: r.status };
  });

  await check("the right password opens the full shell in Chrome", async () => {
    const { page, context, problems } = await newVisitor();
    await signInPage(page);
    await fillAndSubmit(page, PW);
    await page.locator("#connected:not([hidden])").waitFor({ timeout: 30000 });
    must(/Full access/.test(await page.locator("#scope").textContent()), "scope is not Full access");
    await page.click('a:has-text("Open full Mini")');
    await page.getByRole("complementary", { name: "Sidebar" }).waitFor({ timeout: 30000 });
    // From the start of the sign-in page load to the loaded shell: no uncaught page error, no console error, no CSP violation.
    must(problems.length === 0, `${problems.length} page problem(s) during sign-in and shell load: ${problems.join(" | ")}`, problems);
    must(new URL(page.url()).origin === publicUrl, `the shell is not on the public address: ${new URL(page.url()).origin}`);
    const cookies = await context.cookies(publicUrl);
    const c = cookies.find((k) => k.name === "__Host-mini-relay");
    must(c?.secure && c.httpOnly, "no secure HttpOnly __Host-mini-relay cookie", cookies.map((k) => k.name));
    secret(c.value);
    session = `${c.name}=${c.value}`;
    const st = await asSession(session, "/api/v1/status");
    must(st.status === 200, `the session cannot call the host: ${st.status}`);
    return { cookie: "__Host-mini-relay", secure: c.secure, httpOnly: c.httpOnly };
  });

  await check("a request straight to the gateway, a wrong Host and a wrong Origin are refused, and none of them signs in", async () => {
    const body = { email: EMAIL, password: PW, deviceName: "e2e" };
    const straight = await direct("GET", "/");
    must(straight.status === 403, `GET / on 127.0.0.1:${gatewayPort}: ${straight.status}`);
    const straightLogin = await direct("POST", "/_relay/login", { body, headers: { origin: `http://127.0.0.1:${gatewayPort}` } });
    must(straightLogin.status === 403 && !straightLogin.cookie, `POST /_relay/login on loopback: ${straightLogin.status} cookie=${Boolean(straightLogin.cookie)}`);
    const wrongHost = await direct("POST", "/_relay/login", { body, headers: { host: "evil.example", origin: publicUrl } });
    must(wrongHost.status === 403 && !wrongHost.cookie, `wrong Host: ${wrongHost.status} cookie=${Boolean(wrongHost.cookie)}`);
    const wrongHostSameName = await direct("POST", "/_relay/login", { body, headers: { host: "localhost", origin: publicUrl } });
    must(wrongHostSameName.status === 403 && !wrongHostSameName.cookie, `Host without the port: ${wrongHostSameName.status}`);
    const wrongOrigin = await viaProxy("POST", "/_relay/login", { body, headers: { origin: "https://evil.example" } });
    must(wrongOrigin.status === 403 && !wrongOrigin.cookie, `wrong Origin: ${wrongOrigin.status} cookie=${Boolean(wrongOrigin.cookie)}`);
    return { straight: straight.status, straightLogin: straightLogin.status, wrongHost: wrongHost.status, wrongHostPortless: wrongHostSameName.status, wrongOrigin: wrongOrigin.status };
  });

  await check("/api/v1/relay is 403 through the gateway, with and without the full session", async () => {
    must(session, "no session from the earlier sign-in");
    const a = await viaProxy("GET", "/api/v1/relay", { cookie: session });
    const b = await viaProxy("PUT", "/api/v1/relay", { cookie: session, body: { mode: "quick" } });
    const c = await viaProxy("GET", "/api/v1/relay");
    must(a.status === 403 && b.status === 403, `with the session: GET ${a.status}, PUT ${b.status}`);
    must(c.status === 403 || c.status === 401, `without a session: ${c.status}`);
    return { get: a.status, put: b.status, anonymous: c.status };
  });

  await check("a signed-in browser cannot disconnect the account through the gateway", async () => {
    must(session, "no session from the earlier sign-in");
    const r = await viaProxy("DELETE", `/api/v1/accounts/${accountId}`, { cookie: session });
    must(r.status === 403, `DELETE /api/v1/accounts/{id} with the session: ${r.status}`);
    const list = (await hostCall("GET", "/api/v1/accounts")).json;
    must(Array.isArray(list) && list.some((a) => a.id === accountId), "the account is gone after the refused DELETE", list);
    return { delete: r.status, stillConnected: true };
  });

  let lockedAt = 0;
  await check("six wrong passwords end in 429 with Retry-After, and the right password is held back too", async () => {
    const seen = [];
    for (let i = 0; i < 6; i++) { const r = await login(EMAIL, WRONG); seen.push(r.status); }
    must(seen.slice(0, 5).every((s) => s === 401) && seen[5] === 429, `statuses ${seen.join(",")}`);
    lockedAt = Date.now();
    const held = await login(EMAIL, PW);
    must(held.status === 429 && !held.cookie, `the right password during the wait: ${held.status} cookie=${Boolean(held.cookie)}`);
    const retryHeader = Number(held.headers["retry-after"]);
    // The host's own shape (error.code "throttled" and body retryAfter); the accounts server's limiter answers `rate_limited` with detail.retryAfterSec.
    must(held.json?.error?.code === "throttled" && retryHeader > 0 && retryHeader <= 900, `throttled response`, { header: held.headers["retry-after"], body: held.json });
    must(Number(held.json.error.retryAfter) > 0 && Math.abs(Number(held.json.error.retryAfter) - retryHeader) <= 2, "body retryAfter does not match the header", held.json);
    return { statuses: seen, retryAfter: retryHeader };
  });

  await check("the page tells the person how long to wait", async () => {
    const { page } = await newVisitor();
    await signInPage(page);
    await fillAndSubmit(page, PW);
    await page.locator("#signin-status", { hasText: /Too many attempts\. Try again in \d+ (min \d+ )?s\./ }).waitFor({ timeout: 15000 });
    must(await page.locator("#signin-go").isDisabled(), "the Sign in button is enabled during the wait");
    must(await page.locator("#connected").isHidden(), "the connected panel shows during the wait");
    return { text: await page.locator("#signin-status").textContent() };
  });

  await check("a `mini relay pair` code still opens a session during the lockout", async () => {
    must(Date.now() - lockedAt < 25000, "the lockout may already have ended; the check would prove nothing");
    const p = cli("relay", "pair", "--scope", "read-only", "--json");
    must(p.code === 0, `relay pair: exit ${p.code} ${redact(p.out).slice(0, 200)}`);
    const token = /mpair_[A-Za-z0-9_-]+/.exec(p.out)?.[0];
    must(token, "no pairing code in the CLI output");
    secret(token);
    const r = await viaProxy("POST", "/_relay/session", { body: { token, deviceName: "e2e-pair" } });
    must(r.status === 200 && r.json?.session?.scope === "read-only" && r.cookie.startsWith("__Host-mini-relay="), `redeem: ${r.status} ${redact(r.text).slice(0, 200)}`);
    secret(r.cookie.split("=").slice(1).join("="));
    const st = await asSession(r.cookie, "/api/v1/status");
    must(st.status === 200, `the paired session cannot call the host: ${st.status}`);
    must(Date.now() - lockedAt < 30000, "the lockout ended before the session was proven");
    return { scope: r.json.session.scope };
  });

  await check("the accounts server lists no new device after all of the sign-ins", async () => {
    const now = await deviceTotal();
    must(deviceCount >= 1 && now === deviceCount, `devices before ${deviceCount}, after ${now}`);
    return { devices: now };
  });

  failed = checks.some((c) => c.status !== "ok");
} catch (e) {
  failed = true;
  console.log(`FAIL   setup or run\n         ${redact(e.message ?? e).slice(0, 800)}\n${redact(procs.map((p) => `--- ${p.label}\n${p.log.slice(-600)}`).join("\n")).slice(0, 2400)}`);
  checks.push({ name: "setup or run", status: "fail", message: redact(e.message ?? e) });
} finally {
  await cleanup();
  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, "report.json"), `${JSON.stringify({ binary, publicUrl, checks }, null, 2)}\n`);
}
console.log(failed ? `\nFAILED (report: ${join(outDir, "report.json")})` : `\nall ${checks.length} checks passed (report: ${join(outDir, "report.json")})`);
process.exit(failed ? 1 : 0);
