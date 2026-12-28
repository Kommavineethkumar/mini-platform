// @vitest-environment happy-dom
// The task sheet at rest: one primary in the footer, the less used actions in a More menu, empty optional fields and an empty
// blocker list behind "More details", and what stands first in the order the eye and the Tab key take.
import { act } from "preact/test-utils";
import type { Kv } from "@mini/sdk";
import { render } from "preact";
import { afterEach, expect, it, vi } from "vitest";
import { TaskSheet } from "../src/TaskSheet";
import type { BoardData, Task } from "../src/core";
import { boardApi, type PortalClient } from "../src/portal";
const must = <T,>(v: T | undefined | null, what = "value"): T => {
  if (v == null) throw new Error(`missing ${what}`);
  return v;
};

const sdk = vi.hoisted(() => {
  const values = new Map<string, unknown>();
  const device: {host?: Pick<Kv,"get"|"compareExchange">; lastKey?: string} = {};
  const kv = {
    get: async (key: string, workspace: string) => device.host
      ? device.host.get(key,workspace) : values.get(JSON.stringify([workspace,key])),
    compareExchange: async (key: string, expected: unknown, next: unknown, workspace: string) => {
      if (device.host) {
        if (next !== undefined) device.lastKey=key;
        if (!device.host.compareExchange) throw new Error("host has no compareExchange");
        return device.host.compareExchange(key,expected,next,workspace);
      }
      key = JSON.stringify([workspace,key]);
      if (JSON.stringify(values.get(key)) !== JSON.stringify(expected)) return false;
      if (next === undefined) values.delete(key); else values.set(key, structuredClone(next));
      return true;
    },
  };
  return { values, device, mini: { on: () => () => {}, portal: { request: vi.fn() }, kv,
    context: { account: "a", org: "a/o", project: "a/p1", workspace: "a/w1" }, ui: { openView: vi.fn(), toast: vi.fn() } } };
});
vi.mock("@mini/sdk", async (orig) => ({ ...(await orig<object>()), mini: sdk.mini }));
const task: Task = {
  id: "t1", boardId: "b1", workspaceId: "w1", projectId: null, title: "Release checklist", notes: "Old checks",
  column: "todo", order: 0, assignee: null, assigneeLabel: null, due: null, labels: [], fields: {},
  createdBy: { id: "p", name: "Priya" }, via: null, createdAt: 1, updatedAt: 1, commentCount: 0,
};
const data = (personal = false): BoardData => ({
  board: { id: "b1", workspaceId: "w1", workspace: { id: "w1", name: "Engineering" }, project: null, fields: [], cardFields: [], columns: [{ id: "todo", name: "To do" }], ...(personal ? { personal: true } : {}) },
  can: { write: true, delete: false, columns: false }, tasks: [task], people: [],
});
const root = document.createElement("div");
document.body.append(root);
afterEach(() => { act(() => render(null, root)); sdk.mini.ui.openView.mockClear(); });

const button = (text: string) => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === text);
const menuRow = (text: string) => [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find(b => b.textContent?.trim() === text);
const request = vi.fn(async (_method: string, path: string) => {
  if (path.endsWith("/comments")) return { comments: [] };
  if (path.endsWith("/bots/members")) return { members: [] };
  if (path === "/tasks/t1") return { task };
  return {};
});
async function show(initial: Task, can: Partial<BoardData["can"]> = {}) {
  const {account, org, workspace} = sdk.mini.context;
  const api = boardApi({ request: request as PortalClient["request"] }, { account, org, workspace });
  const base = data();
  await act(async () => { render(<TaskSheet task={initial} data={{ ...base, can: { ...base.can, ...can }, tasks: [initial] }} meId="p" api={api} today="2026-12-03" agents={[]}
    onClose={() => {}} onSaved={() => {}} onCommented={() => {}} onDeleted={() => {}} />, root); });
}
const details = (summary: string) => [...root.querySelectorAll("details")].find(d => d.querySelector(":scope > summary")?.textContent?.trim() === summary);

it("keeps a quiet task calm: empty optional fields and blockers folded, the footer keeps one primary and a More menu", async () => {
  await show(task);
  const more = must(details("More details"), "More details fold");
  expect(more.open).toBe(false);
  expect(more.querySelector("#ts-labels")).not.toBeNull();
  expect(more.querySelector("#ts-risk")).not.toBeNull();
  expect(root.querySelector('[aria-label="About this task"]')?.textContent).toContain("Created by Priya");
  const blockers = must(details("Add a blocker"), "Add a blocker fold");
  expect(blockers.open).toBe(false);
  expect(blockers.querySelector<HTMLInputElement>('[aria-label="Find a task that blocks this one"]')?.disabled).toBe(true);
  expect(blockers.textContent).toContain("Nothing is holding this task up");
  expect(root.querySelector('[aria-label="Blocked by"] .cap')).toBeNull();
  expect(button("Insert decision template")).toBeUndefined();
  expect(more.contains(blockers)).toBe(true);
  expect(root.querySelector('button[aria-label="More task actions"]')).not.toBeNull();
  expect(root.querySelectorAll(".mini-sheet .btn.primary, .btn.primary").length).toBeLessThanOrEqual(1);
});

it("copies the task title from the More menu", async () => {
  await show(task);
  const writeText = vi.fn(() => Promise.resolve());
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
  await act(async () => must(root.querySelector<HTMLButtonElement>('button[aria-label="More task actions"]'), "More task actions").click());
  await act(async () => must(menuRow("Copy title")).click());
  expect(writeText).toHaveBeenCalledExactlyOnceWith(task.title);
  expect(sdk.mini.ui.toast).toHaveBeenCalledWith("Task title copied");
});

it("keeps the same blocker search and draft while its native disclosure opens and closes", async () => {
  await show(task);
  const fold = must(details("Add a blocker"));
  const summary = must(fold.querySelector("summary"));
  const field = must(fold.querySelector<HTMLInputElement>('input[type="search"]'));
  expect(field.disabled).toBe(true);
  await act(async () => summary.click());
  expect(fold.open).toBe(true);
  expect(field.disabled).toBe(false);
  await act(() => {
    field.value = "draft blocker search";
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => summary.click());
  expect(fold.open).toBe(false);
  expect(field.disabled).toBe(true);
  await act(async () => summary.click());
  expect(fold.open).toBe(true);
  expect(fold.querySelector('input[type="search"]')).toBe(field);
  expect(field.disabled).toBe(false);
  expect(field.value).toBe("draft blocker search");
});

it("keeps a field that says something in sight, and only that one", async () => {
  await show({ ...task, labels: ["Docs"], blockedBy: [{ id: "x", title: "Sign the contract", done: false }] });
  const more = must(details("More details"));
  expect([more.open, more.querySelector("#ts-labels"), more.querySelector("#ts-risk") !== null]).toEqual([false, null, true]);
  expect(more.contains(root.querySelector('[aria-label="Blocked by"]'))).toBe(false);
  expect(root.querySelector<HTMLInputElement>("#ts-labels")?.value).toBe("Docs");
});

it("opens More details by itself once something in it is filled in, and leaves the field where it was", async () => {
  await show(task);
  const more = must(details("More details")), labels = must(root.querySelector<HTMLInputElement>("#ts-labels"));
  await act(async () => { labels.value = "Docs"; labels.dispatchEvent(new Event("input", { bubbles: true })); });
  expect([more.open, more.contains(root.querySelector("#ts-labels")), root.querySelector("#ts-labels") === labels]).toEqual([true, true, true]);
});

it("reads from the fields a person changes most to the notes, the rest, what Mini knows and the comments", async () => {
  await show({ ...task, risk: "low" });
  const stops = ["#ts-col", '[aria-label="Assignee: Unassigned"]', '[aria-label="Due"]', '[aria-label="Due today"]', "#ts-notes", "#ts-risk", ".kv-more > summary", '[aria-label="About this task"]', ".comments"].map((s) => must(root.querySelector(s), s));
  for (const [i, el] of stops.entries()) if (i) expect(must(stops[i - 1]).compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING, `stop ${i}`).toBeTruthy();
});

it("says No date while there is none, keeps the same date box behind it, and shows what is typed", async () => {
  await show(task);
  const due = must(root.querySelector<HTMLInputElement>('[aria-label="Due"]')), says = () => root.querySelector(".date-none-words")?.textContent;
  expect([says(), due.type]).toEqual(["No date", "date"]);
  await act(async () => { due.focus(); due.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true })); });
  expect(says()).toBe("No date");
  await act(async () => { due.dispatchEvent(new KeyboardEvent("keydown", { key: "1", bubbles: true })); });
  expect(says()).toBeUndefined();
  await act(async () => { due.blur(); });
  expect(says()).toBe("No date");
  await act(async () => must(root.querySelector<HTMLButtonElement>('[aria-label="Due today"]')).click());
  expect([says(), due.value, root.querySelector('[aria-label="Due"]') === due, document.activeElement === due]).toEqual([undefined, "2026-12-03", true, true]);
  await act(async () => must(button("Clear")).click());
  expect([says(), due.value, document.activeElement === due]).toEqual(["No date", "", true]);
});

it("does not ask about changes when the notes only end in an empty line", async () => {
  await show({ ...task, notes: "Old checks\n" });
  expect([button("Close") !== undefined, button("Cancel"), must(button("Save")).disabled]).toEqual([true, undefined, true]);
});

it("moves the proposal actions into the footer More menu and still runs them", async () => {
  await show({ ...task, projectId: "p1" });
  expect(button("Draft proposal with Agent")).toBeUndefined();
  const more = must(root.querySelector<HTMLButtonElement>('button[aria-label="More task actions"]'), "More task actions");
  expect(more.getAttribute("aria-haspopup")).toBe("menu");
  await act(async () => more.click());
  expect(more.getAttribute("aria-expanded")).toBe("true");
  await act(async () => must(menuRow("Draft proposal with Agent")).click());
  expect(sdk.mini.ui.openView).toHaveBeenCalledExactlyOnceWith({ app: "dev.mini.agent", view: "task-proposal", slot: "pane",
    params: { account: "a", org: "o", project: "p1", taskId: "t1" } });
  expect(document.querySelector('[role="menu"][aria-label="Task actions"]')).toBeNull();
});

it("shows Insert decision template only once the task is marked as a decision", async () => {
  await show(task);
  const menu = async () => { await act(async () => must(root.querySelector<HTMLButtonElement>('button[aria-label="More task actions"]')).click()); };
  await menu(); await act(async () => must(menuRow("Mark as decision")).click());
  expect(root.querySelector(".sheet-sub")?.textContent).toContain("Decision");
  await act(async () => must(button("Insert decision template")).click());
  const notes = must(root.querySelector<HTMLTextAreaElement>("#ts-notes"));
  expect([notes.value.startsWith("Old checks\n\n## Context"), document.activeElement === notes, button("Insert decision template")]).toEqual([true, true, undefined]);
  await menu(); expect(menuRow("Unmark decision")).toBeDefined();
});

it("wraps a long title in full, and keeps it one line of text", async () => {
  await show(task);
  const title = must(root.querySelector<HTMLTextAreaElement>('[aria-label="Task title"]'));
  expect(title.tagName).toBe("TEXTAREA");
  const enter = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
  title.dispatchEvent(enter);
  expect(enter.defaultPrevented).toBe(true);
  await act(async () => { title.value = "Release\n checklist"; title.dispatchEvent(new Event("input", { bubbles: true })); });
  expect(title.value).toBe("Release checklist");
  expect(title.parentElement?.getAttribute("data-title")).toBe("Release checklist"); // the copy that sizes the box
});

it("says a task to who may only read it as words, with the keyboard at its foot", async () => {
  await show({ ...task, due: "2026-12-03", risk: "low" }, { write: false });
  expect(root.querySelector('[aria-label="Due"]')).toBeNull();
  expect(root.querySelector("time.due-read")?.textContent).toMatch(/Dec 3/);
  expect(root.querySelector("#ts-col")?.closest(".kv")?.hasAttribute("data-read")).toBe(true);
  expect(root.querySelector("#ts-notes")?.hasAttribute("data-read")).toBe(true);
  await vi.waitFor(() => expect(document.activeElement?.closest(".df")).toBeTruthy());
});
