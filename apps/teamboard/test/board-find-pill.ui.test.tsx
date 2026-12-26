// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { Board } from "../src/Board";
import type { Task } from "../src/core";

const request = vi.hoisted(() => vi.fn());
vi.mock("@mini/sdk", async (original) => ({ ...(await original<object>()), mini: {
  view: { id: "main" }, kv: { get: async () => undefined }, ui: { toast() {} },
  on: () => () => {}, activeInterval: () => () => {}, portal: { request },
} }));
vi.mock("../src/live", () => ({ useLiveSync: () => false }));
vi.mock("../src/sidebar", () => ({ syncSidebar: async () => {}, onSidebarActivate: () => () => {} }));

const task = (id: string, column: string): Task => ({
  id, title: `Task ${id}`, order: 0, boardId: "b1", workspaceId: "ws_1", projectId: "prj_1", column, notes: "",
  assignee: null, assigneeLabel: null, due: null, labels: [], fields: {}, createdBy: { id: "u1", name: "Teammate" },
  via: null, createdAt: 1, updatedAt: 1, commentCount: 0,
});

let root: HTMLDivElement;
afterEach(() => { render(null, root); root.remove(); });

async function mount(tasks: Task[], write = true) {
  request.mockImplementation(async (_account: string, method: string, path: string) => {
    if (method === "GET" && path.endsWith("/board")) return {
      board: { id: "b1", workspaceId: "ws_1", projectId: "prj_1", onboarded: true,
        columns: [{ id: "todo", name: "To do" }, { id: "doing", name: "Doing" }], fields: [] },
      tasks, people: [], can: { write },
    };
    throw new Error(`Unexpected fixture request: ${method} ${path}`);
  });
  root = document.createElement("div");
  document.body.append(root);
  await act(async () => render(<Board ctx={{ account: "acct", org: "acct/org_1", workspace: "acct/ws_1", project: "acct/prj_1" }} />, root));
  await vi.waitFor(() => expect(root.querySelectorAll("[data-task]")).toHaveLength(tasks.length));
}

it("shows the / key inside the search pill until something is typed", async () => {
  await mount([task("a", "todo")]);
  const find = root.querySelector(".tb-find");
  if (!find) throw new Error("Missing search");
  expect(find.querySelector(".tb-find-key")?.textContent).toBe("/");
  const search = find.querySelector<HTMLInputElement>('input[aria-label="Search tasks"]');
  if (!search) throw new Error("Missing search field");
  await act(async () => { search.value = "Task"; search.dispatchEvent(new Event("input", { bubbles: true })); });
  expect(find.querySelector(".tb-find-key")).toBeNull();
  expect(find.querySelector('button[aria-label="Clear search"]')).not.toBeNull();
});

it("offers Add task at the foot of every column, and opens the quick add in that column", async () => {
  await mount([task("a", "todo")]);
  const adds = [...root.querySelectorAll<HTMLButtonElement>(".col-add")];
  expect(adds.map((b) => [b.getAttribute("aria-label"), b.textContent?.trim()])).toEqual([
    ["Add a task to To do", "Add task"], ["Add a task to Doing", "Add task"]]);
  // the empty Doing column says so, with the next step right under it
  const doing = adds[1].closest(".col");
  expect(doing?.querySelector(".col-empty")).not.toBeNull();
  // outside the part that scrolls, so a long column keeps it in sight
  expect(adds[0].closest(".col-body")).toBeNull();
  await act(async () => adds[1].click());
  expect(doing?.querySelector('input[aria-label="New task in Doing"]')).not.toBeNull();
  expect(doing?.querySelector(".col-add")).toBeNull();
});

it("shows no Add task to someone who can only view the board", async () => {
  await mount([task("a", "todo")], false);
  expect(root.querySelector(".col-add")).toBeNull();
});

it("says once when nothing matches the search, with one step to show every task again", async () => {
  await mount([task("a", "todo"), task("b", "doing")]);
  const search = root.querySelector<HTMLInputElement>('input[aria-label="Search tasks"]');
  if (!search) throw new Error("Missing search field");
  expect(root.querySelector(".tb-nomatch")).toBeNull();
  await act(async () => { search.value = "zebra"; search.dispatchEvent(new Event("input", { bubbles: true })); });
  await vi.waitFor(() => expect(root.querySelector(".tb-nomatch")?.textContent).toContain("No tasks match \u201czebra\u201d."));
  expect(root.querySelectorAll(".col-empty")).toHaveLength(0); // the columns do not each say it again
  const showAll = [...root.querySelectorAll<HTMLButtonElement>(".tb-nomatch button")].find((b) => b.textContent?.trim() === "Show all tasks");
  if (!showAll) throw new Error("Missing Show all tasks");
  await act(async () => showAll.click());
  await vi.waitFor(() => expect(root.querySelectorAll("[data-task]")).toHaveLength(2));
  expect(search.value).toBe("");
  expect(root.querySelector(".tb-nomatch")).toBeNull();
});

it("says how many tasks are done in the header, counting the last column as done", async () => {
  await mount([task("a", "todo"), task("b", "doing"), task("c", "doing")]);
  expect(root.querySelector(".tb-head-done")?.textContent).toBe("2 of 3 done");
});

it("counts the matches in a column in words, and clears the filters from beside their button", async () => {
  await mount([task("a", "todo"), { ...task("b", "todo"), labels: ["blocked"] }, task("c", "doing")]);
  const button = (text: string) => [...root.querySelectorAll("button")].find((b) => b.textContent?.trim().startsWith(text));
  const press = async (text: string) => { const b = button(text); if (!b) throw new Error(`Missing ${text}`); await act(async () => b.click()); };
  await press("Filters");
  await press("Blocked");
  expect(root.querySelector(".col-count")?.textContent).toBe("1 of 2");
  expect(button("Clear filters")?.closest(".tb-filters")).toBeNull();
  await press("Clear filters");
  expect(root.querySelectorAll("[data-task]")).toHaveLength(3);
});

it("marks the column of finished work, whatever its place, so its dot is green", async () => {
  await mount([task("a", "todo")]);
  expect([...root.querySelectorAll(".col")].map((c) => c.classList.contains("completed"))).toEqual([false, true]);
});

it("puts the empty box for a new task away once the board turns view only, and keeps one with words in it", async () => {
  let write = true;
  const boxOf = () => root.querySelector<HTMLInputElement>('input[aria-label="New task in Doing"]');
  const open = () => act(async () => root.querySelector<HTMLButtonElement>('.col-add[aria-label="Add a task to Doing"]')?.click());
  const back = async (to: boolean) => {
    write = to;
    await act(async () => root.querySelector<HTMLButtonElement>('button[aria-label="More"]')?.click());
    await act(async () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((b) => b.textContent?.startsWith("Refresh board"))?.click());
  };
  await mount([task("a", "todo")]);
  const first = request.getMockImplementation();
  request.mockImplementation(async (...a: unknown[]) => ({ ...(await first?.(...a) as object), can: { write } }));
  await open();
  expect(boxOf()).not.toBeNull();
  await back(false);
  await vi.waitFor(() => expect(root.querySelector(".col-add")).toBeNull());
  expect(boxOf()).toBeNull();
  await back(true);
  await vi.waitFor(() => expect(root.querySelector(".col-add")).not.toBeNull());
  await open();
  await act(async () => { const i = boxOf(); if (i) { i.value = "Call the printer"; i.dispatchEvent(new Event("input", { bubbles: true })); } });
  await back(false);
  await vi.waitFor(() => expect(root.querySelector(".col-add")).toBeNull());
  expect(boxOf()?.value).toBe("Call the printer");
});

it("takes a held card from the moment it comes over a column, and keeps an empty column as tall as it was", async () => {
  await mount([task("a", "todo")]);
  const card = root.querySelector('[data-task="a"]'), doing = [...root.querySelectorAll(".col")][1], empty = doing?.querySelector(".col-empty");
  if (!card || !empty) throw new Error("Missing card or column");
  // happy-dom has no "ondragenter", so Preact listens for the name as it is written.
  const drag = async (on: Element, type: string) => { const e = new Event(`on${type.toLowerCase()}` in card ? type.toLowerCase() : type, { bubbles: true, cancelable: true }); await act(async () => { on.dispatchEvent(e); await new Promise((r) => setTimeout(r, 30)); }); return e.defaultPrevented; };
  expect(await drag(empty, "DragEnter")).toBe(false); // nothing of the board's own is held
  await drag(card, "DragStart");
  // WebKit on Linux asks here, and refuses a drop until the pointer moves again when nobody answers.
  expect(await drag(empty, "DragEnter")).toBe(true);
  expect(doing?.classList.contains("over")).toBe(true);
  expect(doing?.contains(empty)).toBe(true);
  await drag(card, "DragEnd");
  expect(doing?.classList.contains("over")).toBe(false);
});

it("takes a card let go under a short column, and not beside the columns", async () => {
  await mount([task("a", "todo")]);
  const card = root.querySelector<HTMLElement>("[data-task]"), columns = root.querySelector<HTMLElement>(".tb-cols"), todo = root.querySelector<HTMLElement>('[data-col="todo"]'), doing = root.querySelector<HTMLElement>('[data-col="doing"]');
  if (!card || !columns || !todo || !doing) throw new Error("Missing the board");
  // The two columns stand side by side and end long before the page does.
  todo.getBoundingClientRect = () => new DOMRect(0, 0, 200, 120);
  doing.getBoundingClientRect = () => new DOMRect(220, 0, 200, 120);
  // happy-dom has no hit test: the room under the columns is the row they stand in.
  document.elementFromPoint = () => columns;
  const data = { effectAllowed: "all", dropEffect: "none", setData: () => {}, types: [] as string[] };
  const send = async (on: Element, type: string, clientX = 0, clientY = 0) => {
    const e = Object.assign(new Event(`on${type.toLowerCase()}` in card ? type.toLowerCase() : type, { bubbles: true, cancelable: true }), { dataTransfer: data, clientX, clientY });
    await act(async () => { on.dispatchEvent(e); });
    return e.defaultPrevented;
  };
  await send(card, "DragStart");
  expect(await send(columns, "DragOver", 600, 400)).toBe(false);
  expect(await send(columns, "DragOver", 300, 400)).toBe(true);
  await vi.waitFor(() => expect(doing.classList.contains("over")).toBe(true));
  request.mockClear();
  request.mockImplementation(async () => ({ task: { ...task("a", "doing"), updatedAt: 2 } }));
  await send(columns, "Drop", 300, 400);
  await vi.waitFor(() => expect(JSON.stringify(request.mock.calls)).toContain('"doing"'));
  delete (document as { elementFromPoint?: unknown }).elementFromPoint;
});
