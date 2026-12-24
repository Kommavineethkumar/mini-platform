// @vitest-environment happy-dom
// What Schedule asks of the other apps: once for each opening, coming back and event window, however many of its parts want to
// know, and the answer reaches all of them.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { button, click, lab, moment, need, press, root, row, setUp, tearDown } from "./labsHarness";
import type { ScheduleEvent } from "../src/model";

/** What runs when the view is shown again: timers that say so, as in the SDK. */
const again = vi.hoisted(() => new Set<() => void>());
vi.mock("@mini/sdk", async (load) => {
  const sdk = (await import("./labsHarness")).sdkMock(await load<object>());
  sdk.mini.activeInterval = (fn: () => void, _ms: number, o?: { immediate?: boolean; resume?: string }) => { if (o?.resume === "always") again.add(fn); if (o?.immediate) fn(); return () => { again.delete(fn); }; };
  return sdk;
});
vi.mock("@mini/kit", async (load) => (await import("./labsHarness")).kitMock(await load<object>()));
import { App } from "../src/App";

// Wednesday 7 February 2024, a little after nine.
const on = (d: number, h: number, m = 0) => new Date(2024, 1, d, h, m).getTime();
const TASKS = "teamboard.tasks.list.v1";
const plan = (id: string, task: string, start: number, o: Partial<ScheduleEvent> = {}) => ({ ...row(id, { title: `Work on ${task}`, kind: "build", start, end: start + 3_600_000, about: { app: "dev.mini.teamboard", task, title: `Work on ${task}` }, ...o }), at: 100 });
let done: string[] = [];
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 20)); });
const start = async () => { await act(async () => render(<App />, root)); await vi.waitFor(() => expect(button("Week")).toBeTruthy()); await settle(); };
const back = async () => { await act(async () => { lab.onVisibility?.(false); }); moment(); await act(async () => { lab.onVisibility?.(true); for (const fn of [...again]) fn(); }); await settle(); };
/** How often the Board was asked for all its tasks and for the person's own, and Mini for what the apps can do. */
const counted = () => { const all = lab.call.mock.calls.filter(([a]) => a === TASKS).map(([, i]) => (i as { assignee?: string }).assignee ?? "all"); return { all: all.filter((x) => x === "all").length, mine: all.filter((x) => x === "me").length, lists: lab.cap.mock.calls.filter(([c, op]) => c === "actions.invoke" && op === "list").length }; };
const reset = () => { lab.call.mockClear(); lab.cap.mockClear(); };

beforeEach(() => {
  setUp(on(7, 9, 5)); again.clear(); done = [];
  lab.apps = [{ id: "dev.mini.teamboard" }];
  lab.actions = [TASKS, "teamboard.work.tasks.v1", "notes.meeting.find.v1", "notes.meeting.start.v1", "notes.todos.about.v1", "teamboard.project.people.v1", "canvas.meeting.ready.v1", "recipes.run.v1"].map((id) => ({ id }));
  lab.call.mockImplementation(async (action) => (action !== TASKS ? {} : { board: { columns: [{ id: "todo", name: "To do" }, { id: "done", name: "Done" }] },
    tasks: ["t1", "t2"].map((id) => ({ id, title: `Task ${id}`, columnId: done.includes(id) ? "done" : "todo", column: done.includes(id) ? "Done" : "To do", due: "2024-02-08", assignee: null })) }));
  lab.mine.rows = [plan("p", "t1", on(7, 14)), plan("q", "t2", on(8, 10))];
  lab.shared.rows = [{ ...row("r", { title: "Design review", attendees: [{ id: "u2", name: "Asha" }], start: on(8, 10), end: on(8, 11) }), at: 200 }];
});
afterEach(tearDown);

it("reads the Board once when it opens: for its dates, what landed on planned time and time that is free again", async () => {
  await start();
  // The dates beside the events, and the time of a task that something landed on, are both here.
  expect(root.textContent).toContain("Task t1");
  expect(root.querySelector(".hold-line")?.textContent).toContain("Design review now covers your time");
  expect(counted()).toEqual({ all: 1, mine: 1, lists: 1 });
});

it("reads it once again when the person comes back, and every part has the answer", async () => {
  lab.settings = { labsFitTasks: true };
  await start();
  done = ["t2"]; reset();
  await back();
  expect(counted()).toMatchObject({ all: 1, mine: 1, lists: 1 });
  // What landed on the time of a task that is done now is not worth a word, and the time itself can go.
  expect(root.textContent).not.toContain("Design review now covers your time");
  expect(root.querySelector(`[data-event="q"]`)?.getAttribute("aria-label")).toContain("task done");
});

it("asks which apps are here once for an event window, for all of its lines", async () => {
  lab.settings = { labsEventTasks: true, labsBring: true };
  await start();
  reset();
  await click(root.querySelector<HTMLElement>('[data-event="r"]'), "the meeting");
  await settle();
  expect(counted().lists).toBe(1);
  await press("Cancel"); reset();
  // Another window is another question: an app may have come or gone since.
  await click(root.querySelector<HTMLElement>('[data-event="r"]'), "the meeting"); await settle();
  expect(counted().lists).toBe(1);
});

it("a part that starts later has the last answer at once, and the Board is asked again behind it", async () => {
  done = ["t1"]; lab.shared.rows = [];
  await start();
  expect(root.querySelector(".hold-line")?.textContent).toContain("is done");
  reset(); moment();
  let answer: (v: unknown) => void = () => {};
  const was = need(lab.call.getMockImplementation(), "the Board"), slow = new Promise((r) => { answer = r; });
  lab.call.mockImplementation(async (action, input) => (action === TASKS ? slow : was(action, input)));
  // "Fit my tasks" goes on: what is known of them is there before the Board has answered.
  await act(async () => { lab.settings = { labsFitTasks: true }; need(lab.onSettings, "settings")(lab.settings); });
  await settle();
  expect(counted()).toEqual({ all: 1, mine: 1, lists: 1 });
  expect(root.querySelector(".hold-line")?.textContent).toContain("Work on t1 is done");
  // And its answer counts from then on.
  done = ["t1", "t2"];
  await act(async () => { answer(await was(TASKS, {})); await new Promise((r) => setTimeout(r, 5)); });
  expect(root.querySelector(".hold-line")?.textContent).toContain("2 blocks are for tasks that are done");
});
