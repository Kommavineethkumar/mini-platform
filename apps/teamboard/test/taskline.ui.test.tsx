// @vitest-environment happy-dom
// One line as a task (Labs) in the box a new task is typed in, against a Schedule that answers like the real one: off, only
// the day and the name are read; on, chips say what was understood, Enter makes one create call and one event, and one Undo takes both back.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Task } from "../src/core";

type Asked = Record<string, unknown>;
const h = vi.hoisted(() => ({
  request: vi.fn(), toast: vi.fn(), toastError: vi.fn(), kv: new Map<string, unknown>(), settings: {} as Record<string, unknown>, on: new Map<string, Set<(v: unknown) => void>>(),
  here: true, calls: [] as { action: string; input: Record<string, unknown> }[], lists: 0, events: [] as Record<string, unknown>[], answer: {} as Record<string, unknown>, hold: undefined as Promise<void> | undefined,
  context: { account: "acct", org: "acct/org_1", workspace: "acct/ws_1", project: "acct/prj_1" },
}));
vi.mock("@mini/sdk", async (original) => { const { overInvoke } = await import("./waits"), mini = {
  view: { id: "main" }, get context() { return h.context; }, get settings() { return h.settings; },
  kv: { get: async (k: string) => h.kv.get(k), set: async () => {} }, ui: { toast: h.toast, toastError: h.toastError, openView() {} },
  on: (type: string, fn: (v: unknown) => void) => { const s = h.on.get(type) ?? new Set(); s.add(fn); h.on.set(type, s); return () => { s.delete(fn); }; },
  onActive: () => () => {}, activeInterval: () => () => {}, portal: { request: h.request }, request: async () => ({ comments: [] }),
  cap: async (_c: string, op: string) => { if (op !== "list") return {}; h.lists++; return { actions: (h.here ? ["schedule.time.open.v1", "schedule.event.create.v1", "schedule.event.undo.v1", "schedule.about.list.v1", "schedule.events.list.v1"] : ["notes.list.v1"]).map((id) => ({ id })) }; },
  invoke: async (action: string, input: Record<string, unknown>) => {
    h.calls.push({ action, input });
    if (action in h.answer) return h.answer[action];
    if (action === "schedule.events.list.v1") { const events = h.events; await h.hold; return { status: "ok", output: { events } }; }
    if (action === "schedule.event.create.v1") return { status: "ok", output: { created: true, id: "e1", version: 7 } };
    if (action === "schedule.event.undo.v1") return { status: "ok", output: { removed: true } };
    if (action === "schedule.time.open.v1") return { status: "ok", output: { times: [{ start: "2026-03-12T09:00", end: "2026-03-12T11:00" }, { start: "2026-03-13T09:00", end: "2026-03-13T11:00" }] } };
    return { status: "ok", output: {} };
  },
}; return { ...(await original<object>()), mini: Object.assign(mini, { invokeOrWait: overInvoke(mini.invoke as never) }) }; });
vi.mock("../src/live", async (original) => ({ ...(await original<object>()), useLiveSync: () => false }));
vi.mock("../src/sidebar", () => ({ syncSidebar: async () => {}, onSidebarActivate: () => () => {} }));

import { Board } from "../src/Board";
import { answer, waiting } from "./waits";
import { TIME_PAUSE_MS } from "../src/TaskLine";

// A Wednesday, ten in the morning.
const NOW = new Date(2026, 2, 11, 10).getTime();
const task = (id: string, title: string, o: Partial<Task> = {}): Task => ({
  id, title, order: 0, boardId: "b1", workspaceId: "ws_1", projectId: "prj_1", column: "todo", notes: "", assignee: null, assigneeLabel: null, due: null, labels: [], fields: {},
  createdBy: { id: "ana", name: "Ana" }, via: null, createdAt: 1, updatedAt: 1, commentCount: 0, ...o,
});
let tasks: Task[] = [], made: Asked[] = [], refuse = false;
const root = document.createElement("div");
document.body.append(root);
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  Object.assign(h, { settings: { labsTaskLine: true }, here: true, calls: [], lists: 0, events: [], answer: {}, hold: undefined }); h.kv.clear(); h.context.workspace = "acct/ws_1";
  tasks = [task("login", "Fix the login page")]; made = []; refuse = false;
  h.request.mockImplementation(async (_a: string, method: string, path: string, body: Asked) => {
    if (method === "POST" && path.endsWith("/tasks")) {
      if (refuse) throw Object.assign(new Error("Not now."), { code: "invalid_input" });
      made.push(body);
      const t = task(`new${tasks.length}`, String(body.title), { column: String(body.column), assignee: (body.assignee ?? null) as Task["assignee"], due: (body.due ?? null) as string | null });
      tasks = [...tasks, t];
      return { task: structuredClone(t) };
    }
    if (method === "DELETE") { tasks = tasks.filter((t) => !path.endsWith(`/${t.id}`)); return {}; }
    if (method === "GET" && path.endsWith("/board")) return { board: { id: "b1", orgId: "org_1", workspaceId: "ws_1", projectId: "prj_1", workspace: { id: "ws_1", name: "Team" }, project: { id: "prj_1", name: "Launch" }, onboarded: true,
      columns: [{ id: "todo", name: "To do" }, { id: "done", name: "Done" }], fields: [] },
      tasks: structuredClone(tasks), people: [{ id: "ana", name: "Ana", email: "a@x.test", role: "member" }, { id: "asha", name: "Asha Rao", email: "z@x.test", role: "member" }], can: { write: true, columns: false } };
    if (method === "GET" && path.includes("/milestones")) return { milestones: [] };
    if (method === "GET" && path.replace(/^\//, "") === "me") return { user: { id: "ana", name: "Ana" } };
    return {};
  });
});
afterEach(async () => { await act(() => render(null, root)); document.getElementById("mini-overlay-root")?.remove(); h.request.mockReset(); h.toast.mockReset(); h.toastError.mockReset(); h.on.clear(); vi.useRealTimers(); });

const settle = async (ms = 0) => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, i ? 0 : ms)); }); };
const press = async (el: HTMLElement | null | undefined) => { if (!el) throw new Error("nothing to press"); await act(async () => { el.focus(); el.click(); }); await settle(); };
const box = () => { const el = root.querySelector<HTMLInputElement>(".quick .inp"); if (!el) throw new Error("no box"); return el; };
const type = async (value: string) => { await act(async () => { box().value = value; box().dispatchEvent(new Event("input", { bubbles: true })); }); await settle(); };
const pause = () => settle(TIME_PAUSE_MS + 40);
const enter = async () => { await act(async () => { box().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); }); await settle(); };
const start = async () => {
  await act(async () => render(<Board ctx={{ account: "acct", org: "acct/org_1", workspace: "acct/ws_1", project: "acct/prj_1" }} />, root));
  await vi.waitFor(() => expect(root.querySelector("[data-task]")).toBeTruthy()); await settle();
  await press(root.querySelector<HTMLElement>('[aria-label="Add a task to To do"]'));
};
const chips = () => [...root.querySelectorAll(".line-chips li")].map((x) => x.textContent);
const named = (label: string) => [...document.querySelectorAll<HTMLElement>("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === label);
const asked = (action: string) => h.calls.filter((c) => c.action === action).map((c) => c.input);
const bar = () => root.querySelector(".tb-undo");
const LINE = "Write the launch post, 2 hours tomorrow at 3, due Friday @Asha", PLAIN = "Write the launch post, 2 hours tomorrow at 3, due Friday";
const review = { title: "Design review", start: "2026-03-12T15:00", end: "2026-03-12T16:00", yours: true };

it("reads only a certain day and the name when it is off, as every new task does, and asks Schedule nothing", async () => {
  h.settings = {};
  await start(); await type(LINE); await pause();
  expect(root.querySelector(".line-read, .quick [role=status]")).toBeNull();
  await enter();
  expect(made).toEqual([expect.objectContaining({ title: PLAIN, assignee: "user:asha" })]);
  expect(made[0]).not.toHaveProperty("due"); // Two days in it: which one is meant is not certain.
  expect([h.lists, h.calls, bar()]).toEqual([0, [], null]);
  await type("Call the dentist tomorrow");
  expect([root.querySelectorAll(".due-read").length, chips()]).toEqual([1, []]);
});

it("shows nothing for a line that says only a title, and asks nobody", async () => {
  await start(); await type("Prepare 2 hour workshop 5/3"); await pause();
  expect(root.querySelector(".line-read")).toBeNull();
  await type("Prepare the workshop due Friday"); await pause();
  expect(chips()).toEqual(["Due Fri, Mar 13"]);
  await type("Call the dentist tomorrow"); await pause();
  // The day the box reads anyway is one of the chips, and is not shown a second time.
  expect([chips(), root.querySelector(".due-read")]).toEqual([["Due Thu, Mar 12"], null]);
  expect([h.lists, h.calls]).toEqual([0, []]);
  await press(named("No due date, keep the words in the title"));
  expect(chips()).toEqual([]);
  await enter();
  expect(made).toEqual([expect.objectContaining({ title: "Call the dentist tomorrow" })]);
});

it("adds the task in one call and its time in one event, says both once, and one Undo takes both back", async () => {
  await start(); await type(LINE); await pause();
  expect(chips()).toEqual(["2 hr tomorrow at 3:00 PM", "Due Fri, Mar 13", "Asha Rao"]);
  expect(root.querySelector(".line-read")?.textContent).toContain("Only you see the time, on your Schedule.");
  expect(box().value).toBe(LINE);
  await enter();
  expect(made).toEqual([expect.objectContaining({ title: "Write the launch post", column: "todo", due: "2026-03-13", assignee: "user:asha" })]);
  expect(asked("schedule.event.create.v1")).toEqual([{ title: "Write the launch post", date: "2026-03-12", time: "15:00", minutes: 120, about: { app: "dev.mini.teamboard", task: "new1", title: "Write the launch post", project: "prj_1" } }]);
  expect(box().value).toBe("");
  expect(root.querySelectorAll(".tb-undo")).toHaveLength(1);
  expect(bar()?.textContent).toMatch(/Added to To do · Write the launch post.*2 hr tomorrow at 3:00 PM, on your Schedule.*Undo/);
  expect(h.toast).not.toHaveBeenCalled();
  await press(bar()?.querySelector<HTMLElement>(".tb-undo-btn")); await settle(20);
  expect(tasks.map((t) => t.id)).toEqual(["login"]);
  expect(asked("schedule.event.undo.v1")).toEqual([{ id: "e1", version: 7 }]);
  expect(h.toast).not.toHaveBeenCalled();
});

it("says when the time could not be taken back with the task", async () => {
  await start(); await type(LINE); await enter();
  h.answer = { "schedule.event.undo.v1": { status: "ok", output: { removed: false } } };
  await press(bar()?.querySelector<HTMLElement>(".tb-undo-btn")); await settle(20);
  expect(tasks).toHaveLength(1);
  expect(h.toast.mock.calls.flat().join()).toMatch(/1 task taken back\. Its time is still on your Schedule/);
});

it("takes a chip off with one press or Backspace, and its words stay in the title", async () => {
  await start(); await type(LINE); await pause();
  await press(named("Keep “due Friday” in the title"));
  expect(chips()).toEqual(["2 hr tomorrow at 3:00 PM", "Asha Rao"]);
  const x = named("Keep “2 hours tomorrow at 3” in the title");
  await act(async () => { x?.focus(); x?.dispatchEvent(new KeyboardEvent("keydown", { key: "Backspace", bubbles: true, cancelable: true })); }); await settle();
  expect(chips()).toEqual(["Asha Rao"]);
  expect(box().value).toBe(LINE);
  await enter();
  expect(made).toEqual([expect.objectContaining({ title: "Write the launch post, 2 hours tomorrow at 3, due Friday", assignee: "user:asha" })]);
  expect(asked("schedule.event.create.v1")).toEqual([]);
  // The next line starts afresh.
  await type("Send the invoice due Friday");
  expect(chips()).toEqual(["Due Fri, Mar 13"]);
});

it("says who has the time before Enter, and offers the next open one that day", async () => {
  h.events = [review, { title: "Offsite", start: "2026-03-12T00:00", end: "2026-03-13T00:00", yours: true }, { title: "Sales sync", start: "2026-03-12T16:00", end: "2026-03-12T17:00", yours: false }];
  await start(); await type("Write the launch post tomorrow at 3");
  expect(root.querySelector(".line-taken")).toBeNull();
  await pause();
  expect(asked("schedule.events.list.v1")).toEqual([{ from: "2026-03-12", to: "2026-03-12", limit: 100 }]);
  expect(root.querySelector(".line-taken")?.textContent).toBe("3:00 PM is taken by “Design review”.Use 4:00 PM");
  await press(named("Use 4:00 PM"));
  expect(chips()).toEqual(["1 hr tomorrow at 4:00 PM"]);
  expect(root.querySelector(".line-taken")).toBeNull();
  expect(document.activeElement).toBe(box());
  await enter();
  expect(asked("schedule.event.create.v1")).toEqual([expect.objectContaining({ date: "2026-03-12", time: "16:00", minutes: 60 })]);
});

it("offers another day when that one is full, gives no name for a private event, and lets the person add it anyway", async () => {
  h.events = [{ title: "A private event", start: "2026-03-12T15:00", end: "2026-03-12T18:00", busy: true, yours: true }];
  await start(); await type("Write the launch post, 2h tomorrow at 3"); await pause();
  expect(root.querySelector(".line-taken")?.textContent).toBe("3:00 PM is taken on your Schedule.Use Fri at 9:00 AM");
  await enter();
  expect(asked("schedule.event.create.v1")).toEqual([expect.objectContaining({ time: "15:00", minutes: 120 })]);
});

it("asks once the typing rests, and drops an answer about another time", async () => {
  let go = () => {};
  h.hold = new Promise((r) => { go = r; });
  h.events = [review];
  await start(); await type("Write the launch post tomorrow at 3"); await type("Write the launch post tomorrow at 3p"); await type("Write the launch post tomorrow at 3pm"); await pause();
  expect(asked("schedule.events.list.v1")).toHaveLength(1);
  h.hold = undefined; h.events = [];
  await type("Write the launch post tomorrow at 5pm"); await pause();
  go(); await settle(20);
  expect(root.querySelector(".line-taken")).toBeNull();
  expect(asked("schedule.events.list.v1")).toHaveLength(2);
});

it("leaves the words of a time in the title without Schedule, also when Enter comes before that is known", async () => {
  h.here = false;
  await start();
  await act(async () => { box().value = "Write the launch post tomorrow at 3, due Friday"; box().dispatchEvent(new Event("input", { bubbles: true })); box().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); }); await settle();
  expect(made).toEqual([expect.objectContaining({ title: "Write the launch post tomorrow at 3", due: "2026-03-13" })]);
  expect(h.calls).toEqual([]);
});

it("still adds the task when its time could not be set aside, and Plan time picks another", async () => {
  h.answer = { "schedule.event.create.v1": { status: "ok", output: { created: false, message: "Schedule is locked." } } };
  await start(); await type(LINE); await enter();
  expect(tasks).toHaveLength(2);
  expect(bar()?.textContent).toMatch(/Its time was not set aside\. Schedule is locked\./);
  h.answer = {};
  await press(named("Plan time"));
  await press([...document.querySelectorAll<HTMLElement>('[role="dialog"] .mi')].find((b) => /9:00/.test(b.textContent ?? "")));
  expect(asked("schedule.event.create.v1")).toHaveLength(2);
  expect(bar()?.textContent).toMatch(/2 hr tomorrow at 9:00 AM, on your Schedule/);
});

it("adds the task at once while its time waits for an answer; the time is added once after Allow, and a no is said", async () => {
  const pending = { "schedule.event.create.v1": { status: "pending", request: "r" } };
  h.answer = pending;
  await start(); await type(LINE); await enter();
  expect(bar()?.textContent).toMatch(/Added to To do.*Its time is not on your Schedule yet\. It waits for your approval in Mini\..*Undo/);
  h.answer = {};
  await act(async () => { answer("allowed"); }); await settle(20);
  expect(asked("schedule.event.create.v1")).toHaveLength(2);
  expect(bar()?.textContent).toMatch(/2 hr tomorrow at 3:00 PM, on your Schedule.*Undo/);
  h.answer = pending;
  await type("Call the bank tomorrow at 5"); await enter();
  await act(async () => { answer("denied"); }); await settle(20);
  expect(bar()?.textContent).toMatch(/Its time was not set aside\. You did not allow it\./);
});

it("Undo of the task while its time waits ends the wait, so that Allow adds nothing", async () => {
  h.answer = { "schedule.event.create.v1": { status: "pending", request: "r" } };
  await start(); await type(LINE); await enter();
  expect(waiting()).toBe(1);
  await press(bar()?.querySelector<HTMLElement>(".tb-undo-btn")); await settle(20);
  expect([tasks.length, waiting(), asked("schedule.event.create.v1").length]).toEqual([1, 0, 1]);
  expect(bar()).toBeNull();
});

it("makes no event when the task was not added, and keeps the line", async () => {
  refuse = true;
  await start(); await type(LINE); await pause(); await enter();
  expect(asked("schedule.event.create.v1")).toEqual([]);
  expect(box().value).toBe(LINE);
  expect(chips()).toHaveLength(3);
});

it("goes with its switch while a line is being typed", async () => {
  await start(); await type(LINE);
  h.settings = {};
  await act(async () => { for (const fn of h.on.get("settings") ?? []) fn({}); }); await settle();
  expect(root.querySelector(".line-read")).toBeNull();
  await enter();
  expect(made[0]?.title).toBe(PLAIN);
});
