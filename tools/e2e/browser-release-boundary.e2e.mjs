// Browser release baseline: the current Portal mirror is not a first-party update channel.
// node tools/e2e/browser-release-boundary.e2e.mjs --binary /path/to/provider-disabled/mini --provider-discovery-disabled
// Needs apps/browser/dist and the same Browser release bundled in the fixture host. No browser window, external service, or production signing key.
// For the combined packet continuity rehearsal also pass --packet-rehearsal-test /path/to/mini_host-test
// and --browser-package /path/to/dev.mini.browser.minipkg from the same build.
// For an independently built Browser, pass --browser-candidate and --candidate-version via tools/release-catalog.py.
// Add --graceful-reopen to require a clean host shutdown instead of force-stopping the disposable reader.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as sleep } from "node:timers/promises";

const arg = process.argv.indexOf("--binary");
assert(arg > 0 && process.argv[arg + 1] && process.argv.includes("--provider-discovery-disabled"),
  "Pass a fixture-only Mini binary built with provider detection disabled.");
const binary = resolve(process.argv[arg + 1]);
const optionalPath = (flag) => {
  const at = process.argv.indexOf(flag);
  if (at < 0) return undefined;
  assert(process.argv[at + 1] && !process.argv[at + 1].startsWith("--"), `Expected a path after ${flag}.`);
  return resolve(process.argv[at + 1]);
};
const packetRehearsal = optionalPath("--packet-rehearsal-test");
const boundaryReport = optionalPath("--boundary-report");
const releasePackage = optionalPath("--browser-package");
const supplied = optionalPath("--browser-candidate");
const portalBinary = optionalPath("--portal-binary") ?? binary;
const versionAt = process.argv.indexOf("--candidate-version");
const candidateVersion = versionAt > 0 ? process.argv[versionAt + 1] : undefined;
assert(!supplied || (packetRehearsal && /^\d+\.\d+\.\d+$/.test(candidateVersion)), "Use --candidate-version and the signed rehearsal with a supplied Browser.");
assert(!!packetRehearsal === !!releasePackage, "Packet rehearsal needs both a compiled host test and the exact Browser package.");
assert(!boundaryReport || packetRehearsal, "A boundary report needs the signed packet rehearsal.");
const gracefulReopen = process.argv.includes("--graceful-reopen");
assert(!gracefulReopen || packetRehearsal, "Graceful reopen is part of the two-client packet rehearsal.");

const dist = resolve(dirname(fileURLToPath(import.meta.url)), "../../apps/browser/dist");
assert(supplied || existsSync(join(dist, "manifest.json")), "Build Browser before running the rehearsal.");
const scratch = mkdtempSync(join(tmpdir(), "mini-browser-release-boundary-"));
const procs = [];
const app = "dev.mini.browser";
const path = (base, route) => `${base}${route}`;
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");

const port = () => new Promise((ok, no) => {
  const server = createServer(); server.on("error", no);
  server.listen(0, "127.0.0.1", () => { const n = server.address().port; server.close(() => ok(n)); });
});
const env = (home) => ({ PATH: "/usr/bin:/bin", HOME: home, MINI_HOME: home, MINI_SHELL_ENV: "0",
  MINI_KEYSTORE: "keyfile", XDG_CONFIG_HOME: join(home, "config"), XDG_DATA_HOME: join(home, "data"), XDG_CACHE_HOME: join(home, "cache") });
function start(args, home, executable = binary) {
  const child = spawn(executable, args, { cwd: scratch, env: env(home), stdio: ["ignore", "pipe", "pipe"] });
  const result = { child, out: "", error: false };
  child.stdout.on("data", part => { result.out = (result.out + part).slice(-64 * 1024); });
  child.stderr.resume();
  child.once("error", () => { result.error = true; });
  procs.push(result);
  return result;
}
async function wait(label, child, ready) {
  for (let i = 0; i < 150; i++) {
    assert(!child.error && child.child.exitCode === null, `${label} exited early`);
    const value = ready();
    if (value) return value;
    await sleep(100);
  }
  throw new Error(`${label} did not become ready`);
}
async function request(base, method, route, token, body, status = 200) {
  const form = body instanceof FormData;
  const res = await fetch(path(base, route), { method, redirect: "error", signal: AbortSignal.timeout(8000),
    headers: { Connection: "close", ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(form ? {} : { "Content-Type": "application/json" }) },
    body: body == null ? undefined : form ? body : JSON.stringify(body) });
  assert.equal(res.status, status, `${method} ${route.split("?")[0]}`);
  return res.json();
}
async function startHost(home, label) {
  const hp = await port();
  const host = start(["serve", "--port", String(hp), "--profile", home], home);
  const runtime = join(home, "runtime.json");
  const shell = await wait(label, host, () => {
    try {
      const ready = JSON.parse(readFileSync(runtime, "utf8"));
      // A restarted host must not accidentally reuse the previous process's runtime file or port.
      return ready.pid === host.child.pid && ready.port === hp ? ready.shellToken : null;
    } catch { return null; }
  });
  const local = (method, route, body, status) => request(`http://127.0.0.1:${hp}/api/v1`, method, route, shell, body, status);
  return { host, local };
}
async function stopHost({ child }, mode = "cleanup") {
  const abrupt = mode === "abrupt";
  const graceful = mode === "graceful";
  if (child.exitCode !== null || child.signalCode !== null || !child.pid) {
    assert(!abrupt && !graceful, "the teammate host exited before the restart test");
    return;
  }
  const done = new Promise(ok => child.once("exit", ok));
  const stopped = (ms) => Promise.race([done.then(() => true), sleep(ms, false, { ref: false })]);
  if (!abrupt) {
    child.kill("SIGTERM");
    if (await stopped(graceful ? 6500 : 4000)) {
      if (graceful) assert.equal(child.exitCode, 0, "the teammate host must exit cleanly without forcing it");
      return;
    }
    assert(!graceful, "the teammate host did not exit cleanly after SIGTERM");
  }
  child.kill("SIGKILL"); // Only a child this script started with its own disposable profile.
  assert(await stopped(4000), "fixture process did not stop");
  if (abrupt) assert.equal(child.signalCode, "SIGKILL", "force-stop the exact teammate fixture");
}

const profile = join(scratch, "host");
const portalHome = join(scratch, "portal");
const login = (who) => ({ email: `${who}@fixture.test`, password: randomBytes(18).toString("hex"), name: who });
function syntheticCandidate() {
  const candidate = join(scratch, "package");
  cpSync(dist, candidate, { recursive: true });
  const manifestFile = join(candidate, "manifest.json");
  const manifest = JSON.parse(readFileSync(manifestFile, "utf8"));
  assert.equal(manifest.id, app);
  const installedVersion = manifest.version;
  assert.match(installedVersion, /^\d+\.\d+\.\d+$/);
  const parts = installedVersion.split(".").map(Number);
  const offeredVersion = [parts[0], parts[1], parts[2] + 1].join(".");
  writeFileSync(manifestFile, JSON.stringify({ ...manifest, version: offeredVersion }));
  const archive = join(scratch, "browser-test.minipkg");
  const packed = spawnSync(binary, ["app", "pack", candidate, "--out", archive], { env: env(profile), timeout: 15000, stdio: "ignore" });
  assert.equal(packed.status, 0, "pack Browser fixture");
  return { installedVersion, offeredVersion, candidateBytes: readFileSync(archive) };
}
try {
  mkdirSync(profile); mkdirSync(portalHome);
  const { installedVersion, offeredVersion, candidateBytes } = supplied
    ? { offeredVersion: candidateVersion, candidateBytes: readFileSync(supplied) }
    : syntheticCandidate();

  const pp = await port();
  const portal = start(["portal", "--closed", "--data", join(portalHome, "data"), "--listen", `127.0.0.1:${pp}`], portalHome, portalBinary);
  const setupCode = await wait("Portal", portal, () => portal.out.match(/Setup code:\s*(\S+)/)?.[1]);
  const base = `http://127.0.0.1:${pp}/portal/v1`;
  const operator = login("Operator");
  const lead = await request(base, "POST", "/auth/register", null, { ...operator, setupCode });
  const org = (await request(base, "POST", "/orgs", lead.token, { name: "Browser pilot fixture", slug: "browser-release-fixture" })).org.id;
  const ws = (await request(base, "POST", `/orgs/${org}/workspaces`, lead.token, { name: "Release rehearsal" })).workspace.id;
  const reader = login("Reader");
  const inviteToken = (await request(base, "POST", `/orgs/${org}/invites`, lead.token,
    { email: reader.email, role: "member", workspaceIds: [ws] })).token;
  await request(base, "POST", "/auth/register", null, { ...reader, inviteToken });

  const readerHost = await startHost(profile, "Teammate Mini host");
  let local = readerHost.local;
  const portalUrl = `http://127.0.0.1:${pp}`;
  const { id: account } = await local("POST", "/accounts", { portalUrl, email: reader.email, password: reader.password });
  const context = { account, org, workspace: `${account}/${ws}` };
  await local("PUT", "/contexts/active", context);
  const install = await local("POST", "/apps/install", { source: { kind: "catalog", from: "local", packageId: app }, trustFirstParty: true });
  if (install.status === "review") {
    await local("POST", "/apps/install/confirm", { reviewId: install.review.id, grants: [] });
  }
  const before = await local("GET", `/apps/${app}`);
  if (!supplied) assert.equal(before.version, installedVersion, "fixture host bundles this Browser version");
  else assert.equal(before.sha256, hash(readFileSync(releasePackage)), "the unchanged host must bundle the published Browser");
  assert.equal(before.source, "local");
  assert.equal(before.firstParty, true);

  const form = new FormData();
  form.set("file", new Blob([candidateBytes]), "browser-test.minipkg");
  form.set("scopeKind", "workspace"); form.set("scopeId", ws);
  await request(base, "POST", "/packages", lead.token, form);
  const list = await local("GET", "/catalog?context=current");
  const mirrored = list.find(row => row.packageId === app && row.version === offeredVersion && row.source === `portal:${account}`);
  assert(mirrored?.firstPartyMirror && mirrored.sha256 === hash(candidateBytes), "the teammate must see the exact package as a mirror");
  assert.equal(mirrored.updateAvailable, false, "a mirror is not a trusted update");
  const { updates } = await local("GET", "/updates?context=current");
  assert(!updates.some(row => row.appId === app), "no independent first-party update is offered");
  const refusal = await local("POST", `/apps/${app}/update`, {}, 409);
  assert.equal(refusal.error.detail.reason, "no_update");
  const after = await local("GET", `/apps/${app}`);
  assert.deepEqual([after.version, after.sha256, after.source], [before.version, before.sha256, before.source]);
  console.log("PASS: teammate sees the newer Browser mirror; Mini offers no update and the bundled Browser stays unchanged.");

  if (packetRehearsal) {
    assert.equal(hash(readFileSync(releasePackage)), before.sha256, "both rehearsals must use the same Browser baseline");
    const operatorProfile = join(scratch, "operator-host");
    mkdirSync(operatorProfile);
    const operatorHost = await startHost(operatorProfile, "Publisher Mini host");
    const { id: publisherAccount } = await operatorHost.local("POST", "/accounts", { portalUrl, email: operator.email, password: operator.password });
    assert.notEqual(publisherAccount, account, "the two Mini hosts must use independent Portal connections");
    const throughPublisher = (method, route, body) => operatorHost.local(method, `/portal/${publisherAccount}${route}`, body);
    const { project } = await throughPublisher("POST", `/workspaces/${ws}/projects`, { name: "Research packet rehearsal" });
    const packet = "browser-release-packet";
    const published = [];
    for (const [baseRevision, excerpt] of ["Saved evidence before Browser update", "Newer research, not the saved review"].entries()) {
      const { receipt } = await throughPublisher("POST", `/projects/${project.id}/research-packets/${packet}`, {
        baseRevision, submissionId: `release-packet-${baseRevision}`, title: "Fixture research",
        entries: [{ title: "Synthetic source", url: "https://fixture.invalid/research", kind: "quote", excerpt }],
      });
      published.push({ id: receipt.snapshotId, revision: baseRevision + 1, excerpt });
    }
    assert.notEqual(published[0].id, published[1].id);
    // Read through the teammate's real connected Mini host, never the publishing operator's token.
    const open = async ({ id, revision, excerpt }) => {
      const result = await local("GET", `/portal/${account}/snapshots/${id}`);
      assert.equal(result.snapshot.id, id);
      assert.equal(result.snapshot.projectId, project.id);
      assert.equal(result.snapshot.packetLineage.packetId, packet);
      assert.equal(result.snapshot.packetLineage.revision, revision);
      assert.equal(JSON.parse(result.content).entries[0].excerpt, excerpt);
      return hash(result.content);
    };
    const savedHashes = await Promise.all(published.map(open));
    assert.notEqual(savedHashes[0], savedHashes[1]);

    // The update/rollback test uses a separate disposable host profile and test-only signing keys.
    // It has no Portal credentials. The other teammate's connection stays open throughout.
    const hostVersion = (await local("GET", "/status")).version;
    const cases = [
      ["explicit", "signed_browser_fixture_activates_and_rolls_back_without_losing_tab_data"],
      ["startup", "signed_browser_fixture_rolls_back_only_for_current_install_startup_failure"],
    ];
    const rollbacks = [];
    for (const [kind, test] of cases) {
      const name = `apps::release_activation_fixture::${test}`;
      const result = spawnSync(packetRehearsal, ["--exact", "--ignored", name], {
        cwd: scratch, env: { ...env(profile), TMPDIR: scratch, MINI_TEST_BROWSER_PACKAGE: releasePackage,
          ...(supplied && { MINI_TEST_BROWSER_CANDIDATE: supplied, MINI_TEST_BROWSER_HOST_VERSION: hostVersion }) },
        timeout: 30000, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
      });
      assert.equal(result.status, 0, `the signed Browser rehearsal must succeed: ${test}`);
      assert(result.stdout.includes(`test ${name} ... ok`) && result.stdout.includes("1 passed; 0 failed"),
        `the named Browser rehearsal must actually run: ${test}`);
      rollbacks.push(kind);
    }
    assert.deepEqual(await Promise.all(published.map(open)), savedHashes);

    // Reopen the recipient's persisted profile. No sign-in, reinstall or workspace reselection.
    await stopHost(readerHost.host, gracefulReopen ? "graceful" : "abrupt");
    local = (await startHost(profile, "Teammate Mini host after restart")).local;
    const restoredContext = (await local("GET", "/contexts")).active;
    for (const [key, value] of Object.entries(context)) assert.equal(restoredContext[key], value, `restored ${key}`);
    assert.deepEqual(await Promise.all(published.map(open)), savedHashes);
    const stillInstalled = await local("GET", `/apps/${app}`);
    assert.deepEqual([stillInstalled.version, stillInstalled.sha256, stillInstalled.source], [before.version, before.sha256, before.source]);
    const build = await local("GET", "/status");
    assert.equal(build.version, hostVersion);
    assert.equal((await operatorHost.local("GET", "/status")).version, build.version);
    console.log(`PASS: two independently connected Mini profiles shared and reopened both exact packet revisions after explicit and simulated startup rollback, including after the teammate's Mini host ${gracefulReopen ? "quit cleanly" : "was force-stopped"} and reopened.`);
    const evidence = JSON.stringify({ hostVersion: build.version, hostApi: build.api, shellBuild: build.shellBuild,
      fixtureHostSha256: hash(readFileSync(binary)), rehearsalBinarySha256: hash(readFileSync(packetRehearsal)),
      portalSha256: hash(readFileSync(portalBinary)), refusal: refusal.error.detail.reason, rollbacks,
      reopen: gracefulReopen ? "graceful" : "abrupt", browserVersion: before.version,
      browserSha256: before.sha256, offeredVersion, offeredSha256: hash(candidateBytes) });
    if (boundaryReport) writeFileSync(boundaryReport, evidence, { flag: "wx" });
    console.log(evidence);
  }
} finally {
  for (const process of procs.reverse()) await stopHost(process);
  rmSync(scratch, { recursive: true, force: true });
}
