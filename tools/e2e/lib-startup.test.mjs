import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

test("fixture launch or workspace setup failures clean the disposable profile", { skip: process.platform === "win32", timeout: 8000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), "mini-runner-test-"));
  const originalTmp = process.env.TMPDIR;
  const originalShots = process.env.MINI_SHOTS;
  try {
    process.env.TMPDIR = root;
    process.env.MINI_SHOTS = join(root, "shots");
    const { startRealHost } = await import("./lib.mjs");
    const fixture = join(root, "stop-only-this-fixture");
    await writeFile(fixture, "#!/bin/sh\nkill -TERM $$\n", { mode: 0o700 });
    await assert.rejects(startRealHost(fixture, root), /mini serve stopped during startup \(SIGTERM\)/);
    await assert.rejects(startRealHost(join(root, "missing"), root), /mini serve could not launch \(ENOENT\)/);
    assert.deepEqual((await readdir(root)).sort(), ["shots", "stop-only-this-fixture"]);
    const refusal = join(root, "refuse-workspace.mjs");
    await writeFile(refusal, `#!/usr/bin/env node
import { createServer } from "node:http";
const port = Number(process.argv[process.argv.indexOf("--port") + 1]);
const server = createServer((req, res) => {
  res.setHeader("content-type", "application/json");
  if (req.url === "/api/v1/dev/shell-token") return res.end(JSON.stringify({ token: "fixture" }));
  res.statusCode = 503;
  res.end(JSON.stringify({ error: "fixture workspace refusal" }));
});
server.listen(port, "127.0.0.1", () => console.log("Mini host running"));
setTimeout(() => server.close(), 3000);
`, { mode: 0o700 });
    await assert.rejects(startRealHost(refusal, root), /POST \/api\/v1\/local\/workspaces: 503/);
    const missingToken = join(root, "no-token.mjs");
    await writeFile(missingToken, (await readFile(refusal, "utf8")).replace('{ token: "fixture" }', '{}'), { mode: 0o700 });
    await assert.rejects(startRealHost(missingToken, root), /mini serve did not return a valid test token/);
    assert.deepEqual((await readdir(root)).sort(), ["no-token.mjs", "refuse-workspace.mjs", "shots", "stop-only-this-fixture"]);
  } finally {
    if (originalTmp === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = originalTmp;
    if (originalShots === undefined) delete process.env.MINI_SHOTS; else process.env.MINI_SHOTS = originalShots;
    await rm(root, { recursive: true, force: true });
  }
});

test("fixture app installation waits for confirmation and can retry after refusal", { skip: process.platform === "win32", timeout: 8000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), "mini-runner-app-test-"));
  const originalTmp = process.env.TMPDIR;
  const originalShots = process.env.MINI_SHOTS;
  let host;
  try {
    process.env.TMPDIR = root;
    process.env.MINI_SHOTS = join(root, "shots");
    const { startRealHost } = await import("./lib.mjs");
    const fixture = join(root, "install-review.mjs");
    await writeFile(fixture, `#!/usr/bin/env node
import { createServer } from "node:http";
const port = Number(process.argv[process.argv.indexOf("--port") + 1]);
let installs = 0;
let confirms = 0;
const server = createServer((req, res) => {
  const reply = (value) => res.end(JSON.stringify(value));
  res.setHeader("content-type", "application/json");
  if (req.url === "/api/v1/dev/shell-token") return reply({ token: "fake-test-token" });
  if (req.url === "/api/v1/local/workspaces") return reply({ id: "fixture" });
  if (req.url === "/api/v1/contexts/active") return reply({});
  if (req.url === "/api/v1/apps/install") {
    installs++;
    return reply({ status: "review", review: { id: "fixture-review", capabilities: [] } });
  }
  if (req.url === "/api/v1/apps/install/confirm") {
    if (++confirms === 1) res.statusCode = 503;
    return reply({});
  }
  if (req.url === "/fixture-counts") return reply({ installs, confirms });
  res.statusCode = 404;
  reply({});
});
server.listen(port, "127.0.0.1", () => console.log("Mini host running"));
`, { mode: 0o700 });
    host = await startRealHost(fixture, root);
    const app = "dev.mini.test";
    const counts = async () => (await fetch(host.url + "/fixture-counts")).json();
    const refused = await Promise.allSettled([host.install(app), host.install(app)]);
    assert.deepEqual(refused.map(result => result.status), ["rejected", "rejected"]);
    assert.deepEqual(await counts(), { installs: 1, confirms: 1 });
    await Promise.all([host.install(app), host.install(app)]);
    await host.install(app);
    assert.deepEqual(await counts(), { installs: 2, confirms: 2 });
  } finally {
    if (host) { await host.stop(); await host.close(); }
    if (originalTmp === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = originalTmp;
    if (originalShots === undefined) delete process.env.MINI_SHOTS; else process.env.MINI_SHOTS = originalShots;
    await rm(root, { recursive: true, force: true });
  }
});

test("an unconfirmed fixture restart stops only that child and keeps the profile available for retry", { skip: process.platform === "win32", timeout: 8000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), "mini-runner-restart-test-"));
  const originalTmp = process.env.TMPDIR;
  const originalShots = process.env.MINI_SHOTS;
  let host;
  try {
    process.env.TMPDIR = root;
    process.env.MINI_SHOTS = join(root, "shots");
    const { startRealHost } = await import("./lib.mjs");
    const fixture = join(root, "restart-token.mjs");
    await writeFile(fixture, `#!/usr/bin/env node
import { readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
const arg = (name) => process.argv[process.argv.indexOf(name) + 1];
const profileMarker = join(arg("--profile"), "fixture-restart-count");
let count = 1;
try { count += Number(readFileSync(profileMarker, "utf8")); } catch {}
writeFileSync(profileMarker, String(count));
createServer((req, res) => {
  res.setHeader("content-type", "application/json");
  if (req.url === "/api/v1/dev/shell-token") return res.end(JSON.stringify(count === 2 ? {} : { token: "fixture-" + count }));
  res.end(JSON.stringify({ id: "workspace" }));
}).listen(Number(arg("--port")), "127.0.0.1", () => console.log("Mini host running"));
`, { mode: 0o700 });
    host = await startRealHost(fixture, root);
    const retained = join(host.workspace, "keep.txt");
    await writeFile(retained, "fixture workspace");
    assert.equal(host.shellToken, "fixture-1");
    await assert.rejects(host.restart(), /did not return a valid test token/);
    await assert.rejects(fetch(host.url, { signal: AbortSignal.timeout(500) }));
    assert.equal(await readFile(retained, "utf8"), "fixture workspace");
    assert.equal(host.shellToken, undefined);
    assert.equal((await host.restart()).shellToken, "fixture-3");
    assert.equal(await readFile(retained, "utf8"), "fixture workspace");
  } finally {
    try { if (host) { await host.stop(); await host.close(); } }
    finally {
      if (originalTmp === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = originalTmp;
      if (originalShots === undefined) delete process.env.MINI_SHOTS; else process.env.MINI_SHOTS = originalShots;
      await rm(root, { recursive: true, force: true });
    }
  }
});

test("closing a slow Mini fixture waits for shutdown before removing its profile", { skip: process.platform === "win32", timeout: 12000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), "mini-runner-close-test-"));
  const originalTmp = process.env.TMPDIR;
  const originalShots = process.env.MINI_SHOTS;
  let host;
  try {
    process.env.TMPDIR = root;
    process.env.MINI_SHOTS = join(root, "shots");
    const { startRealHost } = await import("./lib.mjs");
    const fixture = join(root, "slow-close.mjs");
    const marker = join(root, "stopped");
    await writeFile(fixture, `#!/usr/bin/env node
import { existsSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
const arg = (name) => process.argv[process.argv.indexOf(name) + 1];
let stopping = false;
const server = createServer((req, res) => {
  res.setHeader("content-type", "application/json");
  res.end(JSON.stringify({ id: "workspace", token: "fixture" }));
});
process.on("SIGTERM", () => {
  if (stopping) return;
  stopping = true;
  setTimeout(() => {
    writeFileSync(${JSON.stringify(marker)}, String(existsSync(join(arg("--profile"), "retained"))));
    server.close();
  }, 3400);
});
server.listen(Number(arg("--port")), "127.0.0.1", () => console.log("Mini host running"));
`, { mode: 0o700 });
    host = await startRealHost(fixture, root);
    const profile = join(host.workspace, "..", "profile");
    await writeFile(join(profile, "retained"), "fixture");
    await host.close();
    await host.stop();
    assert.equal(await readFile(marker, "utf8"), "true");
    await assert.rejects(readdir(profile), { code: "ENOENT" });
  } finally {
    try { if (host) { await host.stop(); await host.close(); } }
    finally {
      if (originalTmp === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = originalTmp;
      if (originalShots === undefined) delete process.env.MINI_SHOTS; else process.env.MINI_SHOTS = originalShots;
      await rm(root, { recursive: true, force: true });
    }
  }
});
