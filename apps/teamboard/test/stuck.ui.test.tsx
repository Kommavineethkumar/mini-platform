// @vitest-environment happy-dom
// Saying how it goes without being asked, and help for somebody who is stuck: each person has a sheet of their own over the same comments.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { BoardData, Comment, Task } from "../src/core";
import type { BoardApi, TaskPatch } from "../src/portal";

const sdk = vi.hoisted(() => ({ toasts: [] as string[], said: [] as string[], mini: { visible: true, context: { account: "acct", org: "acct/org_1", workspace: "acct/ws_1", project: "acct/prj_1" }, view: { id: "main" }, kv: { get: async () => undefined, set: async () => {} },
  ui: { toast(m: string) { sdk.said.push(m); }, toastError(m: string) { sdk.toasts.push(m); }, openView() {} }, on: () => () => {}, onActive: () => () => {}, call: async () => ({}), portal: { request: async () => ({}) } } }));
vi.mock("@mini/sdk", async (original) => ({ ...(await original<object>()), mini: sdk.mini }));
import { forgetAnswers } from "@mini/briefs/answer-store";
import { TaskSheet } from "../src/TaskSheet";

const must = <T,>(v: T | null | undefined, what = "that"): T => { if (v == null) throw new Error(`not on the page: ${what}`); return v; };
const people = ["asha", "ben", "priya"].map((id) => ({ id: `u-${id}`, name: id.charAt(0).toUpperCase() + id.slice(1), email: "", role: "member" }));
const task = (o: Partial<Task> = {}): Task => ({ id: "t", boardId: "b1", workspaceId: "ws_1", projectId: "prj_1", title: "Launch page", notes: "", column: "doing", order: 0, due: "2026-12-30", labels: [], fields: {},
  assignee: "user:u-ben" as Task["assignee"], assigneeLabel: "Ben", assignedBy: "user:u-asha", createdBy: { id: "u-asha", name: "Asha" }, via: null, createdAt: 1, updatedAt: 1, commentCount: 0, ...o });
const columns = [{ id: "todo", name: "To do" }, { id: "doing", name: "Doing" }, { id: "done", name: "Done" }];
const data = (t: Task, write = true, personal = false): BoardData => ({
  board: { id: "b1", orgId: "org_1", workspaceId: "ws_1", projectId: "prj_1", workspace: { id: "ws_1", name: "Studio" }, project: { id: "prj_1", name: "Launch" }, fields: [], cardFields: [], columns, ...(personal ? { personal } : {}) },
  tasks: [t], people, can: { write, delete: false, columns: false },
});

// ---- the portal: one task and its comments, with its rules for a changed field
let row: Task, comments: Comment[], writes: string[], refuse: ((what: string) => void) | undefined;
const say = (who: string, body: string, at = Date.now(), parentId?: string) => { const c: Comment = { id: `c${comments.length + 1}`, taskId: "t", author: { id: `u-${who}`, name: who.charAt(0).toUpperCase() + who.slice(1) }, via: null, body, createdAt: at, thread: { parentId: parentId ?? null, reactions: [] } }; comments = [...comments, c]; row = { ...row, commentCount: comments.length }; return c; };
const apiOf = (who: string) => ({
  comments: async () => comments, task: async () => ({ task: row, comments }), botMembers: async () => [],
  addComment: async (_: string, body: string, _via?: string, parentId?: string) => { refuse?.("comment"); writes.push(`${who}${parentId ? ` under ${parentId}` : ""}: ${body}`); return say(who, body, undefined, parentId); },
  updateTask: async (_: string, p: TaskPatch) => {
    refuse?.("task");
    if (p.base && p.base.due !== row.due && p.due !== row.due) throw Object.assign(new Error("Changed"), { code: "conflict", detail: { reason: "field_conflict", field: "due", current: row.due } });
    writes.push(`${who} due ${p.due}`); row = { ...row, due: p.due ?? null, updatedAt: row.updatedAt + 1 }; return row;
  },
}) as unknown as BoardApi;
const roots = new Map<string, HTMLElement>(), apis = new Map<string, BoardApi>();
const wait = (ms = 15) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
/** Opens the sheet as this person, or shows them the board's newest task as a refresh does. */
async function see(who: string, o: { write?: boolean; personal?: boolean } = {}) {
  let root = roots.get(who);
  if (!root) { root = document.createElement("div"); document.body.append(root); roots.set(who, root); apis.set(who, apiOf(who)); }
  const t = row, at = root, api = must(apis.get(who));
  await act(async () => render(<TaskSheet key="t" task={t} data={data(t, o.write, o.personal)} meId={`u-${who}`} api={api} today="2026-12-24" agents={[]} onClose={() => {}} onSaved={() => {}} onCommented={() => {}} onDeleted={() => {}} />, at));
  await wait();
  return at;
}
beforeEach(() => { row = task(); comments = []; writes = []; refuse = undefined; sdk.toasts = []; sdk.said = []; forgetAnswers(); });
afterEach(async () => { for (const r of roots.values()) { await act(() => render(null, r)); r.remove(); } roots.clear(); apis.clear(); });
const button = (root: Element, label: string) => [...root.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === label);
const press = async (root: Element, label: string) => { await act(async () => must(button(root, label), label).click()); await wait(); };
const put = async (el: HTMLInputElement, value: string) => { await act(async () => { el.value = value; el.dispatchEvent(new Event("input", { bubbles: true })); }); };
const words = (root: Element) => must(root.querySelector<HTMLInputElement>('input[aria-label^="A few words"]'), "the words");
const answerRow = (root: Element) => root.querySelector('section[aria-label="How is this going?"]');
const ASK = "Ask how it's going", TELL = "Say how it's going", STUCK = "I'm stuck: no key\nStatus: Doing";
const box = (root: Element) => root.querySelector(`section[aria-label="${TELL}"]`);
const help = (root: Element) => [...root.querySelectorAll(".hg-help .hg-line")].map((e) => e.textContent);

it("lets the holder say it without being asked, with who is told in sight before the press, and sends it once", async () => {
  const ben = await see("ben");
  expect(box(ben)).toBeNull();
  await press(ben, TELL);
  expect(must(box(ben)).textContent).toContain("Asha will be told. Everyone on this board can read it in the comments.");
  await put(words(ben), "no key to the store");
  await act(async () => { const b = must(button(ben, "I'm stuck")); b.click(); b.click(); });
  await wait();
  expect(writes).toEqual(["ben: @{u-asha} I'm stuck: no key to the store\nStatus: Doing"]);
  expect(box(ben)).toBeNull();
  expect(ben.textContent).toContain("Stuck, you, today");
  // "Asha handed you this. I have this" is answered with it.
  expect(button(ben, "I have this")).toBeUndefined();
  await press(ben, TELL);
  await press(ben, "On track");
  expect(writes.at(-1)).toBe("ben: @{u-asha} On track.\nStatus: Doing");
  expect(ben.textContent).not.toContain("Stuck, you");
});

it("names nobody when nobody gave the task, and says where it is read", async () => {
  row = task({ assignedBy: "user:u-ben" as never });
  const ben = await see("ben");
  await press(ben, TELL);
  expect(must(box(ben)).textContent).toContain("Everyone on this board can read it on the card and in the comments.");
  await press(ben, "I'm stuck");
  expect(writes).toEqual(["ben: I'm stuck.\nStatus: Doing"]);
});

it("keeps what was typed when it is closed, refused, or when somebody asks meanwhile", async () => {
  const ben = await see("ben");
  await press(ben, TELL);
  await put(words(ben), "no key");
  await press(must(box(ben)), "Close");
  expect(box(ben)).toBeNull();
  expect(ben.textContent).not.toContain("your words were not sent");
  await press(ben, TELL);
  expect(words(ben).value).toBe("no key");
  refuse = () => { throw Object.assign(new Error("Too many at once."), { code: "rate_limited", status: 429 }); };
  await press(ben, "I'm stuck");
  expect(must(box(ben)).querySelector('[role="alert"]')).not.toBeNull();
  expect(words(ben).value).toBe("no key");
  refuse = undefined;
  say("priya", "@{u-ben} How is this going?");
  await press(ben, "I'm stuck");
  expect(writes).toEqual([]); // Priya was not named when it was pressed
  await see("ben");
  expect(must(answerRow(ben)).textContent).toContain("Priya asked how this is going");
  await press(ben, "I'm stuck");
  expect(writes).toEqual(["ben: @{u-priya} I'm stuck: no key\nStatus: Doing"]);
});

it("does not send the same words again when the answer to the first press was lost", async () => {
  const ben = await see("ben");
  await press(ben, TELL);
  const api = must(apis.get("ben")), send = api.addComment, read = api.comments;
  api.addComment = async (...a) => { await send(...a); api.comments = async () => { throw new Error("offline"); }; throw Object.assign(new Error("No answer"), { status: 0 }); };
  await press(ben, "I'm stuck");
  expect(must(box(ben)).querySelector('[role="alert"]')).not.toBeNull();
  api.addComment = send; api.comments = read;
  await press(ben, "I'm stuck");
  expect(writes).toHaveLength(1);
  expect(box(ben)).toBeNull();
  expect(ben.textContent).toContain("Stuck, you, today");
});

it("offers help in one press: the holder can answer it, everybody sees it, and a second person can offer too", async () => {
  const at = say("ben", STUCK).id;
  const priya = await see("priya");
  expect(help(priya)).toEqual(["I can helpBen will be told"]);
  expect(button(priya, ASK)).toBeUndefined(); // just told
  await act(async () => { const b = must(button(priya, "I can help")); b.focus(); b.click(); b.click(); });
  await wait();
  expect(writes).toEqual([`priya under ${at}: I can help. @{u-ben}`]);
  expect(help(priya)).toEqual(["You are helping"]);
  expect(document.activeElement?.className).toBe("hg-help");

  const asha = await see("asha");
  expect(help(asha)).toEqual(["Priya is helping", "I can helpBen will be told"]);
  const ben = await see("ben");
  expect(help(ben)).toEqual(["Priya can helpReply"]);
  expect(button(ben, "I can help")).toBeUndefined();
  await press(ben, "Reply to Priya");
  await wait(40);
  expect(ben.textContent).toContain("Replying to a comment by Priya");
  // Answered: the offer still stands, and there is nothing left to press.
  say("ben", "@{u-priya} Yes please", undefined, must(comments.at(-1)).id);
  await see("ben");
  expect(help(ben)).toEqual(["Priya is helping"]);
  await press(asha, "I can help");
  expect(help(asha)).toEqual(["You and Priya are helping"]);
});

it("sends nothing when the holder is on track again by then, and says so", async () => {
  say("ben", STUCK);
  const priya = await see("priya");
  say("ben", "On track.\nStatus: Doing");
  await press(priya, "I can help");
  expect(writes).toEqual([]);
  expect(sdk.said).toEqual(["Ben is not stuck any more, so nothing was sent."]);
  expect(button(priya, "I can help")).toBeUndefined();
});

it("says when an offer was refused, and leaves the button", async () => {
  say("ben", STUCK);
  const priya = await see("priya");
  refuse = () => { throw Object.assign(new Error("You can only read this board."), { code: "forbidden", status: 403 }); };
  await press(priya, "I can help");
  expect(must(priya.querySelector('.hg-help [role="alert"]')).textContent).toMatch(/^Not sent\. /);
  expect(button(priya, "I can help")).toBeDefined();
});

it("shows a viewer who is stuck and who helps, with nothing to press", async () => {
  const at = say("ben", STUCK).id;
  say("asha", "I can help. @{u-ben}", undefined, at);
  const priya = await see("priya", { write: false });
  expect(priya.textContent).toContain("Stuck, Ben, today");
  expect(help(priya)).toEqual(["Asha is helping"]);
  expect(button(priya, "I can help")).toBeUndefined();
  expect(button(await see("ben", { write: false }), TELL)).toBeUndefined();
});

it.each([["a teammate's", { assignee: "user:u-asha", assigneeLabel: "Asha" }], ["done", { column: "done" }]])("does not let anybody say it for a task that is %s", async (_, o) => {
  row = task(o as Partial<Task>);
  expect(button(await see("ben"), TELL)).toBeUndefined();
});
it("has none of it on a personal board", async () => { expect(button(await see("ben", { personal: true }), TELL)).toBeUndefined(); });
