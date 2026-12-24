// @vitest-environment happy-dom
// The task sheet, for whoever asked something and heard nothing: who has not answered, one press that reminds them, and asking somebody else.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { askHowBody, askedBody, handoverBody, looksGoodBody, readyBody, remindBody, takeBody } from "@mini/briefs/handover";
import { forgetAnswers } from "@mini/briefs/answer-store";
import type { BoardData, Comment, Task } from "../src/core";
import type { BoardApi } from "../src/portal";

vi.mock("@mini/sdk", async (original) => ({ ...(await original<object>()), mini: { context: { account: "acct", org: "acct/org_1", workspace: "acct/ws_1", project: "acct/prj_1" }, view: { id: "main" }, kv: { get: async () => undefined, set: async () => {} },
  ui: { toast() {}, toastError() {}, openView() {} }, on: () => () => {}, onActive: () => () => {}, call: async () => ({}), portal: { request: async () => ({}) } } }));
import { TaskSheet } from "../src/TaskSheet";

const root = document.createElement("div");
document.body.append(root);
const must = <T,>(v: T | null | undefined, what = "that"): T => { if (v == null) throw new Error(`not on the page: ${what}\n${root.textContent}`); return v; };
const DAY = 86_400_000, me = "u-me", ben = "u-ben", cy = "u-cy";
const roles: Record<string, string> = {}, names: Record<string, string> = { [me]: "Me", [ben]: "Ben", [cy]: "Cy" };
let task: Task, comments: Comment[], posts: [string, string | undefined][], onPost: () => "lost" | undefined, asked: number;
const base = (o: Partial<Task> = {}): Task => ({ id: "t", boardId: "b1", workspaceId: "ws_1", projectId: "prj_1", title: "Menu", notes: "", column: "review", order: 0, due: null, labels: [], fields: {},
  assignee: `user:${me}` as Task["assignee"], assigneeLabel: "Me", createdBy: { id: me, name: "Me" }, via: null, createdAt: 1, updatedAt: 1, commentCount: 0, ...o });
const say = (who: string, body: string, days = 0) => { const c: Comment = { id: `c${comments.length + 1}`, taskId: "t", author: { id: who, name: names[who] ?? "Somebody" }, via: null, body, createdAt: Date.now() - days * DAY }; comments.push(c); return c; };
const api = {
  task: async () => ({ task, comments: structuredClone(comments) }), comments: async () => structuredClone(comments), botMembers: async () => [],
  addComment: async (_id: string, body: string, _via?: string, parent?: string) => { const how = onPost(); posts.push([body, parent]); const c = say(me, body); if (how) throw new Error("network"); return c; },
} as unknown as BoardApi;
const settle = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 4)); }); };
const show = async (write = true) => {
  const people = Object.entries(names).map(([id, name]) => ({ id, name, email: "", role: roles[id] ?? "member" }));
  const data = { board: { id: "b1", orgId: "org_1", workspaceId: "ws_1", projectId: "prj_1", workspace: { id: "ws_1", name: "Studio" }, project: { id: "prj_1", name: "Launch" }, fields: [], cardFields: [],
    columns: [{ id: "todo", name: "To do" }, { id: "review", name: "Review" }, { id: "done", name: "Done" }] }, tasks: [task], people, can: { write, delete: false, columns: false } } as BoardData;
  await act(async () => { render(null, root); });
  await act(async () => render(<TaskSheet task={task} data={data} meId={me} api={api} today="2026-12-24" agents={[]} onClose={() => {}} onSaved={() => {}} onCommented={() => { asked++; }} onDeleted={() => {}} />, root));
  await settle();
};
const button = (label: string) => [...document.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === label);
const press = async (label: string) => { await act(async () => must(button(label), label).click()); await settle(); };
const row = () => root.querySelector(".rm")?.textContent ?? "";
const choose = async (name: string) => { const o = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find((x) => x.textContent?.trim() === name); await act(async () => must(o, name).click()); await settle(); };

beforeEach(() => { forgetAnswers(); for (const k of Object.keys(roles)) delete roles[k]; task = base(); comments = []; posts = []; onPost = () => undefined; asked = 0; });
afterEach(async () => { await act(() => render(null, root)); });

it("says that nobody looked yet after a while, and reminds them once with one press", async () => {
  const ask = say(me, readyBody(ben, "Only the prices"), 9);
  await show();
  expect(row()).toContain("Ben has not looked yet. Asked on ");
  must(button("Remind Ben")).focus();
  await act(async () => { const b = must(button("Remind Ben")); b.click(); b.click(); });
  await settle();
  expect(posts).toEqual([[remindBody(ben, "look"), ask.id]]);
  expect(row()).toContain("Reminded today");
  expect(button("Remind Ben")).toBeUndefined();
  expect(document.activeElement?.classList.contains("rm")).toBe(true);
  // Opened again, also without anything kept here.
  forgetAnswers();
  await show();
  expect(row()).toContain("Reminded today");
  expect(button("Remind Ben")).toBeUndefined();
});

it("says nothing while the ask is new, once it is answered, to anybody else, or when the task left review", async () => {
  say(me, readyBody(ben), 0);
  await show();
  expect(row()).toBe("");
  comments = []; say(me, readyBody(ben), 9); say(ben, "I will look tomorrow", 1);
  await show();
  expect(row()).toBe("");
  comments = []; say(cy, readyBody(ben, "The prices"), 9);
  await show();
  expect(row()).toBe("");
  comments = []; say(me, readyBody(ben), 9); task = base({ column: "todo" });
  await show();
  expect(row()).toBe("");
});

it("offers nothing to press to somebody who may only read, and nobody to remind who left the board", async () => {
  say(me, readyBody(ben), 9);
  await show(false);
  expect(row()).toContain("Ben has not looked yet");
  expect([button("Remind Ben"), button("Ask somebody else…")]).toEqual([undefined, undefined]);
  comments = []; say(me, readyBody("u-gone"), 9);
  await show();
  expect(row()).toContain("A teammate has not looked yet");
  expect(root.querySelectorAll(".rm button")).toHaveLength(1);
});

it("sends nothing when they answered a moment ago or the task moved on, and does not claim a reminder that was refused or lost", async () => {
  say(me, readyBody(ben), 9);
  await show();
  say(ben, looksGoodBody(me));
  await press("Remind Ben");
  expect(posts).toEqual([]);
  expect(root.textContent).toContain("Ben said it looks good");
  comments = []; say(me, readyBody(ben), 9);
  await show();
  task = base({ column: "done" });
  await press("Remind Ben");
  expect(root.querySelector('.rm [role="alert"]')?.textContent).toBe("This task is not in review any more, so Ben was not reminded.");
  task = base();
  onPost = () => { throw Object.assign(new Error("You can no longer comment here."), { code: "forbidden", status: 403 }); };
  await press("Remind Ben");
  expect(row()).toContain("Not sent.");
  expect(row()).not.toContain("Reminded");
  onPost = () => "lost";
  await press("Remind Ben");
  expect(posts).toHaveLength(1);
  expect(row()).toContain("Reminded today");
});

it("asks somebody else with the same words, once, and then waits for them", async () => {
  say(me, readyBody(ben, "Only the prices"), 9);
  await show();
  await press("Ask somebody else…");
  await act(async () => must(root.querySelector<HTMLElement>(".rm-else .mini-listbox")).click());
  expect([...document.querySelectorAll('[role="option"]')].map((o) => o.textContent?.trim())).toEqual(["Cy"]);
  await choose("Cy");
  expect(root.querySelector(".rm-else")?.textContent).toContain("Cy will be told, with the same words.");
  await act(async () => { const b = must(button("Ask Cy")); b.click(); b.click(); });
  await settle();
  expect(posts).toEqual([[readyBody(cy, "Only the prices"), undefined]]);
  expect(row()).toBe("");
  expect(root.querySelector(".done-note")?.textContent).toContain("Only the prices");
});

it("asks nobody else when the first one answered meanwhile", async () => {
  say(me, readyBody(ben), 9);
  await show();
  await press("Ask somebody else…");
  await act(async () => must(root.querySelector<HTMLElement>(".rm-else .mini-listbox")).click());
  await choose("Cy");
  say(ben, "The second price is wrong");
  await press("Ask Cy");
  expect(posts).toEqual([]);
});

it("reminds whoever was handed a task and never answered, and hands it to somebody else with the same words", async () => {
  task = base({ column: "todo", assignee: `user:${ben}` as Task["assignee"], assigneeLabel: "Ben", assignedBy: `user:${me}` as Task["assignedBy"] });
  const note = say(me, handoverBody(ben, { stands: "Half done", next: "Print it" }), 9);
  await show();
  expect(row()).toContain("Ben has not answered yet. Handed over on ");
  expect(button("Ask how it's going")).toBeUndefined(); // the same question, once
  await press("Hand over to somebody else…");
  expect([...document.querySelectorAll("textarea")].map((t) => t.value)).toEqual(expect.arrayContaining(["Half done", "Print it"]));
  await press("Cancel"); // nothing was typed, so nothing is asked
  expect(document.body.textContent).not.toContain("Discard your note?");
  await press("Remind Ben");
  expect(posts).toEqual([[remindBody(ben, "answer"), note.id]]);
  expect(row()).toContain("Reminded today");
  for (const said of [askHowBody(ben), takeBody(me)]) {
    comments = []; posts = []; forgetAnswers();
    say(me, handoverBody(ben, {}), 9); say(said === takeBody(me) ? ben : me, said);
    await show();
    expect(button("Remind Ben")).toBeUndefined();
  }
});

it("tells the person reminded so at the ask itself, which stands there once", async () => {
  say(ben, readyBody(me, "Only the prices"), 9); say(ben, remindBody(me, "look"));
  await show();
  expect(root.querySelectorAll(".done-note")).toHaveLength(1);
  expect(root.querySelector(".done-note-by")?.textContent).toContain("Reminded today");
  await press("Looks good, tell Ben");
  expect(root.querySelector(".done-note")?.textContent).not.toContain("Reminded");
  comments = []; posts = [];
  task = base({ column: "todo", assignedBy: `user:${ben}` as Task["assignedBy"] });
  say(ben, handoverBody(me, { next: "Print it" }), 9); say(ben, remindBody(me, "answer"));
  await show();
  expect(root.querySelectorAll(".ho-card")).toHaveLength(1);
  expect(root.querySelector(".ho-card")?.textContent).toContain("Reminded today.");
  await press("I have this");
  expect(root.querySelector(".ho")?.textContent).not.toContain("Reminded");
});

it("reminds an approver of a request that nobody decided: the only one at once, one of several by name", async () => {
  task = base({ column: "todo", risk: "high", approvalStatus: "pending" });
  const ask = say(me, askedBody("The price"), 9);
  await show();
  expect(row()).toContain("Nobody has decided yet. Asked on ");
  expect(root.querySelectorAll(".rm button")).toHaveLength(0); // nobody here is known to decide
  roles[cy] = "approver";
  await show();
  await press("Remind Cy");
  expect(posts).toEqual([[remindBody(cy, "decision"), ask.id]]);
  comments.pop(); posts = []; forgetAnswers(); roles[ben] = "admin";
  await show();
  await act(async () => must(root.querySelector<HTMLElement>(".rm .mini-listbox")).click());
  await choose("Ben");
  await press("Remind Ben");
  expect(posts).toEqual([[remindBody(ben, "decision"), ask.id]]);
  expect(row()).toContain("Reminded today");
  expect(root.querySelector(".rm .mini-listbox")).toBeNull();
});
