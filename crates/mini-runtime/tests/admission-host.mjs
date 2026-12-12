// Offline smoke against a freshly built Mini host. Supply the exact candidate binary.
// node crates/mini-runtime/tests/admission-host.mjs /path/to/mini [--baseline]
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { once } from "node:events";

assert(process.argv[2], "supply a candidate binary");
const bin = resolve(process.argv[2]);
const baseline = process.argv.includes("--baseline");
const scratch = mkdtempSync(join(tmpdir(), "mini-admission-"));
const profile = join(scratch, "profile");
const env = {
  HOME: scratch,
  PATH: "/usr/bin:/bin",
  TMPDIR: scratch,
  MINI_HOME: profile,
  MINI_LOG_DIR: join(scratch, "logs"),
  MINI_KEYSTORE: "keyfile",
};
const appA = "dev.test.capacity";
const appB = "dev.test.quick";
const A = "capacity.work.v1";
const B = "quick.work.v1";
const actions = (id) => [{ id, title: id, sideEffect: "local", handler: "worker" }];
const delay = (ms) => new Promise((done) => setTimeout(done, ms));
let proc, out = "", token;
try {
  const net = createServer().listen(0, "127.0.0.1");
  await once(net, "listening");
  const port = net.address().port;
  await new Promise((done) => net.close(done));
  const url = `http://127.0.0.1:${port}/api/v1`;
  const raw = async (path, body, auth = token) => {
    const r = await fetch(url + path, {
      method: body === undefined ? "GET" : "POST",
      headers: { ...(auth ? { Authorization: `Bearer ${auth}` } : {}), "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(20000),
    });
    return { status: r.status, body: await r.json() };
  };
  const ok = async (...args) => {
    const r = await raw(...args);
    assert(r.status >= 200 && r.status < 300, JSON.stringify(r));
    return r.body;
  };
  const install = async (app, action, worker) => {
    const root = join(scratch, app);
    mkdirSync(root);
    writeFileSync(join(root, "worker.js"), worker);
    writeFileSync(join(root, "index.html"), "<!doctype html><title>Fixture</title>");
    writeFileSync(join(root, "manifest.json"), JSON.stringify({
      schema: "mini.app/v1", id: app, name: app, version: "1.0.0", publisher: { id: "fixture", name: "Fixture" },
      entry: { ui: "index.html", worker: "worker.js" },
      views: [{ id: "main", title: "Fixture", slots: ["pane"], default: "pane" }],
      actions: actions(action), capabilities: [{ id: "storage.kv", reason: "Observe fixture state" }],
    }));
    const path = join(scratch, `${app}.minipkg`);
    execFileSync(bin, ["app", "pack", root, "--out", path], { env });
    const result = await ok("/apps/install", { source: { kind: "file", path } });
    if (result.status === "review") await ok("/apps/install/confirm", {
      reviewId: result.review.id, grants: result.review.capabilities.filter((c) => !c.autoGranted).map((c) => c.id),
    });
  };
  proc = spawn(bin, ["serve", "--dev", "--port", String(port), "--profile", profile], { env, stdio: ["ignore", "pipe", "pipe"] });
  proc.stdout.on("data", (x) => { out += x; });
  proc.stderr.on("data", (x) => { out += x; });
  const deadline = Date.now() + 10000;
  while (!out.includes("Mini host running")) {
    assert(proc.exitCode === null && Date.now() < deadline, "host failed to start");
    await delay(25);
  }
  token = (await ok("/dev/shell-token")).token;
  const status = await ok("/data-protection/status");
  if (status.state !== "ready") await ok("/data-protection/setup", { passphrase: "mini p76 disposable fixture" });
  const workspace = (await ok("/local/workspaces", { name: "P76 fixture" })).id;
  await install(appA, A, `export default { async "${A}"({key,hold}, ctx) {
    await ctx.cap("storage.kv", "set", { key, value: "entered" });
    while (hold && !(await ctx.cap("storage.kv", "get", { key:"release" })).value) {
      await new Promise(done => setTimeout(done, 25));
    }
    return key;
  }};`);
  await install(appB, B, `export default { async "${B}"() { return "quick"; } };`);
  const appToken = (await ok(`/apps/${appA}/token`, { view: "main", instance: "p76-fixture", context: { workspace } })).token;
  assert(appToken);
  const kv = (op, args) => ok(`/cap/storage.kv/${op}`, { ...args, context: { workspace } }, appToken);
  const invoke = (action, input) => raw("/actions/invoke", { action, input, context: { workspace } });
  const early = [];
  const held = Array.from({length: 16}, (_, i) => invoke(A, { key: `held-${i}`, hold: true }).then((r) => { early.push(r); return r; }));
  // Attach handlers at once so an early transport error does not become an unhandled rejection.
  const settled = Promise.allSettled(held);
  const startedUntil = Date.now() + 8000;
  while (!(await Promise.all(held.map((_, i) => kv("get", { key: `held-${i}` })))).every((v) => v.value === "entered")) {
    assert.equal(early.length, 0, `workers finished before release: ${JSON.stringify(early.slice(0, 2))}`);
    assert(Date.now() < startedUntil, "workers did not enter");
    await delay(25);
  }
  const extra = await invoke(A, { key: "overflow", hold: false });
  if (baseline) {
    assert.equal(extra.status, 200, JSON.stringify(extra));
    assert.equal((await kv("get", { key: "overflow" })).value, "entered");
  } else {
    assert.equal(extra.status, 429, JSON.stringify(extra));
    assert.equal(extra.body.error.code, "rate_limited");
    assert.match(extra.body.error.message, /Mini is busy/);
    assert.notEqual((await kv("get", { key: "overflow" })).value, "entered");
  }
  const quick = await invoke(B, {});
  assert.equal(quick.status, 200, JSON.stringify(quick));
  assert.equal(quick.body.output, "quick");
  await kv("set", { key: "release", value: true });
  for (const [i, r] of (await settled).entries()) {
    assert.equal(r.status, "fulfilled", JSON.stringify(r));
    assert.equal(r.value.status, 200, JSON.stringify(r));
    assert.equal(r.value.body.output, `held-${i}`);
  }
  const recovery = await invoke(A, { key: "recovered" });
  assert.equal(recovery.status, 200, JSON.stringify(recovery));
  assert.equal(recovery.body.output, "recovered");
  console.log(baseline ? "PASS baseline: 17th call accepted while 16 held; neighbor and recovery passed"
    : "PASS candidate: 16 held, 17th typed HTTP 429 before fixture entry, neighbor completed, all held returned, app A recovered");
} catch (error) {
  console.error(out.slice(-3000));
  throw error;
} finally {
  if (proc && proc.exitCode === null && proc.signalCode === null) {
    const exited = once(proc, "exit");
    proc.kill("SIGTERM");
    await exited;
  }
  rmSync(scratch, { recursive: true, force: true });
}
