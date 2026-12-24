// @vitest-environment happy-dom
// My tasks beside a personal board: what is open there, finished and added in place, with the way back.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Task } from "../src/core";
import { personalKey, seedState } from "../src/personal";

const h = vi.hoisted(() => ({
  kv: new Map<string, unknown>(), on: new Map<string, (v: unknown) => void>(), refuse: false,
  openView: vi.fn(), toastError: vi.fn(),
}));
vi.mock("@mini/sdk", async (original) => ({ ...(await original<object>()), mini: {
  context: { workspace: "local:ws_1" }, view: { id: "mine" },
  kv: { get: async (k: string) => { if (h.refuse) throw new Error("Mini is locked."); return structuredClone(h.kv.get(k)); }, set: async (k: string, v: unknown) => { h.kv.set(k, structuredClone(v)); } },
  cap: async () => { throw Object.assign(new Error("no"), { code: "unsupported" }); },
  on: (n: string, f: (v: unknown) => void) => { h.on.set(n, f); return () => { h.on.delete(n); }; }, activeInterval: () => () => {},
  ui: { openView: h.openView, toastError: h.toastError, setTitle() {} },
} }));
const { App } = await import("../src/App");

const KEY = personalKey("local:ws_1");
const day = (n: number) => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const task = (id: string, column: string, order: number, o: Partial<Task> = {}): Task => ({
  id, title: `Task ${id}`, order, boardId: "b", workspaceId: "ws_1", projectId: null, column, notes: "", assignee: null, assigneeLabel: null, due: null, labels: [], fields: {},
  createdBy: { id: "me", name: "You" }, via: null, createdAt: 1, updatedAt: 2, commentCount: 0, ...o,
});
const root = document.createElement("div");
document.body.append(root);
const settle = async () => { for (let i = 0; i < 8; i++) await act(async () => { await new Promise((r) => setTimeout(r, 1)); }); };
const save = (tasks: Task[]) => { h.kv.set(KEY, { v: 1, seq: 9, createdAt: 1, comments: [], tasks }); };
const mount = async () => { await act(async () => { render(<App />, root); }); await vi.waitFor(() => expect(root.querySelector(".panel-add")).not.toBeNull(), 10_000); await settle(); };
const board = () => (h.kv.get(KEY) as { tasks: Task[] }).tasks;
const column = (id: string) => board().filter((t) => t.column === id).sort((a, b) => a.order - b.order).map((t) => t.title);
const rows = () => [...root.querySelectorAll(".sec, .mine-row")].map((e) => (e.matches(".sec") ? `# ${e.firstChild?.textContent}` : e.querySelector(".mine-title")?.textContent));
const box = (title: string) => [...root.querySelectorAll<HTMLInputElement>(".mine-row input")].find((i) => i.closest("label")?.textContent === `Finish ${title}`);
const button = (name: string) => [...root.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === name);
const press = async (el: HTMLElement | undefined) => { if (!el) throw new Error("nothing to press"); await act(async () => { el.click(); }); await settle(); };
beforeEach(() => { h.kv.clear(); h.on.clear(); h.refuse = false; h.openView.mockReset(); h.toastError.mockReset(); });
afterEach(async () => { await act(() => render(null, root)); });

it("lists what is open by when it is due, without a bot's tasks, done ones or a new board's untouched starters", async () => {
  save([...seedState("local:ws_1").tasks, task("none", "todo", 3), task("later", "todo", 4, { due: day(20) }), task("late", "doing", 1, { due: day(-2), assignee: "user:me" as Task["assignee"], assigneeLabel: "You" }),
    task("now", "todo", 5, { due: day(0) }), task("soon", "todo", 6, { due: day(1) }), task("bot", "todo", 7, { assignee: "bot:me/b1" as Task["assignee"], assigneeLabel: "Scout" }), task("old", "done", 0)]);
  await mount();
  expect(rows()).toEqual(["# Overdue", "Task late", "# Today", "Task now", "# Upcoming", "Task soon", "Task later", "# No date", "Task none"]);
  expect(root.querySelector(".mine-row .mine-meta")?.textContent).toBe("Doing · Overdue 2 days");
  await press([...root.querySelectorAll<HTMLButtonElement>("button.mine")].find((b) => b.textContent?.includes("Task now")));
  expect(h.openView).toHaveBeenCalledWith({ view: "main", params: { task: "now" } });
});

it("finishes a task on the board, and Undo puts it back where it was", async () => {
  save([task("a", "todo", 0), task("b", "todo", 1), task("c", "todo", 2), task("z", "done", 0)]);
  await mount();
  await press(box("Task b"));
  expect([column("todo"), column("done")]).toEqual([["Task a", "Task c"], ["Task z", "Task b"]]);
  expect(rows()).toEqual(["# No date", "Task a", "Task c"]);
  expect(root.querySelector(".panel-undo [role=status]")?.textContent).toBe("Done: Task b");
  expect(document.activeElement).toBe(button("Undo"));
  await press(button("Undo"));
  expect([column("todo"), column("done")]).toEqual([["Task a", "Task b", "Task c"], ["Task z"]]);
  expect(button("Undo")).toBeUndefined();
  expect(document.activeElement).toBe(box("Task b"));
});

it("leaves a task that waits for another where it is, and says why", async () => {
  save([task("a", "todo", 0), task("b", "todo", 1)]);
  h.kv.set(KEY, { ...(h.kv.get(KEY) as object), deps: [{ taskId: "b", dependsOn: "a" }] });
  await mount();
  await press(box("Task b"));
  expect(column("todo")).toEqual(["Task a", "Task b"]);
  expect(h.toastError).toHaveBeenCalledWith("This task is waiting on unfinished work.");
  expect([box("Task b")?.checked, box("Task b")?.disabled]).toEqual([false, false]);
  expect(button("Undo")).toBeUndefined();
});

it("adds a task with Enter, once, and not while a word is still being composed", async () => {
  save([task("a", "todo", 0)]);
  await mount();
  const input = root.querySelector<HTMLInputElement>('input[aria-label="Add a task"]');
  if (!input) throw new Error("no line to add a task");
  const enter = async (o: KeyboardEventInit = {}) => { await act(async () => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, ...o })); }); await settle(); };
  await enter();
  await act(() => { input.value = "  Buy stamps "; input.dispatchEvent(new Event("input", { bubbles: true })); });
  await enter({ isComposing: true });
  expect(column("todo")).toEqual(["Task a"]);
  await enter();
  expect(column("todo")).toEqual(["Task a", "Buy stamps"]);
  expect(board().at(-1)?.assignee).toBe("user:me");
  expect([rows(), input.value]).toEqual([["# No date", "Task a", "Buy stamps"], ""]);
});

it("an empty one says where a task goes, and still leads to the board and to an organisation", async () => {
  save([task("z", "done", 0)]);
  await mount();
  expect(root.textContent).toContain("Nothing open");
  await press(button("Open personal board"));
  expect(h.openView).toHaveBeenLastCalledWith({ view: "main" });
  await press(button("Connect an organisation"));
  expect(h.openView).toHaveBeenLastCalledWith({ app: "core", view: "settings", params: { section: "accounts" } });
});

it("keeps the last list when the board cannot be read, and reads again when asked", async () => {
  save([task("a", "todo", 0)]);
  await mount();
  h.refuse = true;
  await act(async () => { h.on.get("visibility")?.(true); }); await settle();
  expect(root.querySelector("[role=alert]")?.textContent).toContain("Mini is locked. Showing your tasks as they were last read.");
  expect(rows()).toEqual(["# No date", "Task a"]);
  h.refuse = false;
  save([task("a", "todo", 0), task("b", "todo", 1)]);
  await press(button("Try again"));
  expect(rows()).toEqual(["# No date", "Task a", "Task b"]);
  expect(root.querySelector("[role=alert]")).toBeNull();
});

it("makes the next one of a task that repeats, says when it is due, and Undo takes both back", async () => {
  save([task("a", "todo", 0), task("b", "todo", 1, { notes: "Repeats every 3 days\n\n- [x] Water", due: day(0) })]);
  await mount();
  expect(root.querySelectorAll(".repeat-badge")).toHaveLength(1);
  await press(box("Task b"));
  await settle();
  expect(root.querySelector(".panel-undo [role=status]")?.textContent).toMatch(/^Done: Task b\. Next one is due \w{3}, \w{3} \d+/);
  expect(board().filter((t) => t.title === "Task b")).toMatchObject([{ column: "done" }, { column: "todo", due: day(3), notes: "Repeats every 3 days\n\n- [ ] Water" }]);
  await press(button("Undo"));
  await settle();
  expect(board().filter((t) => t.title === "Task b")).toMatchObject([{ id: "b", column: "todo", due: day(0), notes: "Repeats every 3 days\n\n- [x] Water" }]);
});
