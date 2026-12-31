// @vitest-environment happy-dom
// The Team board by keyboard alone: the keyboard stays with the card, the form or the row it was on after the thing that
// had it goes away, and a task moves along the timeline with Alt and the arrows.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Board } from "../src/Board";
import { BoardSettings } from "../src/BoardSettings";
import { TimelineView } from "../src/TimelineView";
import type { BoardData, Task } from "../src/core";
import { SHORTCUTS } from "../src/keys";
import { boardApi } from "../src/portal";

const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("not on the page"); return v; };

const request = vi.hoisted(() => vi.fn());
vi.mock("@mini/sdk", async (original) => ({ ...(await original<object>()), mini: {
  view: { id: "main" }, kv: { get: async () => undefined, set: async () => {} }, ui: { toast: vi.fn(), toastError: vi.fn(), openView: vi.fn() },
  on: () => () => {}, onActive: () => () => {}, activeInterval: () => () => {}, portal: { request }, request: async () => ({ comments: [] }),
} }));
vi.mock("../src/live", async (original) => ({ ...(await original<object>()), useLiveSync: () => false }));
vi.mock("../src/sidebar", () => ({ syncSidebar: async () => {}, onSidebarActivate: () => () => {} }));
// happy-dom answers false in a page nobody clicked.
document.hasFocus = () => true;

const mk = (id: string, order: number, p: Partial<Task> = {}): Task => ({
  id, title: `Task ${id}`, order, boardId: "b1", workspaceId: "ws_1", projectId: "prj_1", column: "todo",
  notes: "", assignee: null, assigneeLabel: null, due: null, labels: [], fields: {}, createdBy: { id: "u1", name: "Teammate" },
  via: null, createdAt: 1, updatedAt: 1, commentCount: 0, ...p,
});
const columns = [{ id: "todo", name: "To do" }, { id: "doing", name: "Doing" }, { id: "done", name: "Done" }];
const root = document.createElement("div");
document.body.append(root);
afterEach(async () => { await act(() => render(null, root)); request.mockReset(); });

const card = (id: string) => root.querySelector<HTMLElement>(`[data-task="${id}"]`);
const at = () => (document.activeElement as HTMLElement | null)?.dataset?.task ?? document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.textContent?.trim();
const button = (text: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === text || b.getAttribute("aria-label") === text) as HTMLButtonElement;
const key = (el: Element, k: string, o: KeyboardEventInit = {}) => { const e = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...o }); el.dispatchEvent(e); return e; };
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 40)); });
/** A press by keyboard: the button has the keyboard, then is pressed. */
const press = async (el: HTMLElement) => { el.focus(); expect(document.activeElement).toBe(el); await act(async () => { el.click(); }); await settle(); };

async function mount(tasks: Task[]) {
  request.mockImplementation(async (_account: string, method: string, path: string, body?: Record<string, unknown>) => {
    if (method === "GET" && path.endsWith("/board")) return {
      board: { id: "b1", workspaceId: "ws_1", projectId: "prj_1", onboarded: true, columns, fields: [] }, tasks, people: [], can: { write: true, columns: true, delete: true },
    };
    if (method === "GET" && path.includes("/milestones")) return { milestones: [] };
    if (method === "GET") return { comments: [], notifications: [] };
    const id = /tasks\/([^/]+)/.exec(path)?.[1], was = tasks.find((t) => t.id === id);
    if (was && (method === "PATCH" || method === "POST")) { Object.assign(was, body, { updatedAt: was.updatedAt + 1 }); return { task: { ...was } }; }
    throw new Error(`Unexpected fixture request: ${method} ${path}`);
  });
  await act(async () => render(<Board ctx={{ account: "acct", org: "acct/org_1", workspace: "acct/ws_1", project: "acct/prj_1" }} />, root));
  await vi.waitFor(() => expect(root.querySelectorAll("[data-task]")).toHaveLength(tasks.length));
}

describe("the keyboard keeps its place on the board", () => {
  it("goes back to the column's Add task when the form closes", async () => {
    await mount([mk("a", 0), mk("b", 1)]);
    await press(button("Add a task to Doing"));
    const field = document.activeElement as HTMLElement;
    expect(field.getAttribute("aria-label")).toBe("New task in Doing");
    await act(async () => { key(field, "Escape"); });
    await settle();
    expect(at()).toBe("Add a task to Doing");
  });

  it("goes to the moved card when Undo leaves with its bar", async () => {
    await mount([mk("a", 0), mk("b", 1)]);
    card("a")?.focus();
    await act(async () => { key(must(card("a")), "ArrowRight", { altKey: true }); });
    await settle();
    expect(card("a")?.closest(".col")?.getAttribute("aria-label")).toContain("Doing");
    await press(must(root.querySelector<HTMLElement>(".tb-undo-btn")));
    await settle();
    expect(card("a")?.closest(".col")?.getAttribute("aria-label")).toContain("To do");
    expect(at()).toBe("a");
  });

  it("goes to the Filters button after Clear filters, and to the search after Show all tasks", async () => {
    await mount([mk("a", 0), mk("b", 1)]);
    // What the board is narrowed to is a choice; which view it is drawn as is a tab.
    const lists = (role: string) => [...root.querySelectorAll(`[role="${role}"]`)].map((g) => g.getAttribute("aria-label"));
    expect(lists("radiogroup")).toContain("Show tasks for");
    expect(lists("tablist")).toEqual(["View"]);
    await press(button("Agents"));
    await press(button("Clear filters"));
    expect(at()).toBe("Filters");
    await press(button("Agents"));
    await press(button("Show all tasks"));
    expect(at()).toBe("Search tasks");
  });

  it("stays on the same task when V draws the board as a table", async () => {
    await mount([mk("a", 0), mk("b", 1)]);
    card("b")?.focus();
    const was = card("b");
    await act(async () => { key(must(was), "v"); });
    await vi.waitFor(() => expect(root.querySelector("table.tv")).toBeTruthy(), { timeout: 20_000 });
    expect(card("b")).not.toBe(was);
    await vi.waitFor(() => expect(at()).toBe("b"));
  });

  it("goes back to the task when its sheet closes after moving it to another column", async () => {
    await mount([mk("a", 0), mk("b", 1)]);
    await press(must(card("a")));
    await vi.waitFor(() => expect(document.querySelector("#ts-col")).toBeTruthy(), { timeout: 20_000 });
    // The sheet is fetched when it first opens: it has started before anything in it is changed, as it has for a person.
    await settle();
    const status = must(document.querySelector<HTMLSelectElement>("#ts-col"));
    status.focus();
    await act(async () => { status.value = "done"; status.dispatchEvent(new Event("change", { bubbles: true })); });
    await press(button("Save"));
    await vi.waitFor(() => expect(document.querySelector("#ts-col")).toBeNull());
    await settle();
    expect(card("a")?.closest(".col")?.getAttribute("aria-label")).toContain("Done");
    expect(at()).toBe("a");
  });

  it("leaves focus alone when it is somewhere", async () => {
    await mount([mk("a", 0), mk("b", 1)]);
    card("a")?.focus();
    const search = must(root.querySelector<HTMLInputElement>('input[aria-label="Search tasks"]'));
    search.focus();
    await act(async () => { search.value = "Task b"; search.dispatchEvent(new Event("input", { bubbles: true })); });
    await settle();
    expect(document.activeElement).toBe(search);
  });
});

describe("the timeline", () => {
  const show = async (tasks: Task[], onReschedule?: (t: Task, due: string) => void) => {
    await act(async () => { render(h(TimelineView, { tasks, milestones: [], columns, today: "2026-12-10", selected: null, narrow: false, onOpen: () => {}, onOpenMilestone: () => {}, onReschedule }), root); });
  };
  it("moves the focused task's due date by a day with Alt and Left or Right, and keeps the keyboard on it", async () => {
    let tasks = [mk("a", 0, { due: "2026-12-11" }), mk("b", 1, { due: "2026-12-12" })];
    const moved = vi.fn((t: Task, due: string) => { tasks = tasks.map((x) => (x.id === t.id ? { ...x, due } : x)); });
    await show(tasks, moved);
    card("a")?.focus();
    for (const [k, due] of [["ArrowRight", "2026-12-12"], ["ArrowRight", "2026-12-13"], ["ArrowLeft", "2026-12-12"]] as const) {
      expect(key(must(card("a")), k, { altKey: true }).defaultPrevented).toBe(true);
      expect(moved.mock.lastCall?.[1]).toBe(due);
      await show(tasks, moved);
      expect(at()).toBe("a");
    }
    expect(SHORTCUTS.some((s) => s.label.includes("on the timeline"))).toBe(true);
  });
  it("does nothing on a board that is view only, or without Alt", async () => {
    await show([mk("a", 0, { due: "2026-12-11" })]);
    expect(key(must(card("a")), "ArrowRight", { altKey: true }).defaultPrevented).toBe(false);
    const moved = vi.fn();
    await show([mk("a", 0, { due: "2026-12-11" })], moved);
    key(must(card("a")), "ArrowRight");
    expect(moved).not.toHaveBeenCalled();
  });
});

describe("board settings", () => {
  const field = { id: "size", name: "Size", type: "select" as const, options: ["S", "M", "L"].map((label, i) => ({ id: label, label, color: must(["blue", "green", "red"][i]) })) };
  const mountSettings = async () => {
    const data: BoardData = {
      board: { id: "b", orgId: "org", workspace: { id: "work", name: "Workshop" }, project: { id: "proj", name: "Release" }, columns, fields: [field, { id: "team", name: "Team", type: "text" }], cardFields: [] },
      tasks: [], people: [], can: { write: true, delete: true, columns: true, levels: { project: true, org: false, workspace: false } },
    } as unknown as BoardData;
    const api = boardApi({ request: vi.fn() }, { account: "acct", workspace: "work", project: "proj" });
    await act(async () => { render(<BoardSettings api={api} data={data} today="2026-12-03" onClose={() => {}} onSaved={() => {}} />, root); });
    await settle();
  };
  const options = () => [...document.querySelectorAll<HTMLInputElement>(".opts li input")].map((i) => i.value);
  const rowOf = () => [...document.querySelectorAll(".opts li")].findIndex((li) => li.contains(document.activeElement));

  it("keeps the keyboard on a choice while it is moved, and hands over when it is removed", async () => {
    await mountSettings();
    await press(button("Edit Size"));
    const up = (i: number, label: string) => must(must([...document.querySelectorAll<HTMLElement>(".opts li")][i]).querySelector<HTMLButtonElement>(`button[aria-label^="${label}"]`));
    await press(up(2, "Move option L up"));
    expect(options()).toEqual(["S", "L", "M"]);
    expect([rowOf(), at()]).toEqual([1, "Move option L up"]);
    await act(async () => { (document.activeElement as HTMLElement).click(); });
    expect(options()).toEqual(["L", "S", "M"]);
    // At the top Move up is off, so the keyboard waits on Move down.
    expect([rowOf(), at()]).toEqual([0, "Move option L down"]);
    await press(up(0, "Remove"));
    expect([rowOf(), at()]).toEqual([0, "Remove option S"]);
    await press(up(0, "Remove"));
    await press(up(0, "Remove"));
    expect(at()).toBe("Add option");
  });

  it("goes to the next row's menu when a column or a field is removed", async () => {
    await mountSettings();
    await press(button("More for Doing"));
    await act(async () => { button("Remove column").click(); });
    await settle();
    expect(at()).toBe("More for Done");
    await press(button("More for Team"));
    await act(async () => { button("Remove field").click(); });
    await settle();
    expect(at()).toBe("More for Size");
  });
});
