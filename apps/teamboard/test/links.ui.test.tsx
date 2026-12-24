// @vitest-environment happy-dom
// The task sheet: an address in the notes or in a comment opens with a press.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import type { BoardData, Comment, Task } from "../src/core";
import type { BoardApi } from "../src/portal";
import { TaskSheet } from "../src/TaskSheet";

vi.mock("@mini/sdk", async (original) => ({ ...(await original<object>()), mini: { on: () => () => {}, kv: { get: async () => undefined, set: async () => {} }, call: async () => ({}), context: { workspace: "local:w1" }, ui: { openView() {}, toast() {} } } }));

const task: Task = {
  id: "t1", boardId: "b1", workspaceId: "w1", projectId: null, title: "Plan the trip", notes: "", column: "todo", order: 0, assignee: null, assigneeLabel: null, due: null, labels: [], fields: {},
  createdBy: { id: "me", name: "You" }, via: null, createdAt: 1, updatedAt: 1, commentCount: 1,
};
const root = document.createElement("div");
document.body.append(root);
afterEach(() => { act(() => render(null, root)); });
const show = async (notes: string, comment = "", write = true) => {
  const t = { ...task, notes };
  const data: BoardData = { board: { id: "b1", workspace: null, project: null, fields: [], cardFields: [], columns: [{ id: "todo", name: "To do" }], personal: true }, can: { write, delete: write, columns: false }, tasks: [t], people: [{ id: "u1", name: "Ana", email: "", role: "member" }] } as BoardData;
  const comments: Comment[] = comment ? [{ id: "c1", taskId: "t1", author: { id: "me", name: "You" }, via: null, body: comment, createdAt: 1 }] : [];
  await act(async () => { render(<TaskSheet task={t} data={data} meId="me" api={{ comments: async () => comments } as unknown as BoardApi} today="2026-12-03" agents={[]} onClose={() => {}} onSaved={() => {}} onCommented={() => {}} onDeleted={() => {}} />, root); });
  await act(async () => { await new Promise((r) => setTimeout(r, 5)); });
};
const list = () => root.querySelector<HTMLElement>('[aria-label="Links in these notes"]');
const links = () => [...(list()?.querySelectorAll("a") ?? [])];

it("lists the addresses in the notes, follows the notes as they are typed, and shows nothing without any", async () => {
  await show("Tickets: https://rail.example.com/booking/42.");
  expect(links().map((a) => [a.textContent, a.href, a.target, a.rel])).toEqual([["rail.example.com/booking/42", "https://rail.example.com/booking/42", "_blank", "noopener noreferrer"]]);
  const notes = root.querySelector<HTMLTextAreaElement>("#ts-notes");
  if (!notes) throw new Error("no notes");
  await act(async () => { notes.value = "No links now"; notes.dispatchEvent(new Event("input", { bubbles: true })); });
  expect(list()).toBeNull();
});

it("folds a long list, and works for someone who can only read the task", async () => {
  await show([1, 2, 3, 4, 5, 6].map((n) => `https://example.com/${n}`).join("\n"), "", false);
  expect(links()).toHaveLength(4);
  const more = list()?.querySelector("button");
  expect([more?.textContent, more?.getAttribute("aria-expanded")]).toEqual(["Show 2 more", "false"]);
  await act(async () => { more?.click(); });
  expect(links()).toHaveLength(6);
});

it("opens an address in a comment, beside its mentions", async () => {
  await show("", "@{u1} the map is at https://maps.example.com/x, thanks");
  const body = root.querySelector(".cm-body");
  expect(body?.textContent).toBe("@Ana the map is at https://maps.example.com/x, thanks");
  expect(body?.querySelector("a")?.getAttribute("href")).toBe("https://maps.example.com/x");
  expect(list()).toBeNull();
});
