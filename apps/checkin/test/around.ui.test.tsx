// @vitest-environment happy-dom
// What the project's Board says in Check-ins: where a blocker's task stands, and what moved between people.
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { canHelpBody, finishedBody, handoverBody, stuckBody } from "@mini/briefs/handover";
import { blockersOf, taskKey, type TalkValue } from "../src/replies";
import { body, box, type cap, click, fake, local, LOCAL, mount, must, post, request, reset, root, send, settle, SHARED, state, type } from "./labsHarness";
vi.mock("@mini/sdk", async () => ({ mini: (await import("./labsHarness")).fake }));
import { App } from "../src/App";
import { joinRooms, makeRoom } from "./roomHarness";

const NOW = local(2026, 12, 10, 16), HOUR = 3_600_000;
const people = [{ id: "asha", name: "Asha Rao" }, { id: "ben", name: "Ben Smith" }, { id: "me1", name: "Me Lee" }];
const columns = [{ id: "todo", name: "To do" }, { id: "doing", name: "Doing" }, { id: "done", name: "Done" }];
const asha = post("a1", NOW - 5 * HOUR, body("", "", "- Waiting for Me Lee: the logo\n- Budget"), { id: "asha", name: "Asha Rao" }, "at_risk");
const ben = post("b1", NOW - 2 * HOUR, body("", "", "- Me Lee has to sign"), { id: "ben", name: "Ben Smith" }, "at_risk");
const own = post("m1", NOW - 48 * HOUR, body("- Plan", "", "- Vendor access"), { id: "me1", name: "Me Lee" }, "at_risk");
const mini = fake as unknown as Record<string, unknown>, was = { cap: fake.cap, call: fake.call, portal: fake.portal };
type Task = Record<string, unknown> & { id: string; title: string; column: string };
let tasks: Task[] = [], comments: Record<string, unknown[] | Error> = {}, boardFails = false, room: ReturnType<typeof makeRoom<TalkValue>>;
let hold: Promise<void> | null = null;
const reads = () => request.mock.calls.filter(c => c[2] === "projects/p1/board").length;
const join = (o: { viewer?: boolean } = {}) => { room = makeRoom<TalkValue>("replies", o); joinRooms([room]); };
const link = (on: typeof own, task: string) => { const b = must(blockersOf(on)[0], "blocker"); room.put(taskKey(on.id, b.words), { kind: "task", on: on.id, words: b.words, name: "Me", state: "made", task, title: b.text }, "me1", NOW - HOUR); };
const task = (id: string, title: string, more: Partial<Task> = {}): Task => ({ id, title, column: "todo", assignee: "user:me1", assigneeLabel: "Me Lee", assignedBy: null, updatedAt: NOW - HOUR, commentCount: 1, ...more });
const comment = (id: string, by: string, text: string, at = NOW - HOUR) => ({ id, author: { id: by, name: by }, from: null, body: text, createdAt: at });
const offer = () => root.querySelector(".moved-offer");

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  tasks = []; comments = {}; boardFails = false; hold = null;
  Object.assign(state, { context: SHARED, updates: [ben, asha, own], people });
  mini.kv = { get: async (k: string) => structuredClone(state.store.get(k)), set: async (k: string, v: unknown) => { state.store.set(k, structuredClone(v)); }, delete: async (k: string) => { state.store.delete(k); } };
  mini.cap = async (...a: Parameters<typeof cap>) => a[0] === "storage.kv" && a[1] === "set" ? void state.store.set(a[2].key, a[2].value) : was.cap(...a);
  mini.portal = { request: async (account: string, method: string, path: string, sent?: unknown) => {
    const answer = await was.portal.request(account, method, path, sent);
    const mine = path.endsWith("?assignee=me"), said = /^tasks\/([^/]+)\/comments$/.exec(path)?.[1];
    if (said) { const c = comments[said]; if (c instanceof Error) throw c; return { comments: c ?? [] }; }
    if (method !== "GET" || !path.startsWith("projects/p1/board")) return answer;
    if (boardFails && !mine) throw new Error("The Portal did not answer");
    if (hold && !mine) await hold;
    return structuredClone({ board: { columns }, people, tasks: tasks.filter(t => !mine || t.assignee === "user:me1") });
  } };
  join();
});
afterEach(async () => { await reset(); Object.assign(mini, was); delete mini.collab; delete mini.kv; vi.useRealTimers(); });

// ------------------------------------------------------------------ where a blocker's task stands

it("says who has a blocker’s task and where it is, and reads that again when I come back, not more often", async () => {
  tasks = [task("t1", "Vendor access", { column: "doing", assignee: "user:ben" })];
  join({ viewer: true }); link(own, "t1");
  await mount(App);
  const stands = () => root.querySelector('[data-row="m1"] .task-stands')?.textContent;
  expect([stands(), reads()]).toEqual(["Ben Smith, Doing", 1]);
  tasks = [task("t1", "Vendor access", { column: "done", assignee: "user:ben" })];
  await send("visibility", true);
  expect(reads()).toBe(1);
  vi.setSystemTime(NOW + 60_000);
  await send("visibility", true);
  expect(reads()).toBe(2);
  expect(stands()).toBe("Done: remove it from your next check-in");
  // Said once: the next visit only says that it is done.
  const store = state.store;
  await reset();
  Object.assign(state, { context: SHARED, updates: [ben, asha, own], store });
  await mount(App);
  expect(stands()).toBe("Done");
});

it("keeps what it read when a later reading fails, and an older answer never replaces a newer one", async () => {
  tasks = [task("t1", "Vendor access", { column: "doing", assignee: "user:ben" })];
  link(own, "t1");
  let go = () => {};
  hold = new Promise(r => { go = r; });
  const slow = hold;
  await mount(App);
  expect(root.querySelector(".task-stands")).toBeNull();
  hold = null;
  vi.setSystemTime(NOW + 60_000);
  const before = tasks;
  tasks = [task("t1", "Vendor access", { column: "todo", assignee: "user:asha" })];
  await send("visibility", true);
  expect(root.querySelector(".task-stands")?.textContent).toBe("Asha Rao, To do");
  tasks = before;
  go(); await slow; await settle();
  expect(root.querySelector(".task-stands")?.textContent).toBe("Asha Rao, To do");
  boardFails = true;
  vi.setSystemTime(NOW + 120_000);
  await send("visibility", true);
  expect(root.querySelector(".task-stands")?.textContent).toBe("Asha Rao, To do");
});

it("asks once more for a task the Board did not have, then says it is gone", async () => {
  link(own, "t9");
  await mount(App);
  expect(root.querySelector(".task-stands")?.textContent).toBe("No longer on the Board");
  expect(reads()).toBeLessThanOrEqual(2);
});

// ------------------------------------------------------------------ what moved between people

const moved = () => {
  tasks = [
    task("1", "Write the copy", { column: "done" }), task("2", "Pick images", { assignee: "user:ben", assigneeLabel: "Ben Smith", assignedBy: "user:me1" }),
    task("3", "Launch page", { blockedBy: [{ id: "2", title: "Pick images" }], blocked: true, commentCount: 0 }),
  ];
  comments = { 1: [comment("c1", "me1", finishedBody(["asha"], "It is in the shared folder"))], 2: [comment("c2", "me1", handoverBody("ben", { next: "Three will do" }))] };
};
const add = () => must([...root.querySelectorAll("button")].find(b => /^Add \d+ lines?$/.test(b.textContent ?? "")), "add button");

it("offers what moved since my last check-in, leaves out what I untick, and one Undo takes back all of it", async () => {
  moved();
  await mount(App);
  await type("Completed", "Typed first");
  await click("Draft from my tasks");
  expect(box("Completed").value).toBe("Typed first\n- Write the copy");
  expect([...offer()?.querySelectorAll("label") ?? []].map(l => l.textContent)).toEqual(["Write the copy: It is in the shared folderCompleted", "Handed Pick images to Ben SmithCompleted", "Launch page (waiting on “Pick images”, with Ben Smith)Blockers"]);
  await act(async () => { must(offer()?.querySelectorAll<HTMLInputElement>("input")[1], "second line").click(); });
  await settle();
  expect(add().textContent).toBe("Add 2 lines");
  await act(async () => { add().click(); });
  await settle();
  expect(box("Completed").value).toBe("Typed first\n- Write the copy: It is in the shared folder");
  expect(box("Blockers").value).toBe("- Launch page (waiting on “Pick images”, with Ben Smith)");
  expect(offer()).toBeNull();
  expect(root.querySelector(".kept-draft")?.textContent).toBe("Added 2 lines from your tasks. Undo");
  await click("Undo");
  expect([box("Completed").value, box("Blockers").value]).toEqual(["Typed first", ""]);
});

it("offers nothing that a check-in told already, and drafting twice lists no task twice", async () => {
  moved();
  comments = { 1: [comment("c1", "me1", finishedBody([], "Old news"), NOW - 72 * HOUR)] };
  tasks = tasks.slice(0, 1);
  await mount(App);
  await click("Draft from my tasks");
  expect(offer()).toBeNull();
  await type("Completed", "- Write the copy: In the folder");
  await click("Draft from my tasks");
  expect(box("Completed").value).toBe("- Write the copy: In the folder");
});

it("says so when comments or the Board could not be read, and the draft itself stands", async () => {
  moved();
  comments[1] = new Error("Down");
  await mount(App);
  await click("Draft from my tasks");
  expect(offer()?.textContent).toContain("Some comments could not be read, so a line may be missing.");
  expect(offer()?.querySelectorAll("label")).toHaveLength(2);
  await click("Leave these out");
  expect(offer()).toBeNull();
  boardFails = true;
  await click("Draft from my tasks");
  expect(root.textContent).toContain("What moved between you and others could not be read.");
  expect(box("Completed").value).toBe("- Write the copy");
  boardFails = false; comments[1] = [];
  await click("Try again");
  expect(offer()?.querySelectorAll("label")).toHaveLength(2);
});

it("moves a task I am stuck on under Blockers with who can help, and leaves the draft alone when that cannot be read", async () => {
  tasks = [task("1", "Print the poster", { assignedBy: "user:me1", due: "2026-12-11" })];
  comments = { 1: new Error("Down") };
  await mount(App);
  await click("Draft from my tasks");
  expect([offer()?.querySelectorAll("label").length, box("Up next").value, box("Blockers").value]).toEqual([0, "- Print the poster", ""]);
  comments = { 1: [comment("c1", "me1", stuckBody("asha", "waiting for the printer", "To do")), comment("c2", "ben", canHelpBody("me1"))] };
  await click("Try again");
  await click("Add 1 line");
  const said = ["", "- Print the poster: waiting for the printer, Ben Smith is helping"];
  expect([box("Up next").value, box("Blockers").value]).toEqual(said);
  await type("Completed", "Ordered paper"); // my own words since: another draft only adds
  await click("Draft from my tasks");
  expect([box("Up next").value, box("Blockers").value, offer()]).toEqual([...said, null]);
});

it("drops an answer that comes after I went to another project", async () => {
  moved();
  await mount(App);
  let go = () => {};
  hold = new Promise(r => { go = r; });
  const slow = hold;
  await click("Draft from my tasks");
  state.context = LOCAL;
  await send("context", LOCAL);
  go(); await slow; await settle();
  expect(offer()).toBeNull();
  expect(root.textContent).not.toContain("Pick images");
});
