// @vitest-environment happy-dom
// "Bring up in a meeting…" in an open task's More menu: there only with Schedule and Notes, and the title is all that leaves.
import { act } from "preact/test-utils";
import { render } from "preact";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { BoardData, Task } from "../src/core";
import { boardApi, type PortalClient } from "../src/portal";

const start = Date.now() + 3_600_000;
const apps = vi.hoisted(() => ({ here: [] as string[], calls: [] as { action: string; input: unknown }[] }));
const sdk = vi.hoisted(() => ({ mini: {
  on: () => () => {}, onActive: () => () => {}, kv: { get: async () => undefined, set: async () => {}, compareExchange: async () => true },
  cap: async (_c: string, op: string) => (op === "list" ? { actions: apps.here.map((id) => ({ id })) } : {}),
  invoke: vi.fn(), portal: { request: vi.fn() }, context: { account: "a", org: "a/o", workspace: "a/w1" }, ui: { openView: vi.fn(), toast: vi.fn(), toastError: vi.fn() },
} }));
vi.mock("@mini/sdk", async (orig) => ({ ...(await orig<object>()), mini: sdk.mini }));
import { TaskSheet } from "../src/TaskSheet";

const task: Task = {
  id: "t1", boardId: "b1", workspaceId: "w1", projectId: null, title: "Release checklist", notes: "Ask Priya about the invoice",
  column: "todo", order: 0, assignee: null, assigneeLabel: null, due: null, labels: ["money"], fields: {},
  createdBy: { id: "p", name: "Priya" }, via: null, createdAt: 1, updatedAt: 1, commentCount: 0,
};
const data: BoardData = {
  board: { id: "b1", workspaceId: "w1", workspace: { id: "w1", name: "Engineering" }, project: null, fields: [], cardFields: [], columns: [{ id: "todo", name: "To do" }] },
  can: { write: false, delete: false, columns: false }, tasks: [task], people: [],
};
const root = document.createElement("div");
document.body.append(root);
const calm = async () => { for (let i = 0; i < 3; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const show = async () => {
  const request = async (_m: string, path: string) => (path.endsWith("/comments") ? { comments: [] } : path.endsWith("/bots/members") ? { members: [] } : { task });
  const api = boardApi({ request: request as PortalClient["request"] }, { account: "a", org: "a/o", workspace: "a/w1" });
  await act(async () => { render(<TaskSheet task={task} data={data} meId="p" api={api} today="2026-12-03" agents={[]} onClose={() => {}} onSaved={() => {}} onCommented={() => {}} onDeleted={() => {}} />, root); });
  await calm();
};
const rows = () => [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')];
const labels = () => rows().map((r) => r.textContent?.trim());
const row = (words: string) => rows().find((r) => r.textContent?.trim() === words);
const press = async (b: HTMLButtonElement | null | undefined) => { if (!b) throw new Error("not there"); await act(async () => { b.click(); }); await calm(); };
const more = () => press(root.querySelector<HTMLButtonElement>('button[aria-label="More task actions"]'));

beforeEach(() => {
  apps.here = ["schedule.meetings.next.v1", "notes.meeting.add.v1", "notes.meeting.undo.v1"]; apps.calls = [];
  sdk.mini.ui.toast.mockClear();
  sdk.mini.invoke.mockImplementation(async (action: string, input: unknown) => {
    apps.calls.push({ action, input });
    return { status: "ok", output: action === "schedule.meetings.next.v1" ? { meetings: [{ key: "ev1", title: "Design review", start, end: start + 1, others: true }] } : { id: "b_1", added: true, waiting: true } };
  });
});
afterEach(() => act(() => render(null, root)));

it("is one row of the menu while Schedule and Notes are here, and not there otherwise", async () => {
  await show(); await more();
  expect(labels()).toContain("Bring up in a meeting…");
  expect(labels()).toContain("Copy title");
  act(() => render(null, root));
  apps.here = ["schedule.meetings.next.v1"];
  await show(); await more();
  expect(labels()).not.toContain("Bring up in a meeting…");
  expect(labels()).toContain("Copy title");
});

it("sends the title and the way back to the task, and nothing else of it", async () => {
  await show(); await more();
  expect(apps.calls).toEqual([]);
  await press(row("Bring up in a meeting…"));
  expect(document.querySelector(".mini-menu")?.textContent).toContain("Only you see it.");
  await press(rows().find((r) => r.textContent?.includes("Design review")));
  expect(apps.calls[1]).toEqual({ action: "notes.meeting.add.v1", input: {
    key: "ev1", title: "Design review", start, end: start + 1, text: "Release checklist", from: { app: "dev.mini.teamboard", label: "Board", params: { task: "t1" } }, expectedWorkspace: "a/w1",
  } });
  expect(JSON.stringify(apps.calls)).not.toMatch(/invoice|Priya|money|Engineering/);
  expect(sdk.mini.ui.toast).toHaveBeenCalledWith(expect.stringMatching(/^Added to Design review, /), "Undo");
});
