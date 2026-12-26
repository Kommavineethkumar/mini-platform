// @vitest-environment happy-dom
// A meeting that landed on planned time, in the whole app: the one line, the move and its Undo, Leave it, and what stays quiet.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { asha, button, click, lab, me, need, press, root, row, setUp, tearDown, type } from "./labsHarness";
import type { ScheduleEvent } from "../src/model";

vi.mock("@mini/sdk", async (load) => (await import("./labsHarness")).sdkMock(await load<object>()));
vi.mock("@mini/kit", async (load) => (await import("./labsHarness")).kitMock(await load<object>()));
import { App } from "../src/App";

// Wednesday 7 February 2024, a little after nine.
const on = (d: number, h: number, m = 0) => new Date(2024, 1, d, h, m).getTime();
const TASKS = "teamboard.tasks.list.v1";
const about = (task = "t1", title = "Write the launch post") => ({ app: "dev.mini.teamboard", task, title });
const plan = (id: string, o: Partial<ScheduleEvent> = {}, at = 100) => ({ ...row(id, { title: "Write the launch post", kind: "build", start: on(7, 14), end: on(7, 15), about: about(), ...o }), at });
const review = (id = "r", o: Partial<ScheduleEvent> = {}, at = 200) => ({ ...row(id, { title: "Design review", host: asha, attendees: [me], start: on(7, 14), end: on(7, 15), ...o }), at });
const line = () => root.querySelector<HTMLElement>(".landed-line");
const said = () => line()?.querySelector(".hold-said")?.textContent;
const lines = () => root.querySelectorAll(".hold-line").length;
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 20)); });
const start = async () => {
  await act(async () => render(<App />, root));
  await vi.waitFor(() => expect(button("Week")).toBeTruthy());
  await settle();
};
const tell = () => act(async () => { lab.shared.tell(); lab.mine.tell(); await new Promise((r) => setTimeout(r, 0)); });
const undo = async () => { await act(async () => { need(lab.onCommand, "the command listener")({ name: "toast.action", args: { action: "Undo" } }); await new Promise((r) => setTimeout(r, 0)); }); };
const toast = vi.fn<(text: string, action?: string) => void>();
const mine = (id: string) => lab.mine.get(id)?.value as ScheduleEvent | undefined;

beforeEach(() => { setUp(on(7, 9, 5)); toast.mockReset(); lab.toast = toast; });
afterEach(tearDown);

it("says it in one line, moves the time on a press, and takes it back with Undo", async () => {
  lab.mine.rows = [plan("p", { notes: "Bring the numbers" })];
  lab.shared.rows = [review()];
  await start();
  expect(said()).toBe("Design review now covers your time for Write the launch post.");
  expect(lab.mine.batch).not.toHaveBeenCalled();
  const before = mine("p");
  await press("Move to 3 PM");
  expect(mine("p")).toEqual({ ...before, start: on(7, 15), end: on(7, 16) });
  expect(lab.shared.update).not.toHaveBeenCalled();
  expect(lab.shared.batch).not.toHaveBeenCalled();
  expect(line()).toBeNull();
  expect(toast.mock.lastCall).toEqual(["Moved to 3 – 4 PM", "Undo"]);
  await undo();
  expect(mine("p")).toEqual(before);
  expect(said()).toBe("Design review now covers your time for Write the launch post.");
});

it("does one thing for two presses", async () => {
  lab.mine.rows = [plan("p")];
  lab.shared.rows = [review()];
  await start();
  const move = need(button("Move to 3 PM"), "Move");
  await act(async () => { move.click(); move.click(); await new Promise((r) => setTimeout(r, 0)); });
  expect(lab.mine.batch).toHaveBeenCalledTimes(1);
});

it("remembers what was left, here and the next time", async () => {
  lab.mine.rows = [plan("p")];
  lab.shared.rows = [review()];
  await start();
  await press("Leave it");
  expect(line()).toBeNull();
  await settle();
  expect(Object.values(lab.kv.get("schedule.landed.v1") as object)).toEqual(["left"]);
  await act(() => render(null, root));
  await start();
  expect(line()).toBeNull();
});

it("still knows of both when one landed after the other, and both were moved and put back", async () => {
  lab.mine.rows = [plan("p"), plan("q", { start: on(7, 11), end: on(7, 12), about: about("t2") })];
  lab.shared.rows = [review()];
  await start();
  lab.shared.rows = [review(), review("s", { title: "Budget", start: on(7, 11), end: on(7, 12) }, 300)];
  await tell();
  await press("Move both");
  expect(line()).toBeNull();
  await undo();
  // As the room does it: what was put back changed after both meetings.
  lab.mine.rows = lab.mine.rows.map((r) => ({ ...r, at: 900 }));
  await tell();
  expect(said()).toBe("2 meetings now cover planned time.");
  expect(Object.values(lab.kv.get("schedule.landed.v1") as object)).toEqual(["landed", "landed"]);
});

it("goes when another view left it, or the meeting is moved back", async () => {
  lab.mine.rows = [plan("p"), plan("q", { start: on(8, 10), end: on(8, 11), about: about("t2") })];
  lab.shared.rows = [review(), review("s", { title: "Budget", start: on(8, 10), end: on(8, 11) })];
  await start();
  expect(said()).toBe("2 meetings now cover planned time.");
  lab.shared.rows = [review("r", { start: on(7, 16), end: on(7, 17) }, 300), review("s", { title: "Budget", start: on(8, 10), end: on(8, 11) })];
  await tell();
  expect(said()).toBe("Budget now covers your time for Write the launch post.");
  await vi.waitFor(() => expect(lab.kv.get("schedule.landed.v1")).toBeTruthy());
  lab.kv.set("schedule.landed.v1", Object.fromEntries(Object.keys(lab.kv.get("schedule.landed.v1") as object).map((k) => [k, "left"])));
  await act(async () => { lab.onVisibility?.(true); await new Promise((r) => setTimeout(r, 0)); });
  expect(line()).toBeNull();
});

it("moves both, each to its own place, as one change", async () => {
  lab.mine.rows = [plan("p"), plan("q", { title: "Review the budget", start: on(7, 14, 30), end: on(7, 15, 30), about: about("t2") })];
  lab.shared.rows = [review("r", { end: on(7, 15, 30) })];
  await start();
  await press("Move both");
  expect([mine("p")?.start, mine("q")?.start]).toEqual([on(7, 15, 30), on(7, 16, 30)]);
  expect(lab.mine.batch).toHaveBeenCalledTimes(1);
  expect(toast.mock.lastCall).toEqual(["Moved to 3:30 PM and 4:30 PM", "Undo"]);
  await undo();
  expect([mine("p")?.start, mine("q")?.start]).toEqual([on(7, 14), on(7, 14, 30)]);
  expect(said()).toBe("Design review now covers 2 planned times.");
});

it("moves only the one date of time that repeats, and Undo makes the series whole again", async () => {
  const series = plan("p", { repeat: "daily", count: 5 });
  lab.mine.rows = [series];
  lab.shared.rows = [review()];
  await start();
  await press("Move to 3 PM");
  expect(mine("p")).toEqual({ ...(series.value as ScheduleEvent), skipped: ["2024-02-07"] });
  const made = lab.mine.rows.find((r) => r.id !== "p")?.value as ScheduleEvent;
  expect(made).toMatchObject({ start: on(7, 15), end: on(7, 16), about: about() });
  expect(made).not.toHaveProperty("repeat");
  await undo();
  expect(lab.mine.rows.map((r) => r.value)).toEqual([series.value]);
});

it("moves every date a repeating meeting lands on, and Undo takes all of them back", async () => {
  const series = plan("p", { repeat: "daily", count: 3 });
  lab.mine.rows = [series];
  lab.shared.rows = [review("r", { repeat: "weekdays" })];
  await start();
  expect(said()).toBe("Design review now covers 3 planned times.");
  await press("Move all 3");
  expect(lab.mine.rows).toHaveLength(4);
  expect(line()).toBeNull();
  await undo();
  expect(lab.mine.rows.map((r) => r.value)).toEqual([series.value]);
});

it.each([
  ["the meeting", () => { lab.shared.rows = [{ ...review("r", { start: on(7, 16), end: on(7, 17) }), seq: 2 }]; }, on(7, 14)],
  ["the planned time", () => { lab.mine.rows = [{ ...plan("p", { start: on(7, 13) }), seq: 2 }]; }, on(7, 13)],
  ["the place it would go to", () => { lab.shared.rows = [review(), review("new", { start: on(7, 15), end: on(7, 16) })]; }, on(7, 14)],
])("refuses when %s changed since it was drawn", async (_what, change, stays) => {
  lab.mine.rows = [plan("p")];
  lab.shared.rows = [review()];
  await start();
  change();
  await press("Move to 3 PM");
  expect(lab.mine.batch).not.toHaveBeenCalled();
  expect(mine("p")?.start).toBe(stays);
  expect(root.querySelector(".notice")?.textContent).toContain("Your schedule changed just now, so nothing was moved.");
});

it("says nothing of a meeting that was there first, one that was declined, or one of others", async () => {
  lab.mine.rows = [plan("p", {}, 300), plan("q", { start: on(8, 10), end: on(8, 11) }), plan("s", { start: on(9, 10), end: on(9, 11) })];
  lab.shared.rows = [review(), review("d", { start: on(8, 10), end: on(8, 11) }), review("o", { attendees: [], start: on(9, 10), end: on(9, 11) })];
  lab.replies.rows = [{ id: `d~2024-02-08~${me.id}`, seq: 1, by: me.id, at: 1, value: { answer: "no", start: on(8, 10), of: on(8, 10), name: me.name } }];
  await start();
  expect(line()).toBeNull();
});

it("never puts it after the task is due, and asks the Board once for all there is to say of such time", async () => {
  lab.actions = [{ id: TASKS }];
  const board = (due: string, columnId = "todo") => ({ board: { columns: [{ id: "todo", name: "To do" }, { id: "done", name: "Done" }] }, tasks: [{ id: "t1", title: "Write the launch post", due, columnId }] });
  lab.call.mockImplementation(async (action) => (action === TASKS ? board("2024-02-07") : {}));
  lab.mine.rows = [plan("p")];
  await start();
  // Whether the task is done (spent.ts): in a team, the board and the person's own.
  const asked = () => lab.call.mock.calls.filter(([a]) => a === TASKS).length;
  expect(asked()).toBe(2);
  lab.shared.rows = [review("r", { start: on(7, 9), end: on(7, 18) })];
  await tell(); await settle();
  expect(said()).toBe("Design review now covers your time for Write the launch post. No open time left before it is due today.");
  expect(asked()).toBe(2);
  expect(button("Leave it")).toBeTruthy();
  expect([...need(line(), "the line").querySelectorAll("button")]).toHaveLength(1);
});

it("says nothing for a task that is done", async () => {
  lab.actions = [{ id: TASKS }];
  lab.call.mockImplementation(async (action) => (action === TASKS ? { board: { columns: [{ id: "todo", name: "To do" }, { id: "done", name: "Done" }] }, tasks: [{ id: "t1", title: "Write the launch post", columnId: "done" }] } : {}));
  lab.mine.rows = [plan("p")];
  lab.shared.rows = [review()];
  await start();
  expect(line()).toBeNull();
});

it("offers the same in the dialog of the time itself, and not over changes that are not saved", async () => {
  lab.mine.rows = [plan("p")];
  lab.shared.rows = [review()];
  await start();
  await click(root.querySelector<HTMLButtonElement>('.ev-body[aria-label^="Write the launch post"]'), "the planned time");
  const inside = () => need(document.querySelector<HTMLElement>(".mini-dialog .landed-in"), "the line in the dialog");
  expect(inside().querySelector(".hold-said")?.textContent).toBe("Design review now covers this time.");
  await type("Title", "Launch post, draft");
  expect(button("Move to 3 PM", inside())?.disabled).toBe(true);
  await type("Title", "Write the launch post");
  await press("Move to 3 PM", inside());
  expect(mine("p")?.start).toBe(on(7, 15));
  expect(document.querySelector(".mini-dialog")).toBeNull();
});

it("is the only line above the grid, with every Labs line on", async () => {
  lab.settings = { labsHoldFocus: true, labsDayLoad: true, labsFitTasks: true };
  lab.mine.rows = [plan("p")];
  lab.shared.rows = [review()];
  await start();
  await vi.waitFor(() => expect(line()).toBeTruthy());
  expect(lines()).toBe(1);
  expect(root.querySelector(".load-said, .week-said")).toBeNull();
  await press("Leave it");
  expect(line()).toBeNull();
  expect(lines()).toBe(1);
});

it("names the day when it is not the one shown", async () => {
  lab.mine.rows = [plan("p", { start: on(9, 14), end: on(9, 15) })];
  lab.shared.rows = [review("r", { start: on(9, 14), end: on(9, 15) })];
  await start();
  await press("Day");
  expect(said()).toBe("Design review now covers your time for Write the launch post on Friday.");
});
