// @vitest-environment happy-dom
// A board of one's own at rest: nobody to write to and nobody to tell apart, so the inbox is a row of More and "whose tasks"
// shows once somebody or something has one.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import type { Task } from "../src/core";
import { type PersonalState, personalKey } from "../src/personal";

const h = vi.hoisted(() => ({ kv: new Map<string, unknown>(), openView: vi.fn() }));
vi.mock("@mini/sdk", async (original) => ({ ...(await original<object>()), mini: {
  view: { id: "main" }, context: { workspace: "ws_me" }, settings: {},
  kv: { get: async (k: string) => structuredClone(h.kv.get(k)), set: async (k: string, v: unknown) => { h.kv.set(k, structuredClone(v)); }, delete: async () => {} }, call: async () => ({}), ui: { toast() {}, openView: h.openView },
  on: () => () => {}, onActive: () => () => {}, activeInterval: () => () => {}, portal: { request: async () => ({}) }, request: async () => ({ comments: [] }),
} }));
vi.mock("../src/live", async (original) => ({ ...(await original<object>()), useLiveSync: () => false }));
vi.mock("../src/sidebar", () => ({ syncSidebar: vi.fn(async () => {}), onSidebarActivate: () => () => {} }));

import { Board } from "../src/Board";

const task = (o: Partial<Task> = {}): Task => ({
  id: "a", title: "Water the plants", order: 0, boardId: personalKey("ws_me"), workspaceId: "ws_me", projectId: null, column: "todo", notes: "", assignee: null, assigneeLabel: null, due: null, labels: [], fields: {},
  createdBy: { id: "me", name: "You" }, via: null, createdAt: 1, updatedAt: 1, commentCount: 0, ...o,
});
const root = document.createElement("div");
document.body.append(root);
const mount = async (t: Task) => {
  h.kv.set(personalKey("ws_me"), { v: 1, seq: 1, createdAt: 1, tasks: [t], comments: [] } satisfies PersonalState);
  await act(async () => render(<Board ctx={{ workspace: "ws_me" }} />, root));
  await vi.waitFor(() => expect(root.querySelector("[data-task]")).toBeTruthy());
};
afterEach(async () => { await act(() => render(null, root)); h.kv.clear(); h.openView.mockReset(); });
const who = () => root.querySelector('[aria-label="Show tasks for"]');

it("keeps the inbox in More, and opens it from there", async () => {
  await mount(task());
  expect(root.querySelector('button[aria-label="Open the inbox"]')).toBeNull();
  await act(async () => root.querySelector<HTMLButtonElement>('button[aria-label="More"]')?.click());
  await act(async () => [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((b) => b.textContent?.trim() === "Open the inbox")?.click());
  expect(h.openView).toHaveBeenCalledExactlyOnceWith({ view: "inbox" });
});

it("does not ask whose tasks while none is anybody's", async () => {
  await mount(task());
  expect(who()).toBeNull();
});

it("asks whose tasks once one is somebody's", async () => {
  await mount(task({ assignee: "user:me", assigneeLabel: "You" }));
  expect(who()).toBeTruthy();
});
