// @vitest-environment happy-dom
// The task sheet of a team board: what was done, who has a blocker and one question to them, and what waits on the task.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { BoardData, Comment, Task } from "../src/core";
import type { BoardApi } from "../src/portal";

const sdk = vi.hoisted(() => ({ mini: { context: { account: "acct", org: "acct/org_1", workspace: "acct/ws_1", project: "acct/prj_1" }, view: { id: "main" }, kv: { get: async () => undefined, set: async () => {} },
  ui: { toast() {}, toastError() {}, openView() {} }, on: () => () => {}, onActive: () => () => {}, call: async () => ({}), portal: { request: async () => ({}) } } }));
vi.mock("@mini/sdk", async (original) => ({ ...(await original<object>()), mini: sdk.mini }));
import { BlockedMoveDialog } from "../src/Blocked";
import { TaskSheet } from "../src/TaskSheet";
import { holderSays } from "../src/TaskWaits";

const must = <T,>(v: T | null | undefined, what = "that"): T => { if (v == null) throw new Error(`not on the page: ${what}`); return v; };
const root = document.createElement("div");
document.body.append(root);
const people = ["me", "ben", "cy"].map((id) => ({ id: `u-${id}`, name: id.charAt(0).toUpperCase() + id.slice(1), email: `${id}@x.test`, role: "member" }));
const task = (id: string, o: Partial<Task> = {}): Task => ({ id, boardId: "b1", workspaceId: "ws_1", projectId: "prj_1", title: `Task ${id}`, notes: "", column: "doing", order: 0, due: null, labels: [], fields: {},
  assignee: null, assigneeLabel: null, createdBy: { id: "u-me", name: "Me" }, via: null, createdAt: 1, updatedAt: 1, commentCount: 0, ...o });
const has = (who: string) => ({ assignee: `user:u-${who}` as Task["assignee"], assigneeLabel: who });
const data = (tasks: Task[], o: Partial<BoardData["board"]> = {}, write = true): BoardData => ({
  board: { id: "b1", orgId: "org_1", workspaceId: "ws_1", projectId: "prj_1", workspace: { id: "ws_1", name: "Studio" }, project: { id: "prj_1", name: "Launch" }, fields: [], cardFields: [],
    columns: [{ id: "todo", name: "To do" }, { id: "doing", name: "Doing" }, { id: "done", name: "Done" }], ...o },
  tasks, people, can: { write, delete: false, columns: false },
});
const said = (o: Partial<Comment>): Comment => ({ id: "c1", taskId: "t", author: { id: "u-ben", name: "Ben" }, via: null, body: "Hello", createdAt: Date.now() - 7_200_000, ...o });

let comments: Record<string, Comment[]>, posts: [string, string][], post: (id: string, body: string) => Promise<Comment>;
const opened = vi.fn();
beforeEach(() => {
  comments = {}; posts = [];
  post = async (id, body) => said({ id: `n${posts.length}`, taskId: id, body, author: { id: "u-me", name: "Me" }, createdAt: Date.now() });
});
afterEach(async () => { await act(() => render(null, root)); opened.mockReset(); });
const api = () => ({
  comments: async (id: string) => comments[id] ?? [], botMembers: async () => [],
  addComment: async (id: string, body: string) => { posts.push([id, body]); const c = await post(id, body); comments[id] = [...(comments[id] ?? []), c]; return c; },
}) as unknown as BoardApi;
const show = async (t: Task, d: BoardData) => {
  await act(async () => render(<TaskSheet key={t.id} task={t} data={d} meId="u-me" api={api()} today="2026-12-24" agents={[]} onClose={() => {}} onSaved={() => {}} onCommented={() => {}} onDeleted={() => {}} onOpenTask={opened} />, root));
  await act(async () => { await new Promise((r) => setTimeout(r, 15)); });
};
const button = (label: string) => [...root.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === label);
const press = async (label: string) => { await act(async () => must(button(label), label).click()); await act(async () => { await new Promise((r) => setTimeout(r, 5)); }); };
const box = () => root.querySelector<HTMLInputElement>(".dep-ask-form input");
const type = async (value: string) => { const b = must(box(), "the question"); await act(async () => { b.value = value; b.dispatchEvent(new Event("input", { bubbles: true })); }); };
const who = () => [...root.querySelectorAll(".dep-who")].map((e) => e.textContent?.replace(/\s+/g, " ").trim());
// Questions are remembered for as long as the page is open, so each test asks about blockers of its own.
const on = (...ids: string[]) => ({ blockedBy: ids.map((id) => ({ id, title: `Task ${id}` })), blocked: true });

it("says who has each blocker, offers to ask only somebody else of the board, and stays quiet about one that cannot be read", async () => {
  const t = task("t", { blockedBy: [...on("a1", "a2", "a3", "a4", "hidden").blockedBy, { id: "a5", title: "Task a5", done: true }], blocked: true });
  await show(t, data([t, task("a1", has("ben")), task("a2"), task("a3", has("me")), task("a4", { assignee: "bot:u-ben/x" as Task["assignee"], assigneeLabel: "Helper" }), task("a5", { ...has("cy"), column: "done" })]));
  expect(who()).toEqual(["Ben has itAsk Ben", "Nobody has it yet", "You have it", "Helper has it"]);
});

it("asks on the blocker's own task, naming the waiting one, says so and cannot be sent twice, also from a new sheet", async () => {
  const t = task("t", { title: "Release", ...on("b1") }), d = data([t, task("b1", has("ben"))]);
  await show(t, d);
  await press("Ask Ben about Task b1");
  expect(document.activeElement).toBe(box());
  expect(must(button("Send to Ben")).disabled).toBe(true);
  await type("When is it ready?");
  await act(async () => { const b = must(button("Send to Ben")); b.click(); b.click(); });
  await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
  expect(posts).toEqual([["b1", "@{u-ben} When is it ready?\nAsked about: Release"]]);
  expect(who()[0]).toMatch(/^Ben has it Asked Ben /);
  expect(document.activeElement?.className).toBe("dep-asked");
  await act(() => render(null, root));
  await show(t, d);
  expect(who()[0]).toMatch(/Asked Ben /);
  expect(button("Ask Ben about Task b1")).toBeUndefined();
  // it is with somebody else now, who was not asked
  await show(t, data([t, task("b1", has("cy"))]));
  expect(button("Ask Cy about Task b1")).toBeDefined();
});

it("keeps the question when it is refused, and when the sheet is closed half way", async () => {
  const t = task("t", on("c1")), d = data([t, task("c1", has("ben"))]);
  await show(t, d);
  await press("Ask Ben about Task c1");
  await type("Any news?");
  post = async () => { throw Object.assign(new Error("You can only read this."), { code: "forbidden" }); };
  await press("Send to Ben");
  expect(root.querySelector('.dep-ask-form [role="alert"]')?.textContent).toBe("You can only read this.");
  expect(who()[0]).not.toContain("Asked");
  await act(() => render(null, root));
  await show(t, d);
  expect(box()?.value).toBe("Any news?");
  expect(document.activeElement).not.toBe(box()); // a new sheet does not start in it
});

it("looks for a question whose answer was lost before it sends it again", async () => {
  const t = task("t", on("d1"));
  await show(t, data([t, task("d1", has("ben"))]));
  await press("Ask Ben about Task d1");
  await type("Any news?");
  post = async () => { throw Object.assign(new Error("gone"), { code: "timeout" }); };
  await press("Send to Ben");
  expect(root.querySelector(".dep-ask-form")?.textContent).toContain("did not confirm");
  expect(box()?.readOnly).toBe(true);
  comments.d1 = [said({ taskId: "d1", author: { id: "u-me", name: "Me" }, body: must(posts[0])[1], createdAt: Date.now() })];
  await press("Try again");
  expect(posts).toHaveLength(1);
  expect(who()[0]).toContain("Asked Ben");
});

it("closes the question with Escape and keeps the sheet", async () => {
  const t = task("t", on("e1"));
  await show(t, data([t, task("e1", has("ben"))]));
  await press("Ask Ben about Task e1");
  await act(async () => { must(box()).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
  expect(box()).toBeNull();
  expect(root.querySelector("#ts-col")).not.toBeNull();
  expect(document.activeElement).toBe(button("Ask Ben about Task e1"));
});

it("shows a viewer who has a blocker and what waits, with nothing to send; a personal board shows neither", async () => {
  const t = task("t", on("f1")), rows = [t, task("f1", has("ben")), task("w", { ...on("t"), ...has("cy") })];
  await show(t, data(rows, {}, false));
  expect(who()).toEqual(["Ben has it"]);
  expect(root.querySelector(".waits-on")?.textContent).toBe("Waiting on thisTask wCy has it");
  await act(() => render(null, root));
  await show(t, data(rows, { personal: true }));
  expect(who()).toEqual([]);
  expect(root.querySelector(".waits-on")).toBeNull();
});

it("lists the open tasks that wait on this one and opens them, and nothing when there are none", async () => {
  const t = task("t"), many = Array.from({ length: 8 }, (_, i) => task(`w${i}`, on("t")));
  await show(t, data([t, ...many, task("gone", { ...on("t"), column: "done" })]));
  const rows = () => root.querySelectorAll(".waits-on li");
  expect(rows()).toHaveLength(5);
  await press("Show 3 more");
  expect(rows()).toHaveLength(8);
  await press("Task w7");
  expect(opened).toHaveBeenCalledWith("w7");
  await act(() => render(null, root));
  await show(t, data([t]));
  expect(root.querySelector(".waits-on")).toBeNull();
});

it("shows the newest finished note of a task in Done, with who and when, and not elsewhere", async () => {
  comments.t = [said({ id: "1", body: "Finished. @{u-me}\nThe first try", createdAt: 1 }), said({ id: "2", body: "Finished. @{u-me}\nShipped, see https://x.test/log" }), said({ id: "3", body: "Thanks", createdAt: Date.now() })];
  const t = task("t", { column: "done" });
  await show(t, data([t]));
  const note = must(root.querySelector(".done-note"));
  expect(note.querySelector("h3")?.textContent).toBe("What was done");
  expect(note.querySelector(".done-note-words")?.textContent).toBe("Shipped, see https://x.test/log");
  expect(note.querySelector(".done-note-by")?.textContent).toMatch(/^ ?Ben · 2 ?h/);
  await act(() => render(null, root));
  const back = task("t", { column: "doing" });
  await show(back, data([back]));
  expect(root.querySelector(".done-note")).toBeNull();
});

it("folds a long note, and shows none for a bot's comment or one without words", async () => {
  const t = task("t", { column: "done" });
  comments.t = [said({ body: `Finished. @{u-me}\n${"word ".repeat(200)}` })];
  await show(t, data([t]));
  expect(root.querySelector(".done-note-words")?.hasAttribute("data-cut")).toBe(true);
  await press("Show all");
  expect(root.querySelector(".done-note-words")?.hasAttribute("data-cut")).toBe(false);
  for (const c of [said({ body: "Finished. @{u-me}" }), said({ body: "Finished.\nAll", from: "bot:u-ben/x" as Comment["from"] })]) {
    await act(() => render(null, root));
    comments.t = [c];
    await show(t, data([t]));
    expect(root.querySelector(".done-note")).toBeNull();
  }
});

it("names who has the work in the dialog that says why a card stays", async () => {
  const d = data([task("a", has("ben")), task("b")]);
  await act(async () => render(<BlockedMoveDialog title="Release" columnName="Doing" blockers={[{ id: "a", title: "Task a" }, { id: "b", title: "Task b" }, { id: "x", title: "Elsewhere" }]} holder={holderSays(d, "u-me")} onCancel={() => {}} />, root));
  expect([...root.querySelectorAll(".gate-list li")].map((l) => l.textContent)).toEqual(["Task a · Ben has it", "Task b · Nobody has it yet", "Elsewhere"]);
});
