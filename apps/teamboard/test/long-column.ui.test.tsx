// @vitest-environment happy-dom
// A long board draws the first cards of each column and the rest as they are needed: nothing is out of the keyboard's reach.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Board } from "../src/Board";
import { TableView } from "../src/TableView";
import { FIRST, FOOT, STEP, partOf } from "../src/drawn";
import type { Task } from "../src/core";

const request = vi.hoisted(() => vi.fn());
vi.mock("@mini/sdk", async (original) => ({ ...(await original<object>()), mini: {
  view: { id: "main" }, kv: { get: async () => undefined }, ui: { toast() {} },
  on: () => () => {}, activeInterval: () => () => {}, portal: { request },
} }));
vi.mock("../src/live", () => ({ useLiveSync: () => false }));
vi.mock("../src/sidebar", () => ({ syncSidebar: async () => {}, onSidebarActivate: () => () => {} }));

const columns = [{ id: "todo", name: "To do" }, { id: "doing", name: "Doing" }];
const task = (order: number): Task => ({
  id: `task-${order}`, title: `Task ${order}`, order, boardId: "b1", workspaceId: "ws_1", projectId: "prj_1", column: "todo", notes: "",
  assignee: null, assigneeLabel: null, due: null, labels: [], fields: {}, createdBy: { id: "u1", name: "Teammate" }, via: null, createdAt: 1, updatedAt: 1, commentCount: 0,
});
const tasks = Array.from({ length: 200 }, (_, i) => task(i));
let root: HTMLElement;
const cards = () => [...root.querySelectorAll<HTMLElement>("[data-task]")];

beforeEach(() => {
  root = document.createElement("div");
  document.body.append(root);
  request.mockImplementation(async (_account: string, method: string, path: string) => {
    if (method === "GET" && path.endsWith("/board")) return { board: { id: "b1", workspaceId: "ws_1", projectId: "prj_1", onboarded: true, columns, fields: [] }, tasks, people: [], can: { write: true } };
    throw new Error(`Unexpected fixture request: ${method} ${path}`);
  });
});
afterEach(() => { act(() => render(null, root)); root.remove(); request.mockReset(); });

const gap = () => Number(root.querySelector<HTMLElement>("[data-gap]")?.dataset.gap ?? 0);

it("chooses the part to draw", () => {
  expect(partOf(30, FIRST, -1, false)).toEqual({ head: 30, gap: 0, foot: 0 });
  expect(partOf(200, FIRST, -1, false)).toEqual({ head: 40, gap: 160, foot: 0 });
  // A card in the middle is drawn with the ones before it; one at the end with the end alone.
  expect(partOf(200, FIRST, 100, false)).toEqual({ head: 100 + STEP, gap: 200 - 100 - STEP, foot: 0 });
  expect(partOf(200, FIRST, 199, false)).toEqual({ head: 40, gap: 160 - FOOT, foot: FOOT });
  expect(partOf(200, FIRST, -1, true)).toEqual({ head: 40, gap: 160 - FOOT, foot: FOOT });
  // Next to nothing left out is no gap at all.
  expect(partOf(50, FIRST, -1, true)).toEqual({ head: 50, gap: 0, foot: 0 });
});

it("draws the top of a long column, more as the keyboard nears its end, and its foot to add a task", async () => {
  await act(async () => render(<Board ctx={{ account: "acct", org: "acct/org_1", workspace: "acct/ws_1", project: "acct/prj_1" }} />, root));
  await vi.waitFor(() => expect(root.querySelector(".col")?.getAttribute("aria-label")).toBe("To do, 200 tasks"));
  expect([cards().length, gap()]).toEqual([FIRST, 200 - FIRST]);
  // Down goes past the last card drawn at first, one press at a time.
  await act(() => { cards()[0]?.focus(); });
  for (let i = 0; i < 60; i++) await act(() => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })); });
  expect((document.activeElement as HTMLElement).dataset.task).toBe("task-60");
  expect(cards().length).toBeLessThan(100);
  // The form is at the foot of the column, under its last cards.
  await act(() => root.querySelector<HTMLButtonElement>('[aria-label="Add a task to To do"]')?.click());
  expect(cards().at(-1)?.dataset.task).toBe("task-199");
  expect(cards().length + gap()).toBe(200);
  expect(gap()).toBeGreaterThan(0);
  // Up from the first of them reaches the cards between.
  await act(() => { cards().at(-FOOT)?.focus(); });
  expect([cards().length, gap()]).toEqual([200, 0]);
});

it("the table draws its first rows, and the selected one wherever it is", async () => {
  const table = (selected: string | null) => act(() => render(<TableView tasks={tasks} columns={columns} defs={[]} people={[]} today="2026-01-01" sort={null} canWrite selected={selected} filtered={false} total={200} onSort={() => {}} onOpen={() => {}} onStatus={() => {}} />, root));
  await table(null);
  expect([cards().length, gap()]).toEqual([FIRST, 200 - FIRST]);
  await act(() => { cards()[35]?.focus(); });
  expect(cards()).toHaveLength(FIRST + STEP);
  await table("task-150");
  expect(cards().some((c) => c.dataset.task === "task-150")).toBe(true);
  await table("task-199");
  expect(cards().at(-1)?.dataset.task).toBe("task-199");
});

it("a card moved up with the keyboard keeps it, though WebKit drops focus from a card that is put in another place", async () => {
  // What WebKit does and happy-dom does not: focus goes to the page, and no blur says so.
  let focused: Element | null = null;
  const insert = Node.prototype.insertBefore;
  const drops = vi.spyOn(Node.prototype, "insertBefore").mockImplementation(function (this: Node, node: Node, ref: Node | null) {
    if (node.isConnected && node instanceof HTMLElement && node.matches(".task-wrap")) focused = null;
    return insert.call(this, node, ref);
  });
  const focus = vi.spyOn(HTMLElement.prototype, "focus").mockImplementation(function (this: HTMLElement) { focused = this; });
  Object.defineProperty(document, "activeElement", { configurable: true, get: () => focused ?? document.body });
  try {
    await act(async () => render(<Board ctx={{ account: "acct", org: "acct/org_1", workspace: "acct/ws_1", project: "acct/prj_1" }} />, root));
    await vi.waitFor(() => expect(cards().length).toBe(FIRST));
    request.mockImplementation(() => new Promise(() => {})); // the save is still on its way
    cards()[2]?.focus();
    await act(async () => { cards()[2]?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", altKey: true, bubbles: true, cancelable: true })); });
    expect(cards().slice(0, 3).map((c) => c.dataset.task)).toEqual(["task-0", "task-2", "task-1"]);
    expect((document.activeElement as HTMLElement).dataset.task).toBe("task-2");
  } finally {
    drops.mockRestore(); focus.mockRestore();
    delete (document as { activeElement?: unknown }).activeElement;
  }
});

it("a search starts at its first match, and clearing it goes back to where the column was", async () => {
  await act(async () => render(<Board ctx={{ account: "acct", org: "acct/org_1", workspace: "acct/ws_1", project: "acct/prj_1" }} />, root));
  await vi.waitFor(() => expect(root.querySelector(".col")?.getAttribute("aria-label")).toBe("To do, 200 tasks"));
  const column = () => root.querySelector<HTMLElement>(".col-body") as HTMLElement;
  const search = async (words: string) => { await act(() => { const input = root.querySelector<HTMLInputElement>('input[type="search"], .search input') as HTMLInputElement; input.value = words; input.dispatchEvent(new Event("input", { bubbles: true })); }); };
  await act(() => { column().scrollTop = 1500; column().dispatchEvent(new Event("scroll")); });
  await search("Task 1");
  await vi.waitFor(() => expect(root.querySelector(".col-count")?.textContent).toMatch(/^\d+ of 200$/));
  expect(column().scrollTop).toBe(0);
  await search("");
  await vi.waitFor(() => expect(root.querySelector(".col-count")?.textContent).toBe("200"));
  expect(column().scrollTop).toBe(1500);
});
