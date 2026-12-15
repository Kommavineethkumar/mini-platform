import { expect, it, vi } from "vitest";
import { ControllerWork, type WorkUiHost } from "../src/ui/controllerWork";
import type { WorkViewState } from "../src/ui/uiState";

const assigned = { id: "brief", title: "Check the launch brief", assignee: "bot:usr_asha/scout", assignedBy: "user:usr_bea" };
const failed = { ...assigned, work: { state: "failed" } };
function team() {
  const scope = { kind: "workspace", workspaceId: "ws/support", orgId: "org", account: "A", role: "member", capabilities: { canRead: true }, self: { id: "usr_asha" } };
  const events = new Map<string, () => void>();
  const listen = (event: string, cb: () => void) => { events.set(event, cb); return () => events.delete(event); };
  const state = { convs: [{ bot: true, id: "scout", title: "Scout" }], work: undefined as WorkViewState | undefined };
  const queue = vi.fn<() => Promise<unknown>>().mockResolvedValue({ tasks: [assigned] });
  const move = vi.fn(async () => ({ task: assigned }));
  const work = new ControllerWork({
    state, disposed: false,
    mini: {
      collab: { scope: () => scope, onScope: (cb: () => void) => listen("scope", cb) },
      on: listen,
      portal: { request: (_account: string, method: string, path: string) =>
        method === "POST" ? move() : path.includes("work?") ? queue() : Promise.resolve({ bots: [] }) },
    },
    store: { getConversation: async () => undefined },
    platform: { store: { get: async () => "test-host" } },
    set: (patch: object) => Object.assign(state, patch),
  } as unknown as WorkUiHost);
  work.start();
  return { work, state, scope, queue, move, emit: (event: string) => events.get(event)?.() };
}

it("checks the roster once per async boundary, regardless of the number of ordinary tasks", async () => {
  const { work, state, queue } = team();
  const scope = vi.spyOn(work, "scope");
  await work.load();
  const single = scope.mock.calls.length;
  scope.mockClear();
  queue.mockResolvedValueOnce({ tasks: Array.from({ length: 1000 }, (_, i) => ({ ...assigned, id: String(i) })) });
  await work.load();
  expect(state.work?.bots[0]?.tasks).toHaveLength(1000);
  expect(scope.mock.calls.length).toBe(single);
});

it("clears team data without another portal read when collaboration access is revoked", async () => {
  const { work, state, scope, emit, queue } = team();
  await work.load();
  scope.capabilities.canRead = false;
  emit("scope");
  expect(state.work).toMatchObject({ team: false, bots: [{ tasks: [] }] });
  expect(queue).toHaveBeenCalledTimes(1);
});

it("consolidates updates received during a queue read and removes a teammate's completed task", async () => {
  const { work, state, emit, queue } = team();
  queue.mockResolvedValueOnce({ tasks: [assigned] }).mockResolvedValue({ tasks: [] });
  const loading = work.load();
  expect(work.load()).toBe(loading);
  for (let i = 0; i < 10; i++) emit("portal.invalidate");
  emit("portal.resync");
  await loading;
  expect(queue).toHaveBeenCalledTimes(2);
  expect(state.work?.bots[0]?.tasks).toEqual([]);
});

it("hides the old queue immediately after a role change, even when the same owner stays signed in", async () => {
  const { work, state, scope, emit, queue } = team();
  await work.load();
  expect(state.work?.bots[0]?.tasks).toEqual([assigned]);
  const previous = work.load();
  emit("portal.invalidate");
  queue.mockResolvedValue({ tasks: [] });
  scope.role = "viewer";
  emit("scope");
  expect(state.work?.bots).toEqual([]);
  await Promise.all([previous, work.load()]);
  expect(state.work?.bots[0]?.tasks).toEqual([]);
});

it("removes readable rows if the Portal revokes access during refresh", async () => {
  const { work, state, queue } = team();
  await work.load();
  queue.mockRejectedValueOnce(Object.assign(new Error("Access revoked"), { code: "forbidden", status: 403 }));
  await work.load();
  expect(state.work).toMatchObject({ error: "Access revoked", loading: false, bots: [] });
});

it("keeps revoked rows hidden when a queued refresh goes offline", async () => {
  const { work, state, queue, emit } = team();
  await work.load();
  queue.mockRejectedValueOnce(Object.assign(new Error("Access revoked"), { status: 403 }))
    .mockRejectedValueOnce(new Error("Offline"));
  const pending = work.load();
  emit("portal.invalidate");
  await pending;
  expect(state.work).toMatchObject({ error: "Offline", loading: false, bots: [] });
});

it("does not retry a teammate's task after switching users before submission", async () => {
  const { work, scope, emit, move, queue } = team();
  queue.mockResolvedValueOnce({ tasks: [failed] });
  await work.load();
  const pending = work.act("retry", { id: assigned.id });
  scope.self.id = "usr_bea";
  emit("scope");
  await expect(pending).rejects.toThrow(/changed/i);
  expect(move).not.toHaveBeenCalled();
});

it("retries a failed task once when its owner and queue are unchanged", async () => {
  const { work, queue, move } = team();
  queue.mockResolvedValueOnce({ tasks: [failed] });
  await work.load();
  await expect(work.act("retry", failed)).resolves.toEqual({ outcome: "retried" });
  expect(move).toHaveBeenCalledTimes(1);
});

it("waits for a pending refresh and drops the retry if the task left the queue", async () => {
  const { work, queue, move } = team();
  queue.mockResolvedValueOnce({ tasks: [failed] }).mockResolvedValueOnce({ tasks: [] });
  await work.load();
  const refresh = work.load();
  await expect(work.act("retry", failed)).rejects.toThrow(/changed/i);
  await refresh;
  expect(move).not.toHaveBeenCalled();
});

it("rejects a same-owner retry when the workspace changed before the queue notification", async () => {
  const { work, queue, move, scope } = team();
  queue.mockResolvedValueOnce({ tasks: [failed] });
  await work.load();
  scope.workspaceId = "ws/other";
  await expect(work.act("retry", failed)).rejects.toThrow(/changed/i);
  expect(move).not.toHaveBeenCalled();
});

it.each([{}, { tasks: null }, null])("P3823 preserves last confirmed assignments when the owner queue reply is incomplete (%j)", async reply => {
  const { work, state, queue, move } = team();
  await work.load();
  expect(state.work?.bots[0]?.tasks).toEqual([assigned]);
  queue.mockResolvedValueOnce(reply);
  await work.load();
  expect(state.work?.bots[0]?.tasks, "an incomplete queue is not proof that the teammate assignment disappeared").toEqual([assigned]);
  expect(state.work).toMatchObject({ loading: false, team: true, error: expect.any(String) });
  expect(queue).toHaveBeenCalledTimes(2);
  expect(move).not.toHaveBeenCalled();

  queue.mockResolvedValueOnce({ tasks: [] });
  await work.load();
  expect(state.work?.bots[0]?.tasks).toEqual([]);
  expect(state.work?.error).toBeUndefined();
  expect(queue).toHaveBeenCalledTimes(3);
  expect(move).not.toHaveBeenCalled();
});

it("P3823 does not confirm an empty queue on first load without a task list", async () => {
  const { work, state, queue, move } = team();
  queue.mockResolvedValueOnce({});
  await work.load();
  expect(state.work?.error, "a first queue read without tasks is unconfirmed").toEqual(expect.any(String));
  expect(state.work?.bots).toEqual([]);
  expect(queue).toHaveBeenCalledTimes(1);
  expect(move).not.toHaveBeenCalled();
});
