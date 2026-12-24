// @vitest-environment happy-dom
// The blockers of the person's own latest check-in, each with a way to make it a task on the Board, once.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
vi.mock("@mini/sdk", async () => ({ mini: (await import("./labsHarness")).fake }));
import { App } from "../src/App";
import { key } from "../src/service";
import { body, button, cap, click, fake, LOCAL, mount, must, post, request, reset, root, saveLocal, send, settle, SHARED, state } from "./labsHarness";
if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as typeof ResizeObserver;

type Task = { id: string; title: string; column: string; updatedAt: number };
const NOW = Date.now();
let tasks: Task[] = [], answers: unknown[] = [], made: Record<string, unknown>[] = [], installed: string[] = [];
const base = must(cap.getMockImplementation(), "cap"), call = fake.call;
const openView = vi.fn();
beforeEach(() => {
  tasks = []; answers = []; made = [];
  installed = ["teamboard.tasks.list.v1", "teamboard.task.create.v1", "teamboard.task.delete.v1"];
  fake.ui.openView = openView;
  fake.call = (async (action: string, input: { id: string }) => {
    if (action === "teamboard.task.delete.v1") { tasks = tasks.filter(t => t.id !== input.id); return { deleted: true }; }
    return { board: { columns: [{ id: "todo" }, { id: "done" }] }, tasks: structuredClone(tasks) };
  }) as typeof fake.call;
  cap.mockImplementation(async (name, op, a) => {
    if (name !== "actions.invoke") return base(name, op, a);
    if (op === "list") return { actions: installed.map(id => ({ id })) };
    if (op === "wait") return { status: "allowed" };
    made.push(a as unknown as Record<string, unknown>);
    if (answers.length) { const next = answers.shift(); return typeof next === "function" ? next() : next; }
    const task = { id: `t${tasks.length + 1}`, title: (a as unknown as { input: { title: string } }).input.title, column: "To do", updatedAt: 1 };
    tasks.push(task);
    return { status: "ok", output: { task } };
  });
});
afterEach(async () => { await reset(); cap.mockImplementation(base); fake.call = call; fake.ui.openView = () => {}; openView.mockClear(); });

const blocked = (text: string, at = NOW, id = "u1") => post(id, at, body("- Brief", "", text));
const acts = () => [...root.querySelectorAll<HTMLButtonElement>(".blocker-line button")].map(b => b.textContent);

it("makes a task of a blocker once, says so, and opens it", async () => {
  saveLocal([blocked("- Waiting for the contract\n- No access to photos")]);
  await mount(App);
  expect(acts()).toEqual(["Make a task", "Make a task"]);
  expect(root.textContent).toContain("A task goes on your own board on this device. Only you see it.");
  expect(made).toEqual([]);
  const first = must(button("Make a task"), "Make a task");
  first.click(); first.click();
  await settle();
  expect(made).toHaveLength(1);
  expect(made[0]).toMatchObject({ action: "teamboard.task.create.v1", input: { title: "Waiting for the contract" }, waitMs: 0 });
  expect(acts()).toEqual(["Open task", "Make a task"]);
  expect(root.querySelector(".blocker-said")?.textContent).toContain("“Waiting for the contract” is on the board.");
  await click("Open task");
  expect(openView).toHaveBeenCalledWith({ app: "dev.mini.teamboard", view: "main", params: { task: "t1" } });
  // What is kept says nothing about the words.
  expect(JSON.stringify(state.store.get(key(LOCAL, "blockerTasks")))).not.toMatch(/contract/i);
});

it("still knows the task in the next check-in with the same line, after the task was renamed", async () => {
  saveLocal([blocked("- Waiting for the contract")]);
  await mount(App);
  await click("Make a task");
  must(tasks[0], "task").title = "Chase the venue";
  saveLocal([blocked("- waiting for the contract.", NOW + 1, "u2"), blocked("- Waiting for the contract")]);
  await send("visibility", true);
  expect(acts()).toEqual(["Open task"]);
  expect(made).toHaveLength(1);
});

it("offers Open task for a blocker that is on the board already", async () => {
  tasks = [{ id: "t9", title: "No access to photos", column: "To do", updatedAt: 1 }];
  saveLocal([blocked("- No access to photos")]);
  await mount(App);
  expect(acts()).toEqual(["Open task"]);
  expect(root.textContent).not.toContain("A task goes on");
});

it("takes the task back while it is as it was made, and it can be made again", async () => {
  saveLocal([blocked("- No access")]);
  await mount(App);
  await click("Make a task"); await click("Undo");
  expect(tasks).toEqual([]);
  expect(acts()).toEqual(["Make a task"]);
  await click("Make a task");
  expect(tasks).toHaveLength(1);
  expect(new Set(made.map(m => m.idempotencyKey)).size).toBe(2);
  must(tasks[0], "task").updatedAt = 2;
  await click("Undo");
  expect(tasks).toHaveLength(1);
  expect(root.textContent).toContain("The task has changed since, so it stays on the board.");
});

it("says when it waits for the person's approval, and what a refusal said", async () => {
  let allow: (v: unknown) => void = () => {};
  const inner = must(cap.getMockImplementation(), "cap");
  cap.mockImplementation((name, op, a) => op === "wait" ? new Promise(r => { allow = r; }) : inner(name, op, a));
  answers = [{ status: "pending", request: "r1" }, { status: "error", error: { code: "invalid_input", message: "Priority is required." } }];
  saveLocal([blocked("- No access")]);
  await mount(App);
  await click("Make a task");
  expect(acts()).toEqual(["Waiting for your OK…"]);
  expect(root.querySelector(".blocker-said [role=status]")?.textContent).toContain("Waiting for your OK in Requests");
  allow({ status: "allowed" });
  await settle();
  expect(root.querySelector("[role=alert].blocker-problem")?.textContent).toBe("“No access” was not added to the board. Priority is required.");
  expect(made[0]?.idempotencyKey).toBe(made[1]?.idempotencyKey);
  expect(acts()).toEqual(["Make a task"]);
});

it("goes by the board when the answer was lost, and never sends a second one for it", async () => {
  answers = [() => { tasks.push({ id: "t7", title: "No access", column: "To do", updatedAt: 1 }); throw Object.assign(new Error("late"), { code: "timeout" }); }];
  saveLocal([blocked("- No access")]);
  await mount(App);
  await click("Make a task");
  expect(acts()).toEqual(["Open task"]);
  expect(made).toHaveLength(1);
});

it("shows the blockers as before when the Board is not here or cannot be read", async () => {
  installed = ["teamboard.tasks.list.v1"];
  saveLocal([blocked("- No access")]);
  await mount(App);
  expect(root.querySelector(".blocker-lines")).toBeNull();
  expect(root.querySelector(".entry")?.textContent).toContain("- No access");
  await reset();
  installed = ["teamboard.task.create.v1"]; // the list is missing
  saveLocal([blocked("- No access")]);
  await mount(App);
  expect(root.querySelector(".blocker-lines")).toBeNull();
});

it("leaves a project's shared check-ins to the row under each one, which everyone there sees (Talk.tsx)", async () => {
  state.context = SHARED;
  (fake as unknown as { kv: unknown }).kv = { get: async () => null, set: async () => {}, delete: async () => {} };
  const inner = must(request.getMockImplementation(), "request");
  request.mockImplementation(async (account, method, path, b) => method === "GET" && path === "projects/p1/board"
    ? { board: { columns: [{ id: "todo" }], project: { name: "Website launch" } }, tasks: [] } : inner(account, method, path, b));
  state.updates = [blocked("- Theirs", NOW + 5, "a"), blocked("- Mine now", NOW, "b"), blocked("- Mine then", NOW - 9e7, "c")]
    .map((u, i) => ({ ...u, author: { id: i === 0 ? "other" : "me1", name: i === 0 ? "Sam" : "Me" } }));
  try {
    await mount(App);
    await settle();
    expect(root.querySelectorAll(".entry")).toHaveLength(3);
    expect(root.querySelector(".blocker-line")).toBeNull();
  } finally { request.mockImplementation(inner); delete (fake as unknown as { kv?: unknown }).kv; }
});

const BRING = ["schedule.meetings.next.v1", "notes.meeting.add.v1", "notes.meeting.undo.v1"];
it("puts a blocker on the list of one of the person's next meetings, with or without the Board here", async () => {
  const start = Date.now() + 3_600_000, asks: [string, unknown][] = [], toast = vi.fn();
  const host = fake as unknown as { invoke?: unknown; ui: Record<string, unknown> };
  host.invoke = async (action: string, input: unknown) => {
    asks.push([action, input]);
    return { status: "ok", output: action === "schedule.meetings.next.v1" ? { meetings: [{ key: "ev1", title: "Design review", start, end: start + 1, others: true }] } : { id: "b_1", added: true, waiting: true } };
  };
  host.ui.toast = toast;
  try {
    installed = [...installed, ...BRING];
    saveLocal([blocked("- Waiting for the contract\n  The venue has it\n- No access to photos")]);
    await mount(App);
    expect(acts()).toEqual(["Bring up in a meeting…", "Make a task", "Bring up in a meeting…", "Make a task"]);
    expect(asks).toEqual([]);
    await click("Bring up in a meeting…");
    must([...document.querySelectorAll<HTMLButtonElement>('.mini-menu [role="menuitem"]')].find(b => b.textContent?.includes("Design review")), "Design review").click();
    await settle();
    expect(asks.map(([a]) => a)).toEqual(["schedule.meetings.next.v1", "notes.meeting.add.v1"]);
    // Only the line itself goes along, not what was written under it.
    expect(asks[1]?.[1]).toMatchObject({ key: "ev1", text: "Waiting for the contract", from: { app: "dev.mini.checkin", label: "Check-ins" } });
    expect(JSON.stringify(asks)).not.toContain("venue");
    expect(toast).toHaveBeenCalledWith(expect.stringMatching(/^Added to Design review, /), "Undo");
    expect(made).toEqual([]);
    await reset();
    installed = BRING;
    saveLocal([blocked("- Waiting for the contract")]);
    await mount(App);
    expect(acts()).toEqual(["Bring up in a meeting…"]);
    expect(root.textContent).not.toContain("A task goes on");
  } finally { delete host.invoke; delete host.ui.toast; }
});

it("offers no new task to somebody who may only look at the board, and still opens the one there is", async () => {
  tasks = [{ id: "t9", title: "No access to photos", column: "To do", updatedAt: 1 }];
  saveLocal([blocked("- Waiting for the contract\n- No access to photos")]);
  Object.assign(fake, { collab: { ...(fake as { collab?: object }).collab, teamScope: () => ({ capabilities: { canWrite: false } }) } });
  try {
    await mount(App);
    expect(acts()).toEqual(["Open task"]);
    expect(root.textContent).not.toContain("A task goes on");
  } finally { delete (fake as { collab?: { teamScope?: unknown } }).collab?.teamScope; }
});
