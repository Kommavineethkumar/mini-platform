// @vitest-environment happy-dom
// Time for a task that is done, in the whole app: the one line, Free it with its Undo, Leave it, the window of the block, and quiet.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { asha, button, click, lab, me, moment, need, press, root, row, setUp, tearDown } from "./labsHarness";
import type { ScheduleEvent } from "../src/model";

/** What asks again when the schedule is back in view. */
const again = vi.hoisted(() => new Set<() => void>());
vi.mock("@mini/sdk", async (load) => {
  const sdk = (await import("./labsHarness")).sdkMock(await load<object>());
  sdk.mini.activeInterval = (fn: () => void, _ms: number, o?: { immediate?: boolean }) => { again.add(fn); if (o?.immediate) fn(); return () => { again.delete(fn); }; };
  return sdk;
});
vi.mock("@mini/kit", async (load) => (await import("./labsHarness")).kitMock(await load<object>()));
import { App } from "../src/App";

// Wednesday 7 February 2024, a little after nine.
const on = (d: number, h: number, m = 0) => new Date(2024, 1, d, h, m).getTime();
const TASKS = "teamboard.tasks.list.v1";
const plan = (id: string, o: Partial<ScheduleEvent> = {}, task = "t1") => ({ ...row(id, { title: "Write the launch post", kind: "build", start: on(7, 14), end: on(7, 15), about: { app: "dev.mini.teamboard", task, title: "Write the launch post" }, ...o }), at: 100 });
let tasks: Record<string, unknown>[] = [];
const task = (id: string, column: "todo" | "done", assignee: string | null = null) => ({ id, title: "Write the launch post", columnId: column, column: column === "done" ? "Done" : "To do", assignee });
const line = () => root.querySelector<HTMLElement>(".hold-line");
const said = () => line()?.querySelector(".hold-said")?.textContent;
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 20)); });
const start = async () => {
  await act(async () => render(<App />, root));
  await vi.waitFor(() => expect(button("Week")).toBeTruthy());
  await settle();
};
const reads = () => lab.call.mock.calls.filter(([a]) => a === TASKS).length;
const undo = async () => { await act(async () => { need(lab.onCommand, "the command listener")({ name: "toast.action", args: { action: "Undo" } }); await new Promise((r) => setTimeout(r, 0)); }); };
const back = async () => { moment(); await act(async () => { for (const fn of again) fn(); }); await settle(); await settle(); };
const card = (id = "p") => need(root.querySelector<HTMLElement>(`[data-event="${id}"]`), "the block");
const toast = vi.fn<(text: string, action?: string) => void>();

beforeEach(() => {
  setUp(on(7, 9, 5)); toast.mockReset(); lab.toast = toast;
  lab.actions = [{ id: TASKS }]; tasks = [task("t1", "done"), task("t2", "todo")];
  lab.call.mockImplementation(async (action, input) => (action !== TASKS ? {} : { board: { columns: [{ id: "todo", name: "To do" }, { id: "done", name: "Done" }] },
    tasks: (input as { assignee?: string }).assignee ? tasks.filter((t) => t.assignee === me.name) : tasks }));
});
afterEach(tearDown);

it("says it in one line, frees it on a press, and Undo puts the same event back", async () => {
  lab.mine.rows = [plan("p", { notes: "Bring the numbers" })];
  await start();
  expect(said()).toBe("Write the launch post is done, and its time today at 2 PM is still taken.");
  const before = lab.mine.get("p")?.value;
  await act(async () => { const b = need(button("Free it"), "Free it"); b.click(); b.click(); });
  await settle();
  expect(lab.mine.rows).toEqual([]);
  expect(lab.mine.batch).toHaveBeenCalledTimes(1);
  expect(line()).toBeNull();
  expect(toast.mock.lastCall).toEqual(["That time is free again", "Undo"]);
  await undo();
  expect(lab.mine.get("p")?.value).toEqual(before);
});

it("speaks of several at once, and of nothing that is open, past, shared or on another day", async () => {
  lab.mine.rows = [plan("p"), plan("q", { start: on(8, 10), end: on(8, 11) }), plan("open", { start: on(8, 12), end: on(8, 13) }, "t2"), plan("past", { start: on(6, 10), end: on(6, 11) }), plan("later", { start: on(14, 10), end: on(14, 11) })];
  await start();
  expect(said()).toBe("2 blocks are for tasks that are done.");
  await press("Free them");
  expect(lab.mine.rows.map((r) => r.id)).toEqual(["open", "past", "later"]);
  expect(toast.mock.lastCall?.[0]).toBe("Freed 2 blocks of time");
});

it("remembers what was left, also the next time", async () => {
  lab.mine.rows = [plan("p")];
  await start();
  await press("Leave it");
  expect(line()).toBeNull();
  await settle();
  await act(() => render(null, root));
  await start();
  expect(line()).toBeNull();
  await click(card(), "the block");
  expect(button("Free this time")).toBeTruthy();
});

it("is heard of when the task is finished meanwhile, and gives way to a meeting that landed on other planned time", async () => {
  tasks = [task("t1", "todo"), task("t2", "todo")];
  lab.mine.rows = [plan("p"), plan("q", { start: on(8, 10), end: on(8, 11) }, "t2")];
  await start();
  expect(line()).toBeNull();
  tasks = [task("t1", "done"), task("t2", "todo")];
  await back();
  expect(said()).toContain("is done");
  await act(async () => { lab.shared.rows = [{ ...row("r", { title: "Design review", host: asha, attendees: [me], start: on(8, 10), end: on(8, 11) }), at: 200 }]; lab.shared.tell(); });
  await settle();
  expect(root.querySelectorAll(".hold-line")).toHaveLength(1);
  expect(said()).toContain("Design review now covers your time");
});

it("says in the window who has the task now, and frees the time there", async () => {
  tasks = [task("t1", "todo", "Ben")];
  lab.mine.rows = [plan("p")];
  await start();
  expect(said()).toBe("Ben has Write the launch post now, and your time for it today at 2 PM is still taken.");
  await click(card(), "the block");
  expect(root.querySelector('[aria-label="About this event"]')?.textContent ?? document.querySelector(".mini-dialog")?.textContent).toContain("Ben has this task now.");
  await press("Free this time");
  expect(document.querySelector(".mini-dialog")).toBeNull();
  expect(lab.mine.rows).toEqual([]);
  await undo();
  expect(lab.mine.rows).toHaveLength(1);
});

it("marks the card of a task that is done", async () => {
  lab.mine.rows = [plan("p"), plan("q", { start: on(8, 10), end: on(8, 11) }, "t2")];
  await start();
  expect(card("p").getAttribute("aria-label")).toContain("task done");
  expect(card("q").getAttribute("aria-label")).not.toContain("task done");
});

it("asks the Board nothing without such time, and says nothing when the Board is not here or refuses", async () => {
  lab.mine.rows = [plan("past", { start: on(6, 10), end: on(6, 11) }), row("plain", { title: "Lunch", start: on(7, 12), end: on(7, 13) })];
  await start();
  expect(reads()).toBe(0);
  await act(() => render(null, root));
  // What is installed was read a moment ago, for the dates of the team's own apps.
  moment();
  lab.mine.rows = [plan("p")]; lab.actions = [];
  await start();
  expect(reads()).toBe(0);
  expect(line()).toBeNull();
  await act(() => render(null, root));
  lab.actions = [{ id: TASKS }]; lab.call.mockRejectedValue(new Error("no"));
  await start();
  expect(line()).toBeNull();
});
