// @vitest-environment happy-dom
// Words typed in an open task and not saved are back after Board closes without asking (a crash, another workspace), and only then.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { Board } from "../src/Board";
import type { Task } from "../src/core";
import { KEEP_AFTER_MS, readTyped } from "../src/typedWords";

const host = vi.hoisted(() => ({ request: vi.fn(), kv: new Map<string, unknown>() }));
vi.mock("@mini/sdk", async (original) => ({ ...(await original<object>()), mini: {
  view: { id: "main" }, ui: { toast() {} }, on: () => () => {}, onActive: () => () => {}, activeInterval: () => () => {}, portal: { request: host.request }, call: async () => ({}),
  context: { account: "acct", org: "acct/org_1", workspace: "acct/ws_1", project: "acct/prj_1" },
  kv: {
    get: async (k: string) => structuredClone(host.kv.get(k)), set: async (k: string, v: unknown) => { host.kv.set(k, structuredClone(v)); },
    delete: async (k: string) => { host.kv.delete(k); }, list: async (p: string) => [...host.kv.keys()].filter((k) => k.startsWith(p)),
  },
} }));
vi.mock("../src/live", () => ({ useLiveSync: () => false }));
vi.mock("../src/sidebar", () => ({ syncSidebar: async () => {}, onSidebarActivate: () => () => {} }));

const columns = [{ id: "todo", name: "To do" }, { id: "done", name: "Done" }];
let stored: Task, root: HTMLElement;
const ctx = { account: "acct", org: "acct/org_1", workspace: "acct/ws_1", project: "acct/prj_1" };
const typedKeys = () => [...host.kv.keys()].filter((k) => k.startsWith("teamboard.typed."));
const button = (label: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === label);
const press = async (label: string) => { const b = button(label); expect(b, label).toBeTruthy(); await act(async () => b?.click()); };
const notes = () => document.querySelector<HTMLTextAreaElement>("#ts-notes") as HTMLTextAreaElement;
const type = (el: HTMLTextAreaElement | HTMLInputElement, value: string) => act(() => { el.value = value; el.dispatchEvent(new Event("input", { bubbles: true })); });
const kept = () => vi.waitFor(() => expect(typedKeys()).toHaveLength(1), { timeout: 4000 });
const rest = () => act(async () => { await new Promise((r) => setTimeout(r, KEEP_AFTER_MS + 100)); });
const start = async () => {
  root = document.body.appendChild(document.createElement("div"));
  await act(async () => render(<Board ctx={ctx} />, root));
  await vi.waitFor(() => expect(root.querySelector("[data-task]")).toBeTruthy());
  await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
};
/** Mini went away with the task open: no leave question, nothing more is written. */
const crash = async () => { const was = new Map(host.kv); await act(() => render(null, root)); root.remove(); host.kv.clear(); for (const [k, v] of was) host.kv.set(k, v); };
const openTask = async () => { await act(async () => root.querySelector<HTMLElement>("[data-task]")?.click()); await vi.waitFor(() => expect(notes()).toBeTruthy(), { timeout: 15_000 }); };

beforeEach(async () => {
  host.kv.clear();
  stored = { id: "task-1", title: "Order flour", order: 0, boardId: "b1", workspaceId: "ws_1", projectId: "prj_1", column: "todo", notes: "Two bags", assignee: null, assigneeLabel: null, due: null, labels: [], fields: {}, createdBy: { id: "u1", name: "Teammate" }, via: null, createdAt: 1, updatedAt: 1, commentCount: 0 };
  host.request.mockImplementation(async (_a: string, method: string, path: string, body?: { notes?: string; base?: Partial<Task> }) => {
    if (method === "GET" && path.endsWith("/board")) return { board: { id: "b1", workspaceId: "ws_1", projectId: "prj_1", onboarded: true, columns, fields: [] }, tasks: [structuredClone(stored)], people: [], can: { write: true } };
    if (method === "GET" && path.includes("/comments")) return { comments: [] };
    if (method === "PATCH") {
      if (body?.base && body.notes !== undefined && body.base.notes !== stored.notes) throw Object.assign(new Error("A teammate changed notes."), { code: "conflict", status: 409, detail: { reason: "field_conflict", field: "notes", current: stored.notes } });
      stored = { ...stored, ...(body?.notes === undefined ? {} : { notes: body.notes }), updatedAt: stored.updatedAt + 1 };
      return { task: structuredClone(stored) };
    }
    throw new Error(`Unexpected fixture request: ${method} ${path}`);
  });
  await start();
});
afterEach(() => { act(() => render(null, root)); root.remove(); });

it("says which task has words that were not saved, and puts them back in it", async () => {
  await openTask(); await type(notes(), "Three bags, strong"); await kept();
  await crash(); await start();
  await vi.waitFor(() => expect(root.textContent).toContain("Words you typed in “Order flour” are not saved yet"));
  await press("Open the task");
  await vi.waitFor(() => expect(notes().value).toBe("Three bags, strong"));
  expect(document.body.textContent).toContain("Your unsaved words are back");
  await press("Save");
  await vi.waitFor(() => expect(stored.notes).toBe("Three bags, strong"));
  await vi.waitFor(() => expect(notes()).toBeNull());
  await vi.waitFor(() => expect(typedKeys()).toEqual([]));
  await crash(); await start();
  expect(root.textContent).not.toContain("not saved yet");
});

it("still says so when a teammate changed the notes meanwhile", async () => {
  await openTask(); await type(notes(), "Three bags"); await kept(); await crash();
  stored = { ...stored, notes: "One bag", updatedAt: 9 };
  await start(); await press("Open the task");
  await vi.waitFor(() => expect(notes().value).toBe("Three bags"));
  await press("Save");
  await vi.waitFor(() => expect(document.body.textContent).toContain("A teammate changed the notes too"));
  expect(stored.notes).toBe("One bag");
});

it("keeps a comment, and takes what is saved when the words are discarded", async () => {
  await openTask();
  await type(document.querySelector('[aria-label="Write a comment"]') as HTMLInputElement, "Ask Sam first"); await kept();
  await crash(); await start(); await openTask();
  await vi.waitFor(() => expect(document.querySelector<HTMLInputElement>('[aria-label="Write a comment"]')?.value).toBe("Ask Sam first"));
  await press("Discard them"); await rest();
  expect(document.querySelector<HTMLInputElement>('[aria-label="Write a comment"]')?.value).toBe("");
  expect(typedKeys()).toEqual([]);
});

it("keeps nothing of a task that was closed with Discard", async () => {
  await openTask(); await type(notes(), "Three bags"); await kept();
  await press("Cancel"); await press("Discard"); await rest();
  expect(typedKeys()).toEqual([]);
});

it("reads only what it wrote", () => {
  expect(readTyped({ at: 1, notes: { was: "a", now: "b" }, title: 4 })).toEqual({ at: 1, notes: { was: "a", now: "b" } });
  expect(readTyped({ at: 1 })).toBeNull(); expect(readTyped("x")).toBeNull();
});
