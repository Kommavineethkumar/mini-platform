// Backend acceptance scenario; use the shared pinning/sterile fixture runner, not this module directly.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

function projectReceipt(value, expected, workspace) {
  assert.deepEqual([value.project?.id, value.project?.orgId, value.project?.workspaceId, value.project?.role],
    [expected.project, expected.org, workspace, "member"]);
}

async function projectAuthority(device, app, project, workspace, checkContext) {
  const expected = { ...device.wanted, project };
  const row = await device.shell("GET", `/apps/${app.id}`);
  assert.deepEqual([row.scope, row.sha256, row.firstParty], [{ kind: "workspace", id: expected.workspace }, app.sha256, true]);
  assert(Number.isSafeInteger(row.installedAt) && row.installedAt > 0);
  const tree = await device.shell("GET", "/contexts");
  const active = tree.active;
  assert.equal(active.project ?? undefined, undefined, "Reader must remain at ordinary active workspace");
  checkContext(active, device.wanted);
  const account = tree.accounts.filter(row => row.id === expected.account);
  assert.equal(account.length, 1);
  assert.equal(account[0].user.id, device.user);
  const projects = account[0].orgs.find(org => org.id === expected.org)?.workspaces
    .find(ws => ws.id === expected.workspace)?.projects ?? [];
  assert.equal(projects.filter(p => p.id === project && p.role === "member").length, 1);
  projectReceipt(await device.shell("GET", `/portal/${expected.account}/projects/${project}`), expected, workspace);
  const authority = await device.openAppView(randomUUID(), expected, { scope: row.scope, sha256: row.sha256, installedAt: row.installedAt });
  checkContext(authority.context, expected);
  assert.deepEqual(Object.keys(authority.context).sort(), Object.keys(expected).sort());
  const path = `/collab/project/${encodeURIComponent(project)}/canvas`;
  const q = `?${new URLSearchParams({ account: expected.account, org: expected.org })}`;
  return { authority, active, path, q };
}

export async function canvasFrameRead({ address, setupCode, call, canvas, checkContext, localId, orgRoles, startHost, install, markStage }) {
  markStage("Seed synthetic organization, project, and two ordinary member invitations");
  const owner = (await call("POST", "/auth/register", undefined, { name: "Fixture Owner",
    email: "owner@canvas-frame-api.test", password: randomUUID(), setupCode })).token;
  assert(localId(owner));
  const { org } = await call("POST", "/orgs", owner, { name: "Canvas Frame Fixture", slug: "canvas-frame-fixture" });
  assert(localId(org.id));
  const workspace = (await call("POST", `/orgs/${org.id}/workspaces`, owner, { name: "Shared" })).workspace.id;
  const project = (await call("POST", `/workspaces/${workspace}/projects`, owner, { name: "Design review" })).project.id;
  assert(localId(workspace) && localId(project));
  async function member(name) {
    const email = `${name.toLowerCase()}@canvas-frame-api.test`, password = randomUUID();
    const { token: inviteToken } = await call("POST", `/orgs/${org.id}/invites`, owner, { email, role: "member", workspaceIds: [workspace] });
    assert(localId(inviteToken));
    const { token } = await call("POST", "/auth/register", undefined, { name, email, password, inviteToken });
    assert(localId(token));
    const me = await call("GET", "/me", token);
    assert(localId(me.user.id) && me.user.email === email);
    assert.deepEqual(orgRoles(me.orgs), [[org.id, "member", [[workspace, "member"]]]]);
    await call("POST", `/projects/${project}/members`, owner, { userId: me.user.id, role: "member" });
    projectReceipt(await call("GET", `/projects/${project}`, token), { project, org: org.id }, workspace);
    return { login: { name, email, password }, id: me.user.id };
  }
  const [author, reviewer] = [await member("Author"), await member("Reviewer")];
  const a = await startHost(author.login, org.id, workspace, 1);
  const b = await startHost(reviewer.login, org.id, workspace, 2);
  assert.equal(new Set([address, a.origin, b.origin]).size, 3);
  assert.notEqual(a.profile, b.profile);
  assert.notEqual(a.wanted.account, b.wanted.account);
  assert.notEqual(a.user, b.user);
  assert.deepEqual([a.user, b.user], [author.id, reviewer.id]);
  const installed = [await install(a), await install(b)];

  markStage("Bind each issued view token to the exact authorized off-context project");
  const aa = await projectAuthority(a, canvas, project, workspace, checkContext);
  const ba = await projectAuthority(b, canvas, project, workspace, checkContext);
  assert.equal(aa.path, ba.path);
  assert.notEqual(aa.q, ba.q);
  markStage("Author commits exactly one synthetic frame through ordinary Canvas ops");
  const key = "fixture:1";
  const frame = { kind: "frame", parent: { id: "root", pos: "V" }, x: 19, y: 37, w: 240, h: 160, rot: 0, fill: "none", stroke: "neutral", text: "Synthetic review frame" };
  const seed = await aa.authority.request("POST", `${aa.path}/ops${aa.q}`, { session: "fixture_author", ops: [{ op: "set", id: key, ifSeq: 0, value: frame }] });
  assert.equal(seed.applied.length, 1);
  assert.equal(seed.rejected.length, 0);
  const seq = seed.applied[0].seq;
  assert(Number.isSafeInteger(seq) && seq > 0);
  markStage("Read exact committed frame through ordinary member-scoped Canvas GETs");
  async function read({ authority, path, q }) {
    const got = await authority.request("GET", path + q);
    // Pinned Portal load() returns the raw room document at the response root. A Host splice adds
    // restoreEpoch only after its ordinary event connection has learned it; not evidence about SDK recovery.
    if (got.restoreEpoch !== undefined) assert(Number.isSafeInteger(got.restoreEpoch) && got.restoreEpoch >= 0);
    assert.equal(got.v, 1); assert.equal(got.room, "canvas"); assert.equal(got.head, seq);
    assert.equal(got.role, "member"); assert.equal(got.capabilities?.canRead, true);
    assert(localId(got.roomGeneration), "Expected an exact positive room generation");
    assert.deepEqual(Object.keys(got.entries), [key]);
    const row = got.entries[key];
    assert.equal(row.tomb ?? false, false); assert.equal(row.pending ?? false, false);
    assert.equal(row.seq, seq); assert.equal(row.by, author.id);
    assert.deepEqual(row.value, frame);
    return { epoch: got.restoreEpoch, generation: got.roomGeneration, seq: row.seq, head: got.head };
  }
  const left = await read(aa), right = await read(ba);
  assert.deepEqual([left.generation, left.seq, left.head], [right.generation, right.seq, right.head]);
  const restoreEpochAvailableBoth = left.epoch !== undefined && right.epoch !== undefined;
  if (restoreEpochAvailableBoth) assert.equal(left.epoch, right.epoch);
  markStage("Recheck unchanged active contexts, installed inventories and fixture safety");
  for (const [device, active] of [[a, aa.active], [b, ba.active]]) {
    assert.deepEqual((await device.shell("GET", "/contexts")).active, active);
    assert.deepEqual((await device.shell("GET", "/apps")).map(row => row.id), [canvas.id]);
    assert.deepEqual(await device.shell("GET", "/models/providers"), []);
    assert.equal((await device.shell("GET", "/app-update")).configured, false);
  }
  return { syntheticPortals: 1, distinctMemberActors: 2, exactProjectRole: "member", scopedFirstPartyInstalls: 2, installed,
    additionalCapabilityGrants: 0, authorFixtureFrameWrites: 1, independentlyAuthorizedInstalledAppRoomGets: 2, recipientRoomWrites: 0,
    exactCommittedFrameAndRevisionMatched: true, exactRoomGenerationMatched: true, restoreEpochAvailableBoth, exactAuthorMatched: true,
    ordinaryActiveContextStayedAtWorkspace: true };
}
