// @vitest-environment happy-dom
// Linked items on Board: the open task is named for this person, and a key opens exactly that task or says it is not there.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { BoardData, Task } from "../src/core";
import { personalKey } from "../src/personal";

const h = vi.hoisted(() => ({
  kv: new Map<string, unknown>(), context: { workspace: "local:ws_1" } as Record<string, string>, portal: vi.fn(), toastError: vi.fn(),
  linkable: [] as unknown[], show: vi.fn(), open: null as ((key: string) => void) | null,
}));
vi.mock("@mini/sdk", async (original) => ({ ...(await original<object>()), mini: {
  get context() { return h.context; }, view: { id: "main" },
  kv: { get: async (k: string) => structuredClone(h.kv.get(k)), set: async (k: string, v: unknown) => { h.kv.set(k, structuredClone(v)); } },
  cap: async () => { throw Object.assign(new Error("no"), { code: "unsupported" }); },
  shared: { show: h.show, linkable: (item: unknown) => { h.linkable.push(item); }, onOpen: (fn: (key: string) => void) => { h.open = fn; return () => { h.open = null; }; } },
  on: () => () => {}, onActive: () => () => {}, activeInterval: () => () => {}, request: h.portal, portal: { request: h.portal },
  ui: { openView() {}, toast() {}, toastError: h.toastError, setTitle() {} },
} }));
vi.mock("../src/live", async (load) => ({ ...await load<object>(), useLiveSync: () => true }));
const { Board } = await import("../src/Board");

const task = (id: string): Task => ({
  id, title: `Task ${id}`, order: 0, boardId: "b", workspaceId: "ws", projectId: null, column: "todo", notes: "", assignee: null, assigneeLabel: null, due: null, labels: [], fields: {},
  createdBy: { id: "me", name: "You" }, via: null, createdAt: 1, updatedAt: 2, commentCount: 0,
});
const root = document.createElement("div");
document.body.append(root);
const mount = async () => {
  await act(async () => { render(<Board ctx={h.context as never} />, root); });
  await vi.waitFor(() => expect(root.querySelector('[data-task="t1"]')).not.toBeNull(), 10_000);
};
const send = async (key: string) => { await act(async () => { h.open?.(key); }); };
beforeEach(() => { h.kv.clear(); h.linkable.length = 0; h.toastError.mockReset(); });
afterEach(async () => { await act(() => render(null, root)); });

it("names the person's own open task, opens it by its key, and says so for one that is gone or a team's", async () => {
  h.context = { workspace: "local:ws_1" };
  h.kv.set(personalKey("local:ws_1"), { v: 1, seq: 9, createdAt: 1, comments: [], tasks: [task("t1")] });
  await mount();
  expect(h.linkable.at(-1)).toBeNull();
  await send("mine:t1");
  await vi.waitFor(() => expect(h.linkable.at(-1)).toEqual({ key: "mine:t1", title: "Task t1" }));
  expect(h.toastError).not.toHaveBeenCalled();
  await send("mine:t9");
  await vi.waitFor(() => expect(h.toastError).toHaveBeenCalledTimes(1));
  await send("task:t1");
  expect(h.toastError).toHaveBeenCalledTimes(2);
  await act(() => render(null, root));
  expect(h.linkable.at(-1)).toBeNull();
});

it("names a team's open task by the key its links have, tells no teammate, and never takes it for the person's own", async () => {
  h.context = { account: "acct", org: "acct/org", workspace: "acct/ws" };
  const board = { board: { id: "b", workspaceId: "ws", onboarded: true, workspace: { id: "ws", name: "Workspace" }, project: null, columns: [{ id: "todo", name: "To do" }], fields: [], cardFields: [] }, tasks: [task("t1")], people: [], can: { write: true, delete: false, columns: false } } as unknown as BoardData;
  h.portal.mockImplementation(async (...args: unknown[]) => {
    if (args.some((a) => typeof a === "string" && a.endsWith("/board"))) return board;
    if (args.includes("me")) return { user: { id: "a", name: "A" } };
    return { milestones: [], comments: [], members: [], decisions: [], references: [], tasks: [] };
  });
  await mount();
  await send("mine:t1");
  expect(h.toastError).toHaveBeenCalledTimes(1);
  expect(h.linkable.at(-1)).toBeNull();
  await send("task:t1");
  await vi.waitFor(() => expect(h.linkable.at(-1)).toEqual({ key: "task:t1", title: "Task t1" }));
  expect(h.show).not.toHaveBeenCalled();
});
