// @vitest-environment happy-dom
// A task's menu on the board (move it, change its date, take either back), and the date read from a new task's words.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Ctx, Task } from "../src/core";
import { type PersonalState, personalKey } from "../src/personal";

const h = vi.hoisted(() => ({ request: vi.fn(), toast: vi.fn(), toastError: vi.fn(), kv: new Map<string, unknown>(), broken: false, view: "main" }));
vi.mock("@mini/sdk", async (original) => ({ ...(await original<object>()), mini: {
  get view() { return { id: h.view }; }, context: { workspace: "local:ws_1" }, settings: {},
  kv: { get: async (k: string) => structuredClone(h.kv.get(k)), set: async (k: string, v: unknown) => { if (h.broken) throw new Error("The disk is full."); h.kv.set(k, structuredClone(v)); }, delete: async () => {} },
  call: async () => ({}), cap: async () => { throw Object.assign(new Error("no"), { code: "unsupported" }); }, ui: { toast: h.toast, toastError: h.toastError, openView() {}, setTitle() {} },
  on: () => () => {}, onActive: () => () => {}, activeInterval: () => () => {}, portal: { request: h.request }, request: async () => ({ comments: [] }),
} }));
vi.mock("../src/live", async (original) => ({ ...(await original<object>()), useLiveSync: () => false }));
vi.mock("../src/sidebar", () => ({ syncSidebar: vi.fn(async () => {}), onSidebarActivate: () => () => {} }));
document.hasFocus = () => true;

import { Board } from "../src/Board";
import { PersonalTasks } from "../src/PersonalTasks";

const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("not on the page"); return v; };
const WS = "local:ws_1", KEY = personalKey(WS);
const day = (n: number) => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const task = (id: string, column: string, order: number, o: Partial<Task> = {}): Task => ({
  id, title: `Task ${id}`, order, boardId: "b", workspaceId: "ws_1", projectId: null, column, notes: "", assignee: null, assigneeLabel: null, due: null, labels: [], fields: {},
  createdBy: { id: "me", name: "You" }, via: null, createdAt: 1, updatedAt: 2, commentCount: 0, ...o,
});
const root = document.createElement("div");
document.body.append(root);
const settle = async () => { for (let i = 0; i < 14; i++) await act(async () => { await new Promise((r) => setTimeout(r, 2)); }); };
const press = async (el: HTMLElement | null | undefined) => { const b = must(el); await act(async () => { b.click(); }); await settle(); };
const card = (id: string) => root.querySelector<HTMLElement>(`[data-task="${id}"]`);
const menu = () => document.querySelector<HTMLElement>('[role="menu"]');
const rows = () => [...must(menu()).querySelectorAll<HTMLElement>('[role="menuitem"]')];
const row = (words: string) => rows().find((r) => r.textContent?.startsWith(words));
const right = async (el: HTMLElement | null) => {
  const e = new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 40, clientY: 40 });
  await act(async () => { must(el).dispatchEvent(e); }); await settle();
  return e;
};
const saved = (id: string) => must((h.kv.get(KEY) as PersonalState).tasks.find((t) => t.id === id));
const undo = () => root.querySelector<HTMLButtonElement>(".tb-undo button");
const mount = async (tasks: Task[] = [task("a", "todo", 0, { due: day(-3) }), task("b", "todo", 1), task("z", "done", 0, { due: day(-9) })]) => {
  h.kv.set(KEY, { v: 1, seq: 9, createdAt: 1, comments: [], tasks });
  await act(async () => render(<Board ctx={{ workspace: WS } as Ctx} />, root));
  await vi.waitFor(() => expect(root.querySelector("[data-task]")).toBeTruthy()); await settle();
};
beforeEach(() => { h.kv.clear(); h.broken = false; h.view = "main"; });
afterEach(async () => { await act(() => render(null, root)); for (const m of [h.request, h.toast, h.toastError]) m.mockReset(); });

describe("the menu of a task", () => {
  it("opens on a right-click with the other columns and other days, and moves the date with an Undo", async () => {
    await mount();
    expect((await right(card("a"))).defaultPrevented).toBe(true);
    expect(menu()?.getAttribute("aria-label")).toBe("Task a");
    expect(rows().slice(0, 4).map((r) => r.querySelector(".t")?.textContent)).toEqual(["Move to Doing", "Move to Done", "Due today", "Due tomorrow"]);
    expect(row("No due date")).toBeTruthy();
    await press(row("Due tomorrow"));
    expect(menu()).toBeNull();
    expect(saved("a").due).toBe(day(1));
    await press(undo());
    expect(saved("a").due).toBe(day(-3));
  });

  it("takes a date away, and Undo brings it back", async () => {
    await mount();
    await right(card("a"));
    await press(row("No due date"));
    expect(saved("a").due ?? null).toBeNull();
    expect(root.querySelector(".tb-undo-msg")?.textContent).toBe("No due date · Task a");
    await press(undo());
    expect(saved("a").due).toBe(day(-3));
    expect(root.querySelector(".tb-sr")?.textContent).toContain("Task a is due");
  });

  it("finishes a task from the button in its corner; a finished one is only offered the way back", async () => {
    await mount();
    await press(card("b")?.parentElement?.querySelector<HTMLElement>(".card-more"));
    await press(row("Move to Done"));
    expect(saved("b").column).toBe("done");
    await right(card("b"));
    expect(rows().map((r) => r.textContent)).toEqual(["Move to To do", "Move to Doing", "Move to the top", "RenameF2", "Duplicate", "Delete"]);
  });

  it("sends a card to the top of its column, and the first one is not offered it", async () => {
    await mount([task("a", "todo", 0), task("b", "todo", 1), task("c", "todo", 2)]);
    const order = () => [...root.querySelectorAll<HTMLElement>('[data-col="todo"] [data-task]')].map((n) => n.dataset.task);
    await right(card("a"));
    expect(row("Move to the top")).toBeUndefined();
    await act(async () => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    await right(card("c"));
    await press(row("Move to the top"));
    expect(order()).toEqual(["c", "a", "b"]);
    await press(undo());
    expect(order()).toEqual(["a", "b", "c"]);
  });

  it("makes a copy that has the keyboard, and Undo takes it away", async () => {
    await mount([task("a", "todo", 0, { labels: ["Docs"], notes: "Twice" })]);
    await right(card("a"));
    await press(row("Duplicate"));
    await vi.waitFor(() => expect((h.kv.get(KEY) as PersonalState).tasks).toHaveLength(2));
    const copy = must((h.kv.get(KEY) as PersonalState).tasks.find((t) => t.id !== "a"));
    expect(copy).toMatchObject({ title: "Task a", labels: ["Docs"], notes: "Twice", column: "todo" });
    await vi.waitFor(() => expect((document.activeElement as HTMLElement).dataset.task).toBe(copy.id));
    await press(undo());
    expect((h.kv.get(KEY) as PersonalState).tasks.map((t) => t.id)).toEqual(["a"]);
  });

  it("deletes a task of your own board at once, and Undo puts it back where it was", async () => {
    await mount([task("a", "todo", 0), task("b", "todo", 1), task("c", "todo", 2)]);
    const order = () => [...root.querySelectorAll<HTMLElement>('[data-col="todo"] [data-task]')].map((n) => n.dataset.task);
    await right(card("b"));
    await press(row("Delete"));
    expect(order()).toEqual(["a", "c"]);
    expect(root.querySelector(".tb-undo-msg")?.textContent).toBe("Deleted · Task b");
    await press(undo());
    expect(order()).toEqual(["a", "b", "c"]);
  });

  it("opens with M on the task that has the keyboard, not while something is typed", async () => {
    await mount();
    const m = async (el: HTMLElement) => { el.focus(); await act(async () => { el.dispatchEvent(new KeyboardEvent("keydown", { key: "m", bubbles: true, cancelable: true })); }); await settle(); };
    await m(must(root.querySelector<HTMLElement>('input[type="search"]')));
    expect(menu()).toBeNull();
    await m(must(card("b")));
    expect(menu()?.getAttribute("aria-label")).toBe("Task b");
  });

  it("says why when the change could not be saved, and offers no Undo for it", async () => {
    await mount();
    await right(card("a"));
    h.broken = true;
    await press(row("Due today"));
    expect(h.toastError).toHaveBeenCalled();
    expect(saved("a").due).toBe(day(-3));
    expect(undo()).toBeNull();
  });

  it("is not there on a board the person can only look at", async () => {
    h.request.mockImplementation(async (_a: string, _m: string, path: string) => (path.endsWith("/board") ? { board: { id: "b1", orgId: "org_1", workspaceId: "ws_1", projectId: "prj_1", onboarded: true, fields: [], columns: [{ id: "todo", name: "To do" }, { id: "done", name: "Done" }] },
      tasks: [task("a", "todo", 0, { boardId: "b1" })], people: [], can: { write: false, columns: false } } : path.includes("/milestones") ? { milestones: [] } : { user: { id: "ana", name: "Ana" } }));
    await act(async () => render(<Board ctx={{ account: "acct", org: "acct/org_1", workspace: "acct/ws_1", project: "acct/prj_1" } as Ctx} />, root));
    await vi.waitFor(() => expect(card("a")).toBeTruthy()); await settle();
    expect((await right(card("a"))).defaultPrevented).toBe(false);
    expect(menu()).toBeNull();
    expect(root.querySelector(".card-more")).toBeNull();
  });
});

describe("a task that nobody has", () => {
  let tasks: Task[] = [];
  const team = async () => {
    h.request.mockImplementation(async (_a: string, method: string, path: string, body?: Partial<Task>) => {
      const one = tasks.find((t) => path.endsWith(`tasks/${t.id}`));
      if (one && method === "PATCH") { Object.assign(one, { assignee: body?.assignee ?? null, updatedAt: one.updatedAt + 1 }); return { task: { ...one } }; }
      return path.endsWith("/board") ? { board: { id: "b1", orgId: "org_1", workspaceId: "ws_1", projectId: "prj_1", onboarded: true, fields: [], columns: [{ id: "todo", name: "To do" }, { id: "done", name: "Done" }] },
        tasks: tasks.map((t) => ({ ...t })), people: [{ id: "ana", name: "Ana" }], can: { write: true, columns: true } } : path.includes("/milestones") ? { milestones: [] } : { user: { id: "ana", name: "Ana" } };
    });
    await act(async () => render(<Board ctx={{ account: "acct", org: "acct/org_1", workspace: "acct/ws_1", project: "acct/prj_1" } as Ctx} />, root));
    await vi.waitFor(() => expect(card("a")).toBeTruthy()); await settle();
  };
  beforeEach(() => { tasks = [task("a", "todo", 0, { boardId: "b1" }), task("b", "todo", 1, { boardId: "b1", assignee: "user:ben" as Task["assignee"], assigneeLabel: "Ben" }), task("z", "done", 0, { boardId: "b1" })]; });

  it("is taken from its menu, and Undo gives it back", async () => {
    await team();
    await right(card("a"));
    // A team's deletion is looked over first, in the task.
    expect(row("Delete")).toBeUndefined();
    expect(row("Duplicate")).toBeTruthy();
    await press(row("Assign to me"));
    expect(tasks[0]?.assignee).toBe("user:ana");
    expect(root.querySelector(".tb-undo-msg")?.textContent).toBe("Assigned to you · Task a");
    await right(card("a"));
    expect(row("Assign to me")).toBeUndefined(); // it is theirs
    await act(async () => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    await press(undo());
    expect(tasks[0]?.assignee).toBeNull();
    expect(root.querySelector(".tb-sr")?.textContent).toContain("Task a is unassigned again");
  });

  it("is the only kind that offers it: not a teammate's, not a finished one, not on your own board", async () => {
    await team();
    for (const id of ["b", "z"]) { await right(card(id)); expect(rows().length).toBeGreaterThan(0); expect(row("Assign to me")).toBeUndefined(); }
    await act(() => render(null, root));
    await mount();
    await right(card("b"));
    expect(row("Due today")).toBeTruthy();
    expect(row("Assign to me")).toBeUndefined();
  });
});

describe("the date in a new task's words", () => {
  const type = async (el: HTMLInputElement, text: string) => { await act(async () => { el.value = text; el.dispatchEvent(new Event("input", { bubbles: true })); }); await settle(); };
  const enter = async (el: HTMLElement) => { await act(async () => { el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); }); await settle(); };
  const box = (sel: string) => must(root.querySelector<HTMLInputElement>(sel));
  const titled = (title: string) => (h.kv.get(KEY) as PersonalState).tasks.find((t) => t.title === title);

  it("is shown before the task is added, and becomes its due date", async () => {
    await mount();
    await press(root.querySelector<HTMLElement>(".col-add"));
    await type(box(".quick input"), "Call the dentist");
    expect(root.querySelector(".due-read")).toBeNull();
    await type(box(".quick input"), "Call the dentist tomorrow");
    expect(root.querySelector(".due-read .due")?.textContent).toContain("Due tomorrow");
    await enter(box(".quick input"));
    expect(titled("Call the dentist")?.due).toBe(day(1));
    expect(box(".quick input").value).toBe("");
  });

  it("stays words when the person says so, for that task only", async () => {
    await mount();
    await press(root.querySelector<HTMLElement>(".col-add"));
    await type(box(".quick input"), "Watch The Day After Tomorrow");
    // "After" before it: not read at all. A film is where the words are kept by hand.
    expect(root.querySelector(".due-read")).toBeNull();
    await type(box(".quick input"), "Listen to Annie sing Tomorrow");
    await press(root.querySelector<HTMLElement>(".due-read button"));
    expect(document.activeElement).toBe(box(".quick input"));
    expect(root.querySelector(".due-read")).toBeNull();
    await enter(box(".quick input"));
    expect(titled("Listen to Annie sing Tomorrow")?.due ?? null).toBeNull();
    await type(box(".quick input"), "Buy bread tomorrow");
    expect(root.querySelector(".due-read")).not.toBeNull();
  });

  it("works in My tasks too, and a task that could not be saved keeps what was typed", async () => {
    h.kv.set(KEY, { v: 1, seq: 9, createdAt: 1, comments: [], tasks: [task("a", "todo", 0)] });
    await act(async () => render(<PersonalTasks ctx={{ workspace: WS } as Ctx} onOrganisation={() => {}} />, root));
    await vi.waitFor(() => expect(root.querySelector(".panel-add input")).toBeTruthy()); await settle();
    await type(box(".panel-add input"), "Water the plants today");
    h.broken = true; await enter(box(".panel-add input"));
    expect(box(".panel-add input").value).toBe("Water the plants today");
    h.broken = false; await enter(box(".panel-add input"));
    expect(titled("Water the plants")?.due).toBe(day(0));
    expect(box(".panel-add input").value).toBe("");
  });
});
