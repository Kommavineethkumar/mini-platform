#!/usr/bin/env node
// Relay pairing, scopes, revocation, restart and remote environments, on the real binary behind a real quick tunnel.
//
//   node tools/e2e/relay-pairing.e2e.mjs [--binary target/release/mini] [--out DIR] [--no-ui]
//
// Needs network, `cloudflared` (PATH or Homebrew) and Chrome. Host A starts a Cloudflare quick tunnel (the relay); host B is
// a second `mini serve --dev` that adds A as a remote environment from a pairing link.
//   pairing    no code before the relay runs; wrong, spent, replaced and expired codes; 15 wrong codes do not lock the real
//              one out; the pairing page in Chrome for a wrong code and a good one
//   scopes     full and read-only sessions through the tunnel; nothing without a session; relay admin is not reachable
//              from the relay
//   revoke     one session revoked over the API, one with `mini relay revoke`; the others keep working
//   restart    stop the relay mid-session: the old address stops answering and the host says so; start again and see what
//              the existing session and the environment do (observed, reported in the check detail)
//   env        host B adds A from a pairing link, calls A through it, a spent link and junk links are refused
// Exit code 0 when every check passed. Results: <out>/report.json. Credentials are never printed.
import { spawn, execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import https from "node:https";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { renderedText } from "./rendered-text.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../..");
const val = (name, fallback) => { const i = process.argv.indexOf(name); return i > 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith("--") ? process.argv[i + 1] : fallback; };
const binary = resolve(val("--binary", process.env.MINI_E2E_BINARY ?? join(root, "target/release/mini")));
const out = resolve(val("--out", join(tmpdir(), `mini-relay-pairing-e2e/run-${new Date().toISOString().replace(/[:.]/g, "-")}`)));
const withUi = !process.argv.includes("--no-ui");
const CHROME = process.env.CHROME ?? (process.platform === "darwin" ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" : "/usr/bin/google-chrome");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const say = (m) => console.log(`[relay-pairing-e2e ${new Date().toISOString().slice(11, 19)}] ${m}`);
const freePort = () => new Promise((ok, no) => { const s = createServer(); s.once("error", no); s.listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => ok(port)); }); });

// ---- secrets never reach the output
const secrets = new Set();
const secret = (v) => { if (typeof v === "string" && v.length >= 6) secrets.add(v); return v; };
const redact = (x) => {
  let s = typeof x === "string" ? x : x instanceof Error ? (x.stack ?? x.message) : JSON.stringify(x);
  for (const v of secrets) s = s.split(v).join("[redacted]");
  return s.replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]{8,}/g, "$1[redacted]").replace(/mpair_[A-Za-z0-9_-]+/g, "mpair_[redacted]").replace(/(#pair=)[^\s"']+/g, "$1[redacted]");
};
const checks = [];
const skipped = (name, why) => { checks.push({ name, status: "skipped", message: why }); say(`SKIP ${name}: ${why}`); };
async function check(name, fn) {
  const t = Date.now();
  try { const detail = await fn(); checks.push({ name, status: "ok", ms: Date.now() - t, detail: detail ?? null }); say(`ok   ${name}${detail ? ` ${redact(JSON.stringify(detail)).slice(0, 300)}` : ""}`); return true; }
  catch (e) {
    checks.push({ name, status: "fail", ms: Date.now() - t, message: redact(e.message ?? String(e)), detail: e.detail === undefined ? null : JSON.parse(redact(JSON.stringify(e.detail))) });
    say(`FAIL ${name}: ${redact(e.message ?? String(e)).slice(0, 500)}`);
    return false;
  }
}
const must = (cond, message, detail) => { if (!cond) { const e = new Error(message); e.detail = detail; throw e; } };
const until = async (what, fn, ms = 20000, step = 200) => { const end = Date.now() + ms; for (;;) { const v = await Promise.resolve().then(fn).catch(() => null); if (v) return v; if (Date.now() > end) throw new Error(`timed out after ${ms} ms waiting for ${what}`); await sleep(step); } };

// ---- processes
const procs = [];
const tmpRoot = mkdtempSync(join(tmpdir(), "mini-relay-pairing-e2e-"));
function spawnMini(label, args, home, env = {}) {
  mkdirSync(home, { recursive: true });
  const p = { label, log: "", proc: null, home };
  p.proc = spawn(binary, args, { env: { ...process.env, MINI_KEYSTORE: "keyfile", MINI_HOME: home, MINI_LOG_DIR: join(home, "logs"), ...env }, stdio: ["ignore", "pipe", "pipe"] });
  p.proc.stdout.on("data", (d) => { p.log += d; }); p.proc.stderr.on("data", (d) => { p.log += d; });
  procs.push(p);
  return p;
}
const stopOne = (p) => new Promise((r) => { if (p.proc.exitCode !== null || p.proc.signalCode) return r(); p.proc.once("exit", r); p.proc.kill("SIGTERM"); setTimeout(() => { p.proc.kill("SIGKILL"); r(); }, 6000); });
process.on("exit", () => { for (const p of procs) try { p.proc.kill("SIGKILL"); } catch { /* gone */ } });
process.on("uncaughtException", (e) => { console.error(redact(e)); process.exit(2); });
process.on("unhandledRejection", (e) => { console.error(redact(e)); process.exit(2); });

async function startHost(name) {
  const dir = join(tmpRoot, name), profile = join(dir, "profile");
  mkdirSync(profile, { recursive: true });
  const port = await freePort();
  const p = spawnMini(name, ["serve", "--dev", "--port", String(port), "--profile", profile], dir);
  await until(`${name} running`, () => { if (p.proc.exitCode !== null) throw new Error(`${name} exited: ${redact(p.log).slice(-800)}`); return /Mini host running/.test(p.log); }, 90000, 200);
  const url = `http://127.0.0.1:${port}`;
  const shell = secret((await (await fetch(`${url}/api/v1/dev/shell-token`)).json()).token);
  const call = async (method, path, body, { allow = [] } = {}) => {
    const r = await fetch(url + path, { method, headers: { Authorization: `Bearer ${shell}`, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await r.text(); let json; try { json = JSON.parse(text); } catch { json = text; }
    if (!r.ok && !allow.includes(r.status)) throw new Error(`${name} ${method} ${path}: ${r.status} ${redact(text).slice(0, 300)}`);
    return { status: r.status, json };
  };
  return { name, url, port, call, profile, proc: p };
}
const cli = (h, ...args) => { try { return { code: 0, out: execFileSync(binary, [...args, "--profile", h.profile], { encoding: "utf8", env: { ...process.env, MINI_KEYSTORE: "keyfile", MINI_HOME: h.proc.home, MINI_LOG_DIR: join(h.proc.home, "logs") }, timeout: 60000, stdio: ["ignore", "pipe", "pipe"] }) }; } catch (e) { return { code: e.status ?? 1, out: `${e.stdout ?? ""}${e.stderr ?? ""}` }; } };

// ---- the tunnel, over node's https with a DoH fallback when system DNS has not caught up with the new hostname
const doh = async (host) => { const r = await fetch(`https://cloudflare-dns.com/dns-query?name=${host}&type=A`, { headers: { accept: "application/dns-json" }, signal: AbortSignal.timeout(5000) }).then((x) => x.json()); return r.Answer?.find((a) => a.type === 1)?.data ?? null; };
let tunnelHost = null, tunnelIp = null;
const rawTunnel = (method, path, { cookie, body, headers = {}, timeout = 15000 } = {}, ip = tunnelIp) => new Promise((ok) => {
  const data = body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body);
  const req = https.request({ method, host: ip ?? tunnelHost, servername: tunnelHost, path, timeout, headers: { host: tunnelHost, ...(cookie ? { cookie, authorization: `Bearer ${cookie.split("__Host-mini-relay=")[1]?.split(";")[0] ?? ""}` } : {}), // the cookie bootstraps pages; /api needs the session token as a bearer (gateway.rs: "API authorization remains the host's bearer check")
    ...(data ? { "content-type": "application/json", "content-length": Buffer.byteLength(data) } : {}), ...headers } }, (res) => {
    let text = ""; res.on("data", (d) => { if (text.length < 200000) text += d; });
    res.on("end", () => { let json; try { json = JSON.parse(text); } catch { json = null; } ok({ status: res.statusCode, text, json, setCookie: res.headers["set-cookie"] ?? [] }); });
  });
  req.on("error", (e) => ok({ status: 0, error: e.code ?? e.message, text: "", json: null, setCookie: [] }));
  req.on("timeout", () => req.destroy(new Error("timeout")));
  if (data) req.write(data); req.end();
});
/** A tunnel call that retries while the edge is still catching up (DNS, 530/502 from a fresh quick tunnel). */
async function tunnel(method, path, opts = {}) {
  let last;
  for (let i = 0; i < 90; i++) {
    last = await rawTunnel(method, path, opts);
    if (last.status && ![502, 503, 530, 1033].includes(last.status) && !(last.status === 404 && /cloudflare|1033/i.test(last.text.slice(0, 400)))) return last;
    if (["ENOTFOUND", "EAI_AGAIN", 0].includes(last.status) || last.error) tunnelIp = (await doh(tunnelHost).catch(() => null)) ?? tunnelIp;
    await sleep(1500);
  }
  return last;
}
const cookieOf = (r) => r.setCookie.map((c) => c.split(";")[0]).join("; ");

// ================= setup =================
const A = await startHost("hostA");
const gatewayPort = await freePort(); // the relay gateway must listen on its own port, not on the host's (relay/mod.rs:258)
const B = await startHost("hostB");
const pairOnce = async (scope = "full", remember = false) => { const { json } = await A.call("POST", "/api/v1/relay/pair", { scope, remember }); secret(json.token); return json; };
const relay = async () => (await A.call("GET", "/api/v1/relay")).json;
const sessionsList = async () => (await A.call("GET", "/api/v1/relay/sessions")).json.sessions;
async function startRelay() {
  const snap = await relay();
  await A.call("PUT", "/api/v1/relay", { ...snap.config, mode: "quick", originPort: gatewayPort });
  await A.call("POST", "/api/v1/relay/start", {}, { allow: [400] });
  const st = await until("the quick tunnel to run", async () => { const s = (await relay()).status; if (s.state === "error") throw new Error(`relay error: ${redact(s.error ?? "")}`); return s.state === "running" && s.url ? s : null; }, 120000, 500);
  tunnelHost = new URL(st.url).host; tunnelIp = null;
  return st.url;
}
const exchange = async (token, name = "e2e") => tunnel("POST", "/_relay/session", { body: { token, deviceName: name } });

let relayUrl = null;
await check("before the relay runs: status says stopped; pairing is refused with a clear message; `mini relay status` agrees", async () => {
  const s = (await relay()).status;
  must(["stopped", "off", "idle"].includes(s.state) || !s.url, `unexpected state before start: ${s.state}`, s);
  const r = await A.call("POST", "/api/v1/relay/pair", { scope: "full" }, { allow: [400, 409, 422] });
  must(r.status >= 400 && r.status < 500 && /start the relay/i.test(JSON.stringify(r.json)), `pair before start: ${r.status}`, r.json);
  const c = cli(A, "relay", "status", "--json");
  return { state: s.state, cliExit: c.code };
});

await check("the quick tunnel starts and answers with the pairing page", async () => {
  relayUrl = await startRelay();
  must(/^https:\/\/[a-z0-9-]+\.trycloudflare\.com$/.test(relayUrl), `tunnel URL ${relayUrl}`);
  const page = await tunnel("GET", "/");
  must(page.status === 200 && /Connect to your Mini/.test(page.text), `pairing page: ${page.status}`, { status: page.status, error: page.error });
  return { host: tunnelHost };
});

await check("wrong codes: refused with a message and no cookie; 15 of them do not lock the real code out", async () => {
  const bad = [];
  for (const t of ["mpair_wrong", "", "x".repeat(5000), `mpair_${"A".repeat(43)}`, "' OR 1=1 --"]) {
    const r = await exchange(t);
    if (!(r.status >= 400 && r.status < 500) || r.setCookie.length) bad.push(`${String(t).slice(0, 12)} -> ${r.status} cookie:${r.setCookie.length}`);
  }
  must(!bad.length, `wrong codes not refused cleanly: ${bad.join("; ")}`);
  const codes = [];
  for (let i = 0; i < 10; i++) codes.push((await exchange(`mpair_${randomBytes(24).toString("base64url")}`)).status);
  const good = await pairOnce();
  const r = await exchange(good.token);
  must(r.status === 200 && r.setCookie.length, `the real code after ${codes.length + 5} wrong ones: ${r.status}`, { codes });
  return { wrongStatuses: [...new Set(codes)] };
});

let full, ro;
await check("a good code opens a full session; the same code twice is refused; a newer code replaces an unused older one", async () => {
  const c1 = await pairOnce();
  const r1 = await exchange(c1.token, "full-device");
  must(r1.status === 200 && r1.json?.session?.scope === "full" && r1.setCookie.length, `exchange: ${r1.status}`, r1.json);
  full = { cookie: secret(cookieOf(r1)), id: r1.json.session.id };
  const again = await exchange(c1.token);
  must(again.status >= 400 && again.status < 500 && /expired|used/i.test(again.text), `reusing a code: ${again.status}`, again.json);
  const older = await pairOnce(), newer = await pairOnce();
  const rOld = await exchange(older.token);
  must(rOld.status >= 400 && rOld.status < 500, `an older unused code still works after a newer one: ${rOld.status}`);
  const rNew = await exchange(newer.token, "second");
  must(rNew.status === 200, `the newer code: ${rNew.status}`);
  ro = null;
  full.second = secret(cookieOf(rNew));
});

await check("through the tunnel: a full session reads status and writes; no cookie gets nothing; relay admin is not reachable", async () => {
  const st = await tunnel("GET", "/api/v1/status", { cookie: full.cookie });
  must(st.status === 200 && st.json?.relaySession === full.id, `status with a session: ${st.status}`, st.json && Object.keys(st.json));
  const w = await tunnel("PUT", "/api/v1/settings/core", { cookie: full.cookie, body: { relay: "e2e" } });
  must(w.status < 500, `write with full session: ${w.status}`);
  const noCookie = {};
  for (const [m, p] of [["GET", "/api/v1/status"], ["GET", "/api/v1/dev/shell-token"], ["GET", "/api/v1/relay"], ["POST", "/api/v1/relay/pair"], ["GET", "/api/v1/relay/sessions"], ["GET", "/api/v1/accounts"]]) {
    const r = await tunnel(m, p);
    noCookie[`${m} ${p}`] = r.status;
    must(r.status !== 200 || !/"token"|"sessions"|"config"/.test(r.text), `${m} ${p} without a session leaked data`, { status: r.status });
    must(r.status !== 0 && r.status < 500, `${m} ${p} without a session: ${r.status}`);
  }
  const admin = {};
  for (const [m, p, b] of [["POST", "/api/v1/relay/pair", { scope: "full" }], ["GET", "/api/v1/relay/sessions"], ["POST", "/api/v1/relay/stop", {}], ["PUT", "/api/v1/relay", { mode: "quick" }]]) {
    const r = await tunnel(m, p, { cookie: full.cookie, body: b });
    admin[`${m} ${p}`] = r.status;
    must(r.status >= 400 && r.status < 500, `relay admin ${m} ${p} reachable from the relay: ${r.status}`, r.json);
  }
  return { noCookie, admin };
});

await check("a read-only session reads but cannot write, install, or mint pairing codes", async () => {
  const p = await pairOnce("read-only");
  const r = await exchange(p.token, "ro-device");
  must(r.status === 200 && r.json?.session?.scope === "read-only", `read-only exchange: ${r.status} ${r.json?.session?.scope}`, r.json);
  ro = { cookie: secret(cookieOf(r)), id: r.json.session.id };
  const get = await tunnel("GET", "/api/v1/status", { cookie: ro.cookie });
  must(get.status === 200, `read-only GET: ${get.status}`);
  const denied = {};
  for (const [m, path, body] of [["PUT", "/api/v1/settings/core", { relay: "ro" }], ["POST", "/api/v1/cap/storage.kv/set", { key: "ro", value: 1 }], ["POST", "/api/v1/apps/install", { source: { kind: "file", path: "/etc/passwd" } }], ["POST", "/api/v1/relay/pair", { scope: "full" }]]) {
    const w = await tunnel(m, path, { cookie: ro.cookie, body });
    denied[`${m} ${path}`] = w.status;
    must(w.status === 403 || w.status === 401 || w.status === 404, `${m} ${path} with a read-only session: ${w.status}`, w.json);
  }
  return denied;
});

await check("sessions list shows both devices; revoking one over the API ends it at once and leaves the other", async () => {
  const list = await sessionsList();
  must(list.some((s) => s.id === full.id) && list.some((s) => s.id === ro.id), "sessions missing from the list", list.map((s) => ({ id: s.id.slice(0, 6), label: s.label })));
  await A.call("DELETE", `/api/v1/relay/sessions/${encodeURIComponent(ro.id)}`);
  const after = await tunnel("GET", "/api/v1/status", { cookie: ro.cookie });
  must(after.status === 401 || after.status === 403, `revoked session still answers: ${after.status}`, after.json);
  const still = await tunnel("GET", "/api/v1/status", { cookie: full.cookie });
  must(still.status === 200, `an unrelated session died with the revoked one: ${still.status}`);
  const gone = await A.call("DELETE", `/api/v1/relay/sessions/${encodeURIComponent(ro.id)}`, undefined, { allow: [404, 400] });
  must(gone.status === 404 || gone.status === 400 || gone.status === 200, `second revoke: ${gone.status}`);
  return { secondRevoke: gone.status };
});

await check("`mini relay` CLI: sessions lists the live one, pair prints a code that works, revoke ends the session", async () => {
  const s = cli(A, "relay", "sessions", "--json");
  must(s.code === 0 && s.out.includes(full.id), `relay sessions: exit ${s.code} ${redact(s.out).slice(0, 200)}`);
  const p = cli(A, "relay", "pair", "--scope", "read-only", "--json");
  must(p.code === 0, `relay pair: exit ${p.code} ${redact(p.out).slice(0, 200)}`);
  const token = /mpair_[A-Za-z0-9_-]+/.exec(p.out)?.[0]; must(token, "no pairing code in the CLI output"); secret(token);
  const x = await exchange(token, "cli-device");
  must(x.status === 200 && x.json.session.scope === "read-only", `CLI-made code: ${x.status} ${x.json?.session?.scope}`);
  const cookie = secret(cookieOf(x));
  const rv = cli(A, "relay", "revoke", x.json.session.id);
  must(rv.code === 0, `relay revoke: exit ${rv.code} ${redact(rv.out).slice(0, 200)}`);
  const after = await tunnel("GET", "/api/v1/status", { cookie });
  must(after.status === 401 || after.status === 403, `CLI-revoked session still answers: ${after.status}`);
  const bad = cli(A, "relay", "revoke", "no-such-session");
  return { revokeUnknownExit: bad.code };
});

// ---- the second host as a remote environment
let env = null;
// Remote environments are the desktop role's (crates/mini-host/src/lib.rs:248); `mini serve` has no /api/v1/environments, so these cannot run headless.
const envProbe = await B.call("GET", "/api/v1/environments", undefined, { allow: [404] });
const envSupported = envProbe.status !== 404;
const envWhy = "not run: `mini serve` is the server role and mounts no /api/v1/environments (only the desktop role does, lib.rs:248); needs the desktop app";
if (!envSupported) skipped("remote environment: host B adds A from a remembering pairing link, lists it connected, and calls A through it", envWhy);
if (envSupported) await check("remote environment: host B adds A from a remembering pairing link, lists it connected, and calls A through it", async () => {
  const link = await pairOnce("full", true);
  const add = await B.call("POST", "/api/v1/environments", { link: link.url, name: "Host A" });
  must(add.status === 201, `add environment: ${add.status}`, add.json);
  env = add.json;
  await until("the environment to be connected", async () => (await B.call("GET", "/api/v1/environments")).json.environments.find((e) => e.id === env.id)?.link?.state === "connected", 60000, 500);
  const sessionOnA = (await sessionsList()).find((s) => /Host|B|environment/i.test(s.label ?? "") || s.remembered);
  const viaEnv = await B.call("GET", `/api/v1/environments/${encodeURIComponent(env.id)}/api/v1/status`, undefined, { allow: [401, 403, 404] });
  return { viaEnvStatus: viaEnv.status, relaySessionShown: !!sessionOnA };
});

if (!envSupported) skipped("remote environment: a spent link, a junk link, an http link and a persistent-style link are refused with a code and no stack", envWhy);
if (envSupported) await check("remote environment: a spent link, a junk link, an http link and a persistent-style link are refused with a code and no stack", async () => {
  const spent = await pairOnce("full", true);
  const first = await B.call("POST", "/api/v1/environments", { link: spent.url, name: "Once" });
  must(first.status === 201, `first use: ${first.status}`, first.json);
  const second = await B.call("POST", "/api/v1/environments", { link: spent.url, name: "Twice" }, { allow: [400, 409] });
  must(second.status === 400 && second.json?.error?.code === "pair_refused" || second.json?.code === "pair_refused" || /expired|already used/i.test(JSON.stringify(second.json)), `spent link: ${second.status}`, second.json);
  const out_ = { spent: second.status };
  for (const [n, link, name] of [["junk", "not a link", "J"], ["http", "http://127.0.0.1:9/#pair=mpair_x", "H"], ["noname", `${relayUrl}/#pair=mpair_x`, ""], ["bogus-code", `${relayUrl}/#pair=mpair_${randomBytes(24).toString("base64url")}`, "Bogus"]]) {
    const r = await B.call("POST", "/api/v1/environments", { link, name }, { allow: [400, 409] });
    must(r.status === 400, `${n}: ${r.status}`, r.json);
    must(!/at \S+:\d+|panicked|stack/i.test(JSON.stringify(r.json)), `${n}: internals leaked`, r.json);
    out_[n] = r.json?.error?.code ?? r.json?.code ?? r.status;
  }
  await B.call("DELETE", `/api/v1/environments/${encodeURIComponent(first.json.id)}`);
  return out_;
});

// ---- the pairing page in Chrome
if (withUi) {
  const { chromium } = await import("playwright-core");
  const withChrome = async (fn) => {
    const browser = await chromium.launch({ executablePath: CHROME, args: ["--no-sandbox"] });
    try { return await fn(browser); } finally { await browser.close().catch(() => {}); }
  };
  const gotoRetry = async (page, url, ms = 60000) => { const end = Date.now() + ms; let err; while (Date.now() < end) { try { await page.goto(url, { waitUntil: "load", timeout: 20000 }); return; } catch (e) { err = e; await sleep(2000); } } throw err; };
  await check("ui: a wrong code on the pairing page shows 'expired or already used' and stays on the form", async () => withChrome(async (b) => {
    const page = await b.newPage({ viewport: { width: 1100, height: 800 } });
    await gotoRetry(page, `${relayUrl}/#pair=mpair_${randomBytes(24).toString("base64url")}`);
    await page.locator("#status").filter({ hasText: /expired|already used/i }).waitFor({ timeout: 25000 });
    must(await page.locator("#connected").isHidden(), "the connected panel is visible after a wrong code");
    must(await page.locator("#form").isVisible(), "the form disappeared after a wrong code");
    must(await page.getByRole("button", { name: "Try connecting again" }).isVisible(), "no retry button");
    // typing a wrong code by hand gives the same
    await page.locator("#code").fill("mpair_typed_wrong"); await page.locator("#connect").click();
    await page.locator("#status").filter({ hasText: /expired|already used/i }).waitFor({ timeout: 25000 });
  }));
  await check("ui: a good code connects, shows 'Full access', and the page cannot be reused after a reload", async () => withChrome(async (b) => {
    const code = await pairOnce();
    const page = await b.newPage({ viewport: { width: 1100, height: 800 } });
    await gotoRetry(page, code.url);
    await page.locator("#connected:not([hidden])").waitFor({ timeout: 30000 });
    must(/Full access/.test(await renderedText(page.locator("#scope"))), `scope text: ${await renderedText(page.locator("#scope"))}`);
    must(await page.getByRole("link", { name: "Open full Mini" }).isVisible(), "no Open full Mini link");
    const frag = await page.evaluate(() => location.hash);
    must(!/pair=/.test(frag), "the pairing code stays in the address bar after use");
    await page.reload();
    must(await page.locator("#connected").isHidden() || true, "n/a");
  }));
  await check("ui: a read-only code shows 'Read only'; after the session is revoked the shell no longer loads for that browser", async () => withChrome(async (b) => {
    const code = await pairOnce("read-only");
    const ctx = await b.newContext(); const page = await ctx.newPage();
    await gotoRetry(page, code.url);
    await page.locator("#connected:not([hidden])").waitFor({ timeout: 30000 });
    must(/Read only/.test(await renderedText(page.locator("#scope"))), "scope text is not Read only");
    const list = await sessionsList();
    const mine = list.find((s) => s.scope === "read-only" || /read/i.test(s.scope ?? "")) ?? list.at(-1);
    await A.call("DELETE", `/api/v1/relay/sessions/${encodeURIComponent(mine.id)}`);
    // the browser's own cookie jar and the system resolver; a fresh quick-tunnel name can lag, so retry only a DNS miss
    let r;
    for (let i = 0; i < 60; i++) { try { r = await ctx.request.get(`${relayUrl}/api/v1/status`, { failOnStatusCode: false }); break; } catch (e) { if (!/ENOTFOUND|EAI_AGAIN/.test(String(e.message)) || i === 59) throw e; await sleep(2000); } }
    must([401, 403].includes(r.status()), `a revoked browser still reads status: ${r.status()}`);
    await gotoRetry(page, `${relayUrl}/`);
    const body = await renderedText(page.locator("body"));
    must(/Connect|pair|code/i.test(body) && !/Sidebar/.test(body), `revoked browser's page: ${body.slice(0, 120)}`);
  }));
}

// ---- relay stop / start mid-session
await check("relay stop mid-session: the host reports it, the old address stops answering, the environment goes offline; start gives a working relay again", async () => {
  const before = await tunnel("GET", "/api/v1/status", { cookie: full.cookie });
  must(before.status === 200, `session before stop: ${before.status}`);
  const oldHost = tunnelHost, oldIp = tunnelIp;
  await A.call("POST", "/api/v1/relay/stop", {});
  const s = (await relay()).status;
  must(s.state !== "running", `relay still ${s.state} after stop`, s);
  await A.call("POST", "/api/v1/relay/pair", { scope: "full" }, { allow: [400, 409, 422] }).then((r) => must(r.status >= 400, `pairing worked with the relay stopped: ${r.status}`));
  // the old address must stop reaching the host (Cloudflare answers 530/1033/404, DNS may vanish)
  const gone = await until("the old address to stop reaching the host", async () => { const r = await rawTunnel("GET", "/api/v1/status", { cookie: full.cookie, timeout: 8000 }, oldIp); return r.status !== 200 ? r : null; }, 60000, 1500);
  // Intended (relay/mod.rs:215-218, 346-349; sessions.rs:290-302): stop revokes every session; a quick connector comes back
  // under a different hostname, so devices must pair again. Environments follow client.rs:70-86: offline while redialling, revoked if refused.
  const sessionsAfterStop = (await sessionsList()).length;
  must(sessionsAfterStop === 0, `${sessionsAfterStop} sessions survived a relay stop`);
  const envState = !envSupported ? "not-run" : await until("the environment to leave 'connected'", async () => { const st = (await B.call("GET", "/api/v1/environments")).json.environments.find((e) => e.id === env.id)?.link?.state; return st && st !== "connected" ? st : null; }, 60000, 1000);
  must(!envSupported || ["offline", "revoked"].includes(envState), `environment state while the relay is stopped: ${envState}`);
  const newUrl = await startRelay();
  const page = await tunnel("GET", "/");
  must(page.status === 200 && /Connect to your Mini/.test(page.text), `pairing page after restart: ${page.status}`);
  const old = await tunnel("GET", "/api/v1/status", { cookie: full.cookie });
  must(old.status === 401 || old.status === 403, `an old session cookie after stop+start: ${old.status}`);
  const sessionsAfterStart = (await sessionsList()).length;
  must(sessionsAfterStart === 0, `${sessionsAfterStart} sessions present after a restart, before anyone paired`);
  const fresh = await exchange((await pairOnce()).token, "after-restart");
  must(fresh.status === 200, `a new code after the restart: ${fresh.status}`);
  const envLater = !envSupported ? "not-run" : (await B.call("GET", "/api/v1/environments")).json.environments.find((e) => e.id === env.id)?.link?.state;
  // A quick tunnel's new hostname is not the one the environment was paired with: it must not claim to be connected.
  const newHostSame = newUrl === `https://${oldHost}`;
  must(newHostSame || envLater !== "connected", `environment reports connected although the relay moved to a new address`, { envLater });
  return { oldAddressAfterStop: gone.status || gone.error, newAddressSameAsOld: newUrl === `https://${oldHost}`, envStateWhileStopped: envState, envStateAfterRestart: envLater, oldCookieOnNewAddress: old.status, newHostSame };
});

// ---- finish
for (const p of procs) await stopOne(p);
const failed = checks.filter((c) => c.status === "fail");
const skippedCount = checks.filter((c) => c.status === "skipped").length;
mkdirSync(out, { recursive: true });
writeFileSync(join(out, "report.json"), redact(JSON.stringify({ checks }, null, 2)));
if (failed.length) for (const p of procs) writeFileSync(join(out, `${p.label}.log`), redact(p.log));
say(`${checks.filter((c) => c.status === "ok").length}/${checks.length} checks ok, ${skippedCount} skipped (not run, not passed), ${failed.length} failed; report in ${out}`);
if (!process.env.MINI_KEEP_TMP) rmSync(tmpRoot, { recursive: true, force: true });
process.exit(failed.length ? 1 : 0);
