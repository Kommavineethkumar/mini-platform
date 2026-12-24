// @vitest-environment happy-dom
// "Ask how it's going" between two people on one board: each has a sheet of their own over the same comments. Then the board.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { BoardData, Comment, Task } from "../src/core";
import type { KvStore } from "../src/personal";
import type { BoardApi, TaskPatch } from "../src/portal";

const sdk = vi.hoisted(() => ({ toasts: [] as string[], mini: { visible: true, context: { account: "acct", org: "acct/org_1", workspace: "acct/ws_1", project: "acct/prj_1" }, view: { id: "main" }, kv: { get: async () => undefined, set: async () => {} },
  ui: { toast() {}, toastError(m: string) { sdk.toasts.push(m); }, openView() {} }, on: () => () => {}, onActive: () => () => {}, call: async () => ({}), portal: { request: async () => ({}) } } }));
vi.mock("@mini/sdk", async (original) => ({ ...(await original<object>()), mini: sdk.mini }));
import { AskQuiet, GoingBy, HowLine, useBoardGoing, useCommentsOnce } from "../src/AskProgress";
import { LabCard } from "../src/LabCard";
import { TaskSheet } from "../src/TaskSheet";

const must = <T,>(v: T | null | undefined, what = "that"): T => { if (v == null) throw new Error(`not on the page: ${what}`); return v; };
const people = ["asha", "ben", "priya"].map((id) => ({ id: `u-${id}`, name: id.charAt(0).toUpperCase() + id.slice(1), email: "", role: "member" }));
const task = (o: Partial<Task> = {}): Task => ({ id: "t", boardId: "b1", workspaceId: "ws_1", projectId: "prj_1", title: "Launch page", notes: "", column: "doing", order: 0, due: "2026-12-30", labels: [], fields: {},
  assignee: "user:u-ben" as Task["assignee"], assigneeLabel: "Ben", createdBy: { id: "u-asha", name: "Asha" }, via: null, createdAt: 1, updatedAt: 1, commentCount: 0, ...o });
const columns = [{ id: "todo", name: "To do" }, { id: "doing", name: "Doing" }, { id: "done", name: "Done" }];
const data = (t: Task, write = true, personal = false): BoardData => ({
  board: { id: "b1", orgId: "org_1", workspaceId: "ws_1", projectId: "prj_1", workspace: { id: "ws_1", name: "Studio" }, project: { id: "prj_1", name: "Launch" }, fields: [], cardFields: [], columns, ...(personal ? { personal } : {}) },
  tasks: [t], people, can: { write, delete: false, columns: false },
});

// ---- the portal: one task and its comments, with its rules for a changed field
let row: Task, comments: Comment[], writes: string[], refuse: ((what: string) => void) | undefined;
const say = (who: string, body: string, at = Date.now()) => { const c: Comment = { id: `c${comments.length + 1}`, taskId: "t", author: { id: `u-${who}`, name: who }, via: null, body, createdAt: at }; comments = [...comments, c]; row = { ...row, commentCount: comments.length }; return c; };
const apiOf = (who: string) => ({
  comments: async () => comments, botMembers: async () => [],
  addComment: async (_: string, body: string) => { refuse?.("comment"); writes.push(`${who}: ${body}`); return say(who, body); },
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
beforeEach(() => { row = task(); comments = []; writes = []; refuse = undefined; sdk.toasts = []; });
afterEach(async () => { for (const r of roots.values()) { await act(() => render(null, r)); r.remove(); } roots.clear(); apis.clear(); });
const button = (root: Element, label: string) => [...root.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === label);
const press = async (root: Element, label: string) => { await act(async () => must(button(root, label), label).click()); await wait(); };
const put = async (el: HTMLInputElement, value: string) => { await act(async () => { el.value = value; el.dispatchEvent(new Event("input", { bubbles: true })); }); };
const words = (root: Element) => must(root.querySelector<HTMLInputElement>('input[aria-label^="A few words"]'), "the words");
const beside = (root: Element) => [...root.querySelectorAll(".hg-line")].map((e) => e.textContent);
const answerRow = (root: Element) => root.querySelector('section[aria-label="How is this going?"]');
const ASK = "Ask how it's going";

it("goes from one press to one press: asked, told, answered, and seen by both", async () => {
  const asha = await see("asha");
  expect(must(button(asha, ASK)).closest(".hg")).not.toBeNull();
  await act(async () => { const b = must(button(asha, ASK)); b.focus(); b.click(); b.click(); });
  await wait();
  expect(writes).toEqual(["asha: @{u-ben} How is this going?"]); // names Ben, so it is in his inbox
  expect(beside(asha)).toEqual(["Asked, just now"]);
  expect(button(asha, ASK)).toBeUndefined();
  expect(document.activeElement?.className).toBe("hg");

  // Priya wants to know too: it was asked already. She sees no answer row either.
  const priya = await see("priya");
  expect(beside(priya)).toEqual(["Asha asked just now"]);
  expect(button(priya, ASK)).toBeUndefined();
  expect(answerRow(priya)).toBeNull();

  const ben = await see("ben");
  expect(must(answerRow(ben)).textContent).toContain("Asha asked how this is going");
  expect(button(ben, ASK)).toBeUndefined();
  await put(words(ben), "copy is with legal");
  await act(async () => { const b = must(button(ben, "On track")); b.click(); b.click(); });
  await wait();
  expect(writes.slice(1)).toEqual(["ben: @{u-asha} On track: copy is with legal\nStatus: Doing"]);
  expect(answerRow(ben)).toBeNull();
  expect(beside(ben)).toEqual(["On track, you, todaycopy is with legal"]);
  await see("asha");
  expect(beside(asha)).toEqual(["On track, Ben, todaycopy is with legal"]);
  expect(button(asha, ASK)).toBeDefined(); // answered: it can be asked again

  // The task moves on: what was said about it before is over.
  row = { ...row, column: "todo" };
  await see("asha");
  expect(beside(asha)).toEqual([]);
});

it("lets one answer reach both when two people asked at the same moment", async () => {
  say("asha", "@{u-ben} How is this going?"); say("priya", "@{u-ben} How is this going?");
  const ben = await see("ben");
  expect(must(answerRow(ben)).textContent).toContain("Asha and Priya asked how this is going");
  await press(ben, "I'm stuck");
  expect(writes).toEqual(["ben: @{u-asha} @{u-priya} I'm stuck.\nStatus: Doing"]);
  expect(answerRow(ben)).toBeNull();
  // What it waits for is said with the finder the sheet has.
  await press(ben, "Say what it waits for");
  await wait(120);
  expect(must(document.activeElement).getAttribute("aria-label")).toBe("Find a task that blocks this one");
});

it("sends nothing when a teammate asked while this sheet was open", async () => {
  const asha = await see("asha");
  say("priya", "@{u-ben} How is this going?");
  await press(asha, ASK);
  expect(writes).toEqual([]);
  expect(beside(asha)).toEqual(["Priya asked just now"]);
});

it("keeps the words when a teammate changed the due date meanwhile, says so, and goes on with the next press", async () => {
  say("asha", "@{u-ben} How is this going?");
  const ben = await see("ben");
  await put(words(ben), "waiting for photos");
  await press(ben, "Change the due date");
  await put(must(must(answerRow(ben)).querySelector<HTMLInputElement>('input[type="date"]')), "2027-01-08");
  row = { ...row, due: "2027-01-05", updatedAt: 2 };
  await press(ben, "Slower than planned");
  expect(writes).toEqual([]);
  expect(must(answerRow(ben)).querySelector('[role="alert"]')?.textContent).toBe("Somebody changed the due date to 5 January 2027 a moment ago, so yours was not saved and nothing was sent. Answer again to use your date.");
  expect(words(ben).value).toBe("waiting for photos");
  await press(ben, "Slower than planned");
  expect(writes).toEqual(["ben due 2027-01-08", "ben: @{u-asha} Slower than planned: waiting for photos\nNew due date: 8 January 2027\nStatus: Doing"]);
});

it("speaks of adding a due date to a task that has none", async () => {
  row = task({ due: null });
  say("asha", "@{u-ben} How is this going?");
  const ben = await see("ben");
  expect(button(ben, "Change the due date")).toBeUndefined();
  await press(ben, "Add a due date");
  await press(ben, "No due date");
  await press(ben, "On track");
  expect(writes).toEqual(["ben: @{u-asha} On track.\nStatus: Doing"]);
});

it("does not save the date twice when only the words were refused", async () => {
  say("asha", "@{u-ben} How is this going?");
  const ben = await see("ben");
  await press(ben, "Change the due date");
  await put(must(must(answerRow(ben)).querySelector<HTMLInputElement>('input[type="date"]')), "2027-01-08");
  refuse = (what) => { if (what === "comment") throw Object.assign(new Error("Too many at once."), { code: "rate_limited", status: 429 }); };
  await press(ben, "Slower than planned");
  expect(must(answerRow(ben)).querySelector('[role="alert"]')?.textContent).toMatch(/^The new date is saved, but your answer was not sent\./);
  refuse = undefined;
  await see("ben");
  await press(ben, "Slower than planned");
  expect(writes).toEqual(["ben due 2027-01-08", "ben: @{u-asha} Slower than planned.\nNew due date: 8 January 2027\nStatus: Doing"]);
});

it("does not lose typed words when the question is answered on another device", async () => {
  say("asha", "@{u-ben} How is this going?");
  const ben = await see("ben");
  await put(words(ben), "nearly there");
  say("ben", "@{u-asha} On track.\nStatus: Doing");
  await see("ben");
  expect(ben.querySelector('section[aria-label="Your words were not sent"]')?.textContent).toContain("nearly there");
  await press(ben, "Discard them");
  expect(ben.querySelector(".ho-card")).toBeNull();
  expect(writes).toEqual([]);
});

it("offers a viewer nothing to press, but shows them what was asked and said", async () => {
  say("asha", "@{u-ben} How is this going?", Date.now() - 7_200_000);
  const priya = await see("priya", { write: false });
  expect(beside(priya)).toEqual(["Asha asked 2 h ago"]);
  expect(button(priya, ASK)).toBeUndefined();
  const ben = await see("ben", { write: false });
  expect(answerRow(ben)).toBeNull();
  say("ben", "@{u-asha} On track.\nStatus: Doing");
  await see("priya", { write: false });
  expect(beside(priya)).toEqual(["On track, Ben, today"]);
});

it.each([["done", { column: "done" }], ["unassigned", { assignee: null, assigneeLabel: null }], ["a bot's", { assignee: "bot:u-ben/helper", assigneeLabel: "Helper" }], ["my own", { assignee: "user:u-asha", assigneeLabel: "Asha" }]])("does not offer to ask on a task that is %s", async (_, o) => {
  row = task(o as Partial<Task>);
  expect(button(await see("asha"), ASK)).toBeUndefined();
});

it("does not offer it on a personal board, or while the comments cannot be read", async () => {
  expect(button(await see("asha", { personal: true }), ASK)).toBeUndefined();
  const priya = document.createElement("div");
  roots.set("priya", priya); document.body.append(priya);
  apis.set("priya", { ...apiOf("priya"), comments: async () => { throw new Error("offline"); } } as BoardApi);
  await see("priya");
  expect(button(priya, ASK)).toBeUndefined();
});

// ---- the board

let reads: string[];
function Cards({ who, tasks, write = true }: { who: string; tasks: Task[]; write?: boolean }) {
  const api = must(apis.get(who));
  const store = must(kept.get(who));
  const going = useBoardGoing({ on: true, store, org: "acct/org_1", meId: `u-${who}`, boardId: "b1", api, reads: useCommentsOnce(api, tasks), tasks, columns, doneColumn: "done", people, canWrite: write, onAsked: () => {} });
  return <GoingBy.Provider value={going}>{tasks.map((t) => <div key={t.id} data-t={t.id}><HowLine taskId={t.id} /><AskQuiet task={t} /></div>)}<LabCard task={must(tasks[0])} columnName="Doing" today="2026-12-24" onOpen={() => {}} /></GoingBy.Provider>;
}
const kept = new Map<string, KvStore>();
async function board(who: string, tasks: Task[], write = true) {
  let root = roots.get(who);
  if (!root) {
    root = document.createElement("div"); document.body.append(root); roots.set(who, root);
    const all = apiOf(who); apis.set(who, { ...all, comments: async (id: string) => { reads.push(id); return id === "t" ? all.comments(id) : []; } } as BoardApi);
    if (!kept.has(who)) { const kv = new Map<string, unknown>(); kept.set(who, { get: async (k: string) => structuredClone(kv.get(k)), set: async (k: string, v: unknown) => { kv.set(k, structuredClone(v)); }, delete: async () => {} } as KvStore); }
  }
  const at = root;
  await act(async () => render(<Cards who={who} tasks={tasks} write={write} />, at));
  for (let i = 0; i < 3; i++) await wait(); // what is kept here, then the comments, then the line
  return at;
}
beforeEach(() => { reads = []; kept.clear(); });

it("says it on the card and in the walk, asks from a quiet card with one press, and reads a task again only when it has a new comment", async () => {
  const other = task({ id: "o", assignee: null, assigneeLabel: null, commentCount: 4 });
  const asha = await board("asha", [row, other]);
  expect(reads).toEqual([]); // no comments to read, and nobody to ask on the other
  must(button(asha, `${ASK}: Launch page`)).focus();
  await press(asha, `${ASK}: Launch page`);
  expect(document.activeElement?.className).toBe("t-ask-said");
  expect(writes).toEqual(["asha: @{u-ben} How is this going?"]);
  expect(asha.querySelector('[data-t="t"]')?.textContent).toContain("Asked, just now");
  reads = [];
  await board("asha", [row, other]);
  expect(reads).toEqual([]);

  const ben = await board("ben", [row, other]);
  expect(ben.querySelector('[data-t="t"]')?.textContent).toContain("Asha asked how it's going");
  expect(button(ben, `${ASK}: Launch page`)).toBeUndefined();
  say("ben", "@{u-asha} Slower than planned: secret words\nStatus: Doing");
  reads = [];
  await board("asha", [row, other]);
  expect(reads).toEqual(["t"]);
  expect(asha.querySelector('[data-t="t"] .t-how')?.textContent?.trim()).toBe("Slower than planned, Ben, today");
  expect(asha.querySelector(".lab-card .t-how")?.textContent?.trim()).toBe("Slower than planned, Ben, today");
  expect(asha.querySelector('[data-t="t"] .t-how svg')).not.toBeNull(); // never by colour alone

  // He has just said it, so the card does not offer to ask him again until a day has passed.
  expect(button(asha, `${ASK}: Launch page`)).toBeUndefined();
  comments = comments.map((c) => ({ ...c, createdAt: c.createdAt - 25 * 3_600_000 }));
  const priya = await board("priya", [row, other]);
  expect(priya.querySelector('[data-t="t"] .t-how')?.textContent).toContain("Slower than planned, Ben");
  expect(button(priya, `${ASK}: Launch page`)).toBeDefined();

  // Opened again on this device: known without a read.
  await act(() => render(null, asha));
  reads = [];
  await board("asha", [row, other]);
  expect(reads).toEqual([]);
  expect(asha.querySelector('[data-t="t"] .t-how')?.textContent).toContain("Slower than planned, Ben");
});

it("gives a viewer no button on a quiet card, and says when asking failed", async () => {
  expect(button(await board("priya", [row], false), `${ASK}: Launch page`)).toBeUndefined();
  const asha = await board("asha", [row]);
  refuse = () => { throw Object.assign(new Error("You can only read this board."), { code: "forbidden", status: 403 }); };
  await press(asha, `${ASK}: Launch page`);
  expect(sdk.toasts).toEqual([expect.stringMatching(/^Ben was not asked\. /)]);
  expect(button(asha, `${ASK}: Launch page`)).toBeDefined();
});
