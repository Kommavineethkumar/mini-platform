// @vitest-environment happy-dom
// Who has room (Labs) on the real board: off it leaves no trace; on, More opens the people by name with their numbers, a
// number shows its tasks, and an unassigned task is handed over through the board's save, taken back, and refused in words.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Task } from "../src/core";

const h = vi.hoisted(() => ({ request: vi.fn(), toast: vi.fn(), toastError: vi.fn(), settings: {} as Record<string, unknown>, on: new Map<string, Set<(v: unknown) => void>>(), sidebar: vi.fn(async () => {}) }));
vi.mock("@mini/sdk", async (original) => ({ ...(await original<object>()), mini: {
  view: { id: "main" }, context: { account: "acct", org: "acct/org_1", workspace: "acct/ws_1", project: "acct/prj_1" },
  get settings() { return h.settings; },
  kv: { get: async () => undefined, set: async () => {} }, ui: { toast: h.toast, toastError: h.toastError, openView() {} },
  on: (type: string, fn: (v: unknown) => void) => { const s = h.on.get(type) ?? new Set(); s.add(fn); h.on.set(type, s); return () => { s.delete(fn); }; },
  onActive: () => () => {}, activeInterval: () => () => {}, portal: { request: h.request }, request: async () => ({ comments: [] }),
} }));
vi.mock("../src/live", async (original) => ({ ...(await original<object>()), useLiveSync: () => false }));
vi.mock("../src/sidebar", () => ({ syncSidebar: h.sidebar, onSidebarActivate: () => () => {} }));

import { Board } from "../src/Board";

const task = (id: string, who: string | null, o: Partial<Task> = {}): Task => ({
  id, title: `Task ${id}`, order: 0, boardId: "b1", workspaceId: "ws_1", projectId: "prj_1", column: "todo", notes: "",
  assignee: who ? `user:${who}` as Task["assignee"] : null, assigneeLabel: who, due: null, labels: [], fields: {}, createdBy: { id: "u1", name: "Teammate" },
  via: null, createdAt: 1, updatedAt: 10, commentCount: 0, ...o,
});
const people = [{ id: "zoe", name: "Zoe", email: "z@x.test", role: "member" }, { id: "ana", name: "Ana", email: "a@x.test", role: "member" }];
let tasks: Task[] = [];
let write = true;
let patch: (id: string, body: { assignee: string | null; base: Task }) => Promise<unknown> = async () => ({});
const patches: { id: string; assignee: string | null; base: Task }[] = [];
const root = document.createElement("div");
document.body.append(root);

beforeEach(() => {
  h.settings = { labsWhoHasRoom: true }; write = true; patches.length = 0;
  tasks = [task("free", null), task("free2", null, { order: 1 }), task("z1", "zoe", { column: "doing", labels: ["blocked"], due: "2020-01-01" }), task("z2", "zoe")];
  patch = async (id, body) => {
    const t = tasks.find((x) => x.id === id);
    if (!t) throw new Error("gone");
    Object.assign(t, { assignee: body.assignee, assigneeLabel: people.find((p) => `user:${p.id}` === body.assignee)?.name ?? null, updatedAt: t.updatedAt + 1 });
    return { task: structuredClone(t) };
  };
  h.request.mockImplementation(async (_a: string, method: string, path: string, body?: { assignee: string | null; base: Task }) => {
    if (method === "GET" && path.endsWith("/board")) return {
      board: { id: "b1", orgId: "org_1", workspaceId: "ws_1", projectId: "prj_1", workspace: { id: "ws_1", name: "Team" }, project: { id: "prj_1", name: "Launch" }, onboarded: true,
        columns: [{ id: "todo", name: "To do" }, { id: "doing", name: "Doing" }, { id: "done", name: "Done" }], fields: [] },
      tasks: structuredClone(tasks), people, can: { write, columns: true },
    };
    if (method === "GET" && path.includes("/milestones")) return { milestones: [] };
    if (method === "GET" && path.replace(/^\//, "") === "me") return { user: { id: "ana", name: "Ana" } };
    if (method === "PATCH" && body) { const id = path.split("/").pop() ?? ""; patches.push({ id, ...body }); return patch(id, body); }
    return {};
  });
});
afterEach(async () => { await act(() => render(null, root)); h.request.mockReset(); h.toast.mockReset(); h.toastError.mockReset(); h.on.clear(); });

const settle = async () => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const mount = async (ctx: object = { account: "acct", org: "acct/org_1", workspace: "acct/ws_1", project: "acct/prj_1" }) => {
  await act(async () => render(<Board ctx={ctx as { workspace: string }} />, root));
  await vi.waitFor(() => expect(root.querySelector("[data-task], .tb-empty")).toBeTruthy()); await settle();
};
const press = async (el: Element | null | undefined) => { if (!(el instanceof HTMLElement)) throw new Error("nothing to press"); await act(async () => { el.focus(); el.click(); }); await settle(); };
const byText = (text: string, inside: ParentNode = document) => [...inside.querySelectorAll("button")].find((b) => b.textContent?.trim() === text);
const view = () => root.querySelector<HTMLElement>('[role="dialog"][aria-label="Who has room"]');
const openView = async () => { await press(root.querySelector('button[aria-label="More"]')); await press(byText("Who has room")); await vi.waitFor(() => expect(view()).toBeTruthy()); await settle(); };
const rows = () => [...(view()?.querySelectorAll(".whr-row") ?? [])].map((r) => [r.querySelector(".whr-name")?.textContent, ...[...r.querySelectorAll(".whr-num, .whr-none")].map((x) => x.textContent)]);
const handTo = async (title: string, name: string) => {
  await press([...(view()?.querySelectorAll("button") ?? [])].find((b) => b.getAttribute("aria-label")?.startsWith(`Hand “${title}” to`)));
  await press([...document.querySelectorAll('[role="option"]')].find((o) => o.querySelector(".t")?.textContent === name));
};
const setSettings = async (s: Record<string, unknown>) => { h.settings = s; await act(async () => { for (const fn of h.on.get("settings") ?? []) fn(s); }); await settle(); };

it("leaves no trace when it is off or on a personal board, and goes at once when it is turned off", async () => {
  h.settings = {};
  await mount(); await press(root.querySelector('button[aria-label="More"]'));
  expect(byText("Who has room")).toBeUndefined();
  await press(byText("Refresh board"));
  await setSettings({ labsWhoHasRoom: true });
  await openView();
  await setSettings({ labsWhoHasRoom: false });
  expect(view()).toBeNull();
  await setSettings({ labsWhoHasRoom: true });
  expect(view()).toBeNull();
  await act(() => render(null, root));
  await mount({ workspace: "local:w" }); await press(root.querySelector('button[aria-label="More"]'));
  expect(byText("Who has room")).toBeUndefined();
});

it("lists everyone by name in words, and a number shows its tasks", async () => {
  await mount(); await openView();
  expect(rows()).toEqual([["Ana (you)", "Nothing open on this board"], ["Zoe", "2 open", "1 in progress", "1 overdue", "1 blocked"]]);
  expect(view()?.textContent).toContain("It does not know how big they are, or what anyone is doing elsewhere.");
  const blocked = view()?.querySelector('[aria-label="Zoe: 1 blocked"]');
  await press(blocked);
  expect(blocked?.getAttribute("aria-expanded")).toBe("true");
  const list = view()?.querySelector(".whr-tasks");
  expect([list?.id, list?.querySelectorAll("li").length]).toEqual([blocked?.getAttribute("aria-controls"), 1]);
  expect(list?.querySelector(".overdue")).toBeNull(); // a person's row carries no warning colour
  await press(list?.querySelector("button"));
  await vi.waitFor(() => expect(root.querySelector(".mini-sheet")).toBeTruthy());
  await act(async () => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); }); await settle();
  expect(root.querySelector(".mini-sheet")).toBeNull();
  expect(view()).toBeTruthy();
  await press(blocked); expect(view()?.querySelector(".whr-tasks")).toBeNull();
  await act(async () => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); }); await settle();
  expect(view()).toBeNull();
  expect(patches).toEqual([]);
});

it("hands an unassigned task to someone through the board's save, and takes it back", async () => {
  await mount(); await openView();
  await handTo("Task free", "Ana (you)");
  expect(patches).toHaveLength(1);
  expect(patches[0]).toMatchObject({ id: "free", assignee: "user:ana", base: { id: "free", assignee: null } });
  const status = view()?.querySelector(".whr-said");
  expect(status?.textContent).toContain("“Task free” is with Ana (you) now.");
  expect(status?.contains(document.activeElement)).toBe(true); // the row that was pressed is gone
  expect(rows()[0]).toEqual(["Ana (you)", "1 open"]);
  expect(root.querySelector('[data-task="free"]')?.textContent).toContain("Ana"); // the board underneath has it too
  await press(byText("Undo", view() ?? document));
  expect(patches[1]).toMatchObject({ id: "free", assignee: null, base: { assignee: "user:ana" } });
  expect(status?.textContent).toBe("“Task free” is unassigned again.");
  expect(view()?.querySelectorAll(".whr-free")).toHaveLength(2);
});

it("does not take back a task that has changed hands since", async () => {
  await mount(); await openView(); await handTo("Task free", "Ana (you)");
  const t = tasks.find((x) => x.id === "free");
  if (t) Object.assign(t, { assignee: "user:zoe", assigneeLabel: "Zoe", updatedAt: 99 });
  await act(async () => { vi.spyOn(Date, "now").mockReturnValue(Date.now() + 5_000); for (const fn of h.on.get("visibility") ?? []) fn(true); }); await settle();
  vi.restoreAllMocks();
  await press(byText("Undo", view() ?? document));
  expect(patches).toHaveLength(1);
  expect(view()?.querySelector(".whr-said")?.textContent).toBe("This task has changed hands since, so it was not taken back.");
});

it("sends one save for a double press, and says why when a teammate was first", async () => {
  await mount(); await openView();
  let refuse: (e: Error) => void = () => {};
  patch = () => new Promise((_r, no) => { refuse = no; });
  await handTo("Task free", "Zoe");
  const field = [...(view()?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find((b) => b.getAttribute("aria-label")?.startsWith("Hand “Task free” to"));
  expect(field?.disabled).toBe(true);
  const t = tasks.find((x) => x.id === "free");
  if (t) Object.assign(t, { assignee: "user:ana", assigneeLabel: "Ana", updatedAt: 50 });
  await act(async () => { refuse(Object.assign(new Error("A teammate changed assignee. Review the latest task before saving."), { code: "conflict" })); }); await settle();
  expect(patches).toHaveLength(1);
  expect(h.toastError).toHaveBeenCalledWith("A teammate changed assignee. Review the latest task before saving.");
  expect(view()?.querySelector<HTMLElement>(".whr-said")?.hidden).toBe(true);
  expect(rows()[0]).toEqual(["Ana (you)", "1 open"]); // the board was read again
});

it("offers no hand-over to a reader who cannot change the board", async () => {
  write = false;
  await mount(); await openView();
  expect(view()?.querySelector(".mini-listbox")).toBeNull();
  expect(view()?.textContent).toContain("You can view this board but not change it.");
});
