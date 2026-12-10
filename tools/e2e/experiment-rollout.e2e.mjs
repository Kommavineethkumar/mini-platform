#!/usr/bin/env node
// node tools/e2e/experiment-rollout.e2e.mjs --binary target/debug/mini
// A disposable loopback Portal with a private organization. No Mini, UI or app build steps.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { accessSync, constants, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { packExperiment } from "../pack-experiment.mjs";

const { values } = parseArgs({ options: { binary: { type: "string" } } });
const supplied = values.binary ?? process.env.MINI_E2E_BINARY;
assert.ok(supplied, "Pass --binary pointing to a prebuilt Mini.");
const binary = resolve(supplied);
accessSync(binary, constants.X_OK);
const root = fileURLToPath(new URL("../../", import.meta.url));
const dir = mkdtempSync(join(tmpdir(), "mini-experiment-rollout-"));
const env = { ...process.env, MINI_HOME: dir, MINI_KEYSTORE: "keyfile", MINI_LOG_DIR: join(dir, "logs") };
const data = join(dir, "portal");
let portal;

async function startPortal() {
  const probe = createServer();
  probe.listen(0, "127.0.0.1");
  await once(probe, "listening");
  const address = `127.0.0.1:${probe.address().port}`;
  await new Promise((done) => probe.close(done));
  portal = spawn(binary, ["portal", "--data", data, "--listen", address], { env });
  let log = "";
  for (const stream of [portal.stdout, portal.stderr]) stream.on("data", (part) => { log += part; });
  await once(portal, "spawn");
  const base = `http://${address}/portal/v1`;
  for (const end = Date.now() + 30000; ; await delay(100)) {
    assert.ok(portal.exitCode === null && Date.now() < end, "Unable to start test Portal");
    if (await fetch(`${base}/catalog`, { signal: AbortSignal.timeout(1000) }).then((r) => r.status < 500, () => false)) break;
  }
  return { base, setupCode: /Setup code:\s*([\w-]+)/.exec(log)?.[1] };
}

async function stopPortal() {
  if (!portal || portal.exitCode !== null || portal.signalCode !== null) return;
  const gone = once(portal, "exit");
  portal.kill("SIGTERM");
  const timer = setTimeout(() => portal.kill("SIGKILL"), 5000);
  try { await gone; } finally { clearTimeout(timer); }
}

try {
  const { base, setupCode } = await startPortal();
  assert.ok(setupCode);
  async function request(token, path, body, expected = 200) {
    const upload = body instanceof FormData;
    const r = await fetch(base + path, {
      method: body === undefined ? "GET" : "POST", signal: AbortSignal.timeout(15000),
      headers: { ...(token && { authorization: `Bearer ${token}` }), ...(!upload && { "content-type": "application/json" }) },
      body: upload ? body : JSON.stringify(body),
    });
    if (r.status !== expected) {
      const detail = await r.json().catch(() => ({}));
      assert.fail(`${path} returned HTTP ${r.status}, expected ${expected}. ${detail.error?.message ?? ""}`);
    }
    if (path.endsWith("/download") && r.ok) return Buffer.from(await r.arrayBuffer());
    return r.json();
  }

  const register = async (name, options) => (await request(null, "/auth/register", {
    name, email: `${name}@example.test`, password: randomUUID(), ...options,
  })).token;
  const owner = await register("owner", { setupCode });
  const org = (await request(owner, "/orgs", { name: "Release checks", slug: "release-checks" })).org.id;
  const workspace = async (name) => (await request(owner, `/orgs/${org}/workspaces`, { name })).workspace.id;
  const pilot = await workspace("Pilot");
  const other = await workspace("General");
  async function joinOrg(name, role, workspaceIds) {
    const { token } = await request(owner, `/orgs/${org}/invites`, { email: `${name}@example.test`, role, workspaceIds });
    return register(name, { inviteToken: token });
  }
  // The publisher cannot approve its own org listing. Each tester belongs to just one workspace.
  const publisher = await joinOrg("publisher", "developer", []);
  const tester = await joinOrg("tester", "member", [pilot]);
  const member = await joinOrg("member", "member", [other]);

  async function publish(name, version) {
    const file = join(dir, `${name}-${version ?? "candidate"}.minipkg`);
    const pkg = packExperiment(join(root, "experiments", name), file, version);
    const bytes = readFileSync(file);
    const form = new FormData();
    form.set("scopeKind", "org");
    form.set("scopeId", org);
    form.set("file", new Blob([bytes]), `${name}.minipkg`);
    const { listing } = await request(publisher, "/packages", form);
    assert.equal(listing.status, "pending");
    assert.equal(listing.sha256, pkg.sha256);
    return { ...pkg, listingId: listing.id, bytes };
  }
  const approve = (pkg) => request(owner, `/listings/${pkg.listingId}/decide`, { decision: "approve" });
  const download = (user, pkg, expected) => request(user, `/packages/${pkg.packageId}/versions/${pkg.version}/download`, undefined, expected);
  async function expectRelease(user, ws, pkg) {
    const params = new URLSearchParams({ org, ...(ws && { workspace: ws }) });
    const [{ items }, bytes] = await Promise.all([request(user, `/catalog?${params}`), download(user, pkg)]);
    const entry = items.find((item) => item.packageId === pkg.packageId);
    assert.equal(entry?.version, pkg.version);
    assert.equal(entry.scopeKind, "org");
    assert.equal(entry.scopeId, org);
    assert.equal(entry.sha256, pkg.sha256);
    assert.deepEqual(bytes, pkg.bytes);
    return entry;
  }

  for (const name of ["agent-run-summary", "moving-day"]) {
    // Seed an earlier fixture for rollback. Only the manifest version changes in this fixture.
    const previous = await publish(name, "0.9.0");
    await approve(previous);
    const candidate = await publish(name);
    // Stage before approving the candidate, so there is no window of general availability.
    const { rollout } = await request(owner, `/orgs/${org}/rollouts`, {
      subject: { kind: "app", id: candidate.packageId }, fromVersion: previous.version,
      toVersion: candidate.version, pilotWorkspaces: [pilot],
    });
    const path = `/rollouts/${rollout.id}`;
    assert.equal(rollout.stage, "pilot");
    await approve(candidate);
    await request(owner, `${path}/promote`, {}, 409);
    const [pilotEntry] = await Promise.all([
      expectRelease(tester, pilot, candidate), expectRelease(member, other, previous),
      expectRelease(member, null, previous), download(member, candidate, 404),
    ]);
    assert.equal(pilotEntry.rollout.pilot, true);
    const check = await request(tester, `${path}/checks`, { workspaceId: pilot, ok: true, note: "Pilot catalog and downloaded bytes match." });
    assert.equal(check.rollout.readyToPromote, true);
    const promoted = await request(owner, `${path}/promote`, {});
    assert.equal(promoted.rollout.stage, "broad");
    await Promise.all([expectRelease(member, other, candidate), expectRelease(member, null, candidate), expectRelease(tester, pilot, candidate)]);

    const rolled = await request(owner, `${path}/rollback`, {});
    assert.equal(rolled.rollout.stage, "rolledBack");
    const [restored] = await Promise.all([
      expectRelease(tester, pilot, previous), expectRelease(member, other, previous), expectRelease(member, null, previous),
      download(tester, candidate, 404), download(member, candidate, 404),
    ]);
    assert.equal(restored.rollout.rollBack, true);
    console.log(`${candidate.packageId}@${candidate.version} pilot and org SHA-256 ${candidate.sha256}. Restored ${previous.version}.`);
  }
} finally {
  await stopPortal();
  rmSync(dir, { recursive: true, force: true });
}
