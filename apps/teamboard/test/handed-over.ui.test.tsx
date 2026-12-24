// @vitest-environment happy-dom
// "Handed to others" in My tasks: what the reader gave away, who has it, and nothing at all while there is none.
import { act } from "preact/test-utils";
import { render } from "preact";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const on = vi.hoisted(() => ({ list: vi.fn(), openView: vi.fn() }));
vi.mock("@mini/sdk", () => ({ mini: { on: () => () => {}, activeInterval: () => () => {}, ui: { setTitle() {}, openView: on.openView, toastError: vi.fn() } } }));
vi.mock("../src/api", () => ({
  apiFor: () => ({ board: async () => ({ can: { write: false } }), orgTasks: async (f?: { assignee?: string }) => f?.assignee ? [] : on.list() }),
  whoAmI: async () => ({ id: "a" }),
}));
vi.mock("../src/sidebar", () => ({ publishSidebar: async () => {}, onSidebarActivate: () => () => {}, onOpenRow: () => () => {} }));
import { handedToOthers } from "../src/HandedOver";
import { MyTasks } from "../src/MyTasks";
import type { MyTask } from "../src/core";

const row = (id: string, assignee: string | null, by: string | null, more: Partial<MyTask> = {}) => ({
  id, title: id, workspaceId: "w", projectId: null, assignee, assigneeLabel: assignee && "Ben", assignedBy: by, done: false, due: null, createdAt: 1, columnName: "To do",
  scope: { workspace: { id: "w", name: "Studio" }, project: null }, ...more,
}) as unknown as MyTask;
const root = document.createElement("div");
const show = () => act(async () => { render(<MyTasks ctx={{ account: "acct", org: "o", workspace: "w" }} />, root); await new Promise((r) => setTimeout(r)); });
beforeEach(() => { localStorage.clear(); document.body.append(root); });
afterEach(() => { act(() => render(null, root)); root.remove(); on.list.mockReset(); on.openView.mockReset(); });
const fold = () => root.querySelector<HTMLDetailsElement>("details.handed");

it("counts only open tasks that I gave to another person, due ones first", () => {
  const rows = [row("late", "user:b", "user:a", { due: "2026-12-30" }), row("none", "user:b", "user:a", { createdAt: 5 }), row("soon", "user:b", "user:a", { due: "2026-12-25" }),
    row("mine", "user:a", "user:a"), row("bot", "bot:a/helper", "user:a"), row("free", null, null), row("done", "user:b", "user:a", { done: true }), row("other", "user:b", "user:c")];
  expect(handedToOthers(rows, "a").map((t) => t.id)).toEqual(["soon", "late", "none"]);
});
it("is not there while it is empty, or when it could not be read", async () => {
  on.list.mockReturnValueOnce([row("mine", "user:a", "user:b")]);
  await show();
  await vi.waitFor(() => expect(on.list).toHaveBeenCalledTimes(1));
  expect(fold()).toBeNull();
  act(() => render(null, root));
  on.list.mockRejectedValueOnce(new Error("Not now"));
  await show();
  await vi.waitFor(() => expect(on.list).toHaveBeenCalledTimes(2));
  await act(async () => {});
  expect(fold()).toBeNull();
  expect(root.textContent).not.toContain("Not now");
});
it("starts closed, stays open once opened, shows five and then the rest, and opens the task", async () => {
  on.list.mockReturnValue(Array.from({ length: 8 }, (_, n) => row(`Task ${n}`, "user:b", "user:a", { createdAt: 10 - n })));
  await show();
  await vi.waitFor(() => expect(fold()).not.toBeNull());
  expect(fold()?.open).toBe(false);
  expect(fold()?.querySelector("summary")?.textContent).toBe("Handed to others8");
  await act(async () => { const d = fold(); if (d) { d.open = true; d.dispatchEvent(new Event("toggle")); } });
  act(() => render(null, root));
  await show();
  await vi.waitFor(() => expect(fold()?.open).toBe(true));
  const rows = () => [...root.querySelectorAll<HTMLButtonElement>(".handed .mine")];
  expect(rows()).toHaveLength(5);
  expect(rows()[0]?.textContent).toContain("Ben has it · Studio · To do");
  await act(async () => { [...root.querySelectorAll("button")].find((b) => b.textContent === "Show 3 more")?.click(); });
  expect(rows()).toHaveLength(8);
  // The button went with its press: the keyboard is on the first task it showed, and the arrows go on from there.
  expect(document.activeElement).toBe(rows()[5]);
  const press = (key: string) => act(() => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })); });
  press("ArrowDown");
  expect(document.activeElement).toBe(rows()[6]);
  press("Home");
  expect(document.activeElement).toBe(rows()[0]);
  press("ArrowUp");
  expect(document.activeElement).toBe(rows()[0]);
  await act(async () => { rows()[7]?.click(); });
  expect(on.openView).toHaveBeenCalledExactlyOnceWith({ view: "main", params: { task: "Task 7" } });
});
