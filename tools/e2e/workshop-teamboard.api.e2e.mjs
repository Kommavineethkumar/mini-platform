// Opt-in, synthetic API-only. Never launches a browser or builds/downloads fixtures.
// env -i PATH=/usr/bin:/bin TMPDIR=/tmp <absolute-node> tools/e2e/workshop-teamboard.api.e2e.mjs INPUT_JSON INPUT_SHA256 [--restart-teammate | --board-sdk-gap | --canvas-frame-read]
// INPUT_JSON pins sourceCommit, host/portal { path, sha256 }, catalog { commit, path, sha256 },
// and packages [{ id, version, sha256, path, files: { archiveMemberPath: sha256 } }] for Canvas and Team Board, in that order.
// Generate files from the exact verified archives (not from the installed tree). Paths may be relative to INPUT_JSON.
// --restart-teammate adds readback after restarting only the owned teammate Host with the same disposable profile.
// --board-sdk-gap installs Board only and requires sdk { commit, path, sha256 } in INPUT_JSON.
// --canvas-frame-read pins only Canvas and commits one test frame using one ordinary invited member, then reads it under both members.
// See canvas-frame-read.md for input and proof limits.
// See teamboard-sdk-gap.md for preparing the pinned SDK bundle and for the exact acceptance boundary.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, stat } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { guardedHostFixture } from "./guarded-host-fixture.ts";
import { canvasFrameRead } from "./canvas-frame-read.mjs";
import { boardSdkGap } from "./teamboard-sdk-gap.mjs";

if (process.platform === "darwin") delete process.env.__CF_USER_TEXT_ENCODING;
const [inputPath, inputSha, mode] = process.argv.slice(2);
const restartTeammate = mode === "--restart-teammate";
const sdkGap = mode === "--board-sdk-gap";
const canvasFrame = mode === "--canvas-frame-read";
assert(process.execArgv.length === 0 && ((process.argv.length === 4 && mode === undefined) ||
  (process.argv.length === 5 && (restartTeammate || sdkGap || canvasFrame))) &&
  Object.keys(process.env).every(key => key === "PATH" || key === "TMPDIR") &&
  process.env.PATH === "/usr/bin:/bin" && isAbsolute(process.env.TMPDIR ?? ""),
  "Launch with the documented sterile environment, input path and exact input SHA-256.");
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const isSha = value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const localId = value => typeof value === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(value);
const safeMember = value => value !== ".sha256" && !value.includes("\\") && value.split("/").every(part => part && part !== "." && part !== "..");
async function pinnedFile(path, sha, executable = false) {
  assert(isSha(sha), "Expected a SHA-256 pin.");
  const info = await stat(path);
  assert(info.isFile() && (!executable || info.mode & 0o111), "Expected a regular fixture artifact.");
  const bytes = await readFile(path);
  assert.equal(hash(bytes), sha, "Pinned fixture artifact changed.");
  return bytes;
}

async function loadInputs() {
  const input = JSON.parse(await pinnedFile(inputPath, inputSha));
  for (const commit of [input.sourceCommit, input.catalog.commit]) assert.match(commit, /^[a-f0-9]{40}$/);
  const fromInput = file => resolve(dirname(resolve(inputPath)), file.path);
  const host = fromInput(input.host), portal = fromInput(input.portal);
  assert.equal(basename(host), "rehearsal_host"); assert.equal(basename(portal), "review_fixture");
  const [catalogBytes] = await Promise.all([
    pinnedFile(fromInput(input.catalog), input.catalog.sha256),
    pinnedFile(host, input.host.sha256, true), pinnedFile(portal, input.portal.sha256, true),
  ]);
  const catalog = JSON.parse(catalogBytes);
  assert.deepEqual(input.packages.map(a => a.id), canvasFrame ? ["dev.mini.canvas"] : ["dev.mini.canvas", "dev.mini.teamboard"]);
  const apps = await Promise.all(input.packages.map(async app => {
    const [listing, ...extra] = catalog.filter(row => row.packageId === app.id);
    assert(listing && !extra.length && listing.version === app.version && listing.sha256 === app.sha256);
    assert.equal(basename(fromInput(app)), `${app.id}.minipkg`);
    assert.equal((await pinnedFile(fromInput(app), app.sha256)).length, listing.size);
    assert(["manifest.json", "ui/index.html", "worker.js"].every(member => isSha(app.files[member])));
    assert(Object.entries(app.files).every(([member, sha]) => safeMember(member) && isSha(sha)));
    return { ...app, capabilities: listing.manifest.capabilities.map(cap => cap.id).sort() };
  }));
  let sdk;
  if (sdkGap) {
    assert.match(input.sdk.commit, /^[a-f0-9]{40}$/);
    const sdkBytes = await pinnedFile(fromInput(input.sdk), input.sdk.sha256);
    sdk = await import(`data:text/javascript;base64,${sdkBytes.toString("base64")}`);
    assert.equal(typeof sdk.HostClient, "function");
    assert.equal(typeof sdk.EventsSocket, "function");
  }
  return { input, host, portal, apps, sdk };
}
const { input, host, portal, apps, sdk } = await loadInputs().catch(() => { throw new Error("Pinned API rehearsal inputs did not match; no fixtures started."); });

const root = await mkdtemp(join(await realpath(process.env.TMPDIR), "mini-workshop-api-"));
const ownedHosts = [];
let portalChild, stage = "Start isolated Portal", failure, result;
const errorStatus = status => Object.assign(new Error("Fixture request refused."), { safeHttpStatus: status });
const apiError = (_code, _message, status) => errorStatus(status);

async function startPortal() {
  const home = join(root, "portal");
  await mkdir(home);
  portalChild = spawn(portal, [], { cwd: home, env: { PATH: "/usr/bin:/bin", HOME: home, TMPDIR: home }, stdio: ["ignore", "pipe", "pipe"] });
  let output = "", failed = false;
  portalChild.on("error", () => { failed = true; });
  for (const stream of [portalChild.stdout, portalChild.stderr]) stream.on("data", bytes => { output = (output + bytes).slice(-32_768); });
  for (let until = Date.now() + 5000; !failed && portalChild.exitCode === null && portalChild.signalCode === null && Date.now() < until;) {
    const address = /Mini portal running at (http:\/\/127\.0\.0\.1:\d+)/.exec(output)?.[1];
    const setupCode = /Setup code:\s*([\w-]+)/.exec(output)?.[1];
    if (address && setupCode) {
      const origin = new URL(address);
      assert.equal(origin.origin, address);
      const call = async (method, path, token, body, raw = false) => {
        const url = new URL(`/portal/v1${path}`, origin);
        assert(path.startsWith("/") && url.origin === address && url.pathname.startsWith("/portal/v1/"));
        const response = await fetch(url, { method, redirect: "error", signal: AbortSignal.timeout(5000),
          headers: { ...(token && { Authorization: `Bearer ${token}` }), ...(body && { "Content-Type": "application/json" }) },
          ...(body && { body: JSON.stringify(body) }) });
        if (raw) return response.status;
        if (!response.ok) throw errorStatus(response.status);
        return response.json();
      };
      return { address, setupCode, call };
    }
    await pause(30);
  }
  throw new Error("Owned Portal fixture did not become ready.");
}

async function stopPortal() {
  if (!portalChild?.pid || portalChild.exitCode !== null || portalChild.signalCode !== null) return;
  const exit = once(portalChild, "exit").then(() => true);
  portalChild.kill("SIGTERM");
  if (!await Promise.race([exit, pause(6000, false, { ref: false })])) {
    portalChild.kill("SIGKILL");
    if (!await Promise.race([exit, pause(3000, false, { ref: false })])) throw new Error("Owned Portal did not stop.");
  }
}

function checkContext(value, expected) {
  for (const [key, want] of Object.entries(expected)) assert.equal(value[key], want);
}
const orgRoles = orgs => orgs.map(o => [o.id, o.role, o.workspaces.map(w => [w.id, w.role])]);

async function connect(fixture, person, portalAddress, org, workspace, slot) {
  stage = `Provision isolated Host ${slot} and guard model providers and release updater`;
  const device = await fixture.open();
  assert.deepEqual(await device.shell("GET", "/models/providers"), []);
  assert.equal((await device.shell("GET", "/app-update")).configured, false);
  assert.deepEqual(await device.shell("GET", "/accounts"), []);
  stage = `Read ordinary invitation and exact workspace role on Host ${slot}`;
  const account = await device.shell("POST", "/accounts", { portalUrl: portalAddress, ...person });
  assert(localId(account.id)); assert.equal(account.portalUrl, portalAddress); assert.equal(account.status, "online");
  const me = await device.shell("GET", `/portal/${account.id}/me`);
  assert(localId(me.user?.id)); assert.equal(me.user.id, account.user?.id); assert.equal(me.user.email, person.email);
  assert.deepEqual(orgRoles(me.orgs), [[org, "member", [[workspace, "member"]]]]);
  const wanted = { account: account.id, org, workspace: `${account.id}/${workspace}` };
  checkContext((await device.shell("PUT", "/contexts/active", wanted)).active, wanted);
  const tree = await device.shell("GET", "/contexts");
  checkContext(tree.active, wanted);
  assert.deepEqual(tree.accounts.map(a => [a.id, a.user.id, a.portalUrl, orgRoles(a.orgs)]),
    [[account.id, me.user.id, portalAddress, [[org, "member", [[wanted.workspace, "member"]]]]]]);
  return { ...device, profile: fixture.profile, wanted, user: me.user.id, slot };
}

async function verifyFiles(profile, app) {
  const generation = join(profile, "packages", app.id, app.sha256);
  assert.equal(await realpath(generation), generation, "Expected the owned package generation.");
  assert.equal((await readFile(join(generation, ".sha256"), "utf8")).trim(), app.sha256);
  const found = new Map();
  async function walk(path, prefix = "") {
    for (const entry of await readdir(path, { withFileTypes: true })) {
      const name = prefix + entry.name, target = join(path, entry.name);
      if (entry.isDirectory()) await walk(target, `${name}/`);
      else {
        assert(entry.isFile(), "Unexpected installed package file type.");
        if (name !== ".sha256") found.set(name, hash(await readFile(target)));
      }
    }
  }
  await walk(generation);
  assert.deepEqual(Object.fromEntries(found), app.files, "Installed file set or bytes changed.");
  return found.size;
}

async function install(device, app, grantPortalApi = true) {
  const label = `${app.id} on Host ${device.slot}`;
  const scope = { kind: "workspace", id: device.wanted.workspace };
  stage = `Review exact workspace artifact for ${label}`;
  const res = await device.shell("POST", "/apps/install", { scope,
    source: { kind: "catalog", from: "local", packageId: app.id, version: app.version } });
  assert.equal(res.status, "review");
  const review = res.review;
  assert(localId(review.id));
  assert.deepEqual([review.appId, review.version, review.sha256, review.source, review.scope], [app.id, app.version, app.sha256, "local", scope]);
  assert.deepEqual(review.capabilities.map(c => c.id).sort(), app.capabilities);
  const expected = review.capabilities.filter(c => c.autoGranted === false);
  assert(expected.some(c => c.id === "portal.api" && c.perUse === false));
  const grants = grantPortalApi ? ["portal.api"] : [];
  stage = `Confirm ${grantPortalApi ? "only Portal access" : "no optional grants"} and verify installed scope, stored grants and bytes for ${label}`;
  const confirmed = await device.shell("POST", "/apps/install/confirm", { reviewId: review.id, grants });
  assert.equal(confirmed.status, "installed");
  const row = await device.shell("GET", `/apps/${app.id}`);
  for (const entry of [confirmed.app, row]) {
    assert.deepEqual([entry.id, entry.version, entry.sha256, entry.source, entry.scope, entry.firstParty, entry.enabled],
      [app.id, app.version, app.sha256, "local", scope, true, true]);
  }
  assert.deepEqual(row.installs.map(x => x.scope), [scope]);
  assert.deepEqual(row.grants.map(g => g.capability).sort(), expected.map(c => c.id).sort());
  for (const g of row.grants) assert.deepEqual([g.scope, g.decision], [scope, grants.includes(g.capability) ? "allow" : "deny"]);
  return { app: app.id, host: device.slot, files: await verifyFiles(device.profile, app) };
}

async function view(device, app) {
  const { scope, sha256, installedAt } = await device.shell("GET", `/apps/${app.id}`);
  assert.deepEqual([scope, sha256], [{ kind: "workspace", id: device.wanted.workspace }, app.sha256]);
  assert(Number.isSafeInteger(installedAt) && installedAt > 0);
  const authority = await device.openAppView(randomUUID(), device.wanted, { scope, sha256, installedAt });
  checkContext(authority.context, device.wanted);
  return (method, path, body) => authority.request(method, `/portal/${device.wanted.account}${path}`, body);
}

async function restartMember(fixture, recipient, facilitator, portalAddress) {
  stage = "Snapshot teammate's exact installed app state and restart only their owned Host";
  async function appState(device, app) {
    const { id, version, sha256, source, scope, installedAt, firstParty, enabled, grants } = await device.shell("GET", `/apps/${app.id}`);
    return { id, version, sha256, source, scope, installedAt, firstParty, enabled,
      grants: grants.map(({ capability, decision, scope }) => ({ capability, decision, scope })).sort((a, b) => a.capability.localeCompare(b.capability)) };
  }
  const before = await Promise.all(apps.map(app => appState(recipient, app)));
  const reopened = { ...recipient, ...await fixture.restart() };
  assert.notEqual(reopened.pid, recipient.pid);
  assert.notEqual(reopened.pid, facilitator.pid);
  assert.equal(fixture.profile, recipient.profile);

  stage = "Verify recovered account, member context, exact installed bytes/grants and fixture safety";
  const tree = await reopened.shell("GET", "/contexts");
  checkContext(tree.active, recipient.wanted);
  assert.deepEqual(tree.accounts.map(a => [a.id, a.user.id, a.portalUrl, orgRoles(a.orgs)]),
    [[recipient.wanted.account, recipient.user, portalAddress, [[recipient.wanted.org, "member", [[recipient.wanted.workspace, "member"]]]]]]);
  assert.deepEqual(await reopened.shell("GET", "/models/providers"), []);
  assert.equal((await reopened.shell("GET", "/app-update")).configured, false);
  assert.deepEqual(await Promise.all(apps.map(app => appState(reopened, app))), before, "Installed package metadata, timestamp, or grant state changed.");
  const recoveredFiles = await Promise.all(apps.map(async app => ({ app: app.id, files: await verifyFiles(reopened.profile, app) })));
  checkContext((await facilitator.shell("GET", "/contexts")).active, facilitator.wanted);
  return { reopened, recoveredFiles };
}

async function runActions(facilitator, teammate, org, workspace, outsider, portalApi, reopenTeammate) {
  stage = "Check Canvas and Board scoped app-token identities and empty Board";
  const canvas = await view(facilitator, apps[0]), board = await view(teammate, apps[1]);
  const me = await canvas("GET", "/me"), other = await board("GET", "/me");
  assert.deepEqual([me.user.id, me.workshopPublication, me.workshopPublicationReceipt], [facilitator.user, 1, 1]);
  assert.equal(other.user.id, teammate.user);
  const scope = `/workspaces/${workspace}`;
  assert.deepEqual((await board("GET", `${scope}/board`)).tasks, []);

  // Order and explicit null due match Canvas workshopIo.ts and Portal WorkshopPublicationIn.
  const key = randomUUID().replaceAll("-", "");
  const body = { workshopKey: key, title: `Fixture decision ${key}`, notesBeforeTasks: "Synthetic decision.",
    notesAfterTasks: "Close after review.", followUps: [{ title: `Fixture follow-up ${key}`,
      notes: "Review the synthetic handoff.", assignee: teammate.user, due: null }] };
  stage = "Publish once as Canvas and recover exact saved receipt without resending";
  const result = await canvas("POST", `${scope}/workshop-publication`, body);
  assert.equal(result.repeated, false);
  const { decisionTask, tasks } = result.publication;
  assert.equal(tasks.length, 1);
  const [task] = tasks;
  assert(localId(decisionTask.id) && localId(task.id) && task.id !== decisionTask.id);
  assert.deepEqual([decisionTask.title, decisionTask.assignee.id, task.title, task.assignee.id],
    [body.title, facilitator.user, body.followUps[0].title, teammate.user]);
  const digest = hash(JSON.stringify(body));
  const saved = await canvas("GET", `${scope}/workshop-publication/${key}?digest=${digest}`);
  assert.deepEqual([saved.workshopKey, saved.digest, saved.publication], [key, digest, result.publication]);

  const detail = `/tasks/${task.id}`, comments = `${detail}/comments`;
  const checkTask = row => assert.deepEqual([row.id, row.orgId, row.workspaceId, row.assignee, row.title, row.notes, row.createdBy.id],
    [task.id, org, workspace, `user:${teammate.user}`, task.title, body.followUps[0].notes, facilitator.user]);
  stage = "Read exact assigned task and send one teammate comment as Board";
  const before = await board("GET", detail);
  checkTask(before.task);
  assert.deepEqual([before.task.commentCount, before.comments], [0, []]);
  const text = `Verified synthetic handoff ${key}`;
  const { comment } = await board("POST", comments, { body: text });
  assert(localId(comment.id));
  const checkComment = row => assert.deepEqual([row.id, row.taskId, row.author.id, row.body], [comment.id, task.id, teammate.user, text]);
  checkComment(comment);

  async function readBoard(device) {
    const fresh = await view(device, apps[1]);
    const current = await fresh("GET", "/me");
    assert.equal(current.user.id, teammate.user);
    assert.deepEqual(orgRoles(current.orgs), [[org, "member", [[workspace, "member"]]]]);
    const after = await fresh("GET", detail), separate = (await fresh("GET", comments)).comments;
    checkTask(after.task);
    assert.deepEqual([after.task.commentCount, after.comments.length, separate.length], [1, 1, 1]);
    checkComment(after.comments[0]); checkComment(separate[0]);
    const rows = (await fresh("GET", `${scope}/board`)).tasks;
    assert.deepEqual(rows.map(row => row.id).sort(), [decisionTask.id, task.id].sort());
    const decision = rows.find(row => row.id === decisionTask.id);
    assert.deepEqual([decision.title, decision.workspaceId, decision.assignee], [body.title, workspace, `user:${facilitator.user}`]);
    checkTask(rows.find(row => row.id === task.id));
  }
  stage = "Fresh Board view token: reread exact task, unique comment and two unique Board records";
  await readBoard(teammate);

  stage = "Verify authenticated other-workspace control cannot read task and comments";
  const deniedTask = await portalApi("GET", detail, outsider, undefined, true);
  const deniedComments = await portalApi("GET", comments, outsider, undefined, true);
  assert([403, 404].includes(deniedTask) && [403, 404].includes(deniedComments));
  const actionReceipt = { receiptDigest: digest, decisionRows: 1, followUpRows: 1, comments: 1, freshAppToken: true, deniedTask, deniedComments };
  if (!reopenTeammate) return actionReceipt;

  const { reopened, recoveredFiles } = await reopenTeammate();
  stage = "Fresh token on restarted teammate: reread same decision, exact follow-up and only existing comment";
  await readBoard(reopened);
  const retained = await canvas("GET", `${scope}/workshop-publication/${key}?digest=${digest}`);
  assert.deepEqual(retained, saved, "Facilitator receipt changed after teammate Host restarted.");
  return { ...actionReceipt, teammateHostRestart: { sameProfile: true, sameAccount: true, changedPid: true,
    facilitatorStayedAvailable: true, recoveredFiles, sameCommentIdAndAuthor: true, existingComments: 1, unchangedReceipt: true,
    publicationOrCommentReplayed: false } };
}

async function runWorkshop({ address, setupCode, call }) {
  stage = "Seed disposable Portal organization and regular member invitations";
  const owner = (await call("POST", "/auth/register", undefined, { name: "Fixture Owner",
    email: "owner@workshop-api.test", password: randomUUID(), setupCode })).token;
  assert(localId(owner));
  const { org } = await call("POST", "/orgs", owner, { name: "Workshop API Fixture", slug: "workshop-api-fixture" });
  assert(localId(org.id));
  const makeWorkspace = async name => (await call("POST", `/orgs/${org.id}/workspaces`, owner, { name })).workspace.id;
  const workspace = await makeWorkspace("Shared"), outside = await makeWorkspace("Control");
  assert(localId(workspace) && localId(outside) && workspace !== outside);
  const person = async (name, workspaceId) => {
    const email = `${name.toLowerCase()}@workshop-api.test`;
    const invite = await call("POST", `/orgs/${org.id}/invites`, owner, { email, role: "member", workspaceIds: [workspaceId] });
    assert(localId(invite.token));
    return { name, email, password: randomUUID(), inviteToken: invite.token };
  };
  const pa = await person("Facilitator", workspace), pb = await person("Teammate", workspace), pc = await person("Outsider", outside);
  const outsider = await call("POST", "/auth/register", undefined, pc);
  assert(localId(outsider.token));
  const control = await call("GET", "/me", outsider.token);
  assert.deepEqual(orgRoles(control.orgs), [[org.id, "member", [[outside, "member"]]]]);
  const installApps = sdkGap ? [apps[1]] : apps;
  for (const app of (sdkGap ? [apps[1], apps[1]] : apps)) {
    ownedHosts.push(await guardedHostFixture(host, app.id, apiError, { ownedTmpRoot: root }));
  }
  const a = await connect(ownedHosts[0], pa, address, org.id, workspace, 1);
  let b = await connect(ownedHosts[1], pb, address, org.id, workspace, 2);
  assert.equal(new Set([address, a.origin, b.origin]).size, 3);
  assert.notEqual(a.profile, b.profile); assert.notEqual(a.wanted.account, b.wanted.account);
  assert.equal(new Set([a.user, b.user, control.user.id]).size, 3);
  const installed = [];
  for (const device of [a, b]) for (const app of installApps) installed.push(await install(device, app));
  const reopenTeammate = restartTeammate ? async () => {
    const restart = await restartMember(ownedHosts[1], b, a, address);
    b = restart.reopened;
    return restart;
  } : undefined;
  const actions = sdkGap
    ? await boardSdkGap({ a, b, workspace, app: apps[1], sdk, view, checkContext, errorStatus, localId, markStage: next => { stage = next; } })
    : await runActions(a, b, org.id, workspace, outsider.token, call, reopenTeammate);
  for (const device of [a, b]) {
    stage = `Confirm provider and release updater guards and expected app inventory on Host ${device.slot}`;
    checkContext((await device.shell("GET", "/contexts")).active, device.wanted);
    assert.deepEqual((await device.shell("GET", "/apps")).map(row => row.id).sort(), installApps.map(app => app.id).sort());
    assert.deepEqual(await device.shell("GET", "/models/providers"), []);
    assert.equal((await device.shell("GET", "/app-update")).configured, false);
  }
  return { outcome: "passed", scope: sdkGap
    ? "Fixture SDK event socket gap and exact Board API merge only; no mounted UI, Host-to-Portal outage, deployment or release proof"
    : restartTeammate
    ? "synthetic API actions and same-profile teammate Host restart only; no rendered UI, sign-in re-enrollment, deployment or release proof"
    : "synthetic API actions only; no rendered UI, client rejoin, deployment or release proof",
    inputSha256: inputSha, sourceCommit: input.sourceCommit, catalogCommit: input.catalog.commit, catalogSha256: input.catalog.sha256,
    fixtureHostSha256: input.host.sha256, fixturePortalSha256: input.portal.sha256,
    ...(sdkGap ? { sdkCommit: input.sdk.commit, sdkSha256: input.sdk.sha256 } : {}),
    packages: installApps.map(({ id, version, sha256 }) => ({ id, version, sha256 })), profiles: 2, orgRole: "member", workspaceRole: "member",
    installed, actions, explicitAllowedGrant: "portal.api", modelProviders: 0, releaseUpdaterConfigured: false, browserStarted: false };
}
try {
  const portalFixture = await startPortal();
  if (canvasFrame) {
    const [canvas] = apps;
    const actions = await canvasFrameRead({ ...portalFixture, canvas, checkContext, localId, orgRoles,
      startHost: async (login, org, workspace, slot) => {
        const fixture = await guardedHostFixture(host, canvas.id, apiError, { ownedTmpRoot: root });
        ownedHosts.push(fixture);
        return connect(fixture, login, portalFixture.address, org, workspace, slot);
      },
      install: device => install(device, canvas, false), markStage: next => { stage = next; } });
    result = { outcome: "passed", scope: "Installed synthetic Canvas frame API only; no rendered UI, link, SDK preview, viewer, native, deployment or release proof",
      inputSha256: inputSha, sourceCommit: input.sourceCommit, catalogCommit: input.catalog.commit, catalogSha256: input.catalog.sha256,
      fixtureHostSha256: input.host.sha256, fixturePortalSha256: input.portal.sha256,
      packages: apps.map(({ id, version, sha256 }) => ({ id, version, sha256 })), profiles: 2, orgRole: "member", workspaceRole: "member",
      actions, modelProviders: 0, releaseUpdaterConfigured: false, browserStarted: false };
  } else {
    result = await runWorkshop(portalFixture);
  }
} catch (error) {
  const safeHttpStatus = Number.isInteger(error?.safeHttpStatus) ? error.safeHttpStatus : undefined;
  failure = new Error(`${canvasFrame ? "Canvas frame" : "Workshop"} API rehearsal failed: ${stage}${safeHttpStatus ? ` (HTTP ${safeHttpStatus})` : ""}`);
}
const cleanup = await Promise.allSettled([...ownedHosts.map(fixture => fixture.close()), stopPortal()]);
if (cleanup.some(done => done.status === "rejected")) {
  throw new Error("Owned fixture cleanup failed. Temporary data was retained.", { cause: failure });
}
await rm(root, { recursive: true, force: true });
if (failure) throw failure;
console.log(JSON.stringify(canvasFrame ? { ...result, ownedFixtureCleanup: true } : result));
