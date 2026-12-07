// @vitest-environment happy-dom
// Comments (task sheet) and mentions (board) refetch on `portal.invalidate`: only for the `tasks` scope of this org, once per
// burst, and not while the frame is parked. Counts are host reads for a burst of 20 events.
import { act } from "preact/test-utils";
import { render } from "preact";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BoardMentions } from "../src/Collaboration";
import { TaskSheet } from "../src/TaskSheet";
import { TASK_REFRESH_MS, onTaskChanges } from "../src/taskRefresh";
import type { BoardData, Task } from "../src/core";
import { boardApi, type PortalClient } from "../src/portal";

const sdk = vi.hoisted(() => {
  const handlers = new Map<string, Set<(e: unknown) => void>>();
  const active = new Set<(a: boolean) => void>();
  const state = { visible: true };
  const mini = {
    on: (type: string, cb: (e: unknown) => void) => { const set = handlers.get(type) ?? new Set(); handlers.set(type, set); set.add(cb); return () => { set.delete(cb); }; },
    onActive: (cb: (a: boolean) => void) => { active.add(cb); cb(state.visible); return () => { active.delete(cb); }; },
    get visible() { return state.visible; },
    portal: { request: vi.fn() },
    context: { account: "acct", org: "acct/org_1", project: "acct/p1", workspace: "acct/w1" },
    ui: { openView: vi.fn() },
  };
  const emit = (type: string, e: Record<string, unknown>) => { for (const cb of [...(handlers.get(type) ?? [])]) cb(e); };
  const setVisible = (v: boolean) => { state.visible = v; for (const cb of [...active]) cb(v); };
  return { mini, emit, setVisible, handlers, active };
});
vi.mock("@mini/sdk", async (orig) => ({ ...(await orig<object>()), mini: sdk.mini }));

const task: Task = {
  id: "t1", boardId: "b1", workspaceId: "w1", projectId: null, title: "Release checklist", notes: "", column: "todo", order: 0,
  assignee: null, assigneeLabel: null, due: null, labels: [], fields: {}, createdBy: { id: "p", name: "Priya" }, via: null,
  createdAt: 1, updatedAt: 1, commentCount: 0,
};
const data = (personal = false): BoardData => ({
  board: { id: "b1", workspaceId: "w1", workspace: { id: "w1", name: "Engineering" }, project: null, fields: [], cardFields: [], columns: [{ id: "todo", name: "To do" }], ...(personal ? { personal: true } : {}) },
  can: { write: true, delete: false, columns: false }, tasks: [task], people: [],
});
const root = document.createElement("div");
document.body.append(root);

const invalidate = (scopes: string[] | undefined, orgId = "org_1") => sdk.emit("portal.invalidate", { account: "acct", orgId, ...(scopes ? { scopes } : {}) });
/** 20 events in 100 ms of fake time: 10 that change tasks, 6 that change members, 4 from another org. */
async function burst() {
  for (let i = 0; i < 20; i++) {
    if (i % 5 === 4) invalidate(["tasks"], "other_org");
    else if (i % 3 === 0) invalidate(["members"]);
    else invalidate(["tasks", "snapshots"]);
    await act(async () => { await vi.advanceTimersByTimeAsync(5); });
  }
  await act(async () => { await vi.advanceTimersByTimeAsync(TASK_REFRESH_MS * 2); });
}

beforeEach(() => { vi.useFakeTimers(); sdk.setVisible(true); });
afterEach(() => { render(null, root); vi.useRealTimers(); sdk.handlers.clear(); sdk.active.clear(); vi.clearAllMocks(); });

describe("onTaskChanges", () => {
  it("is one refetch for a burst, for this org's tasks scope only", async () => {
    const refresh = vi.fn();
    const stop = onTaskChanges(refresh);
    await burst();
    expect(refresh).toHaveBeenCalledTimes(1);
    stop();
  });

  it("ignores other scopes and other orgs, and follows a resync or an event with no scope list", async () => {
    const refresh = vi.fn();
    const stop = onTaskChanges(refresh);
    invalidate(["members", "catalog"]);
    invalidate(["tasks"], "other_org");
    sdk.emit("portal.invalidate", { account: "someone-else", orgId: "org_1", scopes: ["tasks"] });
    await act(async () => { await vi.advanceTimersByTimeAsync(TASK_REFRESH_MS * 2); });
    expect(refresh).not.toHaveBeenCalled();
    sdk.emit("portal.resync", { account: "acct", orgId: "org_1" });
    await act(async () => { await vi.advanceTimersByTimeAsync(TASK_REFRESH_MS * 2); });
    expect(refresh).toHaveBeenCalledTimes(1);
    invalidate(undefined);
    await act(async () => { await vi.advanceTimersByTimeAsync(TASK_REFRESH_MS * 2); });
    expect(refresh).toHaveBeenCalledTimes(2);
    stop();
  });

  it("holds events while the frame is parked and refetches once when it is shown", async () => {
    const refresh = vi.fn();
    const stop = onTaskChanges(refresh);
    sdk.setVisible(false);
    for (let i = 0; i < 5; i++) invalidate(["tasks"]);
    await act(async () => { await vi.advanceTimersByTimeAsync(10 * 60_000); });
    expect(refresh).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
    sdk.setVisible(true);
    await act(async () => { await vi.advanceTimersByTimeAsync(TASK_REFRESH_MS * 2); });
    expect(refresh).toHaveBeenCalledTimes(1);
    stop();
  });

  it("stops: no listener and no timer is left", async () => {
    const refresh = vi.fn();
    const stop = onTaskChanges(refresh);
    invalidate(["tasks"]);
    stop();
    await act(async () => { await vi.advanceTimersByTimeAsync(TASK_REFRESH_MS * 2); });
    expect(refresh).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
    expect([...sdk.handlers.values()].every((s) => s.size === 0)).toBe(true);
    expect(sdk.active.size).toBe(0);
  });
});

describe("task sheet comments", () => {
  const reads = (request: ReturnType<typeof vi.fn>) => request.mock.calls.filter((c) => c[0] === "GET" && String(c[1]).endsWith("/comments")).length;
  async function show(personal = false) {
    const request = vi.fn(async (_method: string, path: string) => (path.endsWith("/comments") ? { comments: [] } : path.endsWith("/bots/members") ? { members: [] } : {}));
    const api = boardApi({ request: request as PortalClient["request"] }, { account: "acct", org: "org_1", workspace: "w1" });
    await act(async () => { render(<TaskSheet task={task} data={data(personal)} meId="p" api={api} today="2026-12-03" agents={[]}
      onClose={() => {}} onSaved={() => {}} onCommented={() => {}} onDeleted={() => {}} />, root); });
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    return request;
  }

  it("refetches once for a burst of 20 events, not once per event", async () => {
    const request = await show();
    expect(reads(request)).toBe(1);
    await burst();
    expect(reads(request)).toBe(2);
  });

  it("does not refetch on a personal board", async () => {
    const request = await show(true);
    await burst();
    expect(reads(request)).toBe(1);
  });
});

describe("board mentions", () => {
  it("refetches the inbox once for a burst of 20 events while it is open", async () => {
    sdk.mini.portal.request.mockResolvedValue({ notifications: [] });
    const reads = () => sdk.mini.portal.request.mock.calls.filter((c) => c[1] === "GET").length;
    await act(async () => { render(<BoardMentions account="acct" org="org_1" onOpen={() => {}} />, root); });
    expect(reads()).toBe(0); // closed: nothing is read and nothing is listened to
    expect(sdk.handlers.size).toBe(0);
    const details = root.querySelector("details") as HTMLDetailsElement;
    await act(async () => { details.open = true; details.dispatchEvent(new Event("toggle")); });
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(reads()).toBe(1);
    await burst();
    expect(reads()).toBe(2);
  });
});
