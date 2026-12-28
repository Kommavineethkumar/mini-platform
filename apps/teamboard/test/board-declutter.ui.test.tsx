// @vitest-environment happy-dom
// The board at rest: one toolbar row (search, Filters, view switch, More), the filters folded away until asked for, and
// every action that left the toolbar still one click away in More (Share snapshot, Milestones, Board settings, Mentions,
// Keyboard shortcuts, Refresh board). The F key shows and hides the filters row.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { Board } from "../src/Board";
import type { Task } from "../src/core";
import { keyIntent, SHORTCUTS } from "../src/keys";
import { ViaPill } from "../src/ViaPill";

const request = vi.hoisted(() => vi.fn());
const labs = vi.hoisted(() => ({ settings: {} as Record<string, unknown> }));
const openView = vi.hoisted(() => vi.fn());
vi.mock("@mini/sdk", async (original) => ({ ...(await original<object>()), mini: {
  get settings() { return labs.settings; }, view: { id: "main" }, kv: { get: async () => undefined }, ui: { toast() {}, openView },
  on: () => () => {}, onActive: () => () => {}, activeInterval: () => () => {}, portal: { request },
} }));
vi.mock("../src/live", () => ({ useLiveSync: () => false }));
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
  labs.settings = {};
});

async function mount(tasks: Task[], names: object = {}) {
  request.mockImplementation(async (_account: string, method: string, path: string) => {
    if (method === "GET" && path.endsWith("/board")) return {
      board: { id: "b1", workspaceId: "ws_1", projectId: "prj_1", onboarded: true, columns: [{ id: "todo", name: "To do" }, { id: "done", name: "Done" }], fields: [], ...names },
      tasks, people: [], can: { write: true, columns: true },
    };
    if (method === "GET" && path.includes("/milestones")) return { milestones: [] };
    if (method === "GET" && path.includes("/notifications")) return { notifications: [] };
    throw new Error(`Unexpected fixture request: ${method} ${path}`);
  });
  await act(async () => render(<Board ctx={{ account: "acct", org: "acct/org_1", workspace: "acct/ws_1", project: "acct/prj_1" }} />, root));
  await vi.waitFor(() => expect(root.querySelectorAll("[data-task]")).toHaveLength(tasks.length));
}

const toolbar = () => root.querySelector('[data-mini-region="toolbar"]') as HTMLElement;
const menuRows = () => [...document.querySelectorAll<HTMLButtonElement>('[role="menu"][aria-label="Board actions"] [role="menuitem"]')].map((b) => b.textContent?.trim() ?? "");

const inGroup = (name: string) => [...document.querySelectorAll(`[role="group"][aria-label="${name}"] [role="menuitem"]`)].map((b) => b.textContent?.trim());
const openGroup = (name: string) => act(() => [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((b) => b.textContent?.trim() === name)?.click());

it("has one toolbar row with search, Filters, the view switch and More last", async () => {
  await mount([task(0), task(1)]);
  expect(root.querySelectorAll('[data-mini-region="toolbar"]')).toHaveLength(1);
  expect(toolbar().querySelector('input[aria-label="Search tasks"]')).toBeTruthy();
  const buttons = [...toolbar().querySelectorAll("button")].filter((b) => !b.closest('[role="region"], section, [hidden]'));
  expect(buttons.at(-1)?.getAttribute("aria-label")).toBe("More");
  expect(toolbar().querySelector('button[aria-label="Refresh board"]')).toBeNull();
  expect(toolbar().querySelector('button[aria-label="Manage milestones"]')).toBeNull();
});

it("keeps the filters row hidden at rest and opens it from Filters", async () => {
  await mount([task(0)]);
  const row = root.querySelector<HTMLElement>("#tb-filters");
  expect(row?.hidden).toBe(true);
  expect(row?.querySelector('[aria-label="Show tasks for"]')).toBeTruthy();
  const filters = [...toolbar().querySelectorAll("button")].find((b) => b.textContent?.trim() === "Filters");
  await act(() => filters?.click());
  expect(row?.hidden).toBe(false);
});

it("puts every action that left the toolbar in More", async () => {
  await mount([task(0)]);
  await act(() => (toolbar().querySelector('button[aria-label="More"]') as HTMLButtonElement).click());
  expect(menuRows()).toEqual(["Milestones", "Set up this board", "Import tasks", "Export tasks", "Share snapshot", "Mentions", "Keyboard shortcuts?", "Refresh board"]);
  await openGroup("Set up this board");
  expect(inGroup("Set up this board")).toEqual(["Request forms", "Automatic steps", "Team rules", "Board settings"]);
});

it("opens the team's rules in Mini's own dialog", async () => {
  await mount([task(0)]);
  await act(() => (toolbar().querySelector('button[aria-label="More"]') as HTMLButtonElement).click());
  if (!menuRows().includes("Team rules")) await openGroup("Set up this board");
  await act(() => [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((b) => b.textContent?.trim() === "Team rules")?.click());
  expect(openView).toHaveBeenCalledWith({ app: "core", view: "settings", params: { section: "team-rules" } });
  expect(menuRows()).toEqual([]);
  // What a rule wrote says so, and leads to what rules did.
  await act(async () => render(<ViaPill via="Team rule" />, root));
  await act(() => root.querySelector("button")?.click());
  expect(openView).toHaveBeenLastCalledWith({ app: "core", view: "settings", params: { section: "team-rules", did: true } });
});

it("puts what brings tasks in and out under one name once the menu grows long", async () => {
  labs.settings = { labsWalkBoard: true, labsWhoHasRoom: true, labsTasksFromList: true, labsSeveralTasks: true, labsPlanToday: true };
  await mount([task(0)]);
  await act(() => (toolbar().querySelector('button[aria-label="More"]') as HTMLButtonElement).click());
  // A menu opens with the group that was open last; pressing it again folds it.
  if (inGroup("Set up this board").length) await openGroup("Set up this board");
  expect(menuRows()).toEqual(["Plan todayT", "Walk the board", "Who has room", "Milestones", "Select tasks", "Set up this board", "Import and share", "Mentions", "Keyboard shortcuts?", "Refresh board"]);
  const group = [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((b) => b.textContent?.trim() === "Import and share");
  expect(group?.getAttribute("aria-expanded")).toBe("false");
  await act(() => group?.click());
  const inside = document.querySelector('[role="group"][aria-label="Import and share"]');
  expect([...(inside?.querySelectorAll('[role="menuitem"]') ?? [])].map((b) => b.textContent?.trim())).toEqual(["Add from a list", "Import tasks", "Export tasks", "Share snapshot"]);
});

it("shows Mentions as an open panel when picked from More", async () => {
  await mount([task(0)]);
  expect([...root.querySelectorAll("summary")].some((s) => s.textContent === "Mentions")).toBe(false);
  await act(() => (toolbar().querySelector('button[aria-label="More"]') as HTMLButtonElement).click());
  await act(() => [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((b) => b.textContent?.trim() === "Mentions")?.click());
  const details = [...root.querySelectorAll("details")].find((d) => d.querySelector("summary")?.textContent === "Mentions");
  expect(details?.open).toBe(true);
});

it("leaves the header New task to the empty state when the board is empty", async () => {
  await mount([]);
  await vi.waitFor(() => expect(root.querySelector(".tb-empty")?.textContent).toContain("No tasks yet"));
  const news = [...root.querySelectorAll("button")].filter((b) => b.textContent?.trim() === "New task");
  expect(news).toHaveLength(1);
  expect(news[0]?.closest(".tb-empty")).toBeTruthy();
});

it("says whose board an empty one is, for somebody whose tasks are in the workspace and not in the project", async () => {
  await mount([], { project: { id: "prj_1", name: "Spring launch" }, workspace: { id: "ws_1", name: "Studio" } });
  await vi.waitFor(() => expect(root.querySelector(".tb-empty")?.textContent).toContain("Add the first task for your team. This board is for Spring launch alone: Studio has its own."));
});

it("toggles the filters with F and lists it among the shortcuts", () => {
  expect(keyIntent({ key: "f" }, { tagName: "BODY" }, { canWrite: true, canUndo: false })).toBe("filters");
  expect(keyIntent({ key: "f" }, { tagName: "INPUT" }, { canWrite: true, canUndo: false })).toBeNull();
  expect(SHORTCUTS.some((s) => s.keys.includes("F"))).toBe(true);
});

it("offers only the filters the board has something for, and keeps one that is on", async () => {
  const names = (label: string) => [...root.querySelectorAll(`[aria-label="${label}"] :is(button, [role="radio"])`)].map((b) => b.textContent);
  await mount([task(0), task(1)]);
  expect([names("Quick filters"), names("Show tasks or decisions")]).toEqual([[], []]);
  await act(() => render(null, root));
  await mount([{ ...task(0), labels: ["Blocked"] }, { ...task(1), labels: ["Decision"] }]);
  expect([names("Quick filters"), names("Show tasks or decisions")]).toEqual([["Blocked1"], ["All", "Tasks", "Decisions"]]);
  const chip = root.querySelector<HTMLButtonElement>('[aria-label="Quick filters"] button');
  await act(() => { chip?.click(); });
  // It stays while a search leaves it nothing to count.
  const search = root.querySelector<HTMLInputElement>('input[aria-label="Search tasks"]');
  if (!search) throw new Error("no search");
  await act(async () => { search.value = "Task 1"; search.dispatchEvent(new Event("input", { bubbles: true })); });
  expect(names("Quick filters")).toHaveLength(1);
});
