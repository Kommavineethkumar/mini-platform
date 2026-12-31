// @vitest-environment happy-dom
// The board with the keyboard alone: arrows between cards, where the focus goes when a quick add closes, saving a task from a field.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { Board } from "../src/Board";
import type { Task } from "../src/core";

const request = vi.hoisted(() => vi.fn());
const patched = vi.hoisted(() => vi.fn());
vi.mock("@mini/sdk", async (original) => ({ ...(await original<object>()), mini: {
  view: { id: "main" }, context: { account: "acct", org: "acct/org_1", workspace: "acct/ws_1", project: "acct/prj_1" }, kv: { get: async () => undefined, set: async () => {} }, ui: { toast() {} },
  on: () => () => {}, onActive: () => () => {}, activeInterval: () => () => {}, portal: { request }, request: async () => ({ comments: [] }),
} }));
const others = vi.hoisted(() => ({ changed: () => {} }));
vi.mock("../src/live", () => ({ useLiveSync: (o: { onChange: () => void }) => { others.changed = o.onChange; return false; } }));
vi.mock("../src/sidebar", () => ({ syncSidebar: async () => {}, onSidebarActivate: () => () => {} }));

const task = (order: number): Task => ({
  id: `task-${order}`, title: `Task ${order}`, order, boardId: "b1", workspaceId: "ws_1", projectId: "prj_1", column: "todo",
  notes: "", assignee: null, assigneeLabel: null, due: null, labels: [], fields: {}, createdBy: { id: "u1", name: "Teammate" },
  via: null, createdAt: 1, updatedAt: 1, commentCount: 0,
});

const root = document.createElement("div");
document.body.append(root);
afterEach(async () => {
  await act(() => render(null, root));
  request.mockReset();
});

async function mount(tasks: Task[]) {
  request.mockImplementation(async (_account: string, method: string, path: string, body?: unknown) => {
    if (method === "GET" && path.endsWith("/board")) return {
      board: { id: "b1", workspaceId: "ws_1", projectId: "prj_1", onboarded: true, columns: [{ id: "todo", name: "To do" }, { id: "done", name: "Done" }], fields: [] },
      tasks: [...tasks], people: [], can: { write: true, columns: true },
    };
    if (method === "GET" && path.includes("/milestones")) return { milestones: [] };
    if (method === "POST" && path.endsWith("/move")) return { task: { ...tasks.find((t) => path.includes(`/${t.id}/`)), ...body as object, order: 9, updatedAt: 2 } };
    if (method === "PATCH") { patched(body); return { task: { ...tasks[0], ...body as object, updatedAt: 2 } }; }
    if (method === "GET" && path.includes("/comments")) return { comments: [] };
    if (method === "GET" && path.includes("/notifications")) return { notifications: [] };
    throw new Error(`Unexpected fixture request: ${method} ${path}`);
  });
  await act(async () => render(<Board ctx={{ account: "acct", org: "acct/org_1", workspace: "acct/ws_1", project: "acct/prj_1" }} />, root));
  await vi.waitFor(() => expect(root.querySelectorAll("[data-task]")).toHaveLength(tasks.length));
}


const card = (id: string) => root.querySelector<HTMLElement>(`[data-task="${id}"]`) as HTMLElement;
const key = async (el: Element, k: string, more: KeyboardEventInit = {}) => {
  const e = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...more });
  await act(async () => { el.dispatchEvent(e); });
  await act(async () => { await new Promise((r) => setTimeout(r, 30)); });
  return e;
};

it("goes between cards with plain arrows, and leaves the arrows alone at an end", async () => {
  await mount([task(0), task(1), { ...task(2), column: "done" }]);
  card("task-0").focus();
  await key(card("task-0"), "ArrowDown");
  expect(document.activeElement).toBe(card("task-1"));
  expect((await key(card("task-1"), "ArrowDown")).defaultPrevented).toBe(false);
  await key(card("task-1"), "ArrowRight");
  expect(document.activeElement).toBe(card("task-2"));
  await key(card("task-2"), "ArrowLeft", { shiftKey: true });
  expect(document.activeElement).toBe(card("task-2"));
  await key(card("task-2"), "ArrowLeft");
  expect(card("task-2").closest(".col")?.contains(document.activeElement)).toBe(false);
});

it("puts the keyboard back on Add task when a quick add is closed", async () => {
  await mount([task(0)]);
  await act(() => root.querySelector<HTMLButtonElement>('[aria-label="Add a task to To do"]')?.click());
  const input = root.querySelector<HTMLInputElement>('[aria-label="New task in To do"]') as HTMLInputElement;
  expect(document.activeElement).toBe(input);
  await key(input, "Escape");
  expect(document.activeElement?.getAttribute("aria-label")).toBe("Add a task to To do");
});

it("saves the open task with Ctrl and Enter while typing, and only when something changed", async () => {
  await mount([task(0)]);
  await act(() => card("task-0").click());
  const notes = await vi.waitFor(() => { const n = document.querySelector<HTMLTextAreaElement>("#ts-notes"); if (!n) throw new Error("no sheet"); return n; }, { timeout: 15_000 });
  await key(notes, "Enter", { ctrlKey: true });
  expect(patched).not.toHaveBeenCalled();
  await act(async () => { notes.value = "Totals first"; notes.dispatchEvent(new Event("input", { bubbles: true })); });
  await key(notes, "Enter", { ctrlKey: true });
  expect(patched).toHaveBeenCalledTimes(1);
  expect(patched.mock.calls[0]?.[0]).toMatchObject({ notes: "Totals first" });
});

it("goes to the ends of a column with Home and End, and takes the card there with Alt", async () => {
  await mount([task(0), task(1), task(2)]);
  card("task-1").focus();
  await key(card("task-1"), "End");
  expect(document.activeElement).toBe(card("task-2"));
  await key(card("task-2"), "Home");
  expect(document.activeElement).toBe(card("task-0"));
  await key(card("task-0"), "End", { altKey: true });
  const moves = () => request.mock.calls.filter(([, method, path]) => method === "POST" && String(path).endsWith("/move"));
  expect(moves().at(-1)?.[3]).toMatchObject({ column: "todo", index: 2 });
  // At the end already: there is nothing to save.
  await key(card("task-0"), "End", { altKey: true });
  expect(moves()).toHaveLength(1);
});

it("a move says which card it goes under, so a teammate's change of the column does not shift it", async () => {
  await mount([task(0), task(1), task(2)]);
  const last = () => request.mock.calls.filter(([, method, path]) => method === "POST" && String(path).endsWith("/move")).at(-1)?.[3];
  await key(card("task-0"), "ArrowDown", { altKey: true });
  expect(last()).toMatchObject({ column: "todo", index: 1, above: "task-1" });
  await key(card("task-0"), "ArrowUp", { altKey: true });
  expect(last()).toMatchObject({ column: "todo", index: 1, above: "task-1" });
  await key(card("task-0"), "Home", { altKey: true });
  expect(last()).toEqual({ column: "todo", index: 0 });
});

it("Undo puts a card back under the card it was under, also when a teammate changed that column in the meantime", async () => {
  const tasks = [task(0), task(1), task(2)];
  await mount(tasks);
  const last = () => request.mock.calls.filter(([, method, path]) => method === "POST" && String(path).endsWith("/move")).at(-1)?.[3];
  await key(card("task-2"), "ArrowRight", { altKey: true });
  expect(last()).toMatchObject({ column: "done" });
  tasks[2] = { ...task(2), column: "done", updatedAt: 2 };
  tasks.push({ ...task(3), title: "From a teammate", order: -1 });
  await act(async () => { others.changed(); });
  await vi.waitFor(() => expect(root.querySelectorAll("[data-task]")).toHaveLength(4));
  const undo = [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim().startsWith("Undo"));
  expect(undo).toBeTruthy();
  await act(async () => { undo?.click(); await new Promise((r) => setTimeout(r, 30)); });
  expect(last()).toMatchObject({ column: "todo", index: 3, above: "task-1" });
});
