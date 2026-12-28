// @vitest-environment happy-dom
// "Fit my tasks" (Labs) in the whole app, over a team's schedule and this person's Only me events.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { asha, button, buttons, click, lab, me, need, press, root, row, setLabs, setUp, tearDown } from "./labsHarness";
import { BUSY_DEVICE_KEY } from "../src/busy";
import { addDays, dayKey, type ScheduleEvent } from "../src/model";
import { replyId } from "../src/replies";

vi.mock("@mini/sdk", async (load) => (await import("./labsHarness")).sdkMock(await load<object>()));
vi.mock("@mini/kit", async (load) => (await import("./labsHarness")).kitMock(await load<object>()));
import { App } from "../src/App";

// Wednesday 7 February 2024, a little after nine.
const on = (d: number, h: number, m = 0) => new Date(2024, 1, d, h, m).getTime();
const TASKS = "teamboard.tasks.list.v1", FOCUS = "focus.session.start.v1";
const COLUMNS = [{ id: "todo", name: "To do" }, { id: "done", name: "Done" }];
interface T { id: string; title: string; due?: string | null; columnId: string; mine?: boolean }
let tasks: T[] = [];
const answer = (list: T[]) => ({ board: { columns: COLUMNS }, tasks: list.map(({ mine: _, ...t }) => t) });
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 20)); });
const start = async () => {
  await act(async () => render(<App />, root));
  await vi.waitFor(() => expect(button("Week")).toBeTruthy());
  await settle();
};
const line = () => root.querySelector<HTMLElement>(".fit-line");
const panel = () => root.querySelector<HTMLElement>(".fit-panel");
const ghosts = () => [...root.querySelectorAll<HTMLElement>(".ev.proposed .ev-body")];
const times = () => [...need(panel(), "the panel").querySelectorAll(".fit-when")].map((x) => x.textContent);
const taskRow = (id: string) => need(root.querySelector<HTMLElement>(`[data-task="${id}"]`), `the row of ${id}`);
const box = (id: string) => need(taskRow(id).querySelector<HTMLInputElement>('input[type="checkbox"]'), "its box");
const key = async (el: HTMLElement, k: string, o: KeyboardEventInit = {}) => { await act(async () => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...o })); }); };
const choose = async (id: string, minutes: number) => {
  const s = need(taskRow(id).querySelector("select"), "its length");
  await act(async () => { s.value = String(minutes); s.dispatchEvent(new Event("change", { bubbles: true })); });
};
const open = async () => { await press("Fit my tasks", need(line(), "the line")); };
const written = () => lab.mine.rows.map((r) => r.value as ScheduleEvent).filter((v) => v.about);
const taskOf = (v: ScheduleEvent) => v.about?.task;
const forTask = (task: string, title = expect.any(String) as string) => ({ about: { app: "dev.mini.teamboard", task, title } });
/** The Undo in the shell's message, as the person presses it. */
const undo = async () => { await act(async () => { need(lab.onCommand, "the command listener")({ name: "toast.action", args: { action: "Undo" } }); await new Promise((r) => setTimeout(r, 0)); }); };
const toast = vi.fn<(text: string, action?: string) => void>();
const toasted = () => toast.mock.lastCall;
const mineBlock = (id: string, taskId: string, start: number, o: Partial<ScheduleEvent> = {}) => row(id, { title: `Work on ${taskId}`, kind: "build", start, end: start + 3_600_000, about: { app: "dev.mini.teamboard", task: taskId, title: `Work on ${taskId}` }, ...o });

beforeEach(() => {
  setUp(on(7, 9, 5));
  lab.settings = { labsFitTasks: true };
  lab.actions = [{ id: TASKS }, { id: FOCUS }];
  toast.mockReset();
  lab.toast = toast;
  tasks = [
    { id: "t1", title: "Write the launch note", due: "2024-02-08", columnId: "todo" },
    { id: "t2", title: "Review the budget", due: "2024-02-09", columnId: "todo" },
    { id: "t3", title: "Book the venue", due: null, columnId: "todo" },
    { id: "t4", title: "Asha's task", due: "2024-02-08", columnId: "todo", mine: false },
    { id: "t5", title: "Finished", due: "2024-02-08", columnId: "done" },
  ];
  lab.call.mockImplementation(async (action, input) => (action === TASKS ? answer((input as { assignee?: string }).assignee === "me" ? tasks.filter((t) => t.mine !== false) : tasks) : {}));
  lab.shared.rows = [
    row("a", { title: "Planning", start: on(7, 10), end: on(7, 12) }),
    row("b", { title: "Not mine", host: asha, start: on(7, 12), end: on(7, 18) }),
  ];
});
afterEach(tearDown);

it("shows no trace and asks the Board nothing more with the switch off, and goes at once when it is switched off", async () => {
  lab.settings = {};
  await start();
  expect(line()).toBeNull();
  // What is installed is read once, for the dates of the team's own apps. The Board is not asked for this person's tasks.
  expect(lab.cap.mock.calls.filter(([c]) => c === "actions.invoke")).toEqual([["actions.invoke", "list", {}]]);
  expect(lab.call.mock.calls.filter(([, input]) => (input as { assignee?: string } | undefined)?.assignee === "me")).toEqual([]);
  await press("More");
  expect(document.body.textContent).not.toContain("Fit my tasks");
  await setLabs({ labsFitTasks: true });
  await settle();
  expect(line()?.textContent).toContain("2 Board tasks due this week have no time set aside.");
  await open();
  await setLabs({});
  expect(line()).toBeNull();
  expect(panel()).toBeNull();
});

it("finds times around my events, shows them dashed, adds them as Only me blocks, and takes them all back at once", async () => {
  await start();
  await open();
  expect(document.activeElement).toBe(panel());
  // The person's own, due this week, already ticked; the undated one is with the others.
  expect([...need(panel(), "panel").querySelectorAll(".fit-list")[0]?.querySelectorAll("li") ?? []].map((x) => x.getAttribute("data-task"))).toEqual(["t1", "t2"]);
  expect(taskRow("t1").textContent).toContain("Due tomorrow");
  expect(button("Other open tasks (1)")?.getAttribute("aria-expanded")).toBe("false");
  expect(need(panel(), "panel").textContent).not.toContain("Asha's task");
  need(button("Find times"), "Find times").focus();
  await press("Find times");
  expect(document.activeElement).toBe(button("Add 2 blocks"));
  // 9:15 is open only until Planning at ten; Asha's meeting is not this person's.
  expect(times()).toEqual(["Wed 12 – 1 PM", "Wed 1:15 – 2:15 PM"]);
  expect(ghosts().map((g) => g.getAttribute("aria-label"))).toEqual([
    "Proposed time for Write the launch note, Wednesday, February 7, 12 – 1 PM, not added yet. Delete leaves it out",
    "Proposed time for Review the budget, Wednesday, February 7, 1:15 – 2:15 PM, not added yet. Delete leaves it out",
  ]);
  expect(lab.mine.batch).not.toHaveBeenCalled();
  // What is only proposed is not counted as an event.
  expect(root.querySelector('.col[aria-current="date"]')?.getAttribute("aria-label")).toContain("2 events");
  await press("Add 2 blocks");
  expect(lab.mine.batch).toHaveBeenCalledTimes(1);
  expect(lab.shared.batch).not.toHaveBeenCalled();
  expect(lab.shared.update).not.toHaveBeenCalled();
  expect(written()).toEqual([
    { title: "Write the launch note", kind: "build", start: on(7, 12), end: on(7, 13), host: me, attendees: [], notes: expect.any(String), ...forTask("t1", "Write the launch note") },
    { title: "Review the budget", kind: "build", start: on(7, 13, 15), end: on(7, 14, 15), host: me, attendees: [], notes: expect.any(String), ...forTask("t2", "Review the budget") },
  ]);
  expect(ghosts()).toHaveLength(0);
  // One message says it, with one Undo for both.
  expect(toasted()).toEqual(["Added 2 blocks, only on this device", "Undo"]);
  expect(button("Undo")).toBeUndefined();
  expect(taskRow("t1").textContent).toContain("Set aside Wed 12 – 1 PM");
  expect(box("t1").checked).toBe(false);
  await undo();
  expect(written()).toEqual([]);
  expect(toasted()).toEqual(["Undone for 2 blocks"]);
});

it("a meeting the person cannot come to does not take their time, until it is moved and they are asked again", async () => {
  lab.shared.rows = [row("a", { title: "Planning", host: asha, attendees: [me], start: on(7, 10), end: on(7, 12) })];
  const answer = { answer: "no", start: on(7, 10), of: on(7, 10), name: me.name };
  lab.replies.rows = [{ id: replyId("a", dayKey(on(7, 10)), me.id), value: answer, seq: 5, by: me.id }];
  await start();
  await open();
  await press("Find times");
  expect(times()).toEqual(["Wed 9:15 – 10:15 AM", "Wed 10:30 – 11:30 AM"]);
  expect(panel()?.textContent).not.toContain("Overlaps");
  await press("Clear");
  await act(async () => { lab.shared.rows = [row("a", { title: "Planning", host: asha, attendees: [me], start: on(7, 11), end: on(7, 13) })]; lab.shared.tell(); });
  await press("Find times");
  expect(times()[0]).toBe("Wed 9:15 – 10:15 AM");
  expect(times()[1]).toBe("Wed 1 – 2 PM");
});

it("says so when others here see that the person is busy", async () => {
  lab.kv.set(BUSY_DEVICE_KEY, "this-computer");
  lab.busy.rows = [{ id: `this-computer~${me.id}`, by: me.id, seq: 5, value: { to: addDays(on(7, 0), 28), spans: [] } }];
  await start();
  await open();
  expect(panel()?.textContent).toContain("Others here see only that you are busy then.");
  expect(panel()?.textContent).not.toContain("Nobody is told.");
  await press("Find times");
  await press("Add 2 blocks");
  expect(toasted()).toEqual(["Added 2 blocks, only on this device. Others here see that you are busy then", "Undo"]);
});

it("moves a dashed block with the keyboard, says what it lies over, and leaves one out with Delete", async () => {
  await start();
  await open();
  await press("Find times");
  await key(need(ghosts()[0], "the first"), "ArrowUp", { altKey: true });
  expect(times()[0]).toBe("Wed 11:45 AM – 12:45 PM");
  expect(panel()?.textContent).toContain("Overlaps “Planning”.");
  // Not into the past, and its length is the panel's.
  await key(need(ghosts()[0], "the first"), "ArrowLeft", { altKey: true });
  expect(times()[0]).toBe("Wed 11:45 AM – 12:45 PM");
  expect(panel()?.textContent).toContain("That time has already passed.");
  await key(need(ghosts()[0], "the first"), "ArrowDown", { altKey: true, shiftKey: true });
  expect(times()[0]).toBe("Wed 11:45 AM – 12:45 PM");
  await key(need(ghosts()[0], "the first"), "ArrowRight", { altKey: true });
  expect(times()).toContain("Thu 11:45 AM – 12:45 PM");
  await key(need(ghosts().find((g) => g.textContent?.includes("Review")), "the second"), "Delete");
  expect(ghosts()).toHaveLength(1);
  expect(box("t2").checked).toBe(false);
  await press("Add 1 block");
  expect(written()).toMatchObject([{ ...forTask("t1"), start: on(8, 11, 45), end: on(8, 12, 45) }]);
});

it("offers other times, and says which are after the task's date", async () => {
  await start();
  await open();
  await press("Find times");
  await click(buttons(taskRow("t1")).find((b) => b.textContent === "Other times"), "Other times");
  await vi.waitFor(() => expect(document.querySelector('[role="menu"]')).toBeTruthy());
  const items = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
  expect(items.map((x) => x.textContent)).toEqual(["Wed 2:30 – 3:30 PM", "Thu 8 – 9 AM", "Thu 12 – 1 PM", "Fri 8 – 9 AM, after its date", "Fri 12 – 1 PM, after its date", "Mon 8 – 9 AM, after its date"]);
  await click(items[1], "Thursday");
  expect(times()).toEqual(["Thu 8 – 9 AM", "Wed 1:15 – 2:15 PM"]);
});

it("a length is remembered for the task, and finds its time again around the others", async () => {
  await start();
  await open();
  await press("Find times");
  await choose("t1", 30);
  expect(times()).toEqual(["Wed 9:15 – 9:45 AM", "Wed 1:15 – 2:15 PM"]);
  expect(lab.kv.get("schedule:fitLengths")).toEqual({ t1: 30 });
  // Ticking one more finds a time for it alone.
  await press("Other open tasks (1)");
  await act(async () => { box("t3").click(); });
  expect(times()).toHaveLength(3);
  expect(times().slice(0, 2)).toEqual(["Wed 9:15 – 9:45 AM", "Wed 1:15 – 2:15 PM"]);
});

it("says plainly what does not fit before its date, and takes the nearest time after on a press", async () => {
  lab.shared.rows = [row("away", { title: "Away", start: on(7, 8), end: on(9, 18) })];
  await start();
  await open();
  await press("Find times");
  expect(ghosts()).toHaveLength(0);
  expect(taskRow("t1").textContent).toContain("Does not fit before the end of Thu. The nearest time after is Mon 8 – 9 AM.");
  expect(panel()?.textContent).toContain("2 do not fit.");
  await click(buttons(taskRow("t1")).find((b) => b.textContent === "Use this time"), "Use this time");
  expect(times()).toEqual(["Mon 8 – 9 AM"]);
  // The grid went to where it is.
  expect(ghosts()).toHaveLength(1);
});

it("splits a long task in two and says so", async () => {
  lab.shared.rows = [row("a", { start: on(7, 8), end: on(7, 16) }), row("b", { start: on(7, 17), end: on(8, 9) }), row("c", { start: on(8, 10), end: on(8, 18) })];
  tasks = [need(tasks[0], "t1")];
  await start();
  await open();
  await choose("t1", 120);
  await press("Find times");
  expect(taskRow("t1").textContent).toContain("so it is split in two");
  expect(times()).toEqual(["Wed 4 – 5 PM Part 1 of 2", "Thu 9 – 10 AM Part 2 of 2"]);
  await press("Add 2 blocks");
  expect(written().map((v) => taskOf(v))).toEqual(["t1", "t1"]);
});

it("brings up a block that passed with its task still open, and moves or drops it with an undo", async () => {
  lab.mine.rows = [mineBlock("p1", "t1", on(6, 10)), mineBlock("p2", "t2", on(6, 14)), mineBlock("gone", "t5", on(6, 16)), mineBlock("other", "elsewhere", on(6, 9))];
  await start();
  await open();
  const slipped = () => root.querySelector<HTMLElement>(".fit-slipped");
  expect(slipped()?.textContent).toContain("Did not happen");
  expect([...need(slipped(), "it").querySelectorAll(".fit-title")].map((x) => x.textContent)).toEqual(["Write the launch note", "Review the budget"]);
  // In the grid each says whether its task is done; what the Board does not know, says nothing.
  const said = (id: string) => root.querySelector(`[data-event="${id}"]`)?.getAttribute("aria-label");
  expect(said("p1")).toContain("task not done");
  expect(said("gone")).toContain("task done");
  expect(said("other")).not.toMatch(/task (?:not )?done/);
  await press("Move Write the launch note to the next open time");
  expect(lab.mine.get("p1")?.value).toMatchObject({ start: on(7, 12), end: on(7, 13), ...forTask("t1") });
  expect(toasted()).toEqual(["Moved “Work on t1” to Wed 12 – 1 PM", "Undo"]);
  await undo();
  expect(lab.mine.get("p1")?.value).toMatchObject({ start: on(6, 10) });
  await press("Drop all");
  expect(lab.mine.get("p1")).toBeUndefined();
  expect(lab.mine.get("p2")).toBeUndefined();
  expect(lab.mine.get("other")).toBeTruthy();
  expect(slipped()).toBeNull();
  await undo();
  expect(lab.mine.get("p2")?.value).toMatchObject({ start: on(6, 14), ...forTask("t2") });
  await press("Move all to open times");
  expect(written().filter((v) => v.start > on(7, 9)).map((v) => v.start)).toEqual([on(7, 12), on(7, 13, 15)]);
});

it("offers to free the time kept for a finished task", async () => {
  tasks = tasks.filter((t) => t.id === "t5");
  lab.mine.rows = [mineBlock("f1", "t5", on(8, 10)), mineBlock("f2", "t5", on(9, 10)), mineBlock("past", "t5", on(6, 10))];
  await start();
  await vi.waitFor(() => expect(root.querySelector(".spent-line")?.textContent).toContain("2 blocks are for tasks that are done."));
  await press("Free them");
  expect(lab.mine.rows.map((r) => r.id)).toEqual(["past"]);
  await undo();
  expect(lab.mine.rows.map((r) => r.id).sort()).toEqual(["f1", "f2", "past"]);
  // The panel has it too, whatever the line says.
  await press("More");
  await press("Fit my tasks");
  await press("Free up 2 blocks");
  expect(lab.mine.rows.map((r) => r.id)).toEqual(["past"]);
});

it("an undo leaves alone what changed since", async () => {
  await start();
  await open();
  await press("Find times");
  await press("Add 2 blocks");
  const first = need(lab.mine.rows[0], "the first");
  await act(async () => { lab.mine.rows = lab.mine.rows.map((r) => (r === first ? { ...r, seq: 900 } : r)); lab.mine.tell(); });
  await undo();
  expect(lab.mine.rows.map((r) => r.id)).toEqual([first.id]);
  expect(toasted()).toEqual(["Undone for 1 block"]);
  expect(root.querySelector(".notice")?.textContent).toContain("1 of 2 blocks changed since, so it was left as it is.");
});

it("says when the room refuses, and keeps what was not saved as a proposal", async () => {
  await start();
  await open();
  await press("Find times");
  lab.mine.batch.mockRejectedValueOnce(new Error("The disk is full."));
  await press("Add 2 blocks");
  expect(panel()?.textContent).toContain("2 of 2 blocks could not be saved: The disk is full.");
  expect(ghosts()).toHaveLength(2);
});

it("a task planned in the River counts as having time set aside", async () => {
  lab.mine.rows = [mineBlock("r1", "t1", on(8, 10)), mineBlock("r2", "t2", on(8, 14))];
  await start();
  expect(line()).toBeNull();
});

it("a block opens to its task and to Focus, and says which task it is for", async () => {
  lab.mine.rows = [mineBlock("b1", "t1", on(8, 10))];
  await start();
  await click(root.querySelector<HTMLElement>('[data-event="b1"]'), "the block");
  // The task is named and opened in one place: the line every event set aside for a task has.
  expect(document.querySelector(".about-line")?.textContent).toBe("For a task on Board: Work on t1");
  expect(button("Open task")).toBeUndefined();
  expect(document.querySelector(".task-row")?.textContent).toContain("Due tomorrow.");
  await press("Start focus");
  expect(lab.sendIntent).toHaveBeenCalledExactlyOnceWith({ intent: "focus.start", data: { title: "Work on t1", minutes: 60, linkedTaskId: "t1", expectedWorkspace: "team:first" } });
  expect(document.querySelector(".task-row")?.textContent).toContain("Focus started.");
  await press("Work on t1", need(document.querySelector(".about-line"), "the line"));
  expect(lab.openView).toHaveBeenCalledWith({ app: "dev.mini.teamboard", view: "main", params: { task: "t1" } });
});

it("offers no Focus where it is not installed, and nothing on other events", async () => {
  lab.actions = [{ id: TASKS }];
  lab.mine.rows = [mineBlock("b1", "t1", on(8, 10)), row("x", { title: "Dentist", start: on(8, 12), end: on(8, 13) })];
  await start();
  await click(root.querySelector<HTMLElement>('[data-event="b1"]'), "the block");
  expect(document.querySelector(".about-line")).toBeTruthy();
  expect(button("Start focus")).toBeUndefined();
  await press("Cancel");
  await click(root.querySelector<HTMLElement>('[data-event="x"]'), "another event");
  expect(document.querySelector(".task-row")).toBeNull();
});

it("which task a block was for never reaches the team's schedule", async () => {
  lab.mine.rows = [mineBlock("b1", "t1", on(8, 10))];
  await start();
  await click(root.querySelector<HTMLElement>('[data-event="b1"]'), "the block");
  await press("Everyone here");
  await press("Save");
  await settle();
  const shared = need(lab.shared.get("b1"), "the shared copy").value as ScheduleEvent;
  expect(shared.title).toBe("Work on t1");
  expect(shared).not.toHaveProperty("about");
  // And saved again as Only me, or moved in the grid, a block keeps it.
  lab.mine.rows = [mineBlock("b2", "t2", on(8, 14))];
  await act(async () => { lab.mine.tell(); });
  await key(need(root.querySelector<HTMLElement>('[data-event="b2"]'), "the block"), "ArrowDown", { altKey: true });
  await settle();
  expect(lab.mine.get("b2")?.value).toMatchObject({ ...forTask("t2"), start: on(8, 14, 15) });
});

it("a shared event that carries a task id is moved without it, and says nothing about a task", async () => {
  lab.shared.rows = [row("s1", { title: "Odd one", start: on(6, 10), end: on(6, 11), ...forTask("t1", "Odd one") })];
  await start();
  expect(root.querySelector('[data-event="s1"]')?.getAttribute("aria-label")).not.toContain("task not done");
  await key(need(root.querySelector<HTMLElement>('[data-event="s1"]'), "it"), "ArrowDown", { altKey: true });
  await settle();
  expect(lab.shared.get("s1")?.value).not.toHaveProperty("about");
});

const askFor = async (fit: unknown, h?: { resume: boolean }, at?: { at: number }) => { await act(async () => { for (const cb of [...lab.onViewParams]) cb({ fit: JSON.stringify(fit), ...at }, { initial: false, resume: false, ...h }); }); await settle(); };

it("opens with just the tasks another app asks for, on that day, with times found", async () => {
  await start();
  await askFor({ day: "2024-02-09", tasks: [{ id: "t1", title: "Old words", minutes: 45 }, { id: "new", title: "Not on the Board yet", minutes: 30 }, { id: "t5", title: "Finished", minutes: 30 }] });
  expect(button("Day")?.getAttribute("aria-selected") ?? button("Day")?.getAttribute("aria-checked")).toBe("true");
  expect(root.querySelector("h1")?.textContent).toContain("Friday, February 9");
  expect([...root.querySelectorAll("[data-task]")].map((x) => x.getAttribute("data-task"))).toEqual(["t1", "new"]);
  expect(taskRow("t1").textContent).toContain("Write the launch note");
  expect(times()).toEqual(["Fri 8 – 8:45 AM", "Fri 9 – 9:30 AM"]);
  expect(ghosts()).toHaveLength(2);
  expect(lab.mine.batch).not.toHaveBeenCalled();
  await press("Add 2 blocks");
  expect(written().map((v) => [taskOf(v), v.start])).toEqual([["t1", on(9, 8)], ["new", on(9, 9)]]);
  await press("Show all my tasks");
  expect([...root.querySelectorAll("[data-task]")].map((x) => x.getAttribute("data-task"))).toEqual(["t1", "t2", "t3"]);
});

it("shows the week when an ask names no day", async () => {
  await start();
  await act(async () => { button("Day")?.click(); });
  await askFor({ tasks: [{ id: "t1", title: "Old words" }] });
  expect(button("Week")?.getAttribute("aria-selected") ?? button("Week")?.getAttribute("aria-checked")).toBe("true");
  expect([...root.querySelectorAll("[data-task]")].map((x) => x.getAttribute("data-task"))).toEqual(["t1"]);
});

it("ignores an ask that is not one, or that was already carried out, and says so when the switch is off", async () => {
  await start();
  await askFor({ tasks: "all of them" });
  await askFor({ tasks: [{ id: "t1", title: "x", minutes: 30 }] }, { resume: true });
  expect(panel()).toBeNull();
  // Nor one a restored window comes back with, when it says how old it is.
  await askFor({ tasks: [{ id: "t1", title: "x", minutes: 30 }] }, undefined, { at: on(6, 9) });
  expect(panel()).toBeNull();
  await setLabs({});
  await askFor({ tasks: [{ id: "t1", title: "x", minutes: 30 }] });
  expect(root.textContent).toContain("Fit my tasks is off, so these tasks were not placed.");
  expect(panel()).toBeNull();
});

it("keeps proposals when the panel closes, and says they are not added", async () => {
  await start();
  await open();
  await press("Find times");
  await key(need(panel(), "panel"), "Escape");
  expect(panel()).toBeNull();
  expect(ghosts()).toHaveLength(2);
  expect(line()?.textContent).toContain("2 proposed blocks are not added yet.");
  await vi.waitFor(() => expect(document.activeElement).toBe(button("Review")));
  await click(ghosts()[1], "a dashed block");
  await vi.waitFor(() => expect(document.activeElement?.getAttribute("aria-label")).toContain("Other times for Review the budget"));
});

it("shares the one line above the grid with time to hold and with what a search found", async () => {
  lab.settings = { labsFitTasks: true, labsHoldFocus: true, labsDayLoad: true };
  lab.shared.rows = [...lab.shared.rows, row("far", { title: "Board offsite", start: on(20, 10), end: on(20, 11) })];
  await start();
  const lines = () => [...root.querySelectorAll(".hold-line, .elsewhere, .load-said")].map((x) => x.getAttribute("aria-label") ?? x.textContent);
  expect(lines()).toEqual(["Fit my tasks"]);
  const search = need(root.querySelector<HTMLInputElement>('input[aria-label="Search events"]'), "the search");
  await act(async () => { search.value = "offsite"; search.dispatchEvent(new Event("input", { bubbles: true })); });
  expect(lines()).toEqual(["Matches at other times"]);
  await act(async () => { search.value = ""; search.dispatchEvent(new Event("input", { bubbles: true })); });
  // With time set aside for every task, the line is for holding time again.
  lab.mine.rows = [mineBlock("r1", "t1", on(8, 10)), mineBlock("r2", "t2", on(8, 14))];
  await act(async () => { lab.mine.tell(); });
  expect(lines()).toEqual(["Focus time"]);
});

it("is offered once: on the line while it is there, else in the menu", async () => {
  const row = () => [...document.querySelectorAll<HTMLElement>('[role^="menuitem"]')].find((x) => x.textContent === "Fit my tasks");
  await start();
  expect(line()?.textContent).toContain("Fit my tasks");
  await press("More");
  expect(document.querySelector('[role^="menuitem"]')).not.toBeNull();
  expect(row()).toBeUndefined();
  await press("More");
  lab.mine.rows = [mineBlock("r1", "t1", on(8, 10)), mineBlock("r2", "t2", on(8, 14))];
  await act(async () => { lab.mine.tell(); });
  expect(line()).toBeNull();
  await press("More");
  await click(row(), "the row in More");
  expect(panel()).not.toBeNull();
});

it("says why there is nothing to list", async () => {
  lab.actions = [];
  await start();
  await press("More");
  await click([...document.querySelectorAll<HTMLElement>('[role^="menuitem"]')].find((x) => x.textContent === "Fit my tasks"), "the row in More");
  expect(panel()?.textContent).toContain("Board is not installed or is turned off");
  expect(button("Find times")).toBeUndefined();
});

it("reads the Board again when it did not answer", async () => {
  lab.call.mockRejectedValue(new Error("busy"));
  await start();
  await press("More");
  await click([...document.querySelectorAll<HTMLElement>('[role^="menuitem"]')].find((x) => x.textContent === "Fit my tasks"), "the row in More");
  expect(panel()?.textContent).toContain("The Board did not answer");
  lab.call.mockImplementation(async (action) => (action === TASKS ? answer([]) : {}));
  await press("Try again");
  await settle();
  expect(panel()?.textContent).toContain("You have no open tasks on the Board.");
});

it("is a sheet in a narrow pane", async () => {
  await tearDown();
  setUp(on(7, 9, 5), 420);
  lab.settings = { labsFitTasks: true };
  lab.actions = [{ id: TASKS }];
  lab.call.mockImplementation(async (action) => (action === TASKS ? answer(tasks) : {}));
  await start();
  await open();
  expect(panel()).toBeNull();
  const sheet = need(root.querySelector<HTMLElement>('.mini-sheet[role="dialog"]'), "the sheet");
  expect(sheet.textContent).toContain("Write the launch note");
  await press("Find times", sheet);
  expect(sheet.querySelectorAll(".fit-when")).toHaveLength(3);
});

it("is not offered where a block could not stay on this device", async () => {
  lab.mine.readOnly = true;
  await start();
  expect(line()).toBeNull();
  await press("More");
  expect(document.body.textContent).not.toContain("Fit my tasks");
});
