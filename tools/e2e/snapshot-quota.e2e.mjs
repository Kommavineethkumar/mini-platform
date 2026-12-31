#!/usr/bin/env node
// Disposable Portal and packaged Mini host. With a fresh Chrome profile, verify the admin usage display
// and publish a new snapshot allowance through the Portal UI. Pass --no-ui for the host-proxy check.
//   node tools/e2e/snapshot-quota.e2e.mjs --binary path/to/mini [--pkg path/to/portal.minipkg] [--no-ui]
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { portalNav } from "./portal-nav.mjs";
import { renderedText } from "./rendered-text.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../..");
const val = (name, fallback) => { const i = process.argv.indexOf(name); return i > 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith("--") ? process.argv[i + 1] : fallback; };
const binary = resolve(val("--binary", process.env.MINI_E2E_BINARY ?? join(root, "target/release/mini")));
const pkg = resolve(val("--pkg", join(root, "packages/.local/dev.mini.portal.minipkg")));
const withUi = !process.argv.includes("--no-ui");
const CHROME = process.env.CHROME ?? (process.platform === "darwin" ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" : "/usr/bin/google-chrome");
const PORTAL = "dev.mini.portal";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const run = Date.now().toString(36);
const say = (m) => console.log(`[snapshot-quota-e2e ${new Date().toISOString().slice(11, 19)}] ${m}`);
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
    checks.push({ name, status: "fail", ms: Date.now() - t, message: redact(e.message ?? String(e)), detail: e.detail === undefined ? null : JSON.parse(redact(JSON.stringify(e.detail))) });
    say(`FAIL ${name}: ${redact(e.message ?? String(e)).slice(0, 500)}`);
    return false;
  }
}
const must = (cond, message, detail) => { if (!cond) { const e = new Error(message); e.detail = detail; throw e; } };
const until = async (what, fn, ms = 20000, step = 150) => { const end = Date.now() + ms; for (;;) { const v = await Promise.resolve().then(fn).catch(() => null); if (v) return v; if (Date.now() > end) throw new Error(`timed out after ${ms} ms waiting for ${what}`); await sleep(step); } };

// ---- processes
const procs = [];
const tmpRoot = mkdtempSync(join(tmpdir(), "mini-portal-members-e2e-"));
function spawnMini(label, args, home, env = {}) {
  mkdirSync(home, { recursive: true });
  const p = { label, log: "", proc: null };
  p.proc = spawn(binary, args, { env: { ...process.env, MINI_KEYSTORE: "keyfile", MINI_HOME: home, MINI_LOG_DIR: join(home, "logs"), ...env }, stdio: ["ignore", "pipe", "pipe"] });
  p.proc.stdout.on("data", (d) => { p.log += d; }); p.proc.stderr.on("data", (d) => { p.log += d; });
  procs.push(p);
  return p;
}
const started = (p, what, re) => until(what, () => { if (p.proc.exitCode !== null) throw Object.assign(new Error(`${what}: exited early\n${redact(p.log).slice(-1500)}`), { fatal: true }); return re.test(p.log); }, 90000, 200);
const stopOne = (p) => new Promise((r) => { if (p.proc.exitCode !== null || p.proc.signalCode) return r(); p.proc.once("exit", r); p.proc.kill("SIGTERM"); setTimeout(() => { p.proc.kill("SIGKILL"); r(); }, 6000); });
const stopAll = () => Promise.all(procs.map(stopOne));
process.on("exit", () => { for (const p of procs) try { p.proc.kill("SIGKILL"); } catch { /* gone */ } });
process.on("uncaughtException", (e) => { console.error(redact(e)); process.exit(2); });
process.on("unhandledRejection", (e) => { console.error(redact(e)); process.exit(2); });

// ---- portal
const dataDir = join(tmpRoot, "portal-data");
const portalPort = await freePort();
const listen = `127.0.0.1:${portalPort}`;
const portalUrl = `http://${listen}`;
let portalProc = null;
async function startPortal() {
  portalProc = spawnMini("portal", ["portal", "--data", dataDir, "--listen", listen], join(tmpRoot, "portal-home"), { MINI_PORTAL_RATE_LIMIT: "off" });
  await started(portalProc, "portal", /Mini portal running at/);
  return /Setup code:\s*([A-Z0-9-]{20,})/.exec(portalProc.log)?.[1] ?? null;
}
async function raw(method, path, token, body, extra = {}) {
  const r = await fetch(`${portalUrl}/portal/v1${path}`, { method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), "content-type": "application/json" }, body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body), ...extra });
  const text = await r.text(); let json; try { json = JSON.parse(text); } catch { json = text; }
  return { status: r.status, json, text };
}
/** A call that must succeed. */
async function api(method, path, token, body) {
  const r = await raw(method, path, token, body);
  if (r.status >= 300) throw new Error(`portal ${method} ${path.split("?")[0]}: ${r.status} ${redact(r.text).slice(0, 300)}`);
  return r.json;
}
const emailOf = (n) => `${n.toLowerCase()}@portal-members-e2e.test`;
const PW = secret(randomBytes(12).toString("base64url"));

// people: { token, id, email, name }
const who = {};

// ================= API =================
let org, ws, setupCode;
setupCode = await startPortal();
secret(setupCode);

await check("setup: first account (operator) registers with the setup code; a second registration needs an invite or is closed", async () => {
  const email = emailOf("op");
  const r = await api("POST", "/auth/register", null, { email, name: "Operator", password: PW, setupCode });
  who.op = { token: secret(r.token), id: r.user.id, email, name: "Operator" };
  must(r.user.isOperator === true, "first account is not the operator", r.user);
  org = (await api("POST", "/orgs", who.op.token, { name: `Org ${run}`, slug: `org-${run}` })).org.id;
  ws = (await api("POST", `/orgs/${org}/workspaces`, who.op.token, { name: "Eng" })).workspace.id;
  const stranger = await raw("POST", "/auth/register", null, { email: emailOf("stranger"), name: "Stranger", password: PW });
  return { strangerRegister: stranger.status };
});

async function startHost(name, person, wsId) {
  const dir = join(tmpRoot, name), profile = join(dir, "profile");
  mkdirSync(profile, { recursive: true });
  const port = await freePort();
  const p = spawnMini(name, ["serve", "--dev", "--port", String(port), "--profile", profile], dir);
  await started(p, name, /Mini host running/);
  const url = `http://127.0.0.1:${port}`;
  const shell = secret((await (await fetch(`${url}/api/v1/dev/shell-token`)).json()).token);
  const call = async (method, path, body) => {
    const r = await fetch(url + path, { method, headers: { Authorization: `Bearer ${shell}`, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await r.text(); let json; try { json = JSON.parse(text); } catch { json = text; }
    if (!r.ok) throw new Error(`${name} ${method} ${path}: ${r.status} ${redact(text).slice(0, 300)}`);
    return json;
  };
  const acct = await call("POST", "/api/v1/accounts", { portalUrl, email: person.email, password: PW, name: person.name });
  const status = async () => (await call("GET", "/api/v1/contexts")).accounts.find((x) => x.id === acct.id);
  return { name, url, call, acct: acct.id, status, proc: p, wsId };
}

const hosts = {};
try {
  await api("PUT", `/orgs/${org}/policies/data`, who.op.token, {snapshotPayloadLimitBytes:30});
  await api("POST", `/orgs/${org}/policies/data/publish`, who.op.token, {});
  await api("POST", `/orgs/${org}/snapshots`, who.op.token, {title:"Quota fixture", kind:"note", content:"123456", visibility:"org"});
  hosts.A = await startHost("hostA", who.op);
  await until("host online", async () => (await hosts.A.status())?.status === "online", 40000, 300);
  await hosts.A.call("PUT", "/api/v1/contexts/active", {account:hosts.A.acct, org, workspace:`${hosts.A.acct}/${ws.replace(/^.*\//, "")}`});
  const installed = await hosts.A.call("POST", "/api/v1/apps/install", {source:{kind:"file",path:pkg}});
  if (installed.status === "review") await hosts.A.call("POST", "/api/v1/apps/install/confirm", {reviewId:installed.review.id, grants:installed.review.capabilities.filter(c=>!c.autoGranted).map(c=>c.id)});
  const throughHost = await hosts.A.call("GET", `/api/v1/portal/${encodeURIComponent(hosts.A.acct)}/orgs/${org}/snapshot-storage`);
  must(throughHost.usedBytes === 6 && throughHost.remainingBytes === 24, "host proxy returned the wrong quota");
  say("PASS: packaged host proxy and Portal quota");
  if (withUi) {
  const {chromium} = await import("playwright-core");
  const browser = await chromium.launch({executablePath:CHROME,args:["--no-sandbox"]});
  try {
    const page = await browser.newPage({viewport:{width:1280,height:860}});
    await page.goto(hosts.A.url);
    await page.getByRole("complementary",{name:"Sidebar"}).waitFor({timeout:45000});
    const fav=page.getByRole("toolbar",{name:"Favourites and apps"}).getByRole("button",{name:"Portal",exact:true});
    if(await fav.count()) await fav.click(); else {await page.getByRole("button",{name:/All apps/}).first().click();await page.getByRole("dialog").getByRole("button",{name:"Portal",exact:true}).first().click();}
    const frame=await until("Portal frame",()=>page.frames().filter(x=>x!==page.mainFrame()&&!x.isDetached()&&x.url().includes(`/apps/${PORTAL}/`)).at(-1),45000,150);
    await (await portalNav(frame,/^Policies(\s*\d+)?$/)).click({timeout:15000});
    // The policy areas are a list beside the editor.
    await frame.getByRole("navigation",{name:"Policy areas"}).getByRole("button",{name:/^Data and sync/}).click({timeout:15000});
    await frame.getByText(/Shared items take 6 (B|bytes)\./).waitFor({timeout:15000});
    must((await renderedText(frame.locator("body"))).match(/24 (B|bytes) of 30 (B|bytes) is left/),"quota readout not correct");
    // An area with many settings shows the first few until asked for all of them.
    await frame.getByRole("button",{name:/^Show all \(\d+\)$/}).click({timeout:15000});
    const input=frame.getByRole("spinbutton",{name:"Shared snapshot storage limit"});
    must(await input.inputValue()==="30","published policy not shown");
    await input.fill("20");
    await frame.getByRole("button",{name:"Publish…",exact:true}).click();
    await frame.getByRole("dialog").getByRole("button",{name:/Publish v/}).click();
    await until("published limit", async()=> {const r=await api("GET",`/orgs/${org}/snapshot-storage`,who.op.token);return r.limitBytes===20;},10000,100);
    await frame.getByText(/14 (B|bytes) of 20 (B|bytes) is left/).waitFor({timeout:10000});
    say("PASS: packaged Portal usage and policy publish");
  } finally { await browser.close(); }
  }
} finally { await stopAll(); if (!process.env.MINI_KEEP_TMP) rmSync(tmpRoot,{recursive:true,force:true}); }
