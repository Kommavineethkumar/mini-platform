// Opt-in, synthetic Portal API only; not a browser or deployed Portal check.
// env -i PATH=/usr/bin:/bin TMPDIR=/tmp <node> tools/e2e/partner-queued-revoke.api.e2e.mjs --fixture-only MINI_CLI SHA256 SOURCE_REFERENCE
// SOURCE_REFERENCE identifies the reviewed source contract, not the executable's build commit. Use a verified local CLI.
// The runner starts only two new numeric-loopback Portal fixtures, with reciprocal allowlists and disposable identities.
// Unlike the P40 browser suite, this covers revocation while delivery is retrying to an offline recipient; no builds or downloads.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdir, mkdtemp, readFile, realpath, rm, stat } from "node:fs/promises";
import { basename, isAbsolute, join, resolve } from "node:path";
import { setTimeout as pause } from "node:timers/promises";

if (process.platform === "darwin") delete process.env.__CF_USER_TEXT_ENCODING;
const [mode, cliPath, cliSha, sourceReference] = process.argv.slice(2);
assert(process.execArgv.length === 0 && process.argv.length === 6 && mode === "--fixture-only" &&
  /^[a-f0-9]{40}$/.test(sourceReference) &&
  Object.keys(process.env).every(k => k === "PATH" || k === "TMPDIR") &&
  process.env.PATH === "/usr/bin:/bin" && isAbsolute(process.env.TMPDIR ?? ""), "Use the sterile launcher and pinned CLI.");
const cli = await realpath(resolve(cliPath));
const digest = bytes => createHash("sha256").update(bytes).digest("hex");
assert.equal(basename(cli), "mini");
assert.match(cliSha, /^[a-f0-9]{64}$/);
assert((await stat(cli)).mode & 0o111);
assert.equal(digest(await readFile(cli)), cliSha, "Unexpected CLI fixture bytes.");
const root = await mkdtemp(join(await realpath(process.env.TMPDIR), "mini-queued-revoked-"));
const children = new Set();
const id = value => typeof value === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(value);
let stage = "Allocate two new owned Portal directories", result;
const receipt = {
  test: "partner-queued-revoke",
  scope: "synthetic two-Portal ordinary API and signed loopback retry only; no installed UI, deployments or providers",
  fixtureCliSha256: cliSha,
  inspectedSourceReference: sourceReference,
  sourceReferenceProvesArtifactBuildCommit: false,
};

function origin(raw) {
  const url = new URL(raw);
  assert(url.protocol === "http:" && url.hostname === "127.0.0.1" && url.port && url.origin === raw, "Expected numeric IPv4 loopback only.");
  return url;
}
async function waitFor(test, ms, pollMs = 90) {
  for (const until = Date.now() + ms; Date.now() < until;) {
    const value = await test();
    if (value) return value;
    await pause(pollMs);
  }
  throw new Error("Fixture stage timed out.");
}
async function makePortal(name) {
  const home = join(root, name), temp = join(home, "tmp"), data = join(home, "data");
  await mkdir(home); await mkdir(temp); await mkdir(data);
  return { home, temp, data, proc: undefined, addr: undefined };
}
async function startPortal(p) {
  assert(!p.proc || p.proc.exitCode !== null || p.proc.signalCode !== null);
  const port = p.addr ? origin(p.addr).port : "0";
  const args = ["portal", "--data", p.data, "--listen", "127.0.0.1:" + port,
    "--federation", "--federation-insecure-local", "--closed=false"];
  if (p.addr) args.push("--public-url", p.addr);
  const proc = spawn(cli, args, { cwd: p.home, env: {
    PATH: "/usr/bin:/bin", HOME: p.home, TMPDIR: p.temp, MINI_HOME: p.home, MINI_LOG_DIR: join(p.home, "logs"),
    MINI_KEYSTORE: "keyfile", MINI_SHELL_ENV: "0", MINI_PORTAL_FEDERATION_RETRY_MS: "500",
  }, stdio: ["ignore", "pipe", "pipe"] });
  p.proc = proc;
  children.add(proc);
  let output = "", failed = false;
  proc.on("error", () => { failed = true; });
  for (const stream of [proc.stdout, proc.stderr]) stream.on("data", chunk => { output = (output + chunk).slice(-32768); });
  const initial = !p.addr;
  const fields = await waitFor(() => {
    if (failed || proc.exitCode !== null || proc.signalCode !== null) throw new Error("Owned Portal did not start.");
    const addr = /Mini portal running at (http:\/\/127\.0\.0\.1:\d+)(?:\s|$)/.exec(output)?.[1];
    const setupCode = /Setup code:\s*([\w-]+)/.exec(output)?.[1];
    return addr && (!initial || setupCode) ? { addr, setupCode } : undefined;
  }, 6500);
  origin(fields.addr);
  if (!initial) assert.equal(fields.addr, p.addr, "Reopened peer address changed.");
  p.addr = fields.addr;
  return fields.setupCode;
}
async function stop(proc, requireClean = false) {
  if (!proc?.pid || proc.exitCode !== null || proc.signalCode !== null) {
    assert(!requireClean, "Disposable peer exited early.");
    return;
  }
  const done = once(proc, "exit").then(() => true);
  proc.kill("SIGTERM");
  if (!await Promise.race([done, pause(6500, false, { ref: false })])) {
    proc.kill("SIGKILL");
    assert(await Promise.race([done, pause(3500, false, { ref: false })]), "Owned peer could not be stopped.");
    assert(!requireClean, "Required a clean disposable peer outage.");
  }
  if (requireClean) assert.equal(proc.exitCode, 0, "Disposable peer did not stop cleanly.");
}
async function json(p, path, method = "GET", token, body, expected = 200) {
  assert(p.proc?.pid && p.proc.exitCode === null && p.proc.signalCode === null);
  const base = origin(p.addr);
  const url = new URL(path, base);
  assert(path.startsWith("/") && !path.startsWith("//") && url.origin === base.origin);
  const reply = await fetch(url, { method, redirect: "error", signal: AbortSignal.timeout(5000),
    headers: { ...(token && { Authorization: "Bearer " + token }),
      ...(body !== undefined && { "Content-Type": "application/json" }) },
    ...(body !== undefined && { body: JSON.stringify(body) }) });
  if (reply.status !== expected) throw Object.assign(new Error("Unexpected fixture HTTP status."), { safeStatus: reply.status });
  return reply.json();
}
const api = (p, path, method, token, body, expected) => json(p, "/portal/v1" + path, method, token, body, expected);
const peerHost = p => origin(p.addr).host;
async function publicIdentity(p) {
  const info = await json(p, "/.well-known/mini-portal");
  assert.equal(info.host, peerHost(p));
  assert.equal(info.inbox, p.addr + "/fed/v1/inbox");
  assert(info.keys?.length && info.keys.every(k => k.alg === "ed25519"));
  return info;
}
async function orgOwner(p, setupCode, slug) {
  assert(id(setupCode));
  const account = await api(p, "/auth/register", "POST", undefined,
    { name: "Fixture " + slug, email: slug + "@partner-revoke.test", password: randomUUID(), setupCode });
  assert(id(account.user?.id) && id(account.token));
  const org = (await api(p, "/orgs", "POST", account.token, { name: "Fixture " + slug, slug })).org;
  assert(id(org.id));
  return { ...account, org: org.id, slug };
}

try {
  const a = await makePortal("origin"), b = await makePortal("peer");
  stage = "Start two distinct numeric-loopback Portal instances and verify signed routing identity";
  const [aCode, bCode] = await Promise.all([startPortal(a), startPortal(b)]);
  assert.notEqual(a.addr, b.addr);
  const [aIdentity, bIdentity] = await Promise.all([publicIdentity(a), publicIdentity(b)]);
  assert.notDeepEqual(aIdentity.keys, bIdentity.keys, "Expected independent Portal keys.");

  stage = "Create disposable orgs, exact peer allowlists and ordinary named receiving member";
  const sender = await orgOwner(a, aCode, "origin"), peer = await orgOwner(b, bCode, "receiving");
  await api(a, "/orgs/" + sender.org + "/federation", "PUT", sender.token, { enabled: true, allow: [peerHost(b)], deny: [] });
  await api(b, "/orgs/" + peer.org + "/federation", "PUT", peer.token, { enabled: true, allow: [peerHost(a) + "/" + sender.slug], deny: [] });
  const receiverWorkspace = (await api(b, "/orgs/" + peer.org + "/workspaces", "POST", peer.token, { name: "Receiving" })).workspace.id;
  const email = "named-member@partner-revoke.test";
  const invite = await api(b, "/orgs/" + peer.org + "/invites", "POST", peer.token, { email, role: "member", workspaceIds: [receiverWorkspace] });
  assert(id(invite.token));
  const receiver = await api(b, "/auth/register", "POST", undefined,
    { name: "Receiving member", email, password: randomUUID(), inviteToken: invite.token });
  assert(id(receiver.user?.id) && id(receiver.token) && receiver.user.id !== peer.user.id);
  const verifyMember = async () => {
    const me = await api(b, "/me", "GET", receiver.token);
    assert.equal(me.user.id, receiver.user.id);
    assert.deepEqual(me.orgs.map(o => [o.id, o.role, o.workspaces.map(w => w.id)]), [[peer.org, "member", [receiverWorkspace]]]);
  };
  await verifyMember();
  const workspace = (await api(a, "/orgs/" + sender.org + "/workspaces", "POST", sender.token, { name: "Origin" })).workspace.id;
  const project = (await api(a, "/workspaces/" + workspace + "/projects", "POST", sender.token, { name: "Review" })).project.id;
  assert(id(workspace) && id(project));
  const sharePath = "/orgs/" + sender.org + "/partner-shares";
  const pilot = await api(a, sharePath + "/pilot", "PUT", sender.token, { enabled: true });
  assert.equal(pilot.pilot.enabled, true);
  const recipient = "user:" + receiver.user.id + "@" + peerHost(b);
  const reference = share => "mini-share:" + peerHost(a) + "/" + share.id;
  const snapshot = async (title, content) => (await api(a, "/orgs/" + sender.org + "/snapshots", "POST", sender.token,
    { title, kind: "report", content, projectId: project })).snapshot.id;
  const share = async snapshotId => (await api(a, sharePath, "POST", sender.token, { snapshotId, recipient })).share;
  const record = async shareId => (await api(a, sharePath, "GET", sender.token)).shares.find(s => s.id === shareId);
  const open = (ref, status) => api(b, "/me/partner-shares/open", "POST", receiver.token, { reference: ref }, status);
  const messageHistory = async () => {
    const convs = (await api(b, "/orgs/" + peer.org + "/conversations?kind=dm", "GET", receiver.token)).conversations;
    assert(convs.length <= 1, "Expected one shared DM and no duplicate conversations.");
    if (!convs.length) return [];
    assert(id(convs[0].id));
    return (await api(b, "/orgs/" + peer.org + "/conversations/" + convs[0].id + "/messages", "GET", receiver.token)).messages;
  };
  const refs = (messages, exact) => messages.filter(row => row.body.split(/\s+/).includes(exact));

  stage = "Positive control: live reference delivers and opens read-only across both Portals";
  const controlText = "Synthetic allowed snapshot " + randomUUID();
  const control = await share(await snapshot("Live control", controlText));
  assert(id(control.id));
  const controlRef = reference(control);
  await waitFor(async () => refs(await messageHistory(), controlRef).length === 1, 18000);
  const opened = (await open(controlRef, 200)).share;
  assert.deepEqual([opened.id, opened.content, opened.readOnly], [control.id, controlText, true]);

  stage = "Stop only recipient Portal; queue exactly one new ordinary share and observe retrying";
  const privateText = "Synthetic snapshot content that must never enter the DM " + randomUUID();
  const privateSnapshot = await snapshot("Withheld while offline", privateText);
  const previousPid = b.proc.pid;
  await stop(b.proc, true);
  const target = await share(privateSnapshot);
  assert(id(target.id) && target.id !== control.id);
  const targetRef = reference(target);
  const retry = await waitFor(async () => {
    const r = await record(target.id);
    return r?.delivery?.state === "retrying" && r.delivery.attempts >= 1 ? r : undefined;
  }, 18000);
  assert.deepEqual([retry.snapshotId, retry.state, retry.openCount], [privateSnapshot, "live", 0]);

  stage = "Revoke the exact share while recipient Portal is still offline";
  const { share: revoked, alreadyRevoked } = await api(a, sharePath + "/" + target.id, "DELETE", sender.token);
  assert.equal(alreadyRevoked, false);
  assert.deepEqual([revoked.id, revoked.state, revoked.openCount, revoked.delivery.state], [target.id, "revoked", 0, "retrying"]);

  stage = "Restart recipient on its same owned data, address and federation identity";
  await startPortal(b);
  assert.notEqual(b.proc.pid, previousPid);
  assert.deepEqual(await publicIdentity(b), bIdentity);
  await verifyMember();

  stage = "Observe normal retry delivery of only the reference, without resend or duplicate";
  // The retry delay and scheduler cadence are independent: outbox::passes can sleep for 30s.
  let lastDelivery = "not yet observed";
  try {
    await waitFor(async () => {
      const status = (await record(target.id))?.delivery?.state;
      lastDelivery = ["pending", "retrying", "delivered", "refused", "failed"].includes(status) ? status : "other";
      if (status !== "delivered") return false;
      const messages = refs(await messageHistory(), targetRef);
      assert(messages.length <= 1, "A queued reference must not duplicate.");
      return messages.length === 1;
    }, 45000, 250);
  } catch (error) {
    stage += " (last delivery state: " + lastDelivery + ")";
    throw error;
  }
  const firstHistory = await messageHistory();
  const [late] = refs(firstHistory, targetRef);
  assert(id(late.id));
  assert.equal(late.from, "user:" + sender.user.id + "@" + peerHost(a));
  assert(!firstHistory.some(row => row.body.includes(privateText)));
  assert.equal(refs(firstHistory, controlRef).length, 1);

  stage = "Named recipient receives exact revocation without content and control still opens";
  const refused = await open(targetRef, 403);
  assert.equal(refused.error?.detail?.code, "share_revoked");
  assert.equal(refused.share, undefined);
  assert(!JSON.stringify(refused).includes(privateText));
  const controlAfter = (await open(controlRef, 200)).share;
  assert.deepEqual([controlAfter.id, controlAfter.content, controlAfter.readOnly], [control.id, controlText, true]);

  stage = "Confirm one retained remote message and zero successful opens of the revoked share";
  const after = await record(target.id);
  assert.deepEqual([after.id, after.snapshotId, after.state, after.openCount, after.lastOpenedAt, after.delivery.state],
    [target.id, privateSnapshot, "revoked", 0, null, "delivered"]);
  const finalHistory = await messageHistory();
  assert.deepEqual(refs(finalHistory, targetRef).map(m => m.id), [late.id]);
  assert.equal(finalHistory.length, 2);
  assert(!finalHistory.some(row => row.body.includes(privateText)));

  result = { ...receipt, outcome: "passed", portals: 2, ordinaryRecipientRole: "member", originalRecipientPeerIdentity: true,
    initialDeliveryState: retry.delivery.state, revokedBeforeDelivery: true, finalDeliveryState: after.delivery.state,
    namedRecipientMessagesForRevokedShare: 1, revokedOpenStatus: 403, revokedOpenCode: "share_revoked", successfulRevokedOpens: 0,
    referenceOnly: true, positiveControlReadOnlyBeforeAndAfter: true, recipientPortalRestarted: true };
} catch (error) {
  const safeHttpStatus = Number.isInteger(error?.safeStatus) ? error.safeStatus : undefined;
  result = { ...receipt, outcome: "failed", stage, safeHttpStatus };
} finally {
  const stopped = await Promise.allSettled([...children].map(proc => stop(proc)));
  try {
    assert(stopped.every(item => item.status === "fulfilled"));
    await rm(root, { recursive: true, force: true });
  } catch {
    result = { ...receipt, outcome: "failed", stage: "Cleanup of owned Portal fixtures" };
  }
}
if (result.outcome !== "passed") process.exitCode = 1;
console.log(JSON.stringify(result));
