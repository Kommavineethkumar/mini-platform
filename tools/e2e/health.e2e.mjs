// Prompt 49: the operator's service-health console, against a real `mini portal` in an isolated rollout.
//
// One disposable portal (own temp data dir, free localhost port) and nothing else: a real SSE subscriber
// (a Node fetch stream, the same GET /orgs/{org}/events the apps use), a local stub standing in for the model
// provider, and the real backup tool (tools/portal-drill/backup.py). No real services, no network beyond localhost.
// Each failure is made for real and the operator's GET /admin/health must change ONLY that component:
//   1 baseline   everything observed and healthy
//   2 events     the subscriber disconnects            → events: stale (not observed; down is only for a shut-down hub)
//   3 provider   the stub starts refusing requests     → provider: degraded
//   4 backup     the backup report is older than policy → backup: stale
// plus: a planted secret/title/email never appears in the diagnostic export, and a non-operator gets 403.
// The operator screen (apps/portal Server.tsx) renders exactly this endpoint; this scenario does not drive a browser
// because the portal web app only runs inside an installed host shell, which no other scenario here sets up for the portal.
//
//   node tools/e2e/health.e2e.mjs [--binary target/debug/mini]
// Exit code: 0 all ok, 1 a check failed.
import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const val = (name, fallback) => { const i = process.argv.indexOf(name); return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback; };
const binary = resolve(val("--binary", process.env.MINI_E2E_BINARY ?? join(root, "target/debug/mini")));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const say = (m) => console.log(`[health-e2e ${new Date().toISOString().slice(11, 19)}] ${m}`);
const freePort = () => new Promise((ok, no) => { const s = createServer(); s.once("error", no); s.listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => ok(port)); }); });

const SECRET = "sk-ant-api03-HEALTH-E2E-SECRET-7";
const TITLE = "TOPSECRET-HEALTH-E2E-TITLE";
const secrets = new Set([SECRET]);
const redact = (x) => { let s = typeof x === "string" ? x : x instanceof Error ? (x.stack ?? x.message) : JSON.stringify(x); for (const v of secrets) s = s.split(v).join("[redacted]"); return s.replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]{8,}/g, "$1[redacted]").replace(/(Setup code:\s*)\S+/g, "$1[redacted]"); };

const checks = [];
async function check(name, fn) {
  try { await fn(); checks.push({ name, ok: true }); say(`ok   ${name}`); }
  catch (e) { checks.push({ name, ok: false }); say(`FAIL ${name}: ${redact(e.message ?? String(e)).slice(0, 600)}`); }
}
const must = (cond, message) => { if (!cond) throw new Error(message); };
const until = async (what, fn, ms = 20000, step = 100) => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error(`timed out waiting for ${what}`); await sleep(step); } };

const tmpRoot = mkdtempSync(join(tmpdir(), "mini-health-e2e-"));
const data = join(tmpRoot, "portal-data");
const cleanups = [];
let portalUrl = "";

// ---- the portal, for real
async function startPortal() {
  const port = await freePort();
  portalUrl = `http://127.0.0.1:${port}`;
  let log = "";
  const p = spawn(binary, ["portal", "--data", data, "--listen", `127.0.0.1:${port}`], { env: { ...process.env, MINI_HOME: join(tmpRoot, "home"), MINI_KEYSTORE: "keyfile", MINI_LOG_DIR: join(tmpRoot, "logs") }, stdio: ["ignore", "pipe", "pipe"] });
  p.stdout.on("data", (d) => (log += d)); p.stderr.on("data", (d) => (log += d));
  cleanups.push(() => p.kill("SIGTERM"));
  await until("mini portal to start", () => { if (p.exitCode !== null) throw new Error(`mini portal exited early:\n${redact(log).slice(-1500)}`); return /Mini portal running at/.test(log); });
  const code = /Setup code:\s*([A-Z0-9-]{20,})/.exec(log)?.[1];
  must(code, "the portal printed no setup code");
  secrets.add(code);
  return code;
}
async function call(method, path, token, body, headers = {}) {
  const r = await fetch(`${portalUrl}/portal/v1${path}`, { method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), "content-type": "application/json", ...headers }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text(); let json = null; try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: r.status, json };
}
const ok = async (...a) => { const r = await call(...a); must(r.status < 300, `${a[0]} ${a[1]}: ${r.status} ${redact(r.json).slice(0, 300)}`); return r.json; };

// ---- a model provider stub on localhost that can be told to fail
let providerFails = false;
async function startProvider() {
  const port = await freePort();
  const s = createServer((req, res) => {
    req.resume();
    req.on("end", () => {
      if (providerFails) { res.writeHead(503, { "content-type": "application/json" }); return res.end('{"error":"stub down"}'); }
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ id: "m", type: "message", role: "assistant", content: [{ type: "text", text: "ok" }], usage: { input_tokens: 10, output_tokens: 5 } }));
    });
  });
  await new Promise((r) => s.listen(port, "127.0.0.1", r));
  cleanups.push(() => s.close());
  return `http://127.0.0.1:${port}`;
}

// ---- a real collaboration-event subscriber
async function subscribe(org, token) {
  const ctl = new AbortController();
  const r = await fetch(`${portalUrl}/portal/v1/orgs/${org}/events`, { headers: { Authorization: `Bearer ${token}`, Accept: "text/event-stream" }, signal: ctl.signal });
  must(r.status === 200, `event stream: ${r.status}`);
  const reader = r.body.getReader(); let got = "";
  (async () => { try { for (;;) { const { done, value } = await reader.read(); if (done) return; got += Buffer.from(value).toString(); } } catch { /* aborted */ } })();
  await until("the stream's ready event", () => /ready/.test(got));
  return { close: () => ctl.abort() };
}

const comps = (r) => Object.fromEntries(r.components.map((c) => [c.id, c]));
const health = async (tok) => { const r = await call("GET", "/admin/health", tok); must(r.status === 200, `GET /admin/health: ${r.status}`); return r.json; };
/** Everything but `changed` must still read as before; `changed` must read `status`, with workflow, observed time and next check. */
function onlyChanged(before, after, changed, status) {
  const b = comps(before), a = comps(after);
  for (const id of Object.keys(b)) {
    if (id === changed) continue;
    must(a[id].status === b[id].status, `${id} changed from ${b[id].status} to ${a[id].status} when only ${changed} should have`);
  }
  const c = a[changed];
  must(c.status === status, `${changed} reads ${c.status}, wanted ${status}: ${c.detail}`);
  must(typeof c.affectedWorkflow === "string" && c.affectedWorkflow.length > 8, `${changed} names no affected workflow`);
  must(typeof c.nextCheck === "string" && c.nextCheck.length > 8, `${changed} gives no next check`);
  must(Number.isFinite(c.observedAt) && c.observedAt > 0, `${changed} carries no observed time`);
}

async function main() {
  const setupCode = await startPortal();
  const provider = await startProvider();
  const reg = await ok("POST", "/auth/register", null, { email: "operator@health.test", name: "Operator", password: "correct horse", setupCode });
  const op = reg.token; secrets.add(op);
  const org = (await ok("POST", "/orgs", op, { name: "Health Co", slug: "health-co" })).org.id;
  const ws = (await ok("POST", `/orgs/${org}/workspaces`, op, { name: "Engineering" })).workspace.id;
  await ok("PUT", `/orgs/${org}/gateway`, op, { enabled: true, providers: [{ kind: "anthropic", secret: SECRET, baseUrl: provider }], allowedModels: ["claude-sonnet-5"], monthlyBudgetMicros: 50_000_000 });
  await ok("POST", `/workspaces/${ws}/tasks`, op, { title: TITLE, notes: "private notes" });
  const ask = async () => (await call("POST", `/orgs/${org}/gateway/v1/messages`, op, { model: "claude-sonnet-5", max_tokens: 64, messages: [{ role: "user", content: "hello" }] }, { "X-Mini-Workspace": ws })).status;
  const backupPy = join(root, "tools/portal-drill/backup.py");

  let stream, baseline;
  await check("baseline: sign-in, events, provider and backup all observed and healthy", async () => {
    stream = await subscribe(org, op);
    must((await ask()) === 200, "a request through the working provider did not answer");
    execFileSync("python3", [backupPy, data, join(tmpRoot, "backup")]);
    baseline = await health(op);
    for (const c of baseline.components) must(c.status === "healthy", `${c.id} is ${c.status} at baseline: ${c.detail}`);
    must(baseline.overall === "healthy", "overall is not healthy at baseline");
  });
  await check("a non-operator is refused the health report and the export", async () => {
    const m = (await ok("POST", `/orgs/${org}/invites`, op, { email: "member@health.test", role: "member", workspaceIds: [ws] })).token;
    secrets.add(m);
    const joined = await ok("POST", "/auth/register", null, { email: "member@health.test", name: "Member", password: "correct horse", inviteToken: m });
    secrets.add(joined.token);
    must((await call("GET", "/admin/health", joined.token)).status === 403, "a member read /admin/health");
    must((await call("GET", "/admin/health/export", joined.token)).status === 403, "a member read the export");
    must((await call("GET", "/admin/health", null)).status === 401, "an anonymous caller read /admin/health");
  });
  await check("the event subscriber stops: only collaboration events read stale, not down", async () => {
    stream.close();
    const after = await until("events to read stale", async () => { const r = await health(op); return comps(r).events.status === "stale" ? r : null; });
    onlyChanged(baseline, after, "events", "stale");
  });
  await check("the provider starts failing: only the provider degrades", async () => {
    stream = await subscribe(org, op); // a subscriber is back, so events recover and the provider is the only change
    const ref = await health(op);
    must(comps(ref).events.status === "healthy", "events did not recover when a subscriber returned");
    providerFails = true;
    must((await ask()) >= 400, "the failing provider still answered");
    const after = await health(op);
    onlyChanged(ref, after, "provider", "degraded");
    providerFails = false; must((await ask()) === 200, "the provider did not recover"); // the stub heals; the console follows
    for (let i = 0; i < 12; i++) await ask();
    must(comps(await health(op)).provider.status === "healthy", "provider did not return to healthy after good requests");
  });
  await check("a backup older than the policy: only the backup goes stale", async () => {
    const ref = await health(op);
    const taken = Date.now() - 3 * 24 * 3600 * 1000;
    writeFileSync(join(data, "backup-report.json"), JSON.stringify({ takenAt: taken })); // the report format backup.py writes
    const after = await health(op);
    onlyChanged(ref, after, "backup", "stale");
    must(comps(after).backup.lastBackupAt === taken, "lastBackupAt is not the report's time");
    must(after.overall === "attention", "overall does not ask for attention");
    // the operator relaxes the policy to a week, and the same report is healthy again
    await ok("PUT", "/admin/health/policy", op, { backupMaxAgeHours: 24 * 7 });
    must(comps(await health(op)).backup.status === "healthy", "a 3-day-old backup is not healthy under a 7-day policy");
  });
  await check("the diagnostic export holds no planted secret, title, email or setup code", async () => {
    const r = await call("GET", "/admin/health/export", op);
    must(r.status === 200 && r.json.kind === "portal-health-export" && r.json.redacted === true, "no redacted export");
    const text = JSON.stringify(r.json);
    for (const needle of [SECRET, TITLE, "operator@health.test", "member@health.test", "Health Co", "private notes", op, setupCode]) must(!text.includes(needle), "the export leaked a planted value");
  });
  stream?.close();
}

try { await main(); } catch (e) { checks.push({ name: "harness", ok: false }); say(`FAIL harness: ${redact(e.message ?? String(e)).slice(0, 800)}`); }
for (const c of cleanups) { try { c(); } catch { /* already gone */ } }
rmSync(tmpRoot, { recursive: true, force: true });
const failed = checks.filter((c) => !c.ok).length;
say(`${checks.length - failed}/${checks.length} checks ok`);
process.exit(failed ? 1 : 0);
