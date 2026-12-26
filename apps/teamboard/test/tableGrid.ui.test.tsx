// @vitest-environment happy-dom
// The table on a team's board as a place to work in: cells changed with the keyboard and the pointer, copied, pasted and undone; groups,
// columns and totals that are kept. A small portal in memory answers.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Task } from "../src/core";
import { parsePrefs } from "../src/table";

const h = vi.hoisted(() => ({ kv: new Map<string, unknown>(), request: vi.fn(), toasts: [] as string[] }));
vi.mock("@mini/sdk", async (original) => ({ ...(await original<object>()), mini: {
  view: { id: "main" }, context: { account: "acct", org: "acct/org_1", workspace: "acct/ws_1", project: "acct/prj_1" }, settings: {},
  kv: { get: async (k: string) => structuredClone(h.kv.get(k)), set: async (k: string, v: unknown) => { h.kv.set(k, structuredClone(v)); }, delete: async () => {} },
  call: async () => ({}), cap: async () => { throw Object.assign(new Error("no"), { code: "unsupported" }); }, ui: { toast: (t: string) => { h.toasts.push(t); }, toastError: (t: string) => { h.toasts.push(t); }, openView() {}, setTitle() {} },
  on: () => () => {}, onActive: () => () => {}, activeInterval: () => () => {}, request: async () => ({}), portal: { request: h.request },
} }));
vi.mock("../src/live", async (original) => ({ ...(await original<object>()), useLiveSync: () => false }));
vi.mock("../src/sidebar", () => ({ syncSidebar: vi.fn(async () => {}), onSidebarActivate: () => () => {} }));
document.hasFocus = () => true;
import { Board } from "../src/Board";

const must = <T,>(v: T | null | undefined, what = "it"): T => { if (v == null) throw new Error(`${what} is not on the page`); return v; };
const PREFS = "teamboard.view.prj_1", root = document.createElement("div");
document.body.append(root);
const columns = [{ id: "todo", name: "To do" }, { id: "doing", name: "Doing" }, { id: "done", name: "Done" }];
const fields = [{ id: "points", name: "Points", type: "number", min: 0, max: 100 }, { id: "size", name: "Size", type: "select", options: [{ id: "s", label: "Small", color: "blue" }, { id: "l", label: "Large", color: "red" }] }, { id: "ok", name: "Ready", type: "checkbox" }];
const people = [{ id: "u1", name: "Ana Lima", email: "ana@x.test", role: "member" }, { id: "u2", name: "Bo Chen", email: "bo@x.test", role: "member" }];
let tasks: Task[] = [], can = { write: true, delete: true, columns: false }, patches: { id: string; body: Record<string, unknown> }[] = [], clock = 100;
const task = (id: string, order: number, o: Partial<Task> = {}): Task => ({ id, title: `Task ${id}`, order, boardId: "b1", workspaceId: "ws_1", projectId: "prj_1", column: "todo", notes: "", assignee: null, assigneeLabel: null, due: null, labels: [], fields: {}, createdBy: { id: "u1", name: "Ana Lima" }, via: null, createdAt: 1, updatedAt: 1, commentCount: 0, ...o });

beforeEach(() => {
  h.kv.clear(); h.toasts.length = 0; patches = []; can = { write: true, delete: true, columns: false };
  h.kv.set(PREFS, { view: "table", sort: null });
  tasks = [task("a", 0, { fields: { points: 3 } }), task("b", 1, { fields: { points: 5, size: "l" }, labels: ["Docs"] }), task("c", 2, { column: "doing" })];
  h.request.mockImplementation(async (_acct: string, method: string, path: string, body?: Record<string, unknown>) => {
    const id = /tasks\/([^/?]+)$/.exec(path)?.[1], sent = ((body as { body?: Record<string, unknown> })?.body ?? body ?? {}) as Record<string, unknown>;
    if (method === "GET" && path.endsWith("/board")) return { board: { id: "b1", workspaceId: "ws_1", projectId: "prj_1", onboarded: true, columns, fields, cardFields: [] }, tasks: structuredClone(tasks), people, can };
    if (method === "GET" && path.endsWith("/me")) return { user: people[0] };
    if (method === "PATCH" && id) {
      const t = must(tasks.find((x) => x.id === id)), { base: _b, fields: f, assignee, ...rest } = sent as { base?: unknown; fields?: Record<string, unknown>; assignee?: string | null };
      patches.push({ id, body: sent });
      const next = { ...t, ...rest, fields: { ...t.fields, ...f }, ...(assignee === undefined ? {} : { assignee, assigneeLabel: people.find((p) => `user:${p.id}` === assignee)?.name ?? null }), updatedAt: ++clock } as Task;
      for (const [k, v] of Object.entries(f ?? {})) if (v === null) delete next.fields[k];
      tasks = tasks.map((x) => (x.id === id ? next : x));
      return { task: structuredClone(next) };
    }
    if (method === "POST" && path.endsWith("tasks")) { const made = task(`n${++clock}`, 9, { ...(sent as Partial<Task>), updatedAt: clock }); tasks.push(made); return { task: structuredClone(made) }; }
    if (method === "DELETE" && id) { tasks = tasks.filter((x) => x.id !== id); return { deleted: true }; }
    if (method === "GET" && path.includes("milestones")) return { milestones: [] };
    throw Object.assign(new Error(`not here: ${method} ${path}`), { code: "not_found" });
  });
});
afterEach(async () => { await act(() => render(null, root)); });

const settle = async () => { for (let i = 0; i < 12; i++) await act(async () => { await new Promise((r) => setTimeout(r, 2)); }); };
const open = async () => { await act(async () => render(<Board ctx={{ account: "acct", org: "acct/org_1", workspace: "acct/ws_1", project: "acct/prj_1" }} />, root)); await vi.waitFor(() => expect(root.querySelector("table.tv [data-task]")).toBeTruthy()); await settle(); };
const cell = (id: string, c: string) => must(root.querySelector<HTMLElement>(`tr[data-flip-key="${id}"] > [data-c="${c}"]`), `${id} ${c}`);
const key = async (k: string, o: KeyboardEventInit = {}) => { await act(async () => { must(document.activeElement).dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...o })); }); await settle(); };
const click = async (el: Element | null | undefined, o: MouseEventInit = {}) => { const n = must(el); await act(async () => { n.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, ...o })); n.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, ...o })); }); await settle(); };
const type = async (words: string) => { const box = must(document.activeElement) as HTMLInputElement; await act(async () => { box.value = words; box.dispatchEvent(new Event("input", { bubbles: true })); }); };
const button = (words: string) => must([...document.querySelectorAll<HTMLElement>("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent ?? "").trim().startsWith(words)), words);
const kept = () => parsePrefs(h.kv.get(PREFS)).table;
const where = () => { const td = document.activeElement?.closest<HTMLElement>("[data-c]"); return `${td?.closest<HTMLElement>("tr")?.dataset.flipKey} ${td?.dataset.c}`; };
const order = () => [...root.querySelectorAll<HTMLElement>("tbody tr[data-flip-key]")].map((r) => r.dataset.flipKey);

it("changes a number from the keyboard: goes there, types, Enter goes down, and undo puts it back", async () => {
  await open();
  await act(() => root.querySelector<HTMLElement>('[data-task="a"]')?.focus());
  for (let i = 0; i < 9 && where() !== "a field:points"; i++) await key("ArrowRight");
  expect(where()).toBe("a field:points");
  await key("8");
  expect((document.activeElement as HTMLInputElement).value).toBe("8");
  await key("Enter");
  expect(where()).toBe("b field:points");
  expect(patches).toEqual([{ id: "a", body: expect.objectContaining({ fields: { points: 8 } }) }]);
  expect(cell("a", "field:points").textContent).toBe("8");
  expect(root.querySelector(".tb-undo")?.textContent).toContain("Points changed");
  await key("z", { ctrlKey: true });
  expect(tasks[0]?.fields.points).toBe(3);
  // Wrong words stay in the box and say why; Escape leaves the cell as it was.
  await key("F2"); await type("lots"); await key("Enter");
  expect(cell("b", "field:points").querySelector('[role="alert"]')?.textContent).toBe("“lots” is not a number.");
  await key("Escape");
  expect([where(), cell("b", "field:points").textContent, patches.length]).toEqual(["b field:points", "5", 2]);
});

it("renames with F2, picks a person and a choice, ticks a box, and a title still opens its task", async () => {
  await open();
  await act(() => root.querySelector<HTMLElement>('[data-task="a"]')?.focus());
  await key("F2"); await type("Plan the launch"); await key("Enter");
  expect(tasks[0]?.title).toBe("Plan the launch");
  await click(cell("a", "assignee"));
  expect(document.querySelector('[role="menu"]')).toBeNull();
  await click(cell("a", "assignee"));
  await click([...document.querySelectorAll('[role="menuitem"]')].find((m) => m.textContent?.startsWith("Bo Chen")));
  expect(tasks[0]).toMatchObject({ assignee: "user:u2" });
  expect(cell("a", "assignee").textContent).toContain("Bo Chen");
  await click(root.querySelector('[role="checkbox"][aria-label="Ready of Task b"]'));
  expect(tasks[1]?.fields.ok).toBe(true);
  await click(root.querySelector('[data-task="b"]'));
  expect(document.querySelector('[role="dialog"]')?.textContent).toBeTruthy();
});

it("copies a block, pastes it over other tasks with one save each, and one undo takes it all back", async () => {
  await open();
  await click(cell("b", "field:points")); await key("ArrowRight", { shiftKey: true });
  const words = new Map<string, string>(), board = { setData: (k: string, v: string) => { words.set(k, v); }, getData: (k: string) => words.get(k) ?? "" };
  const clip = async (kind: string) => { const e = Object.assign(new Event(kind, { bubbles: true, cancelable: true }), { clipboardData: board }); await act(async () => { document.dispatchEvent(e); }); await settle(); };
  await clip("copy");
  expect(words.get("text/plain")).toBe("5\tLarge");
  await click(cell("a", "field:points")); await clip("paste");
  expect(patches).toEqual([{ id: "a", body: expect.objectContaining({ fields: { points: 5, size: "l" } }) }]);
  words.set("text/plain", "7\tSmall\n9\tHuge\n1\tSmall\n2\tSmall");
  await clip("paste");
  expect(tasks.map((t) => [t.fields.points, t.fields.size])).toEqual([[7, "s"], [9, "l"], [1, "s"]]);
  expect(h.toasts.at(-1)).toMatch(/“Huge” is not a choice of Size.*1 more/);
  await key("z", { ctrlKey: true });
  expect(tasks.map((t) => [t.fields.points, t.fields.size])).toEqual([[5, "l"], [5, "l"], [undefined, undefined]]);
  await click(cell("c", "due"));
  await click(cell("a", "field:points")); await key("ArrowDown", { shiftKey: true }); await key("Delete");
  expect(tasks.map((t) => t.fields.points)).toEqual([undefined, undefined, undefined]);
});

it("leaves a task that somebody changed since as it is when the rest is undone", async () => {
  await open();
  await click(cell("a", "field:points")); await key("ArrowDown", { shiftKey: true }); await key("Delete");
  tasks = tasks.map((t) => (t.id === "b" ? { ...t, fields: { ...t.fields, points: 42 }, updatedAt: ++clock } : t));
  await key("z", { ctrlKey: true }); await settle();
  await vi.waitFor(() => expect(tasks[0]?.fields.points).toBe(3));
  expect(tasks[1]?.fields.points).toBe(42);
});

it("groups, folds, adds up and adds a task to a group; all of it is there the next time", async () => {
  await open();
  await click(button("Group")); await click([...document.querySelectorAll('[role="menuitem"]')].find((m) => m.textContent === "Status"));
  expect(order()).toEqual(["g:column=todo", "a", "b", "+:column=todo", "g:column=doing", "c", "+:column=doing", "g:column=done", "+:column=done"]);
  expect(root.querySelector('tr[data-flip-key="g:column=todo"] [data-c="field:points"]')?.textContent).toBe("8");
  expect(root.querySelector("tfoot .tv-total")?.textContent).toBe("Sum 8");
  await click(root.querySelector("tfoot .tv-total")); await click([...document.querySelectorAll('[role="menuitem"]')].find((m) => m.textContent === "Average"));
  expect(root.querySelector("tfoot .tv-total")?.textContent).toBe("Average 4");
  await click(root.querySelector('[aria-label="Add a task to Doing"]')); await type("Book the room"); await key("Enter");
  expect(tasks.at(-1)).toMatchObject({ title: "Book the room", column: "doing" });
  expect((document.activeElement as HTMLInputElement).getAttribute("aria-label")).toBe("Add a task to Doing");
  await key("Escape");
  await click(root.querySelector('tr[data-flip-key="g:column=todo"] .tv-fold'));
  expect(order()).not.toContain("a");
  expect(kept()).toEqual({ group: "column", totals: { "field:points": "avg" }, folded: ["column=todo"] });
  await act(() => render(null, root)); await open().catch(() => {});
  expect(root.querySelector('tr[data-flip-key="g:column=todo"] .tv-fold')?.getAttribute("aria-expanded")).toBe("false");
});

it("sorts by a second column with Shift, moves and hides columns, and goes back to the usual ones", async () => {
  await open();
  const heads = () => [...root.querySelectorAll<HTMLElement>("thead [data-h]")].map((t) => t.dataset.h);
  const head = (k: string) => must(root.querySelector<HTMLElement>(`thead [data-h="${k}"] .tv-sort`), k);
  await click(head("column")); await click(head("field:points"), { shiftKey: true }); await click(head("field:points"), { shiftKey: true });
  expect(root.querySelector("caption")?.textContent).toBe("Tasks, sorted by Status ascending, then Points descending");
  expect(order().slice(0, 3)).toEqual(["b", "a", "c"]);
  expect(parsePrefs(h.kv.get(PREFS))).toMatchObject({ sort: { key: "column", dir: "asc" }, table: { also: [{ key: "field:points", dir: "desc" }] } });
  await click(head("title"));
  expect(kept()).toBeUndefined();
  await act(() => head("due").focus()); await key("ArrowLeft", { altKey: true });
  expect(heads().slice(0, 4)).toEqual(["title", "column", "due", "assignee"]);
  await click(button("Columns"));
  const box = must([...document.querySelectorAll<HTMLElement>(".tv-cols li")].find((l) => l.textContent === "Size")).querySelector("input");
  await act(async () => { must(box).click(); }); await settle();
  expect(heads()).not.toContain("field:size");
  await click(button("Back to the usual columns"));
  expect([heads().slice(1, 4), kept()]).toEqual([["column", "assignee", "due"], undefined]);
});

it("on a board to look at, cells are gone to and copied but not changed", async () => {
  can = { write: false, delete: false, columns: false };
  await open();
  expect(root.querySelector("table")?.getAttribute("aria-readonly")).toBe("true");
  expect(root.querySelector('[aria-label^="Add a task"]')).toBeNull();
  await act(() => root.querySelector<HTMLElement>('[data-task="a"]')?.focus());
  await key("ArrowRight"); await key("ArrowRight"); await key("x"); await key("Delete");
  expect([where(), patches.length, document.querySelector(".tv-in")]).toEqual(["a assignee", 0, null]);
});
