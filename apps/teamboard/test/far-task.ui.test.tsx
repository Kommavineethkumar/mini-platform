// @vitest-environment happy-dom
// A sidebar row of a task on another project's board, pressed while the open task has unsaved words: the answer names that board, so
// Mini shows it in a pane beside (CONTRACT § 3.4 `another` with a `context`), and the words stay where they are.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Board } from "../src/Board";
import type { BoardData, Task } from "../src/core";

const must = <T,>(value: T | null | undefined, what = "value"): T => { if (value == null) throw new Error(`missing ${what}`); return value; };
type Press = (id: string) => unknown;
const fx = vi.hoisted(() => ({
  portal: vi.fn(), openView: vi.fn(), toastError: vi.fn(), press: null as Press | null,
  context: { account: "acct", org: "acct/org", workspace: "acct/ws", project: "acct/prj" },
}));
vi.mock("@mini/sdk", async (load) => ({ ...(await load<object>()), mini: {
  context: fx.context, view: { id: "main" }, kv: { get: async () => undefined },
  ui: { toast() {}, toastError: fx.toastError, openView: fx.openView }, on: () => () => {}, onActive: () => () => {},
  activeInterval: () => () => {}, request: fx.portal, portal: { request: fx.portal },
  sidebar: { on: () => () => {}, list: async () => [], upsert: async () => 0, remove: async () => 0 },
} }));
vi.mock("../src/live", async (load) => ({ ...await load<object>(), useLiveSync: () => true }));
vi.mock("../src/sidebar", () => ({ syncSidebar: async () => {}, onSidebarActivate: (fn: Press) => { fx.press = fn; return () => {}; } }));

const root = document.createElement("div");
const near: Task = { id: "near", title: "Release", boardId: "board", workspaceId: "ws", projectId: "prj", column: "todo", order: 0,
  notes: "First", due: null, assignee: null, assigneeLabel: null, labels: [], fields: {}, createdBy: { id: "a", name: "A" },
  via: null, createdAt: 1, updatedAt: 1, commentCount: 0 };
const board = (): BoardData => ({
  board: { id: "board", orgId: "org", workspaceId: "ws", projectId: "prj", onboarded: true, workspace: { id: "ws", name: "Workspace" }, project: { id: "prj", name: "Project" }, columns: [{ id: "todo", name: "To do" }], fields: [], cardFields: [] },
  tasks: [near], people: [], can: { write: true, delete: false, columns: false },
});
const notes = () => root.querySelector<HTMLTextAreaElement>("#ts-notes");
const mine = (id: string, project: string) => ({ ...near, id, projectId: project, done: false, columnName: "To do", scope: { org: { id: "org", name: "Org" }, workspace: { id: "ws", name: "Workspace" }, project: { id: project, name: project } } });
let far: () => unknown = () => ({ tasks: [mine("far", "p2")] });

beforeEach(async () => {
  far = () => ({ tasks: [mine("far", "p2")] });
  fx.portal.mockImplementation(async (...args: unknown[]) => {
    const path = String(args.find((a) => typeof a === "string" && (a as string).includes("/")) ?? args.at(-1));
    if (path.startsWith("projects/prj/board") || path.startsWith("/projects/prj/board")) return board();
    if (args.includes("me")) return { user: { id: "a", name: "A" } };
    if (path.includes("orgs/org/tasks")) return far();
    return { milestones: [], comments: [], members: [], decisions: [], references: [], tasks: [] };
  });
  document.body.append(root);
  await act(async () => render(<Board ctx={fx.context} />, root));
  await vi.waitFor(() => expect(root.querySelector('[data-task="near"]')).not.toBeNull());
  await act(() => must(root.querySelector<HTMLButtonElement>('[data-task="near"]')).click());
  await vi.waitFor(() => expect(notes()?.value).toBe("First"));
  await act(() => { const n = must(notes()); n.value = "Words not saved yet"; n.dispatchEvent(new Event("input", { bubbles: true })); });
});
afterEach(async () => { await act(() => render(null, root)); root.remove(); vi.resetAllMocks(); });
const press = async (id: string) => { let out: unknown; await act(async () => { out = await must(fx.press)(id); }); return out; };

it("names the other board, and keeps the unsaved words on this one", async () => {
  expect(await press("far")).toEqual({ another: { task: "far" }, context: { account: "acct", org: "org", workspace: "acct/ws", project: "p2" } });
  expect(notes()?.value).toBe("Words not saved yet");
  // Nothing asks Mini to move this window there.
  expect(fx.openView).not.toHaveBeenCalled();
});

it("says so when the task is on no other board, or the portal can't be asked", async () => {
  far = () => ({ tasks: [] });
  expect(await press("far")).toEqual({ opened: false });
  far = () => { throw new Error("offline"); };
  expect(await press("far")).toEqual({ opened: false });
  expect(fx.toastError).toHaveBeenCalledTimes(2);
  expect(notes()?.value).toBe("Words not saved yet");
});
