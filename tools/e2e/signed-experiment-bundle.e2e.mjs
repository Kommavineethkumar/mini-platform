#!/usr/bin/env node
// node tools/e2e/signed-experiment-bundle.e2e.mjs --binary target/debug/mini
// A disposable loopback Portal and signing key. No Mini, UI or app build steps.
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { createHash, generateKeyPairSync, randomUUID } from "node:crypto";
import { once } from "node:events";
import { accessSync, constants, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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
const dir = mkdtempSync(join(tmpdir(), "mini-signed-experiments-"));
const env = { ...process.env, MINI_HOME: dir, MINI_KEYSTORE: "keyfile", MINI_LOG_DIR: join(dir, "logs") };
const data = join(dir, "portal");
const bundle = join(dir, "release");
const email = "operator@example.test";
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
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

function checkImport(key, outcome) {
  const args = ["portal", "import-bundle", bundle, "--trusted-key", key, "--operator", email, "--data", data];
  const result = spawnSync(binary, args, { env, encoding: "utf8", timeout: 30000 });
  if (result.error) throw result.error;
  assert.equal(result.status, outcome === "valid" ? 0 : 2, result.stderr || result.stdout);
  assert.ok(result.stdout.startsWith(`${outcome}:`), result.stdout);
  console.log(result.stdout.trim());
}

try {
  const files = ["agent-run-summary", "moving-day"].map((name) => {
    const file = join(dir, `${name}.minipkg`);
    packExperiment(join(root, "experiments", name), file);
    return file;
  });
  const key = join(dir, "exporter.pem");
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  writeFileSync(key, privateKey.export({ format: "pem", type: "pkcs8" }), { mode: 0o600 });
  const trusted = Buffer.from(publicKey.export({ format: "jwk" }).x, "base64url");
  const args = [join(root, "tools/sign-experiment-bundle.mjs"), "--key", key, "--version", "1", "--out", bundle, ...files];
  const signed = JSON.parse(execFileSync(process.execPath, args, { encoding: "utf8" }));
  assert.equal(signed.publicKeyHex, trusted.toString("hex"));
  assert.equal(signed.packages.length, files.length);

  const first = await startPortal();
  assert.ok(first.setupCode);
  const registered = await fetch(`${first.base}/auth/register`, {
    method: "POST", headers: { "content-type": "application/json" }, signal: AbortSignal.timeout(15000),
    body: JSON.stringify({ email, name: "Operator", password: randomUUID(), setupCode: first.setupCode }),
  });
  assert.ok(registered.ok, `Registration failed: HTTP ${registered.status}`);
  const { token } = await registered.json();
  assert.ok(token);
  await stopPortal();

  const other = generateKeyPairSync("ed25519").publicKey.export({ format: "jwk" });
  checkImport(Buffer.from(other.x, "base64url").toString("hex"), "broken_signature");
  const altered = join(bundle, "packages", `${signed.packages[1].sha256}.minipkg`);
  writeFileSync(altered, "changed");
  checkImport(signed.publicKeyHex, "package_digest_mismatch");
  writeFileSync(altered, readFileSync(files[1]));
  checkImport(signed.publicKeyHex, "valid");
  checkImport(signed.publicKeyHex, "superseded");

  const { base } = await startPortal();
  async function get(path) {
    const response = await fetch(base + path, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(15000) });
    assert.equal(response.status, 200, path);
    return response;
  }
  const [{ items }, status] = await Promise.all(["/catalog", "/catalog/bundle"].map((path) => get(path).then((r) => r.json())));
  assert.equal(status.highestBundleVersion, 1);
  assert.equal(status.lastImport.outcome, "superseded");
  const manifestHash = digest(readFileSync(join(bundle, "bundle.json")));
  await Promise.all(signed.packages.map(async ({ appId, version, sha256 }, i) => {
    const entry = items.find((item) => item.packageId === appId);
    assert.equal(entry?.scopeKind, "public");
    assert.equal(entry.version, version);
    assert.equal(entry.sha256, sha256);
    const origin = status.origins[`${appId}@${version}`];
    assert.equal(origin.signer, digest(trusted));
    assert.equal(origin.bundleSha256, manifestHash);
    const response = await get(`/packages/${appId}/versions/${version}/download`);
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), readFileSync(files[i]));
    console.log(`Verified ${appId}@${version} provenance and download: ${sha256}`);
  }));
} finally {
  await stopPortal();
  rmSync(dir, { recursive: true, force: true });
}
