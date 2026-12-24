// @vitest-environment happy-dom
// Is it here already? (Labs) on an organisation board: off it leaves no trace; on, a pause in typing a new task's title shows
// the tasks that may be the same, one press opens one with the draft kept, Enter still adds, and nothing stays behind.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Task } from "../src/core";

const h = vi.hoisted(() => ({ request: vi.fn(), toast: vi.fn(), toastError: vi.fn(), get: vi.fn(), settings: {} as Record<string, unknown>, on: new Map<string, Set<(v: unknown) => void>>() }));
vi.mock("@mini/sdk", async (original) => ({ ...(await original<object>()), mini: {
  view: { id: "main" }, context: { account: "acct", org: "acct/org_1", workspace: "acct/ws_1", project: "acct/prj_1" }, get settings() { return h.settings; },
  kv: { get: h.get, set: async () => {} }, ui: { toast: h.toast, toastError: h.toastError, openView() {} },
  on: (type: string, fn: (v: unknown) => void) => { const s = h.on.get(type) ?? new Set(); s.add(fn); h.on.set(type, s); return () => { s.delete(fn); }; },
  onActive: () => () => {}, activeInterval: () => () => {}, portal: { request: h.request }, request: async () => ({ comments: [] }),
} }));
vi.mock("../src/live", async (original) => ({ ...(await original<object>()), useLiveSync: () => false }));
vi.mock("../src/sidebar", () => ({ syncSidebar: async () => {}, onSidebarActivate: () => () => {} }));

import { Board } from "../src/Board";
import { HERE_PAUSE_MS } from "../src/HereAlreadyList";

const NOW = new Date(2026, 2, 11, 10).getTime();
const task = (id: string, title: string, o: Partial<Task> = {}): Task => ({
  id, title, order: 0, boardId: "b1", workspaceId: "ws_1", projectId: "prj_1", column: "todo", notes: "", assignee: null, assigneeLabel: null, due: null, labels: [], fields: {},
  createdBy: { id: "ana", name: "Ana" }, via: null, createdAt: 1, updatedAt: 1, commentCount: 0, ...o,
});
let tasks: Task[] = [], gate: Promise<void> | null = null, refuse = false;
const root = document.createElement("div");
document.body.append(root);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  h.settings = { labsHereAlready: true }; h.get.mockResolvedValue(undefined); gate = null; refuse = false;
  tasks = [task("login", "Fix the login page", { column: "doing", assignee: "user:zoe" as Task["assignee"], assigneeLabel: "Zoe" }), task("logo", "Fix logo"), task("shipped", "Login page fix", { column: "done", updatedAt: NOW - 3 * 86_400_000 })];
  h.request.mockImplementation(async (_a: string, method: string, path: string, body: Record<string, unknown>) => {
    if (method === "POST" && path.endsWith("/tasks")) {
      await gate;
      if (refuse) throw Object.assign(new Error("Not now."), { code: "invalid_input" });
      const made = task(`new${tasks.length}`, String(body.title), { column: String(body.column) });
      tasks = [...tasks, made];
      return { task: structuredClone(made) };
    }
    if (method === "GET" && path.endsWith("/board")) return { board: { id: "b1", orgId: "org_1", workspaceId: "ws_1", projectId: "prj_1", workspace: { id: "ws_1", name: "Team" }, project: { id: "prj_1", name: "Launch" }, onboarded: true,
      columns: [{ id: "todo", name: "To do" }, { id: "doing", name: "Doing" }, { id: "done", name: "Done" }], fields: [] },
      tasks: structuredClone(tasks), people: [{ id: "ana", name: "Ana", email: "a@x.test", role: "member" }, { id: "zoe", name: "Zoe", email: "z@x.test", role: "member" }], can: { write: true, columns: false } };
    if (method === "GET" && path.includes("/milestones")) return { milestones: [] };
    if (method === "GET" && path.replace(/^\//, "") === "me") return { user: { id: "ana", name: "Ana" } };
    return {};
  });
});
afterEach(async () => { await act(() => render(null, root)); document.getElementById("mini-overlay-root")?.remove(); h.request.mockReset(); h.get.mockReset(); h.toast.mockReset(); h.toastError.mockReset(); h.on.clear(); vi.useRealTimers(); });

const settle = async (ms = 0) => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, i ? 0 : ms)); }); };
const mount = async () => { await act(async () => render(<Board ctx={{ account: "acct", org: "acct/org_1", workspace: "acct/ws_1", project: "acct/prj_1" }} />, root)); await vi.waitFor(() => expect(root.querySelector("[data-task]")).toBeTruthy()); await settle(); };
const press = async (el: HTMLElement | null | undefined) => { if (!el) throw new Error("nothing to press"); await act(async () => { el.focus(); el.click(); }); await settle(); };
const box = () => { const el = root.querySelector<HTMLInputElement>(".quick .inp"); if (!el) throw new Error("no box"); return el; };
const type = async (value: string) => { await act(async () => { box().value = value; box().dispatchEvent(new Event("input", { bubbles: true })); }); };
const pause = () => settle(HERE_PAUSE_MS + 40);
const enter = async () => { await act(async () => { box().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); }); };
const start = async () => { await mount(); await press(root.querySelector<HTMLElement>('[aria-label="Add a task to To do"]')); };
const rows = () => [...root.querySelectorAll<HTMLElement>(".here-row")];
const words = () => rows().map((r) => [r.querySelector(".here-t")?.textContent, r.querySelector(".here-w")?.textContent]);
const said = () => root.querySelector('.quick [role="status"]')?.textContent;
const setSettings = async (s: Record<string, unknown>) => { h.settings = s; await act(async () => { for (const fn of h.on.get("settings") ?? []) fn(s); }); await settle(); };

it("leaves no trace when it is off", async () => {
  h.settings = {};
  await start(); await type("Fix login page"); await pause();
  expect(root.querySelector(".here, .quick [role=status]")).toBeNull();
});

it("shows the open one, then the finished one, once the typing pauses, and says it once", async () => {
  await start();
  expect(said()).toBe("");
  await type("Fix login page");
  expect(rows()).toHaveLength(0);
  await pause();
  expect(words()).toEqual([["Fix the login page", "In Doing, with Zoe"], ["Login page fix", "Finished, last changed Mar 8"]]);
  expect(said()).toBe("2 tasks here may be the same. The nearest is Fix the login page. In Doing, with Zoe.");
  // Going on typing keeps it still until the next pause, and other words take it away.
  await type("Fix login page for good customers");
  expect(rows()).toHaveLength(2);
  await pause();
  expect([rows().length, said()]).toEqual([0, ""]);
});

it("goes at once when the box is cleared, and does not come back for what is typed next", async () => {
  await start(); await type("Fix login page"); await pause();
  await type("");
  expect(rows()).toHaveLength(0);
  await type("F");
  expect(rows()).toHaveLength(0);
});

it("opens one with the draft kept", async () => {
  await start(); await type("Fix login page"); await pause();
  await press(rows()[0]);
  await vi.waitFor(() => expect(document.querySelector<HTMLTextAreaElement>(".mini-sheet .sheet-title")?.value).toBe("Fix the login page"), { timeout: 5000 });
  expect(box().value).toBe("Fix login page");
});

it("holds nothing back: Enter adds, the list is gone at once, and the task just made is not found", async () => {
  await start(); await type("Fix login page"); await pause();
  let go = () => {};
  gate = new Promise((r) => { go = r; });
  await enter();
  expect(rows()).toHaveLength(0);
  go(); await settle(); await pause();
  expect([box().value, rows().length, tasks.length]).toEqual(["", 0, 4]);
});

it("comes back beside a draft that could not be added", async () => {
  await start(); await type("Fix login page"); await pause();
  refuse = true;
  await enter(); await settle(); await pause();
  expect([box().value, rows().length]).toEqual(["Fix login page", 2]);
});

it("goes with its switch while a title is being typed, and leaves the draft", async () => {
  await start(); await type("Fix login page"); await pause();
  await setSettings({});
  expect(root.querySelector(".here, .quick [role=status]")).toBeNull();
  expect(box().value).toBe("Fix login page");
});

it("waits while characters are still being put together", async () => {
  tasks = [task("a", "修复登录问题")];
  await start();
  await act(async () => { box().dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true })); });
  await type("修复登录"); await pause();
  expect(rows()).toHaveLength(0);
  await act(async () => { box().dispatchEvent(new CompositionEvent("compositionend", { bubbles: true })); });
  await pause();
  expect(words()).toEqual([["修复登录问题", "In To do"]]);
});
