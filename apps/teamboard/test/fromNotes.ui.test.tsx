// @vitest-environment happy-dom
// "From your notes: Design review" on a decision: asked of Notes only for a decision and only while Notes is here, one line that
// opens the note, and nothing at all when there is no answer.
import { act } from "preact/test-utils";
import { render } from "preact";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { moment } from "./freshAsks";
import type { BoardData, Task } from "../src/core";
import { boardApi, type PortalClient } from "../src/portal";

const apps = vi.hoisted(() => ({ here: [] as string[], calls: [] as { action: string; input: unknown }[] }));
const sdk = vi.hoisted(() => ({ mini: {
  on: () => () => {}, onActive: () => () => {}, kv: { get: async () => undefined, set: async () => {}, compareExchange: async () => true },
  cap: async (_c: string, op: string) => (op === "list" ? { actions: apps.here.map((id) => ({ id })) } : {}),
  invoke: vi.fn(), portal: { request: vi.fn() }, context: { account: "a", org: "a/o", workspace: "a/w1" }, ui: { openView: vi.fn(), toast: vi.fn(), toastError: vi.fn() },
} }));
vi.mock("@mini/sdk", async (orig) => ({ ...(await orig<object>()), mini: sdk.mini }));
import { TaskSheet } from "../src/TaskSheet";

const task: Task = {
  id: "t1", boardId: "b1", workspaceId: "w1", projectId: null, title: "Open on Saturdays", notes: "Decided on Dec 24 in Design review",
  column: "todo", order: 0, assignee: null, assigneeLabel: null, due: null, labels: ["Decision"], fields: {},
  createdBy: { id: "p", name: "Priya" }, via: null, createdAt: 1, updatedAt: 1, commentCount: 0,
};
const data: BoardData = {
  board: { id: "b1", workspaceId: "w1", workspace: { id: "w1", name: "Engineering" }, project: null, fields: [], cardFields: [], columns: [{ id: "todo", name: "To do" }] },
  can: { write: false, delete: false, columns: false }, tasks: [task], people: [],
};
const root = document.createElement("div");
document.body.append(root);
const calm = async () => { for (let i = 0; i < 3; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
import { readFromNote } from "../src/FromNotes";
const SOURCE = "notes.board.source.v1";
let answer: unknown;
const show = async (over: Partial<Task> = {}) => {
  const t = { ...task, ...over };
  const request = async (_m: string, path: string) => (path.endsWith("/comments") ? { comments: [] } : path.endsWith("/bots/members") ? { members: [] } : path.endsWith("/decision") ? { decision: null, current: null, versions: [], reviewedWork: [], canSuggest: false } : { task: t });
  const api = boardApi({ request: request as PortalClient["request"] }, { account: "a", org: "a/o", workspace: "a/w1" });
  await act(async () => { render(<TaskSheet task={t} data={{ ...data, tasks: [t] }} meId="p" api={api} today="2026-12-24" agents={[]} onClose={() => {}} onSaved={() => {}} onCommented={() => {}} onDeleted={() => {}} />, root); });
  await calm();
};
const line = () => root.querySelector(".from-notes");

beforeEach(() => {
  apps.here = [SOURCE]; apps.calls = []; answer = { status: "ok", output: { note: { noteId: "n_1", title: "Design review, 24 December 2026" } } };
  sdk.mini.ui.openView.mockClear();
  sdk.mini.invoke.mockImplementation(async (action: string, input: unknown) => { apps.calls.push({ action, input }); return answer; });
});
afterEach(() => act(() => render(null, root)));

it("says which note of the person's a decision is from, and opens it", async () => {
  await show();
  expect(line()?.textContent).toBe("From your notes: Design review, 24 December 2026");
  expect(apps.calls).toEqual([{ action: SOURCE, input: { task: "t1", expectedWorkspace: "a/w1" } }]);
  await act(async () => { line()?.querySelector("button")?.click(); });
  expect(sdk.mini.ui.openView).toHaveBeenCalledWith({ app: "dev.mini.notes", view: "main", params: { noteId: "n_1" } });
});
it("asks nothing for a task that is no decision, or without a Notes that can say", async () => {
  await show({ labels: ["money"] });
  expect(line()).toBeNull();
  act(() => render(null, root));
  apps.here = []; moment();
  await show();
  expect(line()).toBeNull();
  expect(apps.calls).toEqual([]);
});
it("shows nothing when Notes has no such note, refuses or answers oddly", async () => {
  for (const a of [{ status: "ok", output: {} }, { status: "denied", error: { code: "forbidden", message: "no" } }, { status: "ok", output: { note: { noteId: "../x", title: "X" } } }]) {
    answer = a;
    await show();
    expect(line()).toBeNull();
    act(() => render(null, root));
  }
  expect(readFromNote({ note: { noteId: "n_1", title: "  " } })).toBeNull();
  expect(readFromNote(null)).toBeNull();
});
