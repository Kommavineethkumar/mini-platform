// Reopen disposable local work under three test-only, provider-disabled builds from the same source.
// Run: node tools/e2e/host-range-reopen.e2e.mjs COMPATIBLE NEWER OLDER NOTES_DIST
// Build Mini and mini-host at the exact inclusive 0.1.1-beta.2 and synthetic 0.1.2 / 0.0.1 versions.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const args = process.argv.slice(2);
assert.equal(args.length, 4, "Pass three provider-disabled test builds and a disposable Notes dist.");
const [compatible, newerHost, olderHost, notesDist] = args.map(value => resolve(value));
const scratch = mkdtempSync(join(tmpdir(), "mini-host-range-"));
const profile = join(scratch, "mini-profile");
mkdirSync(profile);
const env = { PATH: "/usr/bin:/bin", HOME: scratch, MINI_HOME: profile, MINI_KEYSTORE: "keyfile", MINI_SHELL_ENV: "0" };
const app = "com.pilot.ranged";
const neighbor = "com.pilot.neighbor";
const cases = [[newerHost, "0.1.2", "host_too_new"], [olderHost, "0.0.1", "host_too_old"]];
const v = "0.1.1-beta.2";
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const encode = encodeURIComponent;
let port, proc, work, personal, layout;
let checks = 0;
const check = (pred, msg) => { assert.ok(pred, msg); ++checks; console.log("PASS", msg); };
const cli = (bin, ...args) => spawnSync(bin, args, { env, encoding: "utf8", timeout: 15000 });
const run = (bin, ...args) => {
  const r = cli(bin, ...args);
  assert.equal(r.status, 0, `${args.join(" ")} failed: ${r.stderr || r.error}`);
  return r.stdout;
};
const token = () => JSON.parse(readFileSync(join(profile, "runtime.json"), "utf8")).shellToken;
async function req(method, path, body) {
  const r = await fetch(`http://127.0.0.1:${port}${path}`, {
    method, headers: { authorization: `Bearer ${token()}`, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await r.text();
  try { return { status: r.status, body: JSON.parse(text) }; } catch { return { status: r.status, body: text }; }
}
const api = (method, path, body) => req(method, `/api/v1${path}`, body);
const good = async (method, path, body) => {
  const r = await api(method, path, body);
  assert.equal(r.status, 200, `${method} ${path}: ${JSON.stringify(r.body)}`);
  return r.body;
};

async function start(bin) {
  const sock = createServer();
  await new Promise((ok, no) => { sock.once("error", no); sock.listen(0, "127.0.0.1", ok); });
  port = sock.address().port;
  await new Promise((ok) => sock.close(ok));
  proc = spawn(bin, ["serve", "--port", String(port), "--profile", profile], { env, stdio: "ignore" });
  for (let i = 0; i < 100; i++) {
    if (proc.exitCode !== null) throw Error(`host exited ${proc.exitCode}`);
    try { if ((await api("GET", "/apps")).status === 200) return; } catch { /* booting */ }
    await sleep(100);
  }
  throw Error("host startup timed out");
}

async function stop() {
  const child = proc;
  if (!child || child.exitCode !== null) return;
  proc = undefined;
  const done = once(child, "exit");
  child.kill("SIGTERM");
  const guard = setTimeout(() => child.kill("SIGKILL"), 8000);
  try { await done; } finally { clearTimeout(guard); }
}

const apps = async (workspace) => {
  const b = await good("GET", `/apps${workspace ? `?workspace=${encode(workspace)}` : ""}`);
  return b.apps ?? b;
};
const row = async (id = app, workspace) => (await apps(workspace)).find((x) => x.id === id);
const urlFor = (a) => `/apps/${a.id}/${a.version}~${a.sha256}/${a.manifest.entry.ui}`;
const viewToken = (a, workspace) => api("POST", `/apps/${a.id}/token`, {
  instance: `p74-check-${a.id}`, view: "main", context: { workspace },
  install: { scope: a.scope, sha256: a.sha256, installedAt: a.installedAt },
});
const samePane = async (msg) => {
  assert.deepEqual(await good("GET", `/layout?workspace=${encode(work)}`), layout, msg);
  check(true, msg);
};

function notes(tag, version, ranged) {
  const dir = join(scratch, tag);
  cpSync(notesDist, dir, { recursive: true });
  const mf = join(dir, "manifest.json");
  const m = JSON.parse(readFileSync(mf, "utf8"));
  Object.assign(m, { id: app, name: `P74 ${tag}`, version, publisher: { id: "pilot", name: "Pilot" } });
  delete m.minHost;
  delete m.maxHost;
  if (ranged) { m.minHost = v; m.maxHost = v; }
  writeFileSync(mf, JSON.stringify(m));
  const out = join(scratch, `${tag}.minipkg`);
  run(compatible, "app", "pack", dir, "--out", out);
  return out;
}
function neighborPackage() {
  const dir = join(scratch, "neighbor");
  mkdirSync(join(dir, "ui"), { recursive: true });
  writeFileSync(join(dir, "manifest.json"), JSON.stringify({
    schema: "mini.app/v1", id: neighbor, name: "P74 Neighbor", version: "1.0.0",
    publisher: { id: "pilot", name: "Pilot" }, description: "Fixture",
    entry: { ui: "ui/index.html" }, views: [{ id: "main", title: "Neighbor", slots: ["pane"] }],
  }));
  writeFileSync(join(dir, "ui", "index.html"), "<title>Neighbor</title><p>P74 neighbor fixture</p>");
  const out = join(scratch, "neighbor.minipkg");
  run(compatible, "app", "pack", dir, "--out", out);
  return out;
}

try {
  check(run(compatible, "--version").includes(v), `compatible synthetic binary reports ${v}`);
  for (const [bin, version] of cases) check(run(bin, "--version").includes(version), `incompatible synthetic binary reports ${version}`);
  const personalPackage = notes("Personal", "1.0.0", false);
  const workspacePackage = notes("Workspace", "2.0.0", true);
  const nbPackage = neighborPackage();
  await start(compatible);
  personal = (await good("GET", "/contexts")).active.workspace;
  assert.ok(personal);
  for (const pkg of [personalPackage, nbPackage]) run(compatible, "app", "install", pkg, "--yes");
  const pl = await row();
  check(pl.enabled && pl.scope.kind === "user" && pl.version === "1.0.0", "personal install selected outside special workspace");
  run(compatible, "call", "notes.create.v1", JSON.stringify({ text: "P74 synthetic personal note" }));
  work = (await good("POST", "/local/workspaces", { name: "P74 fixture review" })).id;
  await good("PUT", "/contexts/active", { workspace: work });
  run(compatible, "app", "install", workspacePackage, "--scope", "workspace", "--yes");
  const ws = await row();
  check(ws.enabled && ws.scope.kind === "workspace" && ws.scope.id === work && ws.version === "2.0.0", "exact inclusive range selects workspace copy over same-ID personal copy");
  check((await viewToken(ws, work)).status === 200 && (await req("GET", urlFor(ws))).status === 200, "selected workspace copy opens; exact asset URL is valid");
  check((await row(app, personal)).sha256 === pl.sha256, "the other workspace still selects the personal install");
  const empty = run(compatible, "call", "notes.list.v1", "{}");
  check(!empty.includes("P74 synthetic personal note"), "workspace state does not show the other workspace's note");
  run(compatible, "call", "notes.create.v1", JSON.stringify({ text: "P74 synthetic workspace note" }));
  layout = { mode: "2", panes: [{ app, view: "main", slot: "pane", params: { note: "workspace-only" } }, { app: neighbor, view: "main", slot: "pane" }] };
  await good("PUT", `/layout?workspace=${encode(work)}`, layout);
  await samePane("exact fixture pane layout saved before switching");
  await stop();

  for (const [bin, version, reason] of cases) {
    await start(bin);
    const w = await row(); const n = await row(neighbor); const p = await row(app, personal);
    check(w.scope.kind === "workspace" && w.scope.id === work && w.sha256 === ws.sha256 && !w.enabled, `${version}: original workspace install selected but blocked; no personal fallback`);
    check(w.notices?.some((x) => x.kind === "host_range" && x.keepSlot && x.scope.id === work), `${version}: actionable host-range notice keeps the selected slot`);
    const refusal = await viewToken(w, work);
    check(refusal.status === 400 && refusal.body?.error?.detail?.reason === reason, `${version}: selected workspace view refused with typed ${reason}`);
    check((await req("GET", urlFor(ws))).status === 404, `${version}: incompatible workspace asset refuses the exact generation`);
    check(cli(bin, "call", "notes.list.v1", "{}").status !== 0, `${version}: same-ID worker does not fall back to personal`);
    check(n.enabled && (await viewToken(n, work)).status === 200, `${version}: separate neighbor can still open`);
    check(p.enabled && p.sha256 === pl.sha256 && (await viewToken(p, personal)).status === 200, `${version}: compatible personal install remains usable in the other workspace`);
    await samePane(`${version}: exact saved pane and params unchanged`);
    await stop();
  }

  await start(compatible);
  let w = await row();
  check(w.enabled && w.sha256 === ws.sha256 && w.scope.id === work, "switching back restores original generation in original scope");
  const notesBefore = run(compatible, "call", "notes.list.v1", "{}");
  check(notesBefore.includes("P74 synthetic workspace note") && !notesBefore.includes("P74 synthetic personal note"), "switching back restores original workspace note only");
  await samePane("exact layout and params survive round trip to the compatible host");
  await stop();

  const [newer, newVer] = cases[0];
  await start(newer);
  await good("POST", `/apps/${app}/disable?scope=${encode(`workspace:${work}`)}`, {});
  const fallback = await row();
  check(fallback.enabled && fallback.scope.kind === "user" && fallback.sha256 === pl.sha256, `${newVer}: explicit disable selects compatible personal copy normally`);
  check(!fallback.notices?.some((x) => x.kind === "host_range" && x.keepSlot), "non-selected workspace notice cannot reserve the personal slot");
  check((await viewToken(fallback, work)).status === 200, "personal fallback really opens in the current workspace after deliberate disable");
  check(cli(newer, "call", "notes.list.v1", "{}").status === 0, "personal fallback worker really runs");
  check(fallback.notices?.some((x) => x.kind === "host_range" && !x.keepSlot), "inactive workspace range notice remains present for Library");
  await samePane("explicit fallback does not rewrite the persisted layout via host APIs");
  await stop();

  await start(compatible);
  check((await row()).scope.kind === "user", "intentional disable survives return to compatible version");
  await good("POST", `/apps/${app}/enable?scope=${encode(`workspace:${work}`)}`, {});
  w = await row();
  check(w.enabled && w.sha256 === ws.sha256 && w.scope.id === work, "manual re-enable restores original workspace install");
  const restored = run(compatible, "call", "notes.list.v1", "{}");
  check(restored.includes("P74 synthetic workspace note") && !restored.includes("P74 synthetic personal note"), "manual re-enable retains workspace note");
  await samePane("exact saved pane retained after intentional disable and re-enable");
  console.log("P74_OK", checks, "checks");
} catch (e) {
  console.error("P74_FAIL", checks, "checks before failure:", e.stack);
  process.exitCode = 1;
} finally {
  await stop();
  rmSync(scratch, { recursive: true, force: true });
}
