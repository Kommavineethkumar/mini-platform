// P85: a new Portal account must not pick the first shared workspace or displace another active team.
// Use a disposable, headless test-only Mini build with host_builder's provider detection disabled.
// This script does not need providers, production Mini, or native window access.
// For --back-after-join, use the provider-disabled rehearsal_host example and
// set MINI_P185_HOST_SHA256 to its digest, and pass a separate CLI executable
// as --portal-fixture (only its Portal mode runs).
// In a disposable source copy, switch the single host_builder .detect_agents(true) to false.
// Build the SDK layout editor and Shell, then cargo build --locked -p mini --no-default-features.
// Usage: node tools/e2e/onboarding-workspace.e2e.mjs /path/to/isolated-mini --provider-discovery-disabled [--link-only | --approval | --invite-approval | --stale-choice | --same-name | --back-after-join] [--portal-fixture /path/to/isolated-portal-mini]
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { randomBytes, createHash } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync, mkdirSync, existsSync, rmSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const arg = process.argv[2];
if (!arg || process.argv[3] !== "--provider-discovery-disabled") {
  throw new Error("Provide a test-only Mini binary with automatic provider detection disabled (see usage).");
}
const binary = resolve(arg);
const portalFlag = process.argv.indexOf("--portal-fixture");
if (portalFlag >= 0 && (!process.argv[portalFlag + 1] || process.argv[portalFlag + 1].startsWith("--"))) {
  throw new Error("Provide the separate disposable Portal fixture executable.");
}
const portalBinary = portalFlag < 0 ? binary : resolve(process.argv[portalFlag + 1]);
const modes = ["--link-only", "--approval", "--invite-approval", "--stale-choice", "--same-name", "--back-after-join"].filter((flag) => process.argv.includes(flag));
if (modes.length > 1) throw new Error("Choose one onboarding fixture mode.");
const backAfterJoin = modes[0] === "--back-after-join";
if (backAfterJoin) {
  const sha = process.env.MINI_P185_HOST_SHA256;
  assert(portalFlag >= 0 && binary !== portalBinary, "Use separate rehearsal Host and Portal executables.");
  assert(/^[0-9a-f]{64}$/.test(sha ?? "") &&
    createHash("sha256").update(readFileSync(binary)).digest("hex") === sha, "Rehearsal Host checksum mismatch.");
}
const staleChoice = modes[0] === "--stale-choice";
const sameName = modes[0] === "--same-name";
const firstInviteApproval = modes[0] === "--invite-approval";
const signInApproval = modes[0] === "--approval";
const linkOnly = modes[0] === "--link-only" || firstInviteApproval;
const needsApproval = signInApproval || firstInviteApproval;
const workspace = fileURLToPath(new URL("../..", import.meta.url));
const root = mkdtempSync(join(tmpdir(), "mini-onboarding-workspace-"));
const children = new Set();
let rehearsalHome;
const secrets = [];
const remember = (v) => { if (typeof v === "string" && v.length >= 8) secrets.push(v); return v; };
const password = () => remember(randomBytes(24).toString("base64url"));
const pause = (ms) => new Promise((done) => { const t = setTimeout(done, ms); t.unref(); });
const freePort = async () => {
  const listener = createServer();
  listener.listen(0, "127.0.0.1");
  await once(listener, "listening");
  const { port } = listener.address();
  await new Promise((done) => listener.close(done));
  return port;
};
const until = async (label, test) => {
  const end = Date.now() + 15000;
  do { const value = await test(); if (value) return value; await pause(50); } while (Date.now() < end);
  throw new Error(`Timed out waiting for ${label}`);
};
function child(name, args, executable = binary, home = join(root, name)) {
  mkdirSync(home, { recursive: true });
  const env = { PATH: "/usr/bin:/bin", HOME: home, MINI_HOME: home, MINI_LOG_DIR: join(home, "logs"),
    MINI_KEYSTORE: "keyfile", MINI_SHELL_ENV: "0" };
  const proc = spawn(executable, args, { env, cwd: home, stdio: ["ignore", "pipe", "pipe"] });
  children.add(proc);
  let output = "";
  proc.on("error", () => { output += "\nProcess could not start"; });
  proc.stdout.on("data", (chunk) => { output += chunk; });
  proc.stderr.on("data", (chunk) => { output += chunk; });
  return () => output;
}
async function json(base, method, path, body, token) {
  const res = await fetch(base + path, { method, redirect: "error", signal: AbortSignal.timeout(5000),
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), "Content-Type": "application/json" },
    body: body == null ? undefined : JSON.stringify(body) });
  assert(res.ok, `${method} ${path} returned ${res.status}`);
  return res.json();
}
async function portal(label, advertise = false) {
  const port = await freePort(), url = `http://127.0.0.1:${port}`;
  const output = child(label, ["portal", "--data", join(root, `${label}-data`), "--listen", `127.0.0.1:${port}`, "--closed", ...(advertise ? ["--public-url", url] : [])], portalBinary);
  const code = remember(await until("setup code", () => /Setup code:\s*([\w-]+)/.exec(output())?.[1]));
  return { url, code, call: (method, path, body, token) => json(url, method, `/portal/v1${path}`, body, token) };
}
async function host() {
  if (backAfterJoin) {
    rehearsalHome = mkdtempSync(join(tmpdir(), "mini-app-host-reopen-"));
    const profile = join(rehearsalHome, "profile");
    mkdirSync(profile);
    child("host", ["serve", "--port", "0", "--profile", profile], binary, rehearsalHome);
    const { port, shellToken: token } = await until("rehearsal Host runtime", () => {
      try {
        const config = JSON.parse(readFileSync(join(profile, "runtime.json"), "utf8"));
        if (config.port > 0 && config.shellToken) return config;
      } catch { /* Host has not written runtime.json yet. */ }
    });
    const url = `http://127.0.0.1:${port}`;
    remember(token);
    return { url, token, call: (method, path, body) => json(url, method, `/api/v1${path}`, body, token) };
  }
  const port = await freePort(), url = `http://127.0.0.1:${port}`;
  const output = child("host", ["serve", "--dev", "--port", String(port), "--profile", join(root, "profile")]);
  await until("Mini host", () => output().includes("Mini host running"));
  const token = remember((await json(url, "GET", "/api/v1/dev/shell-token")).token);
  assert(token, "No fixture shell token");
  return { url, token, call: (method, path, body) => json(url, method, `/api/v1${path}`, body, token) };
}
const operator = (email, pass, code) => ({ name: "Fixture Operator", email, password: pass, setupCode: code });
try {
  const prior = await portal("prior-portal"), next = await portal("new-portal", linkOnly), shell = await host();
  const oldOperator = operator("owner@prior.fixture.test", password(), prior.code);
  const oldToken = remember((await prior.call("POST", "/auth/register", oldOperator)).token);
  const oldOrg = (await prior.call("POST", "/orgs", { name: sameName ? "New Team" : "Prior Team", slug: "prior-team" }, oldToken)).org.id;
  const oldWs = (await prior.call("POST", `/orgs/${oldOrg}/workspaces`, { name: "General" }, oldToken)).workspace.id;
  const oldAccount = await shell.call("POST", "/accounts", { email: oldOperator.email, password: oldOperator.password, portalUrl: prior.url });
  const oldScope = { account: oldAccount.id, org: oldOrg, workspace: `${oldAccount.id}/${oldWs}` };
  await shell.call("PUT", "/contexts/active", oldScope);
  const active = () => shell.call("GET", "/contexts").then((tree) => tree.active);
  assert.deepEqual(await active(), oldScope);

  const owner = remember((await next.call("POST", "/auth/register", operator("owner@new.fixture.test", password(), next.code))).token);
  const org = (await next.call("POST", "/orgs", { name: "New Team", slug: "new-team" }, owner)).org.id;
  const create = async (name, slug) => (await next.call("POST", `/orgs/${org}/workspaces`, { name, slug }, owner)).workspace.id;
  const first = await (sameName ? create("General", "design") : create("Design"));
  const second = await (sameName ? create("General", "delivery") : create("Delivery"));
  assert.notEqual(first, second);
  const email = "new-member@new.fixture.test";
  const findMember = async () => (await next.call("GET", `/orgs/${org}/members`, null, owner)).members.filter(m => m.email === email);
  const enableApproval = async () => {
    await next.call("PUT", `/orgs/${org}/policies/devices`, { requireApproval: true }, owner);
    await next.call("POST", `/orgs/${org}/policies/devices/publish`, {}, owner);
  };
  if (firstInviteApproval) {
    await enableApproval();
    assert.equal((await findMember()).length, 0, "The fixture recipient must not exist before joining.");
  }
  const issued = await next.call("POST", `/orgs/${org}/invites`, { email, role: "member", workspaceIds: backAfterJoin ? [second] : [first, second] }, owner);
  const inviteCode = remember(issued.token);
  const link = remember(issued.url);
  if (linkOnly) {
    assert(typeof link === "string" && link.startsWith(`${next.url}/invite/`), "Portal did not produce a link for this fixture");
  }
  const invite = linkOnly ? link : inviteCode;
  const memberPassword = password();
  const approvalReady = join(root, "member-waiting");
  const approvalDone = join(root, "operator-approved");
  const choiceReady = join(root, "workspace-selected"), choiceChanged = join(root, "workspace-removed");
  let member;
  if (signInApproval) {
    // This branch signs an existing member into a new device. Initial enrolment
    // happens before the approval policy is enabled, as a separate setup step.
    const registered = await next.call("POST", "/auth/register", {
      name: "Fixture Member", email, password: memberPassword, inviteToken: inviteCode,
    });
    remember(registered.token);
    member = registered.user.id;
    await enableApproval();
  }

  const env = { PATH: process.env.PATH, HOME: process.env.HOME, COREPACK_HOME: process.env.COREPACK_HOME, COREPACK_ENABLE_NETWORK: "0",
    MINI_P85_SHELL_URL: shell.url, MINI_P85_SHELL_TOKEN: shell.token, MINI_P85_PRIOR: JSON.stringify(oldScope),
    MINI_P85_PORTAL_URL: next.url, MINI_P85_LINK_ONLY: linkOnly ? "1" : "", MINI_P85_EMAIL: email, MINI_P85_INVITE: invite, MINI_P85_PASSWORD: memberPassword,
    ...(needsApproval ? { MINI_P85_APPROVAL_READY: approvalReady, MINI_P85_APPROVAL_DONE: approvalDone,
      MINI_P85_FIRST_INVITE_APPROVAL: firstInviteApproval ? "1" : "" } : {}),
    ...(staleChoice ? { MINI_P85_CHOICE_READY: choiceReady, MINI_P85_CHOICE_CHANGED: choiceChanged } : {}),
    MINI_P185_BACK_AFTER_JOIN: backAfterJoin ? "1" : "", MINI_P85_SAME_NAME: sameName ? "1" : "", MINI_P85_ORG: org, MINI_P85_OTHER_WORKSPACE: first, MINI_P85_EXPECTED_WORKSPACE: second };
  const run = spawn("corepack", ["pnpm", "--filter", "@mini/shell", "test", "src/pages/tests/onboarding.portal-live.test.ts", "-t", "two real Portal accounts"],
    { cwd: workspace, env, stdio: ["ignore", "pipe", "pipe"] });
  children.add(run);
  let log = "";
  run.stdout.on("data", (c) => { log += c; });
  run.stderr.on("data", (c) => { log += c; });
  const exited = once(run, "exit");
  if (needsApproval) {
    const ready = await until("recipient to confirm the waiting screen", () =>
      existsSync(approvalReady) ? "waiting" : run.exitCode !== null ? "exited" : undefined);
    if (ready === "waiting") {
      assert.deepEqual(await active(), oldScope);
      if (firstInviteApproval) {
        const joined = await findMember();
        assert.equal(joined.length, 1, "The invite should register exactly one fixture teammate.");
        member = joined[0].userId;
      }
      const listed = (await next.call("GET", `/orgs/${org}/devices`, null, owner)).devices;
      const pending = listed.filter(d => d.status === "pending");
      assert(pending.length === 1 && pending[0].userId === member, "Expected one pending device for the exact fixture teammate.");
      const approved = await next.call("POST", `/orgs/${org}/devices/${pending[0].id}/approve`, {}, owner);
      assert(approved.device.id === pending[0].id && approved.device.status === "approved", "Operator did not approve the exact device.");
      assert.deepEqual(await active(), oldScope);
      writeFileSync(approvalDone, "approved", { flag: "wx" });
    }
  }
  if (staleChoice) {
    const selected = await until("member to select the workspace before losing access", () =>
      existsSync(choiceReady) ? "selected" : run.exitCode !== null ? "exited" : undefined);
    if (selected === "selected") {
      assert.deepEqual(await active(), oldScope);
      const joined = await findMember();
      assert.equal(joined.length, 1, "The fixture recipient should already be signed in.");
      await next.call("DELETE", `/workspaces/${second}/members/${joined[0].userId}`, null, owner);
      writeFileSync(choiceChanged, "removed", { flag: "wx" });
    }
  }
  const [code] = await exited;
  for (const secret of secrets) log = log.split(secret).join("[redacted]");
  process.stdout.write(log);
  assert.equal(code, 0, "Live Shell/Portal workspace check failed");
  if (backAfterJoin) {
    assert.equal((await findMember()).length, 1, "Abandoning setup and signing in again must not enroll a second member.");
  }
  if (firstInviteApproval) {
    const joined = await findMember();
    assert(joined.length === 1 && joined[0].userId === member, "Rechecking approval changed the invite recipient.");
    const listed = (await next.call("GET", `/orgs/${org}/devices`, null, owner)).devices;
    const devices = listed.filter(d => d.userId === member);
    assert(devices.length === 1 && devices[0].status === "approved", "Expected one approved device and no repeated enrollment.");
  }
} catch (error) {
  let safe = String(error);
  for (const secret of secrets) safe = safe.split(secret).join("[redacted]");
  console.error(safe);
  process.exitCode = 1;
} finally {
  await Promise.all([...children].map(async (p) => {
    if (p.exitCode !== null || p.signalCode) return;
    const exited = once(p, "exit");
    p.kill("SIGTERM");
    await Promise.race([exited, pause(3000)]);
    if (p.exitCode === null && !p.signalCode) { p.kill("SIGKILL"); await exited; }
  }));
  if (rehearsalHome) rmSync(rehearsalHome, { recursive: true, force: true });
  rmSync(root, { recursive: true, force: true });
}
