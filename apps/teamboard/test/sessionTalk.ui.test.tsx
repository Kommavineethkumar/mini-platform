// @vitest-environment happy-dom
// "Talk about these in a session" on the real shared board: exactly what goes to Creative, what stays, and when it is not offered.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Task } from "../src/core";

const h = vi.hoisted(() => ({ portal: vi.fn(), apps: [] as unknown, openView: vi.fn(), toast: vi.fn(), toastError: vi.fn(), settings: {} as Record<string, unknown>, on: new Map<string, Set<(v: unknown) => void>>() }));
vi.mock("@mini/sdk", async (original) => ({ ...(await original<object>()), mini: {
  view: { id: "main" }, context: { account: "acct", org: "acct/org_1", workspace: "acct/ws_1", project: "acct/prj_1" },
  get settings() { return h.settings; },
  kv: { get: async () => undefined, set: async () => {}, delete: async () => {} }, call: async () => ({}), ui: { toast: h.toast, toastError: h.toastError, openView: h.openView },
  on: (type: string, fn: (v: unknown) => void) => { const s = h.on.get(type) ?? new Set(); s.add(fn); h.on.set(type, s); return () => { s.delete(fn); }; },
  onActive: () => () => {}, activeInterval: () => () => {}, portal: { request: h.portal },
  request: async (_m: string, path: string) => (path === "/api/v1/apps?context=current" ? h.apps : { comments: [] }),
} }));
vi.mock("../src/live", async (original) => ({ ...(await original<object>()), useLiveSync: () => false }));
vi.mock("../src/sidebar", () => ({ syncSidebar: vi.fn(async () => {}), onSidebarActivate: () => () => {} }));

import { Board } from "../src/Board";

const CREATIVE = { id: "dev.mini.creative", enabled: true };
const task = (id: string, o: Partial<Task> = {}): Task => ({
  id, title: `Task ${id}`, order: 0, boardId: "b1", workspaceId: "ws_1", projectId: "prj_1", column: "todo", notes: "Private notes", assignee: "user:ana", assigneeLabel: "Ana", due: "2030-01-02", labels: ["secret"], fields: {},
  createdBy: { id: "u1", name: "Teammate" }, via: null, createdAt: 1, updatedAt: 10, commentCount: 3, ...o,
});
let tasks: Task[] = [];
let write = true;
const root = document.createElement("div");
document.body.append(root);

beforeEach(() => {
  h.settings = {}; h.apps = [CREATIVE]; write = true;
  tasks = [task("a"), task("b", { order: 1 }), task("c", { order: 2 }), task("d", { column: "review" }), task("e", { column: "done" })];
  h.portal.mockImplementation(async (_a: string, method: string, path: string) => {
    if (method === "GET" && path.endsWith("/board")) return {
      board: { id: "b1", orgId: "org_1", workspaceId: "ws_1", projectId: "prj_1", workspace: { id: "ws_1", name: "Team" }, project: { id: "prj_1", name: "Launch" }, onboarded: true, fields: [],
        columns: [{ id: "todo", name: "To do" }, { id: "doing", name: "Doing" }, { id: "review", name: "In review" }, { id: "done", name: "Done" }] },
      tasks: structuredClone(tasks), people: [{ id: "ana", name: "Ana", email: "a@x.test", role: "member" }], can: { write, columns: true },
    };
    if (path.includes("/milestones")) return { milestones: [] };
    return path.replace(/^\//, "") === "me" ? { user: { id: "ana", name: "Ana" } } : {};
  });
});
afterEach(async () => { await act(() => render(null, root)); for (const m of [h.portal, h.toast, h.toastError, h.openView]) m.mockReset(); h.on.clear(); });

const settle = async () => { for (let i = 0; i < 14; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const mount = async () => {
  await act(async () => render(<Board ctx={{ account: "acct", org: "acct/org_1", workspace: "acct/ws_1", project: "acct/prj_1" }} />, root));
  await vi.waitFor(() => expect(root.querySelector("[data-task]")).toBeTruthy()); await settle();
};
const press = async (el: Element | null | undefined) => { if (!(el instanceof HTMLElement)) throw new Error("nothing to press"); await act(async () => { el.focus(); el.click(); }); await settle(); };
const LABEL = "Talk about these in a session";
const more = (name: string) => root.querySelector(`button[aria-label="More for ${name}"]`);
const row = () => [...document.querySelectorAll('[role="menuitem"]')].find((b) => b.textContent?.includes(LABEL));
const inBar = () => [...root.querySelectorAll(".sel-bar button")].find((b) => b.textContent?.trim() === LABEL);
const talk = async (name: string) => { await press(more(name)); await press(row()); };
const sent = () => h.openView.mock.calls.map(([o]) => o as { app: string; view: string; params: { handoff: { title: string; cards: { text: string; back: unknown }[] } } });

it("sends a column's titles in order, each with the way back to its task, and nothing else of a task", async () => {
  await mount(); await talk("To do");
  expect(sent()).toEqual([{ app: "dev.mini.creative", view: "main", params: { handoff: {
    v: 1, id: expect.stringMatching(/^[a-z0-9]{16}$/), at: expect.any(Number), from: "board", title: "To do", kind: "meeting",
    cards: ["a", "b", "c"].map((id) => ({ text: `Task ${id}`, back: { view: "main", params: { task: id } } })),
  } } }]);
  expect(JSON.stringify(sent())).not.toMatch(/Private|Ana|2030|secret/);
  expect([h.toast, h.toastError].map((t) => t.mock.calls.length)).toEqual([0, 0]);
  expect(row()).toBeUndefined();
});

it("sends only the tasks the search leaves", async () => {
  await mount();
  await act(async () => { const s = root.querySelector<HTMLInputElement>('input[aria-label="Search tasks"]'); if (!s) throw new Error("no search"); s.value = "Task b"; s.dispatchEvent(new Event("input", { bubbles: true })); }); await settle();
  await vi.waitFor(() => expect(root.querySelectorAll("[data-task]").length).toBe(1));
  await talk("To do");
  expect(sent()[0]?.params.handoff.cards.map((c) => c.text)).toEqual(["Task b"]);
  expect(more("In review")).toBeNull(); // nothing shown there
});

it("is not offered to somebody who can only view the board: Creative takes no cards from them here", async () => {
  write = false;
  await mount();
  expect(more("To do")).toBeNull();
});

it("is not offered for finished work, an empty column, or without Creative", async () => {
  await mount();
  expect(["To do", "Doing", "In review", "Done"].map((n) => !!more(n))).toEqual([true, false, true, false]);
  for (const apps of [[], [{ ...CREATIVE, enabled: false }], null]) {
    h.apps = apps;
    await act(async () => { for (const fn of h.on.get("apps.changed") ?? []) fn({}); }); await settle();
    expect(root.querySelector(".col-more")).toBeNull();
  }
});

it("sends the first 40 and says how many there were", async () => {
  tasks = Array.from({ length: 63 }, (_, i) => task(`t${i}`, { order: i }));
  await mount(); await talk("To do");
  expect(sent()[0]?.params.handoff.cards).toHaveLength(40);
  expect(h.toast).toHaveBeenCalledWith("The first 40 of 63 went to Creative.");
});

it("says why when Creative went away since", async () => {
  await mount(); await press(more("To do"));
  h.apps = [];
  await press(row());
  expect(h.openView).not.toHaveBeenCalled();
  expect(h.toastError).toHaveBeenCalledWith("Creative is not installed here. Install it from the Library, then try again.");
});

it("sends the selected tasks in the board's order, named after their column or else the board", async () => {
  h.settings = { labsSeveralTasks: true };
  await mount();
  const box = (id: string) => root.querySelector(`[role="checkbox"][aria-label="Select Task ${id}"]`);
  await press(box("c")); await press(box("a")); await press(inBar());
  await press(box("d")); await press(inBar());
  expect(sent().map((o) => [o.params.handoff.title, o.params.handoff.cards.map((c) => c.text)])).toEqual([["To do", ["Task a", "Task c"]], ["Launch", ["Task a", "Task c", "Task d"]]]);
});

it("shows nothing for a selection without Creative", async () => {
  h.settings = { labsSeveralTasks: true }; h.apps = [];
  await mount(); await press(root.querySelector('[role="checkbox"][aria-label="Select Task a"]'));
  expect([!!root.querySelector(".sel-bar"), inBar()]).toEqual([true, undefined]);
});
