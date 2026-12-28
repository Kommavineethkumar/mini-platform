// @vitest-environment happy-dom
// "Move or copy to another workspace…" on Board's own page: the row in its menu, what holds it back, and a link to a task whose board
// was moved.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Board } from "../src/Board";
import { MOVE_FIRST } from "../src/moveAway";
import type { BoardData, Task } from "../src/core";

const must = <T,>(value: T | null | undefined, what = "value"): T => { if (value == null) throw new Error(`missing ${what}`); return value; };
const fx = vi.hoisted(() => ({
  portal: vi.fn(), toastError: vi.fn(), open: null as ((key: string) => void) | null, can: true,
  status: "active", stored: null as ((e: unknown) => void) | null, move: vi.fn(async (_: unknown) => true), follow: vi.fn(async (_: unknown) => false),
  context: { account: "acct", org: "acct/org", workspace: "acct/ws", project: "acct/prj" },
}));
vi.mock("@mini/sdk", async (load) => ({ ...(await load<object>()), mini: {
  context: fx.context, view: { id: "main" }, kv: { get: async () => undefined },
  ui: { toast() {}, toastError: fx.toastError, openView() {} }, on: (name: string, fn: (e: unknown) => void) => { if (name === "storage.changed") { const was = fx.stored; fx.stored = (e) => { was?.(e); fn(e); }; } return () => {}; }, onActive: () => () => {},
  activeInterval: () => () => {}, request: fx.portal, portal: { request: fx.portal },
  places: { canMove: async () => fx.can, move: fx.move, follow: fx.follow }, shared: { onOpen: (fn: (key: string) => void) => { fx.open = fn; return () => {}; } },
  sidebar: { on: () => () => {}, list: async () => [], upsert: async () => 0, remove: async () => 0 },
} }));
vi.mock("../src/live", async (load) => ({ ...await load<object>(), useLiveSync: () => true }));
vi.mock("../src/sidebar", () => ({ syncSidebar: async () => {}, onSidebarActivate: () => () => {} }));

const root = document.createElement("div");
const near: Task = { id: "near", title: "Release", boardId: "board", workspaceId: "ws", projectId: "prj", column: "todo", order: 0,
  notes: "First", due: null, assignee: null, assigneeLabel: null, labels: [], fields: {}, createdBy: { id: "a", name: "A" },
  via: null, createdAt: 1, updatedAt: 1, commentCount: 0 };
const board = (): BoardData => ({
  board: { id: "board", orgId: "org", workspaceId: "ws", projectId: "prj", onboarded: true, workspace: { id: "ws", name: "Workspace" }, project: { id: "prj", name: "Launch" }, columns: [{ id: "todo", name: "To do" }], fields: [], cardFields: [] },
  tasks: [near], people: [], can: { write: true, delete: false, columns: false },
});
const show = async () => {
  await act(async () => render(<Board ctx={fx.context} />, root));
  await vi.waitFor(() => expect(root.querySelector('[data-task="near"]')).not.toBeNull());
};
const items = () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
const row = (words: string) => items().find((i) => i.textContent?.startsWith(words));
const more = async () => { await act(async () => must([...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => /^(More|Board actions)/.test(b.getAttribute("aria-label") ?? b.title ?? "")), "More").click()); const group = row("Import and share"); if (group) await act(async () => group.click()); };

beforeEach(() => {
  fx.can = true; fx.status = "active"; fx.stored = null;
  fx.portal.mockImplementation(async (...args: unknown[]) => {
    const path = String(args.find((a) => typeof a === "string" && (a as string).includes("/")) ?? args.at(-1));
    if (path.includes("projects/prj/board")) return board();
    if (path.endsWith("projects/prj")) return { project: { id: "prj", status: fx.status } };
    if (args.includes("me")) return { user: { id: "a", name: "A" } };
    return { milestones: [], comments: [], members: [], decisions: [], references: [], tasks: [] };
  });
  document.body.append(root);
});
afterEach(async () => { await act(() => render(null, root)); root.remove(); vi.clearAllMocks(); });

it("names the whole board to Mini, and only where there is somewhere to take it", async () => {
  await show(); await more();
  await act(async () => must(row("Move or copy to another workspace…"), "the row").click());
  expect(fx.move).toHaveBeenCalledWith({ key: "board", title: "Launch" });
  expect(fx.toastError).not.toHaveBeenCalled();
  await act(() => render(null, root));
  fx.can = false;
  await show(); await more();
  expect(items().length).toBeGreaterThan(0);
  expect(row("Move or copy")).toBeUndefined();
});

it("waits for words that are not on the board yet", async () => {
  await show();
  await act(() => must(root.querySelector<HTMLButtonElement>('[data-task="near"]')).click());
  const notes = () => root.querySelector<HTMLTextAreaElement>("#ts-notes");
  await vi.waitFor(() => expect(notes()?.value).toBe("First"));
  await act(() => { const n = must(notes()); n.value = "Not saved yet"; n.dispatchEvent(new Event("input", { bubbles: true })); });
  await more();
  await act(async () => must(row("Move or copy")).click());
  expect(fx.move).not.toHaveBeenCalled();
  expect(fx.toastError).toHaveBeenCalledWith(MOVE_FIRST.draft);
});

it("asks where the board of a missing task went before saying that it is gone", async () => {
  await show();
  await act(async () => { must(fx.open)("board"); await new Promise((r) => setTimeout(r, 20)); });
  expect([fx.follow.mock.calls.length, fx.toastError.mock.calls.length]).toEqual([0, 0]);
  fx.follow.mockResolvedValueOnce(true);
  await act(async () => { must(fx.open)("task:tsk_gone"); });
  await vi.waitFor(() => expect(fx.follow).toHaveBeenCalledWith({ key: "task:tsk_gone", within: "board" }));
  expect(fx.toastError).not.toHaveBeenCalled();
  await act(async () => { must(fx.open)("task:tsk_gone"); });
  await vi.waitFor(() => expect(fx.toastError).toHaveBeenCalledWith("That task was not found on this board. It may be on another board, or deleted."));
});

it("says that the project is archived once it was moved away, and no longer after Undo", async () => {
  await show();
  expect(root.textContent).not.toContain("Archived");
  const kept = (e: unknown) => act(async () => must(fx.stored, "a listener")(e));
  fx.status = "archived"; await kept({ key: "board.move.left:t1" });
  await vi.waitFor(() => expect(root.textContent).toContain("Archived"), { timeout: 3000 });
  fx.status = "active"; await kept({ key: "board.move.left:t1" });
  await vi.waitFor(() => expect(root.textContent).not.toContain("Archived"), { timeout: 3000 });
});
