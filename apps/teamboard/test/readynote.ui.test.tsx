// @vitest-environment happy-dom
// The task sheet of a team board: what a teammate asked to be looked at, "Looks good" in one press, and who has said so.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { BoardData, Comment, Task } from "../src/core";
import type { BoardApi } from "../src/portal";

const sdk = vi.hoisted(() => ({ mini: { context: { account: "acct", org: "acct/org_1", workspace: "acct/ws_1", project: "acct/prj_1" }, view: { id: "main" }, kv: { get: async () => undefined, set: async () => {} },
  ui: { toast() {}, toastError() {}, openView() {} }, on: () => () => {}, onActive: () => () => {}, call: async () => ({}), portal: { request: async () => ({}) } } }));
vi.mock("@mini/sdk", async (original) => ({ ...(await original<object>()), mini: sdk.mini }));
import { TaskSheet } from "../src/TaskSheet";

const must = <T,>(v: T | null | undefined, what = "that"): T => { if (v == null) throw new Error(`not on the page: ${what}`); return v; };
const root = document.createElement("div");
document.body.append(root);
const people = ["me", "ben", "cy"].map((id) => ({ id: `u-${id}`, name: id.charAt(0).toUpperCase() + id.slice(1), email: `${id}@x.test`, role: "member" }));
const task = (id: string, o: Partial<Task> = {}): Task => ({ id, boardId: "b1", workspaceId: "ws_1", projectId: "prj_1", title: `Task ${id}`, notes: "", column: "review", order: 0, due: null, labels: [], fields: {},
  assignee: null, assigneeLabel: null, createdBy: { id: "u-me", name: "Me" }, via: null, createdAt: 1, updatedAt: 1, commentCount: 0, ...o });
const data = (tasks: Task[], o: Partial<BoardData["board"]> = {}, write = true): BoardData => ({
  board: { id: "b1", orgId: "org_1", workspaceId: "ws_1", projectId: "prj_1", workspace: { id: "ws_1", name: "Studio" }, project: { id: "prj_1", name: "Launch" }, fields: [], cardFields: [],
    columns: [{ id: "todo", name: "To do" }, { id: "doing", name: "Doing" }, { id: "review", name: "Review" }, { id: "done", name: "Done" }], ...o },
  tasks, people, can: { write, delete: false, columns: false },
});
const said = (o: Partial<Comment>): Comment => ({ id: "c1", taskId: "t", author: { id: "u-ben", name: "Ben" }, via: null, body: "Hello", createdAt: Date.now() - 7_200_000, ...o });

let comments: Record<string, Comment[]>, posts: [string, string, string | undefined][], post: (id: string, body: string) => Promise<Comment>;
beforeEach(() => {
  comments = {}; posts = [];
  post = async (id, body) => said({ id: `n${posts.length}`, taskId: id, body, author: { id: "u-me", name: "Me" }, createdAt: Date.now() });
});
afterEach(async () => { await act(() => render(null, root)); });
const api = () => ({
  comments: async (id: string) => comments[id] ?? [], botMembers: async () => [],
  addComment: async (id: string, body: string, _via?: string, parent?: string) => { posts.push([id, body, parent]); const c = await post(id, body); comments[id] = [...(comments[id] ?? []), c]; return c; },
}) as unknown as BoardApi;
const show = async (t: Task, d: BoardData) => {
  await act(async () => render(<TaskSheet key={t.id} task={t} data={d} meId="u-me" api={api()} today="2026-12-24" agents={[]} onClose={() => {}} onSaved={() => {}} onCommented={() => {}} onDeleted={() => {}} />, root));
  await act(async () => { await new Promise((r) => setTimeout(r, 15)); });
};
const button = (label: string) => [...root.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === label);
const press = async (label: string) => { await act(async () => must(button(label), label).click()); await act(async () => { await new Promise((r) => setTimeout(r, 5)); }); };
const note = () => root.querySelector<HTMLElement>(".done-note");
const lines = () => [...root.querySelectorAll(".look-said")].map((e) => e.textContent?.replace(/ · .*/, "").trim());
const ask = (body = "Ready for review. @{u-me}\nOnly the numbers", o: Partial<Comment> = {}) => said({ id: "ask", body, ...o });
const GOOD = "Looks good, tell Ben";

it("says that it looks good under what was asked, once, and keeps the task where it is", async () => {
  const t = task("t");
  comments.t = [ask()];
  await show(t, data([t]));
  expect(note()?.getAttribute("aria-label")).toBe("What to look at");
  must(button(GOOD)).focus();
  await act(async () => { const b = must(button(GOOD)); b.click(); b.click(); });
  await act(async () => { await new Promise((r) => setTimeout(r, 15)); });
  expect(posts).toEqual([["t", "Looks good. @{u-ben}", "ask"]]);
  expect(button(GOOD)).toBeUndefined();
  expect(lines()).toEqual(["You said it looks good"]);
  expect(document.activeElement?.textContent).toMatch(/^ ?You said it looks good/);
  await vi.waitFor(() => expect(root.querySelector(".cm-list")?.textContent).toContain("Looks good."));
});

it("offers it for a request without words too, and only to the person who was asked", async () => {
  const t = task("t");
  comments.t = [ask("Ready for review. @{u-me}")];
  await show(t, data([t]));
  expect(note()?.getAttribute("aria-label")).toBe("Ready for you to look at");
  expect(button(GOOD)).toBeDefined();
  await act(() => render(null, root));
  comments.t = [ask("Ready for review. @{u-cy}\nOnly the numbers")];
  await show(t, data([t]));
  expect(note()?.textContent).toContain("Only the numbers");
  expect(button(GOOD)).toBeUndefined();
  await act(() => render(null, root));
  comments.t = [ask("Ready for review. @{u-cy}")];
  await show(t, data([t]));
  expect(note()).toBeNull();
});

it("shows whoever asked that a teammate said so, each once, and asks again after a new request", async () => {
  const t = task("t"), me = { id: "u-me", name: "Me" }, cy = { id: "u-cy", name: "Cy" };
  comments.t = [ask("Ready for review. @{u-cy}", { author: me, createdAt: 10 }), said({ id: "l1", author: cy, body: "Looks good. @{u-me}", createdAt: 20 }), said({ id: "l2", author: cy, body: "Looks good.", createdAt: 30 }),
    said({ id: "x", author: { id: "u-ben", name: "Ben" }, body: "Looks good to me but wait", createdAt: 40 })];
  await show(t, data([t]));
  expect(note()?.getAttribute("aria-label")).toBe("Ready for review");
  expect(lines()).toEqual(["Cy said it looks good"]);
  await act(() => render(null, root));
  comments.t = [ask(undefined, { createdAt: 10 }), said({ id: "l1", author: me, body: "Looks good. @{u-ben}", createdAt: 20 }), ask("Ready for review. @{u-me}\nThe new page", { id: "ask2", createdAt: 30 })];
  await show(t, data([t]));
  expect(lines()).toEqual([]);
  expect(button(GOOD)).toBeDefined();
});

it("says why it was refused, sends no second one when it may have arrived, and offers nothing to someone who can only read", async () => {
  const t = task("t");
  comments.t = [ask()];
  post = async () => { throw Object.assign(new Error("Too many comments."), { code: "forbidden" }); };
  await show(t, data([t]));
  await press(GOOD);
  expect(note()?.querySelector('[role="alert"]')?.textContent).toBe("Too many comments.");
  // It was posted, but the answer got lost: the comments show it.
  post = async (id, body) => { comments[id]?.push(said({ id: "n", taskId: id, body, author: { id: "u-me", name: "Me" }, createdAt: Date.now() })); throw new Error("network"); };
  await press(GOOD);
  expect(lines()).toEqual(["You said it looks good"]);
  await act(() => render(null, root));
  comments.t = [ask()];
  await show(t, data([t], {}, false));
  expect(note()?.textContent).toContain("Only the numbers");
  expect(button(GOOD)).toBeUndefined();
});

it("goes when the task leaves Review", async () => {
  const t = task("t", { column: "doing" });
  comments.t = [ask()];
  await show(t, data([t]));
  expect(note()).toBeNull();
});
