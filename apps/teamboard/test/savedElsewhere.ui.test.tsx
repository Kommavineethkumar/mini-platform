// @vitest-environment happy-dom
// A personal board that is open hears when another app or the Agent saved it, and reads it then; what it saved itself it has.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Task } from "../src/core";
import { personalKey, type PersonalState } from "../src/personal";

const WS = "local:ws_p", KEY = personalKey(WS);
const h = vi.hoisted(() => ({ kv: new Map<string, unknown>(), on: new Map<string, Set<(v: unknown) => void>>(), get: vi.fn(), visible: true }));
const say = (type: string, e: unknown) => { for (const fn of h.on.get(type) ?? []) fn(e); };
vi.mock("@mini/sdk", async (original) => ({ ...(await original<object>()), mini: {
  view: { id: "main" }, context: { workspace: "local:ws_p" }, settings: {}, app: { id: "dev.mini.teamboard" },
  get visible() { return h.visible; },
  kv: { get: h.get, set: async () => {}, delete: async () => {} }, ui: { toast: () => {}, toastError: () => {} },
  cap: async (cap: string, op: string, a: { key: string; replacement: { value: unknown } }) => {
    if (cap === "storage.kv" && op === "compareExchange") { h.kv.set(a.key, structuredClone(a.replacement.value)); say("storage.changed", { appId: "dev.mini.teamboard", workspace: "local:ws_p", key: a.key }); return { swapped: true }; }
    throw new Error("not here");
  },
  call: async () => ({}), portal: { request: async () => ({}) }, request: async () => ({ comments: [] }),
  on: (type: string, fn: (v: unknown) => void) => { const s = h.on.get(type) ?? new Set(); s.add(fn); h.on.set(type, s); return () => { s.delete(fn); }; },
  onActive: (fn: (v: boolean) => void) => { fn(true); return () => {}; }, activeInterval: () => () => {},
} }));
vi.mock("../src/sidebar", () => ({ syncSidebar: async () => {}, onSidebarActivate: () => () => {} }));

import { Board } from "../src/Board";
import { PersonalTasks } from "../src/PersonalTasks";
import { onSavedElsewhere } from "../src/savedElsewhere";
import { viewStore } from "../src/viewStore";

const task = (id: string): Task => ({
  id, title: `Task ${id}`, order: 0, boardId: KEY, workspaceId: WS, projectId: null, column: "todo", notes: "", assignee: null, assigneeLabel: null,
  due: null, labels: [], fields: {}, createdBy: { id: "me", name: "You" }, via: null, createdAt: 1, updatedAt: 2, commentCount: 0,
});
const board = (...ids: string[]): PersonalState => ({ v: 1, seq: 50, createdAt: 1, tasks: ids.map(task), comments: [] });
const elsewhere = async (...ids: string[]) => { h.kv.set(KEY, board(...ids)); await act(async () => say("storage.changed", { appId: "dev.mini.teamboard", workspace: WS, key: KEY })); };
const root = document.body.appendChild(document.createElement("div"));

beforeEach(() => { h.visible = true; h.kv.clear(); h.kv.set(KEY, board("one")); h.get.mockImplementation(async (k: string) => structuredClone(h.kv.get(k))); });
afterEach(async () => { await act(() => render(null, root)); h.on.clear(); h.get.mockReset(); vi.useRealTimers(); });

describe("a task put on the personal board from outside its window", () => {
  it("shows on an open board, with no poll and no press", async () => {
    await act(async () => render(<Board ctx={{ workspace: WS }} />, root));
    await vi.waitFor(() => expect(root.querySelector('[data-task="one"]')).toBeTruthy());
    await elsewhere("one", "two");
    await vi.waitFor(() => expect(root.querySelector('[data-task="two"]')).toBeTruthy(), 1000);
  });
  it("shows in My tasks", async () => {
    await act(async () => render(<PersonalTasks ctx={{ workspace: WS }} onOrganisation={() => {}} />, root));
    await vi.waitFor(() => expect(root.textContent).toContain("Task one"));
    await elsewhere("one", "two");
    await vi.waitFor(() => expect(root.textContent).toContain("Task two"), 1000);
  });
});

describe("onSavedElsewhere", () => {
  const other = () => say("storage.changed", { appId: "dev.mini.teamboard", workspace: WS, key: KEY });
  const own = () => viewStore(WS).compareExchange?.(KEY, undefined, board("mine"));
  beforeEach(() => { vi.useFakeTimers(); });

  it("is quiet about this view's own saves, and hears one that came between them", async () => {
    const refresh = vi.fn(), off = onSavedElsewhere(WS, refresh);
    await own(); await own();
    vi.advanceTimersByTime(2000);
    expect(refresh).not.toHaveBeenCalled();
    await own(); other(); await own();
    vi.advanceTimersByTime(2000);
    expect(refresh).toHaveBeenCalledTimes(1);
    off(); other();
    vi.advanceTimersByTime(2000);
    expect(refresh).toHaveBeenCalledTimes(1);
  });
  it("takes a burst as one, does not wait for a steady stream to end, and leaves other keys and boards alone", () => {
    const refresh = vi.fn(), off = onSavedElsewhere(WS, refresh);
    for (let i = 0; i < 9; i++) { other(); vi.advanceTimersByTime(10); }
    vi.advanceTimersByTime(200);
    expect(refresh).toHaveBeenCalledTimes(1);
    for (let i = 0; i < 11; i++) { other(); vi.advanceTimersByTime(100); }
    expect(refresh).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(1000);
    refresh.mockClear();
    say("storage.changed", { appId: "dev.mini.teamboard", workspace: WS, key: "teamboard.today.workspace" });
    say("storage.changed", { appId: "dev.mini.teamboard", workspace: "local:other", key: KEY });
    vi.advanceTimersByTime(2000);
    expect(refresh).not.toHaveBeenCalled();
    off();
  });
  it("reads nothing while the view is parked, and reads after changes were missed", () => {
    const refresh = vi.fn(), off = onSavedElsewhere(WS, refresh);
    h.visible = false; other(); vi.advanceTimersByTime(1000);
    expect(refresh).not.toHaveBeenCalled();
    h.visible = true; say("events.lagged", { missed: 3 }); vi.advanceTimersByTime(1000);
    expect(refresh).toHaveBeenCalledTimes(1);
    off();
  });
});
