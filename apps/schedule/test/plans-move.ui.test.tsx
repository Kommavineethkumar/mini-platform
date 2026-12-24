// @vitest-environment happy-dom
// "Plans that move with the day" (Labs) in the whole app, over a team's schedule and this person's Only me events.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { asha, button, buttons, click, lab, me, need, press, root, row, setLabs, setUp, tearDown } from "./labsHarness";
import { FOCUS_NOTE, FOCUS_TITLE } from "../src/holdFocus";
import type { ScheduleEvent } from "../src/model";

vi.mock("@mini/sdk", async (load) => (await import("./labsHarness")).sdkMock(await load<object>()));
vi.mock("@mini/kit", async (load) => (await import("./labsHarness")).kitMock(await load<object>()));
import { App } from "../src/App";

// Wednesday 7 February 2024.
const on = (d: number, h: number, m = 0) => new Date(2024, 1, d, h, m).getTime();
const TASKS = "teamboard.tasks.list.v1", STATUS = "focus.session.status.v1", DIGESTS = "focus.digest.list.v1", LEFT = "schedule:plansLeft";
interface T { id: string; title: string; due?: string; columnId: string }
let tasks: T[] = [];
let session: unknown;
const toast = vi.fn<(text: string, action?: string) => void>();
const block = (id: string, start: number, minutes = 60, o: Partial<ScheduleEvent> = {}) => row(id, { title: `Work on ${id}`, kind: "build", start, end: start + minutes * 60_000, about: { app: "dev.mini.teamboard", task: id, title: `Work on ${id}` }, ...o });
const review = (start: number, end: number, title = "Design review") => row(title, { title, host: asha, attendees: [me], start, end });
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 20)); });
const start = async (view?: string) => {
  await act(async () => render(<App />, root));
  await vi.waitFor(() => expect(button("Week")).toBeTruthy());
  await settle();
  if (view) { await press(view); await settle(); }
};
const line = () => root.querySelector<HTMLElement>(".shift");
const said = () => line()?.querySelector(".hold-said")?.textContent;
const inLine = () => buttons(need(line(), "the line")).map((b) => b.textContent?.trim());
const ghosts = () => [...root.querySelectorAll<HTMLElement>(".ev.proposed .ev-body")];
const blockAt = (id: string) => need(lab.mine.get(id), id).value as ScheduleEvent;
const time = (id: string) => { const v = blockAt(id), d = new Date(v.start); return `${d.getDate()} ${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}`; };
const undo = async () => { await act(async () => { need(lab.onCommand, "the command listener")({ name: "toast.action", args: { action: "Undo" } }); await new Promise((r) => setTimeout(r, 0)); }); };
const more = async (item: string) => {
  await press("More");
  await click([...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((x) => x.textContent?.startsWith(item)), item);
};

beforeEach(() => {
  setUp(on(7, 9, 5));
  lab.settings = { labsPlansMove: true };
  lab.actions = [{ id: TASKS }, { id: "focus.session.start.v1" }];
  lab.apps = [{ id: "dev.mini.teamboard" }, { id: "dev.mini.focus" }];
  toast.mockReset();
  lab.toast = toast;
  session = { status: "idle" };
  tasks = ["report", "budget", "slides"].map((id) => ({ id, title: `Work on ${id}`, columnId: "todo" }));
  lab.call.mockImplementation(async (action) => (action === TASKS ? { board: { columns: [{ id: "todo", name: "To do" }, { id: "done", name: "Done" }] }, tasks } : action === STATUS ? session : action === DIGESTS ? { digests: [] } : {}));
  lab.mine.rows = [block("report", on(7, 13))];
  lab.shared.rows = [review(on(7, 13), on(7, 14, 30))];
});
afterEach(tearDown);

it("is not there with the switch off, asks nothing, and goes at once when it is switched off", async () => {
  lab.settings = {};
  await start();
  expect(line()).toBeNull();
  expect(root.querySelector(".ev.covered")).toBeNull();
  expect(lab.call.mock.calls.filter(([x]) => x === STATUS || x === TASKS).length).toBeLessThanOrEqual(2);
  await setLabs({ labsPlansMove: true });
  await settle();
  expect(said()).toBe("“Design review” now covers your time for “Work on report”.");
  await setLabs({});
  expect(line()).toBeNull();
  await press("Day");
  await press("More");
  expect(document.body.textContent).not.toContain("Running late");
});

it("says what landed on a block, moves it to the next open time that day with one press, and takes that back", async () => {
  await start();
  expect(root.querySelector('.ev.covered [data-event="report"]')?.getAttribute("aria-label")).toContain("overlaps Design review");
  expect(inLine()).toEqual(["Move it to 2:30 PM", "Other times", "Leave it"]);
  // Nothing moves by itself.
  expect(lab.mine.batch).not.toHaveBeenCalled();
  await press("Move it to 2:30 PM");
  expect(time("report")).toBe("7 14:30");
  expect(blockAt("report")).toMatchObject({ title: "Work on report", about: { task: "report" }, end: on(7, 15, 30) });
  expect(toast.mock.lastCall).toEqual(["Moved “Work on report” to 2:30 PM", "Undo"]);
  expect(line()).toBeNull();
  expect(lab.shared.update).not.toHaveBeenCalled();
  expect(lab.shared.batch).not.toHaveBeenCalled();
  await undo();
  expect(time("report")).toBe("7 13:00");
});

it("offers other times", async () => {
  await start();
  await click(buttons(need(line(), "line")).find((b) => b.textContent === "Other times"), "Other times");
  const items = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
  expect(items.map((x) => x.textContent).slice(0, 3)).toEqual(["Wed 9:15 – 10:15 AM", "Wed 12 – 1 PM", "Thu 8 – 9 AM"]);
  await click(items[2], "Thursday");
  expect(time("report")).toBe("8 8:00");
  expect(toast.mock.lastCall?.[0]).toBe("Moved “Work on report” to tomorrow, 8 AM");
});

it("leaves it when asked, and remembers that on this device; the block still says what lies on it", async () => {
  await start();
  await press("Leave it");
  expect(line()).toBeNull();
  expect(lab.kv.get(LEFT)).toHaveLength(1);
  expect(root.querySelector(".ev.covered")).toBeTruthy();
  await act(() => render(null, root));
  await start();
  expect(line()).toBeNull();
  // Another event there is another question.
  await act(async () => { lab.shared.rows = [...lab.shared.rows, review(on(7, 13, 30), on(7, 14), "Interview")]; lab.shared.tell(); });
  expect(said()).toContain("“Design review” and 1 more now cover");
});

it("does not ask about a block the person put there with the event in sight, nor about any event of another kind", async () => {
  lab.mine.rows = [{ ...block("report", on(7, 13)), at: 200 }, row("dentist", { title: "Dentist", start: on(7, 13), end: on(7, 14) }), block("weekly", on(7, 13), 60, { repeat: "weekly" })];
  lab.shared.rows = [{ ...review(on(7, 13), on(7, 14)), at: 100 }];
  // The dentist came after the block did: that is worth a word, and it is the block that would move.
  lab.mine.rows = lab.mine.rows.map((r) => (r.id === "dentist" ? { ...r, at: 100 } : r));
  await start();
  expect(line()).toBeNull();
  await act(async () => { lab.mine.rows = lab.mine.rows.map((r) => (r.id === "dentist" ? { ...r, at: 300 } : r)); lab.mine.tell(); });
  expect(inLine()).toEqual(["Move it to 2 PM", "Other times", "Leave it"]);
  await press("Move it to 2 PM");
  expect(time("dentist")).toBe("7 13:00");
  expect(time("weekly")).toBe("7 13:00");
});

it("an event this person said they are not coming to takes none of their time", async () => {
  await start();
  expect(line()).toBeTruthy();
  await act(async () => { lab.replies.write([{ op: "set", id: `Design review~2024-02-07~${me.id}`, value: { answer: "no", start: on(7, 13), of: on(7, 13), name: me.name } }]); });
  expect(line()).toBeNull();
  expect(root.querySelector(".ev.covered")).toBeNull();
});

it("several at once are one line that opens a list, and Move all is one Undo", async () => {
  lab.mine.rows = [block("report", on(7, 13)), block("budget", on(7, 14)), row("focus", { title: FOCUS_TITLE, notes: FOCUS_NOTE, start: on(8, 9), end: on(8, 11) })];
  lab.shared.rows = [review(on(7, 13), on(7, 15)), review(on(8, 9), on(8, 10), "Interview")];
  await start();
  expect(said()).toBe("3 blocks of your time now have something else on them.");
  await press("See them");
  const list = need(line()?.querySelector("ul"), "the list");
  expect([...list.children].map((x) => x.querySelector(".shift-what")?.textContent)).toEqual([
    "Work on reportWed 1 – 2 PM, under “Design review”.", "Work on budgetWed 2 – 3 PM, under “Design review”.", "Focus timeThu 9 – 11 AM, under “Interview”.",
  ]);
  expect(buttons(list).filter((b) => b.textContent?.startsWith("Move")).map((b) => b.textContent)).toEqual(["Move to 3 PM", "Move to 4:15 PM", "Move to 10 AM"]);
  await press("Move all 3");
  expect([time("report"), time("budget"), time("focus")]).toEqual(["7 15:00", "7 16:15", "8 10:00"]);
  expect(toast.mock.lastCall).toEqual(["Moved 3 blocks", "Undo"]);
  expect(line()).toBeNull();
  await undo();
  expect([time("report"), time("budget"), time("focus")]).toEqual(["7 13:00", "7 14:00", "8 9:00"]);
});

it("a block that changed a moment ago is not written over, and that is said", async () => {
  await start();
  lab.mine.batch.mockImplementationOnce(async () => { throw new Error("Someone else changed it."); });
  await press("Move it to 2:30 PM");
  expect(time("report")).toBe("7 13:00");
  expect(said()).toContain("That could not be saved: Someone else changed it.");
});

it("running late shows the rest of today dashed first, then moves it with one press and one Undo", async () => {
  setUpLate();
  await start("Day");
  expect(said()).toBe("Your time for “Work on report” started at 9 AM.");
  await press("Running late");
  expect(ghosts().map((g) => g.getAttribute("aria-label"))).toEqual([
    "New time for Work on report, Wednesday, February 7, 9:15 – 10:15 AM, not moved yet. Delete leaves it where it was",
    "New time for Work on budget, Wednesday, February 7, 12 – 1 PM, not moved yet. Delete leaves it where it was",
  ]);
  // Each block is drawn once: where it would go.
  expect(root.querySelectorAll('[data-event="report"]')).toHaveLength(1);
  expect(lab.mine.batch).not.toHaveBeenCalled();
  expect(said()).toBe("2 blocks move later today. Meetings stay where they are.");
  await click([...need(line(), "line").querySelectorAll<HTMLElement>('[role="radio"]')].find((x) => x.textContent === "1 hr late"), "1 hr late");
  expect(ghosts()[0]?.getAttribute("aria-label")).toContain("10 – 11 AM");
  await press("Move 2 blocks");
  expect([time("report"), time("budget"), time("slides")]).toEqual(["7 10:00", "7 12:00", "7 16:00"]);
  expect(toast.mock.lastCall).toEqual(["Moved 2 blocks", "Undo"]);
  expect(ghosts()).toHaveLength(0);
  expect(lab.shared.batch).not.toHaveBeenCalled();
  await undo();
  expect([time("report"), time("budget")]).toEqual(["7 9:00", "7 10:00"]);
});
const setUpLate = (h = 9, m = 12) => {
  vi.setSystemTime(on(7, h, m));
  lab.mine.rows = [block("report", on(7, 9)), block("budget", on(7, 10)), block("slides", on(7, 16))];
  lab.shared.rows = [review(on(7, 11), on(7, 12))];
};

it("a dashed block can be put elsewhere by keyboard or left where it was, and Cancel changes nothing", async () => {
  setUpLate();
  await start("Day");
  await more("Running late");
  const key = async (el: HTMLElement | undefined, k: string, o: KeyboardEventInit = {}) => { await act(async () => { need(el, "a dashed block").dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...o })); }); };
  await key(ghosts()[1], "ArrowDown", { altKey: true });
  expect(ghosts()[1]?.getAttribute("aria-label")).toContain("12:15 – 1:15 PM");
  await key(ghosts()[0], "Delete");
  expect(ghosts()).toHaveLength(1);
  await press("Move 1 block");
  expect([time("report"), time("budget")]).toEqual(["7 9:00", "7 12:15"]);
  await more("Running late");
  expect(ghosts().length).toBeGreaterThan(0);
  await press("Cancel");
  expect(ghosts()).toHaveLength(0);
  expect(time("report")).toBe("7 9:00");
});

it("what no longer fits today goes to the next open day, or comes off", async () => {
  vi.setSystemTime(on(7, 15, 40));
  lab.mine.rows = [block("report", on(7, 15, 30), 90), block("budget", on(7, 17))];
  lab.shared.rows = [];
  await start("Day");
  await press("Running late");
  expect(said()).toBe("1 block moves later today, 1 goes to another day. Meetings stay where they are.");
  const choice = [...need(line()?.querySelector("ul"), "the list").querySelectorAll<HTMLElement>('[role="radio"]')];
  expect(choice.map((x) => x.textContent)).toEqual(["Move to tomorrow, 8 AM", "Take it off"]);
  await click(choice[1], "Take it off");
  await press("Change 2 blocks");
  expect(time("report")).toBe("7 15:45");
  expect(lab.mine.get("budget")).toBeUndefined();
  await undo();
  expect([time("report"), time("budget")]).toEqual(["7 15:30", "7 17:00"]);
});

it("says nothing of a block that is being worked on", async () => {
  setUpLate();
  session = { status: "active", session: { title: "x", status: "active", startedAt: new Date(on(7, 9, 2)).toISOString(), endsAt: new Date(on(7, 9, 50)).toISOString() } };
  await start();
  expect(line()).toBeNull();
});

it("in the last working hour, what did not happen today goes to the next working day", async () => {
  vi.setSystemTime(on(9, 17, 5));
  lab.mine.rows = [block("report", on(9, 9)), block("budget", on(9, 11)), block("done", on(9, 13))];
  tasks = [...tasks, { id: "done", title: "Work on done", columnId: "done" }];
  lab.shared.rows = [];
  await start();
  expect(said()).toBe("2 things did not happen today.");
  expect(inLine()).toEqual(["Move to Monday", "Leave them"]);
  await press("Move to Monday");
  expect([time("report"), time("budget"), time("done")]).toEqual(["12 8:00", "12 9:15", "9 13:00"]);
  expect(line()).toBeNull();
  await undo();
  expect(time("report")).toBe("9 9:00");
});

it("what was left alone in the evening is not brought up again by Fit my tasks", async () => {
  vi.setSystemTime(on(7, 17, 5));
  lab.settings = { labsPlansMove: true, labsFitTasks: true };
  lab.mine.rows = [block("report", on(7, 9))];
  lab.shared.rows = [];
  await start();
  expect(said()).toBe("“Work on report” did not happen today.");
  expect(inLine()).toEqual(["Move to tomorrow", "Other times", "Leave it"]);
  await press("Leave it");
  expect(root.querySelector(".hold-line")).toBeNull();
});

it("shares one line with the other parts of Schedule: the plan that changed first, then tasks with no time, then focus time to hold", async () => {
  lab.settings = { labsPlansMove: true, labsFitTasks: true, labsHoldFocus: true, labsDayLoad: true };
  tasks = tasks.map((t) => (t.id === "slides" ? { ...t, due: "2024-02-09" } : t));
  await start();
  const lines = () => [...root.querySelectorAll(".hold-line")].map((x) => x.querySelector(".hold-said")?.textContent);
  expect(lines()).toEqual(["“Design review” now covers your time for “Work on report”."]);
  await press("Leave it");
  expect(lines()).toEqual(["1 task due this week has no time set aside."]);
  // The Board is read once for both.
  expect(lab.call.mock.calls.filter(([x, i]) => x === TASKS && !(i as { assignee?: string }).assignee)).toHaveLength(2);
});
