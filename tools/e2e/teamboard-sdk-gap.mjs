import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout as pause } from "node:timers/promises";

async function until(predicate) {
  for (const deadline = Date.now() + 10000; Date.now() < deadline;) {
    if (predicate()) return;
    await pause(30);
  }
  throw new Error("Expected owned SDK state was not observed.");
}

// Isolate one SDK socket, not the Host or Portal. Notes below are test input, not a mounted editor draft.
export async function boardSdkGap({ a, b, workspace, app, sdk, view, checkContext, errorStatus, localId, markStage }) {
  markStage("Bind dedicated SDK socket to A’s exact installed Board view");
  const bBoard = await view(b, app);
  const row = await a.shell("GET", `/apps/${app.id}`);
  const instance = randomUUID();
  const authority = await a.shell("POST", `/apps/${app.id}/token`, {
    view: "main", instance, context: a.wanted,
    install: { scope: row.scope, sha256: row.sha256, installedAt: row.installedAt },
  });
  checkContext(authority.context, a.wanted);
  assert(localId(authority.token));
  const client = new sdk.HostClient(a.origin, authority.token, (url, init) =>
    fetch(url, { ...init, redirect: "error", signal: AbortSignal.timeout(5000) }), instance);
  let aWrites = 0;
  const aBoard = async (method, path, body) => {
    if (method !== "GET" && path.startsWith("/tasks/")) aWrites++;
    const reply = await client.raw(method, `/api/v1/portal/${a.wanted.account}${path}`, body);
    if (!reply.ok) throw errorStatus(reply.status);
    return reply.json();
  };
  assert.equal((await aBoard("GET", "/me")).user.id, a.user);
  assert.equal((await bBoard("GET", "/me")).user.id, b.user);
  const bus = new sdk.EventsSocket(() => client.wsUrl("/api/v1/events"), WebSocket);
  let events = 0;
  const unlisten = bus.subscribe("*", event => {
    if (["portal.invalidate", "portal.event", "portal.resync"].includes(event.type)) events++;
  });
  try {
    markStage("Observe A’s Portal event feed and exact task baseline");
    await until(() => bus.connected);
    const beforeWarmup = events;
    const createTask = (title, notes) => bBoard("POST", `/workspaces/${workspace}/tasks`, { title, notes });
    const title = "Same synthetic title";
    const { task: target } = await createTask(title, "Target base");
    const { task: decoy } = await createTask(title, "Decoy base");
    const { task: blocker } = await createTask("Synthetic blocker", "");
    await until(() => events > beforeWarmup);
    assert.equal(new Set([target.id, decoy.id, blocker.id]).size, 3);
    const path = `/tasks/${target.id}`, decoyPath = `/tasks/${decoy.id}`;
    const { task: base } = await aBoard("GET", path);
    const decoyBefore = await bBoard("GET", decoyPath);
    assert.deepEqual([base.id, base.workspaceId, base.title, base.notes, base.blocked],
      [target.id, workspace, title, "Target base", false]);
    assert.deepEqual([decoyBefore.task.id, decoyBefore.task.title, decoyBefore.task.notes], [decoy.id, title, "Decoy base"]);

    markStage("B changes title and blocker while only A’s SDK socket is closed");
    bus.close();
    const fence = events, newTitle = "B confirmed title", notes = "A test-owned intended notes";
    assert.equal(bus.connected, false);
    await bBoard("PATCH", path, { title: newTitle });
    await bBoard("POST", `${path}/dependencies`, { dependsOnTaskId: blocker.id });
    const { task: latest } = await bBoard("GET", path);
    assert.deepEqual([latest.id, latest.title, latest.notes, latest.blocked], [target.id, newTitle, base.notes, true]);
    assert(latest.blockedBy.some(row => row.id === blocker.id));
    assert.equal(events, fence);
    assert.equal(bus.connected, false);

    markStage("A reconnects its socket, rereads and sends one explicit Notes PATCH");
    bus.reconnect();
    await until(() => bus.connected);
    const { task: reread } = await aBoard("GET", path);
    const fields = row => [row.id, row.workspaceId, row.title, row.notes, row.blocked, row.blockedBy];
    assert.deepEqual(fields(reread), fields(latest));
    assert.equal(aWrites, 0);
    const { task: saved } = await aBoard("PATCH", path, { base, notes });
    const check = row => assert.deepEqual(fields(row), [target.id, workspace, newTitle, notes, true, latest.blockedBy]);
    check(saved);
    const freshA = await view(a, app), freshB = await view(b, app);
    check((await freshA("GET", path)).task);
    check((await freshB("GET", path)).task);
    const decoyAfter = await freshB("GET", decoyPath);
    assert.deepEqual([decoyAfter.task, decoyAfter.reviewedRevision], [decoyBefore.task, decoyBefore.reviewedRevision]);
    assert.equal(aWrites, 1);
    return { sdkEventsBeforeGap: true, sdkEventsDuringGap: 0, bWritesWhileAClosed: 2, aReconnectedAndReread: true,
      passiveATaskMutations: 0, explicitANotesPatches: aWrites, combinedFieldsOnBothFreshViews: true, sameTitleDecoyUnchanged: true };
  } finally {
    unlisten();
    bus.close();
  }
}
