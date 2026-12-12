import { expect, it, vi } from "vitest";
import { createCollabRoom, inspectTeamRoomRecovery, stageExistingTeamRoom } from "../src/collab";
import { fakeCollabHost, fakePortal, personalScope, teamScope } from "./harness";

const room = "walkthrough-fixture";
const inspect = (host: ReturnType<typeof fakeCollabHost>["host"], snapshotEpoch: unknown) =>
  inspectTeamRoomRecovery(host, room, host.scope(), snapshotEpoch);
const seed = () => {
  const scope = teamScope();
  const h = fakeCollabHost(scope);
  return { ...h, prefix: `collab/v1/t/${scope.key}/${room}`, workspace: scope.workspaceId };
};

it("inspects recovery without joining, reading draft bodies, or mutating storage", async () => {
  const h = seed();
  const queued = `${h.prefix}/q2/fixture`;
  h.kv.store.set(queued, { id: "fixture", op: { op: "set", id: "step", value: { title: "Unsynced item" } } });
  h.kv.store.set(`${h.prefix}-different/q2/fixture`, { unrelated: true });
  h.kv.store.set(`${h.prefix}/q2-order`, 42);
  const prior = [...h.kv.store];
  expect(await inspect(h.host, 5)).toBe("pending-writes");
  expect(h.kv.calls.every(({ op, expectedWorkspace }) => ["get", "list"].includes(op) && expectedWorkspace === h.workspace)).toBe(true);
  expect(h.kv.calls.some(({ op, key }) => op === "get" && key === queued)).toBe(false);
  expect([...h.kv.store]).toEqual(prior);
  expect(h.requests).toEqual([]);
  expect(h.posts).toEqual([]);
  h.kv.store.delete(queued);
  expect(await inspect(h.host, 5)).toBe("clear");
  expect(h.kv.store.size).toBe(2);
});

it("keeps legacy work, an in-flight drain, and unsettled restore receipts out of ordinary resume", async () => {
  const h = seed();
  h.kv.store.set(`${h.prefix}/q`, [{ op: "del", id: "step" }]);
  expect(await inspect(h.host, 5)).toBe("pending-writes");
  h.kv.store.delete(`${h.prefix}/q`);
  h.kv.store.set(`${h.prefix}/q2-lock`, { owner: "prior-view", until: Date.now() + 60_000 });
  expect(await inspect(h.host, 5)).toBe("pending-writes");
  h.kv.store.delete(`${h.prefix}/q2-lock`);
  h.kv.store.set(`${h.prefix}/resend-owed`, true);
  expect(await inspect(h.host, 5)).toBe("restore-check");
  h.kv.store.delete(`${h.prefix}/resend-owed`);
  h.kv.store.set(`${h.prefix}/epoch`, 4);
  expect(await inspect(h.host, 5)).toBe("restore-check");
  h.kv.store.set(`${h.prefix}/epoch`, 5);
  expect(await inspect(h.host, 5)).toBe("clear");
  expect(h.kv.store.get(`${h.prefix}/epoch`)).toBe(5);
  expect(await inspect(h.host, undefined)).toBe("unverified");
  h.kv.store.delete(`${h.prefix}/epoch`);
  h.kv.store.set(`${h.prefix}/sent`, [{ op: { op: "del", id: "step" }, at: 5, kept: 5 }]);
  expect(await inspect(h.host, 5)).toBe("restore-check");
  expect(h.kv.calls.some(({ op, key }) => op === "get" && [`${h.prefix}/sent`, `${h.prefix}/q`].includes(key))).toBe(false);
});

it("fails closed on local read failure, a stale scope, or lack of project write permission", async () => {
  const h = seed();
  h.kv.current = "ws_other";
  expect(await inspect(h.host, 5)).toBe("unverified");
  h.kv.current = h.workspace;
  const list = h.kv.list;
  h.kv.list = async (prefix, workspace) => {
    h.setScope(teamScope("viewer"));
    h.setScope(teamScope());
    return list(prefix, workspace);
  };
  expect(await inspect(h.host, 5)).toBe("unverified");
  expect(await inspect(fakeCollabHost(personalScope()).host, 5)).toBe("unverified");
  expect(await inspect(fakeCollabHost(teamScope("viewer")).host, 5)).toBe("unverified");
});

it("leaves ordinary room recovery intact when the same pending step is later opened normally", async () => {
  const portal = fakePortal();
  const scope = teamScope();
  const h = fakeCollabHost(scope, { request: portal.request });
  const key = `collab/v1/t/${scope.key}/${room}/q2/pending-step`;
  h.kv.store.set(key, { id: "pending-step", op: { op: "set", id: "step", value: { title: "Saved while offline" } } });
  expect(await inspect(h.host, 1)).toBe("pending-writes");
  expect(portal.opsPosted()).toHaveLength(0);
  expect(h.kv.store.has(key)).toBe(true);

  const ordinary = await createCollabRoom(h.host, room, { presenceMs: 0 });
  try {
    await vi.waitFor(() => expect(h.kv.store.has(key)).toBe(false));
    expect(portal.opsPosted()).toHaveLength(1);
    expect(portal.entries.step?.value).toEqual({ title: "Saved while offline" });
  } finally { ordinary.close(); }
});

it("stages only an exact fresh room without announcing presence or replaying on a later event", async () => {
  const scope = teamScope();
  const h = fakeCollabHost(scope, { request: async () => ({
    v: 1, room, restoreEpoch: 5, head: 1, entries: { meta: { seq: 1, by: "usr_me", value: { started: 12 } } },
  }) });
  const prefix = `collab/v1/t/${scope.key}/${room}`;
  h.kv.store.set(`${prefix}/q2/draft`, { id: "draft", op: { op: "del", id: "step" } });
  const accept = (doc: Record<string, unknown>) => {
    const meta = (doc.entries as Record<string, { value: { started: number }; by: string }>).meta;
    return meta?.by === scope.self?.id && meta?.value.started === 12;
  };
  expect(await stageExistingTeamRoom(h.host, room, scope, accept)).toBe("pending-writes");
  expect(h.requests).toEqual([{ method: "GET", path: `/api/v1/collab/project/prj_1/${room}?account=acc_1&org=org_1`, body: undefined }]);
  h.hostEmit("portal.resync", { orgId: "org_1", restored: true });
  h.setVisible(false);
  h.setVisible(true);
  expect(h.posts).toEqual([]);
  expect(h.requests).toHaveLength(1);
  expect(h.kv.store.has(`${prefix}/q2/draft`)).toBe(true);
  h.kv.store.clear();
  expect(await stageExistingTeamRoom(h.host, room, scope, accept)).toBe("ready");
  expect(h.posts).toEqual([]);
  expect(h.kv.store.size).toBe(0);
});

it("does not stage an ended/replaced room, an unavailable network, or a scope changed during the read", async () => {
  const scope = teamScope();
  let body: unknown = { doc: { v: 1, room, entries: { meta: { value: { started: 13, ended: 14 } } } }, restoreEpoch: 5 };
  let duringRead: (() => void) | undefined;
  const h = fakeCollabHost(scope, { request: async () => {
    duringRead?.();
    if (!body) throw new Error("Fixture disconnected");
    return body;
  } });
  const accept = (doc: Record<string, unknown>) => {
    const meta = (doc.entries as Record<string, { value: { started: number; ended?: number } }>).meta;
    return meta?.value.started === 12 && meta.value.ended === undefined;
  };
  expect(await stageExistingTeamRoom(h.host, room, scope, accept)).toBe("not-current");
  body = null;
  expect(await stageExistingTeamRoom(h.host, room, scope, accept)).toBe("unverified");
  body = { doc: { v: 1, room: "other", entries: { meta: { value: { started: 12 } } } }, restoreEpoch: 5 };
  expect(await stageExistingTeamRoom(h.host, room, scope, accept)).toBe("not-current");
  body = { doc: { v: 1, room, entries: { meta: { value: { started: 12 } } } }, restoreEpoch: 5 };
  duringRead = () => { h.setScope(teamScope("viewer")); h.setScope(scope); };
  expect(await stageExistingTeamRoom(h.host, room, scope, accept)).toBe("unverified");
  duringRead = () => h.hostEmit("portal.resync", { orgId: "org_other", restored: true });
  expect(await stageExistingTeamRoom(h.host, room, scope, accept)).toBe("ready");
  duringRead = () => h.hostEmit("portal.resync", { data: { orgId: "org_1", restored: true } });
  expect(await stageExistingTeamRoom(h.host, room, scope, accept)).toBe("unverified");
  expect(h.requests.every(({ method }) => method === "GET")).toBe(true);
  expect(h.posts).toEqual([]);
  expect(h.kv.store.size).toBe(0);
});

it("opens a verified existing room read-only, then refuses new local recovery work without replaying", async () => {
  const scope = teamScope();
  const h = fakeCollabHost(scope, { request: async () => ({
    v: 1, room, restoreEpoch: 5, head: 1, entries: { meta: { seq: 1, by: "usr_me", value: { started: 12 } } },
  }) });
  const previewExisting = { expected: scope, accept: () => true };
  const key = `collab/v1/t/${scope.key}/${room}/q2/draft`;
  h.kv.store.set(key, { id: "fixture", op: { op: "del", id: "step" } });
  await expect(createCollabRoom(h.host, room, { previewExisting })).rejects.toMatchObject({ collabCode: "collab_offline" });
  expect(h.kv.store.has(key)).toBe(true);
  h.kv.store.delete(key);

  const preview = await createCollabRoom(h.host, room, { previewExisting });
  try {
    expect(preview.status).toBe("live");
    expect(preview.readOnly).toBe(true);
    expect(preview.get("meta")?.value).toEqual({ started: 12 });
    await expect(preview.update("step", { title: "No shared write allowed" })).rejects.toBeDefined();
    preview.setPresence({ live: { mode: "presenting" } });
    h.kv.store.set(key, { id: "fixture", op: { op: "del", id: "step" } });
    h.hostEmit("portal.resync", { orgId: "org_1", restored: false });
    await vi.waitFor(() => expect(preview.status).toBe("offline"));
    expect(h.kv.store.has(key)).toBe(true);
    expect(h.requests.every(({ method }) => method === "GET")).toBe(true);
    expect(h.posts).toEqual([]);
  } finally { preview.close(); }
});

it("keeps a verified preview invalidated after its Portal is restored or scope moves", async () => {
  const scope = teamScope();
  const h = fakeCollabHost(scope, { request: async () => ({
    doc: { v: 1, room, head: 1, entries: { meta: { seq: 1, by: "usr_me", value: { started: 12 } } } },
    restoreEpoch: 5,
  }) });
  const create = () => createCollabRoom(h.host, room, { previewExisting: { expected: scope, accept: () => true } });
  const first = await create();
  try {
    h.hostEmit("portal.resync", { orgId: "org_other", restored: true });
    expect(first.status).toBe("live");
    h.hostEmit("portal.resync", { orgId: "org_1", restored: true });
    expect(first.status).toBe("access-removed");
    const count = h.requests.length;
    h.hostEmit("portal.resync", { orgId: "org_1" });
    h.setVisible(false);
    h.setVisible(true);
    expect(h.requests).toHaveLength(count);
  } finally { first.close(); }
  const second = await create();
  try {
    h.setScope(teamScope("viewer"));
    h.setScope(scope);
    expect(second.status).not.toBe("live");
    expect(h.requests.every(({ method }) => method === "GET")).toBe(true);
    expect(h.posts).toEqual([]);
    expect(h.kv.store.size).toBe(0);
  } finally { second.close(); }
});
