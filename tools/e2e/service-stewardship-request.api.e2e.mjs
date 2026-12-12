// Opt-in synthetic cross-team API acceptance. No Agent execution, browser, downloads or deployments.
// env -i PATH=/usr/bin:/bin TMPDIR=/tmp <node> tools/e2e/service-stewardship-request.api.e2e.mjs --fixture-only MINI_CLI SHA256 SOURCE_REFERENCE
// SOURCE_REFERENCE identifies the reviewed source contract, not the executable's build commit.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, readFile, realpath, rm, stat } from "node:fs/promises";
import { basename, isAbsolute, join, resolve } from "node:path";
import { setTimeout as pause } from "node:timers/promises";

if (process.platform === "darwin") delete process.env.__CF_USER_TEXT_ENCODING;
const [mode, cliPath, cliSha, sourceReference] = process.argv.slice(2);
assert(process.execArgv.length === 0 && process.argv.length === 6 && mode === "--fixture-only" &&
  Object.keys(process.env).every(k => k === "PATH" || k === "TMPDIR") &&
  process.env.PATH === "/usr/bin:/bin" && isAbsolute(process.env.TMPDIR ?? "") &&
  /^[a-f0-9]{40}$/.test(sourceReference) && /^[a-f0-9]{64}$/.test(cliSha), "Use the sterile launcher and pinned fixture CLI.");
const cli = await realpath(resolve(cliPath));
assert.equal(basename(cli), "mini");
const file = await stat(cli);
assert(file.isFile() && (file.mode & 0o111));
assert.equal(createHash("sha256").update(await readFile(cli)).digest("hex"), cliSha, "Fixture CLI bytes changed.");
const root = await mkdtemp(join(await realpath(process.env.TMPDIR), "mini-service-stewardship-"));
const receipt = { test: "service-stewardship-request", scope: "synthetic cross-team Portal actions only; no rendered UI, Agent execution, deployment, or release proof",
  fixtureCliSha256: cliSha, inspectedSourceReference: sourceReference, sourceReferenceProvesArtifactBuildCommit: false };
const fixtureId = value => typeof value === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(value);
let stage = "Start owned loopback Portal", result, proc;

async function ready() {
  proc = spawn(cli, ["portal", "--data", join(root, "data"), "--listen", "127.0.0.1:0", "--closed=false"], {
    cwd: root, env: { PATH: "/usr/bin:/bin", HOME: root, TMPDIR: root, MINI_HOME: root, MINI_LOG_DIR: join(root, "logs"),
      MINI_KEYSTORE: "keyfile", MINI_SHELL_ENV: "0", MINI_PORTAL_FEDERATION: "0" }, stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "", failed = false;
  proc.on("error", () => { failed = true; });
  for (const stream of [proc.stdout, proc.stderr]) stream.on("data", data => { output = (output + data).slice(-32768); });
  for (let until = Date.now() + 6000; !failed && proc.exitCode === null && proc.signalCode === null && Date.now() < until;) {
    const raw = /Mini portal running at (http:\/\/127\.0\.0\.1:\d+)(?:\s|$)/.exec(output)?.[1];
    const setupCode = /Setup code:\s*([\w-]+)/.exec(output)?.[1];
    if (raw && setupCode) {
      const base = new URL(raw);
      assert(base.protocol === "http:" && base.hostname === "127.0.0.1" && base.port && base.origin === raw);
      const api = async (method, path, token, body, expected = 200) => {
        const url = new URL("/portal/v1" + path, base);
        assert(path.startsWith("/") && !path.startsWith("//") && url.origin === base.origin && url.pathname.startsWith("/portal/v1/"));
        const res = await fetch(url, { method, redirect: "error", signal: AbortSignal.timeout(5000),
          headers: { ...(token && { Authorization: "Bearer " + token }), ...(body !== undefined && { "Content-Type": "application/json" }) },
          ...(body !== undefined && { body: JSON.stringify(body) }) });
        if (res.status !== expected) throw Object.assign(new Error("Unexpected fixture status."), { safeStatus: res.status });
        return res.json();
      };
      return { setupCode, api };
    }
    await pause(30);
  }
  throw new Error("Owned Portal did not become ready.");
}
async function cleanup() {
  if (proc?.pid && proc.exitCode === null && proc.signalCode === null) {
    const exit = once(proc, "exit").then(() => true);
    proc.kill("SIGTERM");
    if (!await Promise.race([exit, pause(6500, false, { ref: false })])) {
      proc.kill("SIGKILL");
      if (!await Promise.race([exit, pause(3500, false, { ref: false })])) throw new Error("Owned Portal failed to exit.");
    }
  }
  await rm(root, { recursive: true, force: true });
}

try {
  const { setupCode, api } = await ready();
  stage = "Create three disposable workspaces and independently invited team members";
  const op = await api("POST", "/auth/register", undefined,
    { name: "Fixture operator", email: "op@service-stewardship.test", password: randomUUID(), setupCode });
  assert(fixtureId(op.token));
  const { org } = await api("POST", "/orgs", op.token, { name: "Fixture teams", slug: "fixture-teams" });
  assert(fixtureId(org.id));
  const orgPath = "/orgs/" + org.id;
  const workspace = async name => {
    const ws = (await api("POST", orgPath + "/workspaces", op.token, { name })).workspace.id;
    assert(fixtureId(ws));
    return ws;
  };
  const provider = await workspace("Providing team"), requester = await workspace("Requesting team"), control = await workspace("Unrelated team");
  assert.equal(new Set([provider, requester, control]).size, 3);
  const wsPath = ws => "/workspaces/" + ws;
  const joinMember = async (name, team, lead = false) => {
    const email = name + "@service-stewardship.test";
    const { token: inviteToken } = await api("POST", orgPath + "/invites", op.token, { email, role: "member", workspaceIds: [team] });
    assert(fixtureId(inviteToken));
    const account = await api("POST", "/auth/register", undefined, { name, email, password: randomUUID(), inviteToken });
    assert(fixtureId(account.user?.id) && fixtureId(account.token));
    if (lead) await api("POST", wsPath(team) + "/members", op.token, { userId: account.user.id, role: "admin" });
    const { user, orgs } = await api("GET", "/me", account.token);
    assert.equal(user.id, account.user.id);
    assert.deepEqual(orgs.map(o => [o.id, o.role, o.workspaces.map(w => [w.id, w.role])]),
      [[org.id, "member", [[team, lead ? "admin" : "member"]]]]);
    return account;
  };
  const old = await joinMember("original-lead", provider, true), next = await joinMember("new-lead", provider, true);
  const buyer = await joinMember("requesting-member", requester), other = await joinMember("unrelated-member", control);
  assert.equal(new Set([old.user.id, next.user.id, buyer.user.id, other.user.id]).size, 4);

  stage = "Original lead publishes revision one; requester submits and receives one human acceptance";
  const supplier = wsPath(provider) + "/agent-services", directory = wsPath(requester) + "/agent-services";
  const { listing } = await api("POST", supplier, old.token, { name: "Fixture release review", requiredInputs: "A synthetic checklist",
    output: "A reviewed checklist", leadTimeDays: 2, excludes: "No deployment or Agent execution", requesterWorkspaceIds: [requester] });
  assert(fixtureId(listing.id) && listing.revision === 1 && listing.owner.id === old.user.id);
  const service = revision => directory + "/" + listing.id + "/revisions/" + revision;
  const order = id => "/work-orders/" + id;
  const queue = (team, actor) => api("GET", wsPath(team) + "/work-orders", actor.token);
  const directoryV1 = (await api("GET", directory, buyer.token)).offered;
  assert.deepEqual(directoryV1.map(r => [r.id, r.revision, r.owner.id]), [[listing.id, 1, old.user.id]]);
  const initial = { key: "fixture-initial-order", objective: "Review the first synthetic release", acceptance: "Checklist returned" };
  const prior = (await api("POST", service(1) + "/request", buyer.token, initial)).order;
  assert(fixtureId(prior.id) && prior.service.revision === 1);
  await api("POST", order(prior.id) + "/accept", old.token, {});
  const before = (await api("GET", order(prior.id), buyer.token)).order;
  assert.deepEqual([before.id, before.status, before.owner.id, before.agent], [prior.id, "accepted", old.user.id, null]);

  stage = "New eligible lead accepts stewardship after original lead leaves providing workspace";
  const stewardship = supplier + "/" + listing.id + "/stewardship";
  const { transfer: offer } = await api("POST", stewardship, old.token, { toUserId: next.user.id, expectedRevision: 1 });
  assert(fixtureId(offer.id));
  await api("DELETE", wsPath(provider) + "/members/" + old.user.id, op.token);
  assert.equal((await api("GET", stewardship, next.token)).canAccept, true);
  const { transfer } = await api("POST", stewardship + "/" + offer.id + "/accept", next.token, {});
  assert.deepEqual([transfer.id, transfer.state, transfer.acceptedRevision], [offer.id, "accepted", 2]);

  stage = "Stale directory request receives 409 and adds no order to either team";
  const revised = { key: "fixture-post-transfer-order", objective: "Review the second synthetic release", acceptance: "New checklist returned" };
  await api("POST", service(1) + "/request", buyer.token, revised, 409);
  assert.deepEqual((await queue(requester, buyer)).sent.map(o => o.id), [prior.id]);
  assert.deepEqual((await queue(provider, next)).received.map(o => o.id), [prior.id]);
  const checkReceipt = (revision, key) => api("GET", service(revision) + "/receipt?key=" + encodeURIComponent(key), buyer.token);
  assert.equal((await checkReceipt(1, revised.key)).state, "unconfirmed");

  stage = "Requester refreshes exact revision two and submits one new order to the receiving queue";
  const offered = (await api("GET", directory, buyer.token)).offered;
  assert.deepEqual(offered.map(r => [r.id, r.revision, r.owner.id]), [[listing.id, 2, next.user.id]]);
  const opened = (await api("GET", service(2), buyer.token)).listing;
  assert.deepEqual([opened.id, opened.revision, opened.owner.id], [listing.id, 2, next.user.id]);
  const fresh = await api("POST", service(2) + "/request", buyer.token, revised);
  const newId = fresh.order.id;
  assert(fixtureId(newId) && newId !== prior.id && fresh.duplicate === false);
  assert.deepEqual([fresh.order.service.id, fresh.order.service.revision, fresh.order.status, fresh.order.to.id, fresh.order.agent],
    [listing.id, 2, "submitted", provider, null]);
  const ids = [prior.id, newId].sort();
  const received = (await queue(provider, next)).received;
  assert.deepEqual(received.map(o => o.id).sort(), ids);
  assert.equal(received.find(o => o.id === newId).status, "submitted");

  stage = "Successor accepts exactly the new order as a human; requester reads separate exact receipts";
  await api("POST", order(newId) + "/accept", next.token, {});
  const accepted = (await api("GET", order(newId), buyer.token)).order;
  assert.deepEqual([accepted.id, accepted.status, accepted.owner.id, accepted.decidedBy.id, accepted.service.revision, accepted.agent],
    [newId, "accepted", next.user.id, next.user.id, 2, null]);
  const newReceipt = await checkReceipt(2, revised.key);
  assert.deepEqual([newReceipt.state, newReceipt.order.id, newReceipt.order.status, newReceipt.order.service.revision], ["recorded", newId, "accepted", 2]);
  const oldReceipt = await checkReceipt(1, initial.key);
  assert.deepEqual([oldReceipt.state, oldReceipt.order.id, oldReceipt.order.status, oldReceipt.order.service.revision],
    ["recorded", prior.id, "accepted", 1]);
  assert.deepEqual((await api("GET", order(prior.id), buyer.token)).order, before);
  assert.deepEqual((await queue(requester, buyer)).sent.map(o => o.id).sort(), ids);

  stage = "Unrelated team sees neither service nor orders";
  const unmatched = await queue(control, other);
  assert.deepEqual([unmatched.sent, unmatched.received, (await api("GET", wsPath(control) + "/agent-services", other.token)).offered], [[], [], []]);
  await api("GET", order(prior.id), other.token, undefined, 404);
  await api("GET", order(newId), other.token, undefined, 404);
  result = { ...receipt, outcome: "passed", requestingActorRole: "member", receivingActorRole: "workspace admin",
    staleRequestStatus: 409, staleRequestCreatedOrders: 0, freshRevision: 2, newOrderReceipt: "recorded", newOrderStatus: "accepted",
    newOrderAcceptedBySuccessor: true, priorRevision: 1, priorOrderUnchanged: true, distinctOrders: 2,
    unrelatedOrderReads: [404, 404], agentAssigned: false };
} catch (error) {
  result = { ...receipt, outcome: "failed", stage, safeHttpStatus: Number.isInteger(error?.safeStatus) ? error.safeStatus : undefined };
} finally {
  try { await cleanup(); } catch { result = { ...receipt, outcome: "failed", stage: "Cleanup of owned Portal fixture" }; }
}
if (result.outcome !== "passed") process.exitCode = 1;
console.log(JSON.stringify(result));
