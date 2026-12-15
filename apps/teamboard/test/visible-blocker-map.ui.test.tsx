// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { MiniApiError } from "@mini/sdk";
import { Board } from "../src/Board";
import type { BoardData, Task } from "../src/core";

const fx = vi.hoisted(() => ({
  portal: vi.fn(), fresh: vi.fn(), listeners: new Map<string, Set<(event: unknown) => void>>(),
  context: { account: "acct", org: "acct/org", workspace: "acct/ws", project: "acct/prj" },
}));
vi.mock("@mini/sdk", async load => ({ ...(await load<object>()), mini: {
  get context() { return fx.context; },
  view: { id: "main" }, kv: { get: async () => undefined }, ui: { toast() {} },
  on: (name: string, fn: (event: unknown) => void) => {
    const set = fx.listeners.get(name) ?? new Set();
    fx.listeners.set(name, set);
    set.add(fn);
    return () => set.delete(fn);
  },
  onActive: () => () => {}, activeInterval: () => () => {},
  request: fx.fresh, portal: { request: fx.portal },
} }));
vi.mock("../src/live", () => ({ useLiveSync: () => true }));
vi.mock("../src/sidebar", () => ({ syncSidebar: async () => {}, onSidebarActivate: () => () => {} }));

const initial = { ...fx.context };
const taskId = "tsk_0189a0b1c2d3e4f5a6b7c8d9e0f1a2b3";
const source = { id: taskId, title: "Reviewed release", columnLabel: "Ready", state: "notDone" };
const blocker = { id: "tsk_other", title: "QA review", columnLabel: "Shipped", state: "done" };
const projection = () => ({ scope: { orgId: "org", workspaceId: "ws", projectId: "prj", boardId: "board" }, source, blockers: [blocker] });
const path = "/api/v1/portal/acct/tasks/" + taskId + "/visible-blockers?orgId=org&workspaceId=ws&projectId=prj&boardId=board";
const card: Task = { id: taskId, title: "Release", boardId: "board", workspaceId: "ws", projectId: "prj", column: "todo", order: 0,
  notes: "", due: null, assignee: null, assigneeLabel: null, labels: [], fields: {}, createdBy: { id: "a", name: "A" },
  via: null, createdAt: 1, updatedAt: 1, commentCount: 0, blocked: true, blockedBy: [{ id: "hidden", title: "Do not draw this Board summary" }] };
const board: BoardData = {
  board: { id: "board", orgId: "org", workspaceId: "ws", projectId: "prj", onboarded: true,
    workspace: { id: "ws", name: "Workspace" }, project: { id: "prj", name: "Project" },
    columns: [{ id: "todo", name: "To do" }], fields: [], cardFields: [] },
  tasks: [card], people: [], can: { write: false, delete: false, columns: false },
};
const root = document.createElement("div");
const button = (name: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find(el => el.textContent?.trim() === name);
const map = () => [...root.querySelectorAll("section[aria-labelledby]")].find(section => section.querySelector("h3")?.textContent === "Visible direct blockers") ?? null;
const emit = (type: string, event: unknown) => fx.listeners.get(type)?.forEach(fn => fn(event));
function held<T>() {
  let resolve!: (result: T) => void;
  return { promise: new Promise<T>(done => { resolve = done; }), resolve: (result: T) => resolve(result) };
}
async function click(name: string) {
  const control = button(name);
  if (!control) throw new Error("Missing button " + name);
  await act(() => control.click());
}
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  fx.context = { ...initial };
  fx.listeners.clear();
  vi.resetAllMocks();
});

async function openTask() {
  const control = root.querySelector<HTMLButtonElement>("button[data-task]");
  if (!control) throw new Error("Missing openable Board task");
  await act(() => control.click());
  await vi.waitFor(() => expect(root.querySelector('aside[aria-label="Task: Release"]')).not.toBeNull());
}
async function mountBoard(mapRead: () => unknown) {
  fx.portal.mockImplementation(async (_account: string, method: string, route: string) => {
    if (method !== "GET") throw new Error("Unexpected write");
    if (route === "me") return { user: { id: "viewer", name: "Viewer" } };
    return route === "projects/prj/board" ? board : { milestones: [], comments: [], members: [], decisions: [], references: [] };
  });
  fx.fresh.mockImplementation(async (method: string, route: string) => {
    if (method !== "GET") throw new Error("Unexpected write");
    if (route === path) return mapRead();
    return route.endsWith("/comments") ? { comments: [] } : board;
  });
  document.body.append(root);
  await act(async () => render(<Board ctx={initial} />, root));
  await vi.waitFor(() => expect(root.querySelector("button[data-task]")).not.toBeNull());
  await openTask();
}
async function closeTask() {
  const close = root.querySelector<HTMLButtonElement>('aside[aria-label="Task: Release"] button[aria-label="Close"]');
  if (!close) throw new Error("Missing Task Sheet close button");
  await act(() => close.click());
  await vi.waitFor(() => expect(root.querySelector('aside[aria-label="Task: Release"]')).toBeNull());
}
const mapCalls = () => fx.fresh.mock.calls.filter(call => call[1] === path);

it("opens an exact read-only Board diagram only on request, without using the loaded Board's blocker summary", async () => {
  await mountBoard(projection);
  expect(button("Map visible blockers")?.closest(".sheet-body") ?? null).toBeNull();
  expect(fx.fresh.mock.calls.some(call => call[1] === path)).toBe(false);
  await click("Map visible blockers");
  await vi.waitFor(() => expect(root.querySelector('ul[aria-label="Blocking tasks"]')?.textContent).toContain("QA review"));
  expect(fx.fresh.mock.calls.filter(call => call[1] === path)).toEqual([["GET", path, undefined, { cache: "no-store" }]]);
  const region = root.querySelector('ul[aria-label="Blocking tasks"]')!.closest("section");
  expect(region?.textContent).toContain("Reviewed release");
  expect(region?.textContent).toContain("Shipped · Done");
  expect(region?.textContent).not.toContain("Do not draw this Board summary");
  expect([...fx.fresh.mock.calls.filter(c => c[0] !== "GET"), ...fx.portal.mock.calls.filter(c => c[1] !== "GET")]).toEqual([]);
});

it("keeps a last confirmed map only on a retryable read failure; an old 404 is unavailable", async () => {
  const replies = [
    () => projection(),
    () => { throw new MiniApiError("upstream_error", "Temporary", 503); },
    () => { throw new MiniApiError("not_found", "No such endpoint.", 404); },
    () => ({ ...projection(), blockers: [] }),
    () => ({ ...projection(), scope: { ...projection().scope, projectId: "different" } }),
    () => ({ ...projection(), hiddenCount: 3 }),
    () => projection(),
    () => { throw new MiniApiError("forbidden", "Private access details.", 403); },
  ];
  await mountBoard(() => replies.shift()!());
  await click("Map visible blockers");
  await vi.waitFor(() => expect(map()?.textContent).toContain("QA review"));
  await click("Refresh");
  await vi.waitFor(() => expect(map()?.textContent).toContain("Couldn’t refresh. Showing the last confirmed map."));
  expect(map()?.textContent).toContain("QA review");
  await click("Retry");
  await vi.waitFor(() => expect(map()?.textContent).toContain("The blocker map is unavailable here."));
  expect(map()?.textContent).not.toContain("QA review");
  expect(map()?.textContent).not.toContain("No direct blockers");
  expect(mapCalls()).toHaveLength(3);
  await click("Retry");
  await vi.waitFor(() => expect(map()?.textContent).toContain("No direct blockers are visible in this view."));
  await click("Refresh");
  await vi.waitFor(() => expect(map()?.textContent).toContain("Portal couldn’t confirm this blocker map."));
  expect(map()?.textContent).not.toContain("No direct blockers");
  await click("Retry");
  await vi.waitFor(() => expect(map()?.textContent).toContain("Portal couldn’t confirm this blocker map."));
  expect(map()?.textContent).not.toContain("QA review");
  await click("Retry");
  await vi.waitFor(() => expect(map()?.textContent).toContain("QA review"));
  await click("Refresh");
  await vi.waitFor(() => expect(map()?.textContent).toContain("The blocker map is unavailable here."));
  expect(map()?.textContent).not.toContain("QA review");
  expect(map()?.textContent).not.toContain("Private access details.");
  expect(mapCalls()).toHaveLength(8);
});

it("ignores duplicate refreshes and retires held rows across close, same-ID context changes and known access loss", async () => {
  const first = held<ReturnType<typeof projection>>();
  const away = held<ReturnType<typeof projection>>();
  const denied = held<ReturnType<typeof projection>>();
  const replies = [() => first.promise, projection, () => away.promise, projection, () => denied.promise];
  await mountBoard(() => replies.shift()!());
  await click("Map visible blockers");
  await click("Refresh");
  expect(mapCalls()).toHaveLength(1);
  const toggle = button("Hide blocker map")!;
  toggle.focus();
  await click("Hide blocker map");
  expect(document.activeElement).toBe(toggle);
  await click("Map visible blockers");
  await act(async () => first.resolve({ ...projection(), source: { ...source, title: "Old closed map" } }));
  await vi.waitFor(() => expect(map()?.textContent).toContain("QA review"));
  expect(map()?.textContent).not.toContain("Old closed map");

  await click("Refresh");
  await act(async () => {
    fx.context = { account: "other", org: "other/org", workspace: "other/ws", project: "other/prj" };
    emit("context", fx.context);
    fx.context = { ...initial };
    emit("context", fx.context);
    away.resolve({ ...projection(), source: { ...source, title: "Old account data" } });
  });
  expect(map()).toBeNull();
  expect(root.textContent).not.toContain("Old account data");
  await closeTask();
  await openTask();
  await click("Map visible blockers");
  await click("Refresh");
  await act(async () => {
    emit("access", { lost: ["portal.api"], back: [] });
    denied.resolve(projection());
  });
  expect(map()).toBeNull();
  expect(root.textContent).not.toContain("QA review");
  expect(mapCalls()).toHaveLength(5);
});
