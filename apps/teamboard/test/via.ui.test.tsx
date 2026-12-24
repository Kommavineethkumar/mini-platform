// @vitest-environment happy-dom
// A task or a comment another app wrote for you says which app by its name, not by its id.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import type { BoardData, Comment, Task } from "../src/core";
import type { BoardApi } from "../src/portal";
import { TaskSheet } from "../src/TaskSheet";

vi.mock("@mini/sdk", async (original) => ({ ...(await original<object>()), mini: { on: () => () => {}, onActive: () => () => {}, visible: true, kv: { get: async () => undefined, set: async () => {} }, call: async () => ({}), context: { workspace: "local:w1" }, ui: { openView() {}, toast() {} } } }));

const root = document.createElement("div");
document.body.append(root);
afterEach(() => { act(() => render(null, root)); });

const show = async (via: string | null, commentVia: string | null, personal: boolean) => {
  const task: Task = {
    id: "t1", boardId: "b1", workspaceId: "w1", projectId: null, title: "Ask Priya for the venue contract", notes: "", column: "todo", order: 0, assignee: null, assigneeLabel: null, due: null, labels: [], fields: {},
    createdBy: { id: "me", name: "You" }, via, createdAt: 1, updatedAt: 1, commentCount: 1,
  };
  const data = { board: { id: "b1", workspace: null, project: null, fields: [], cardFields: [], columns: [{ id: "todo", name: "To do" }], personal }, can: { write: true, delete: true, columns: false }, tasks: [task], people: [] } as unknown as BoardData;
  const comments: Comment[] = [{ id: "c1", taskId: "t1", author: { id: "me", name: "You" }, via: commentVia, body: "Sent", createdAt: 1 }];
  await act(async () => { render(<TaskSheet task={task} data={data} meId="me" api={{ comments: async () => comments, botMembers: async () => [] } as unknown as BoardApi} today="2026-12-03" agents={[]} onClose={() => {}} onSaved={() => {}} onCommented={() => {}} onDeleted={() => {}} />, root); });
  await act(async () => { await new Promise((r) => setTimeout(r, 30)); });
};

for (const personal of [true, false]) {
  it(`names the app on a ${personal ? "personal" : "team"} board, with its id only on hover`, async () => {
    await show("dev.mini.checkin", "dev.mini.schedule", personal);
    expect(root.textContent).toContain("from Check-ins");
    expect(root.querySelector(".cm-head")?.textContent).toContain("from Schedule");
    expect(root.textContent).not.toContain("dev.mini.");
    expect(root.querySelector('[title="dev.mini.checkin"]')?.textContent).toBe("from Check-ins");
  });
}

it("an app from someone else never reads as one of Mini's, and an agent keeps its own name", async () => {
  await show("com.acme.notes", "Claude Code", true);
  expect(root.textContent).toContain("from Notes (not from Mini)");
  expect(root.querySelector(".cm-head")?.textContent).toContain("via Claude Code");
});
