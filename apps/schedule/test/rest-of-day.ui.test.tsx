// @vitest-environment happy-dom
// "Move the rest of the day" (Labs) in the whole app, over a team's schedule and this person's Only me events.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import manifest from "../manifest.json";
import { asha, button, buttons, click, handOver, lab, me, moment, need, press, root, row, setLabs, setUp, tearDown } from "./labsHarness";
import { dayKey, type ScheduleEvent } from "../src/model";
import { replyId } from "../src/replies";

vi.mock("@mini/sdk", async (load) => (await import("./labsHarness")).sdkMock(await load<object>()));
vi.mock("@mini/kit", async (load) => (await import("./labsHarness")).kitMock(await load<object>()));
import { App } from "../src/App";
import { OTHERS_LAB, OTHERS_TOLD, othersLab, watchOthers } from "../src/useOtherPlaces";

// Wednesday 7 February 2024, twenty to eleven.
const on = (d: number, h: number, m = 0) => new Date(2024, 1, d, h, m).getTime();
const TASKS = "teamboard.tasks.list.v1", STATUS = "focus.session.status.v1";
let focus: unknown = { status: "idle", remainingSeconds: 0 };
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 20)); });
const start = async () => {
  await act(async () => render(<App />, root));
  await vi.waitFor(() => expect(button("Week")).toBeTruthy());
  await settle();
};
const task = (id: string, title: string, start: number, end: number, o: Partial<ScheduleEvent> = {}) => row(id, { title, kind: "build", start, end, about: { app: "dev.mini.teamboard", task: `t-${id}`, title }, ...o });
/** A meeting that was put there after the time was set aside. */
const landed = (start: number, end: number) => { lab.mine.rows = lab.mine.rows.map((r) => ({ ...r, at: on(5, 9) })); lab.shared.rows = [{ ...row("review", { title: "Design review", host: asha, attendees: [me], start, end }), at: on(6, 9) }]; };
const line = () => root.querySelector<HTMLElement>(".rest-line");
const panel = () => root.querySelector<HTMLElement>(".rest-panel");
const restRow = (id: string) => need(document.querySelector<HTMLElement>(`[data-rest="${id}"]`), `the row of ${id}`);
const box = (id: string) => need(restRow(id).querySelector<HTMLInputElement>("input"), "its box");
const words = (id: string) => restRow(id).querySelector(".fit-sub")?.textContent?.trim();
const ghosts = () => [...root.querySelectorAll<HTMLElement>(".ev.proposed .ev-body")];
const labels = () => ghosts().map((g) => g.getAttribute("aria-label"));
const later = async (text: string) => click([...document.querySelectorAll<HTMLElement>('[role="radio"]')].find((b) => b.textContent === text), text);
const time = (id: string) => { const v = lab.mine.get(id)?.value as ScheduleEvent | undefined; return v ? [v.start, v.end] : null; };
const running = async () => { await press("More"); await press("Running late…"); await settle(); };
const undo = async () => { await act(async () => { need(lab.onCommand, "the command listener")({ name: "toast.action", args: { action: "Undo" } }); await new Promise((r) => setTimeout(r, 0)); }); };
const toast = vi.fn<(text: string, action?: string) => void>();
const session = (title: string, until: number) => ({ status: "active", remainingSeconds: 60, session: { title, status: "active", startedAt: new Date(on(7, 10, 5)).toISOString(), endsAt: new Date(until).toISOString() } });

beforeEach(() => {
  setUp(on(7, 10, 40));
  lab.settings = { labsRestOfDay: true };
  lab.actions = [{ id: TASKS }];
  lab.apps = [{ id: "dev.mini.focus", name: "Focus" }];
  toast.mockReset();
  lab.toast = toast;
  focus = { status: "idle", remainingSeconds: 0 };
  lab.call.mockImplementation(async (action) => {
    if (action === STATUS) return focus;
    if (action !== TASKS) return {};
    return { board: { columns: [{ id: "todo", name: "To do" }, { id: "done", name: "Done" }] }, tasks: lab.mine.rows.flatMap((r) => { const a = (r.value as ScheduleEvent).about; return a ? [{ id: a.task, title: a.title, columnId: "todo" }] : []; }) };
  });
  lab.shared.rows = [row("review", { title: "Design review", host: asha, attendees: [me], start: on(7, 12), end: on(7, 13) })];
  lab.mine.rows = [
    task("spec", "Write the spec", on(7, 10), on(7, 11)), task("budget", "Budget sheet", on(7, 11), on(7, 12)), task("slides", "Slides", on(7, 13, 30), on(7, 14, 30)),
    row("dentist", { title: "Dentist", start: on(7, 16), end: on(7, 17) }),
  ];
});
afterEach(tearDown);

it("shows no trace, asks nothing and keeps nothing with the switch off, and goes at once when it is switched off", async () => {
  lab.settings = {};
  landed(on(7, 11), on(7, 12));
  await start();
  expect(line()).toBeNull();
  expect(root.textContent).not.toContain("Running late");
  await press("More");
  expect(document.body.textContent).not.toContain("Running late");
  await press("More");
  // Once, for the Focus sessions the calendar shows anyway.
  expect(lab.call.mock.calls.filter(([action]) => action === STATUS)).toHaveLength(1);
  expect(lab.cap.mock.calls.filter(([, , i]) => String(i?.key).includes("restOfDay"))).toEqual([]);
  // A meeting on planned time is said by the line that is always there, with the switch on too, and by no other.
  expect(root.querySelectorAll(".hold-line")).toHaveLength(1);
  expect(root.querySelector(".landed-line")?.textContent).toContain("Design review now covers");
  await setLabs({ labsRestOfDay: true });
  await settle();
  await running();
  expect(panel()).toBeTruthy();
  await setLabs({});
  expect(panel()).toBeNull();
  expect(line()).toBeNull();
  expect(ghosts()).toHaveLength(0);
});

it("shows where everything would go, moves it in one press, and puts all of it back with one Undo", async () => {
  await start();
  expect(line()).toBeNull();
  await running();
  expect(document.activeElement?.textContent).toBe("30 min");
  expect(words("spec")).toBe("Goes on until 11:30 AM was 11 AM");
  expect(words("budget")).toBe("1 – 2 PM was 11 AM");
  expect(words("slides")).toBe("2:10 – 3:10 PM was 1:30 PM");
  expect(words("dentist")).toBe("Stays at 4 – 5 PM");
  expect(labels()).toEqual([
    "New time for Write the spec, Wednesday, February 7, 10 – 11:30 AM, not moved yet. Delete leaves it where it is",
    "New time for Budget sheet, Wednesday, February 7, 1 – 2 PM, not moved yet. Delete leaves it where it is",
    "New time for Slides, Wednesday, February 7, 2:10 – 3:10 PM, not moved yet. Delete leaves it where it is",
  ]);
  // Each event is drawn once, where it would be, with a trace of where it is; the day still counts them all.
  expect(root.querySelectorAll(".ev-was")).toHaveLength(3);
  expect(root.querySelectorAll('.ev:not(.proposed) [data-event="budget"]')).toHaveLength(0);
  expect(root.querySelector('.col[aria-current="date"]')?.getAttribute("aria-label")).toContain("5 events");
  expect(lab.mine.batch).not.toHaveBeenCalled();
  await press("Move 3 blocks");
  expect([time("spec"), time("budget"), time("slides"), time("dentist")]).toEqual([[on(7, 10), on(7, 11, 30)], [on(7, 13), on(7, 14)], [on(7, 14, 10), on(7, 15, 10)], [on(7, 16), on(7, 17)]]);
  expect(lab.shared.batch).not.toHaveBeenCalled();
  expect(lab.shared.update).not.toHaveBeenCalled();
  expect(panel()).toBeNull();
  expect(toast.mock.lastCall).toEqual(["Moved 3 blocks", "Undo"]);
  await undo();
  expect([time("spec"), time("budget"), time("slides")]).toEqual([[on(7, 10), on(7, 11)], [on(7, 11), on(7, 12)], [on(7, 13, 30), on(7, 14, 30)]]);
  expect(toast.mock.lastCall).toEqual(["Undone for 3 blocks"]);
});

it("an Undo leaves what changed since, and says so", async () => {
  await start();
  await running();
  await press("Move 3 blocks");
  await act(async () => { await lab.mine.update("budget", { ...(lab.mine.get("budget")?.value as ScheduleEvent), title: "Budget, second look" }); });
  // The room refuses a version that is not the one it was read at; here the undo itself looks first.
  await undo();
  expect(time("budget")).toEqual([on(7, 13), on(7, 14)]);
  expect(time("spec")).toEqual([on(7, 10), on(7, 11)]);
  expect(root.textContent).toContain("1 of 3 blocks changed since, so it was left as it is.");
});

it("starts again from now, and a step of the choice shows at once", async () => {
  await start();
  await running();
  await later("From now");
  expect(words("spec")).toBe("10:40 – 11:40 AM was 10 AM");
  expect(panel()?.textContent).toContain("“Write the spec” starts now, at its full length.");
  await later("15 min");
  expect(words("spec")).toBe("Goes on until 11:15 AM was 11 AM");
});

it("another private event moves only when it is ticked, and a ticked one stays when it is unticked", async () => {
  await start();
  await running();
  expect(box("dentist").checked).toBe(false);
  expect(panel()?.textContent).toContain("Other blocks today (1)These stay unless you tick them");
  await later("1 hr");
  await act(async () => { box("dentist").click(); });
  await act(async () => { box("slides").click(); });
  expect(words("slides")).toBe("Stays at 1:30 – 2:30 PM");
  // Slides stays in the way of what moves; the dentist need not move for that, though it may.
  expect(words("dentist")).toBe("Stays at 4 – 5 PM");
  await press("Move 2 blocks");
  expect([time("slides"), time("dentist"), time("budget")]).toEqual([[on(7, 13, 30), on(7, 14, 30)], [on(7, 16), on(7, 17)], [on(7, 14, 30), on(7, 15, 30)]]);
});

it("Delete on a dashed block leaves it where it is, and a press on one goes to its row", async () => {
  await start();
  await running();
  const slides = need(ghosts()[2], "the third dashed block");
  await click(slides, "it");
  expect(document.activeElement).toBe(box("slides"));
  await act(async () => { slides.dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", bubbles: true, cancelable: true })); });
  expect(box("slides").checked).toBe(false);
  expect(labels()).toHaveLength(2);
});

it("names what has no room today, with one choice for all of it", async () => {
  lab.shared.rows = [row("late", { title: "Workshop", host: asha, attendees: [me], start: on(7, 13), end: on(7, 18) })];
  await start();
  await running();
  expect(words("budget")).toBe("11:30 AM – 12:30 PM was 11 AM");
  expect(words("slides")).toBe("Tomorrow 8 – 9 AM was 1:30 PMNo room left today");
  expect(panel()?.textContent).toContain("“Slides” does not fit today.");
  await later("Leave as it is");
  expect(words("slides")).toBe("Stays at 1:30 – 2:30 PMNo room left today");
  await later("Next open time");
  await press("Move 3 blocks");
  expect(time("slides")).toEqual([on(8, 8), on(8, 9)]);
});

it("offers what passed this morning, unticked", async () => {
  lab.mine.rows.push(task("mail", "Answer the print shop", on(7, 8), on(7, 8, 30)), row("walk", { title: "Walk", start: on(7, 7), end: on(7, 8) }));
  await start();
  await running();
  expect(words("mail")).toBe("Was 8 – 8:30 AM");
  expect(document.querySelector('[data-rest="walk"]')).toBeNull();
  await later("From now");
  await act(async () => { box("mail").click(); });
  expect(words("mail")).toBe("1 – 1:30 PM was 8 AM");
});

it("keeps to the person's own hours and lunch, and tomorrow's too", async () => {
  lab.settings = { labsRestOfDay: true, labsWorkHours: true, workingHours: { days: [null, ...Array.from({ length: 5 }, () => ({ from: 540, to: 930 })), null], lunch: { from: 660, to: 720 } } };
  await start();
  await running();
  // Lunch is from 11 to 12, Design review from 12 to 1, and the day ends at half past three.
  expect(words("budget")).toBe("1 – 2 PM was 11 AM");
  expect(words("slides")).toBe("2:10 – 3:10 PM was 1:30 PM");
  await later("From now");
  expect(words("spec")).toBe("1 – 2 PM was 10 AM");
  expect(words("slides")).toBe("Tomorrow 9 – 10 AM was 1:30 PMNo room left today");
});

it("goes around what the person has on in another workspace, today and in the days ahead", async () => {
  const shell: ((c: { name: string; args?: unknown }) => void)[] = [];
  const stop = watchOthers({ on: (_ev, fn) => { shell.push(fn); return () => {}; } });
  const word = (name: string, args: unknown) => act(async () => { for (const fn of shell) fn({ name, args }); });
  const away = (id: string, d: number, h: number, hours: number) => ({ id, title: id, start: on(d, h), end: on(d, h + hours), day: `2024-02-0${d}` });
  await word(OTHERS_LAB, { on: true });
  await start();
  await word(OTHERS_TOLD, { places: [{ key: "p00000000000000aa", name: "Personal", color: "#34a853", kind: "personal", state: "ok", events: [away("Dentist", 7, 13, 5), away("Run", 8, 8, 1)] }] });
  await running();
  // Between the design review and the dentist, which goes on until six, nothing is open.
  expect(words("budget")).toBe("Tomorrow 9 – 10 AM was 11 AMNo room left today");
  await tearDown();
  stop(); othersLab.set(false);
});

it("works from the schedule as it is: a block moved by hand and a meeting that lands while the panel is open", async () => {
  await start();
  await running();
  await act(async () => { await lab.mine.update("budget", { ...(lab.mine.get("budget")?.value as ScheduleEvent), start: on(7, 15), end: on(7, 16) }); });
  expect(words("budget")).toBe("Stays at 3 – 4 PM");
  await act(async () => { lab.shared.rows = [...lab.shared.rows, row("call", { title: "Call", host: asha, attendees: [me], start: on(7, 14), end: on(7, 14, 30) })]; lab.shared.tell(); });
  expect(words("slides")).toBe("2:30 – 3:30 PM was 1:30 PM");
});

it("writes nothing over a block another window changed in the same moment, and shows the rest", async () => {
  await start();
  await running();
  // The other window's change is in the room before this page has drawn it.
  const entry = need(lab.mine.get("budget"), "the block");
  lab.mine.rows = lab.mine.rows.map((r) => (r === entry ? { ...r, seq: 50, value: { ...(r.value as ScheduleEvent), start: on(7, 17), end: on(7, 18) } } : r));
  await press("Move 3 blocks");
  expect(time("budget")).toEqual([on(7, 17), on(7, 18)]);
  expect(time("slides")).toEqual([on(7, 14, 10), on(7, 15, 10)]);
  expect(panel()).toBeNull();
  expect(root.textContent).toContain("1 of 3 blocks could not be moved, because it changed a moment ago.");
});

it("does not count a meeting the person cannot come to, nor an event of the whole day", async () => {
  lab.replies.rows = [{ id: replyId("review", dayKey(on(7, 12)), me.id), value: { answer: "no", start: on(7, 12), of: on(7, 12), name: me.name }, seq: 5, by: me.id }];
  lab.mine.rows.push(row("birthday", { title: "Birthday", start: on(7, 0), end: on(8, 0) }));
  await start();
  expect(line()).toBeNull();
  await running();
  expect(words("budget")).toBe("11:30 AM – 12:30 PM was 11 AM");
  expect(document.querySelector('[data-rest="birthday"]')).toBeNull();
});

it("says so calmly when nothing is left to move", async () => {
  lab.mine.rows = [];
  await start();
  await running();
  expect(panel()?.textContent).toContain("None of the time you set aside for tasks or focus is left today.");
  expect(buttons(need(panel(), "panel")).map((b) => b.textContent || b.getAttribute("aria-label"))).toEqual(["Close", "Close"]);
  await press("Close", need(panel(), "panel"));
  expect(panel()).toBeNull();
});

describe("the line", () => {
  it("leaves a meeting that landed on a block to the line that is there for it, which comes first; the preview moves that block with the rest", async () => {
    focus = session("Write the spec", on(7, 11, 10));
    landed(on(7, 11, 30), on(7, 12, 30));
    await start();
    expect([...root.querySelectorAll(".hold-line")].map((l) => l.className)).toEqual(["hold-line landed-line"]);
    await running();
    expect(root.querySelector(".hold-line")).toBeNull();
    expect(words("budget")).toBe("12:30 – 1:30 PM was 11 AM");
    await press("Cancel");
    await press("Leave it", need(root.querySelector<HTMLElement>(".landed-line"), "the line about the meeting"));
    expect([...root.querySelectorAll(".hold-line")].map((l) => l.className)).toEqual(["hold-line rest-line"]);
  });
  it("says that Focus goes on into the next block, and offers the smallest step that is enough", async () => {
    focus = session("Write the spec", on(7, 11, 10));
    await start();
    expect(line()?.querySelector(".hold-said")?.textContent).toBe("“Write the spec” goes on until 11:10 AM, and “Budget sheet” is planned for 11 AM.");
    await press("Move the rest…", need(line(), "the line"));
    expect(words("spec")).toBe("Goes on until 11:15 AM was 11 AM");
    // Budget sheet no longer fits before Design review.
    expect(words("budget")).toBe("1 – 2 PM was 11 AM");
  });
  it("takes the step that is enough when Focus answers after the panel is open, and keeps the one the person chooses", async () => {
    let answer: (v: unknown) => void = () => {};
    const was = lab.call.getMockImplementation();
    lab.call.mockImplementation(async (action, input) => (action === STATUS ? new Promise((r) => { answer = r; }) : was?.(action, input)));
    await start();
    await running();
    expect(need(document.querySelector('[role="radio"][aria-checked="true"]'), "the choice").textContent).toBe("30 min");
    await act(async () => { answer(session("Write the spec", on(7, 11, 10))); await new Promise((r) => setTimeout(r, 0)); });
    expect(need(document.querySelector('[role="radio"][aria-checked="true"]'), "the choice").textContent).toBe("15 min");
    await later("1 hr");
    expect(words("spec")).toBe("Goes on until 12 PM was 11 AM");
  });
  it("counts a block that Focus started early as the one that is on", async () => {
    focus = session("Budget sheet", on(7, 11, 50));
    await start();
    expect(line()).toBeNull();
    await running();
    expect(words("budget")).toBe("Goes on until 12 PM“Design review” starts then");
  });
  it("is not said again that day once it was left, after a restart too, and the next block is another matter", async () => {
    focus = session("Write the spec", on(7, 11, 10));
    await start();
    await press("Leave it", need(line(), "the line"));
    expect(line()).toBeNull();
    await act(async () => render(null, root));
    await start();
    expect(line()).toBeNull();
    focus = session("Budget sheet", on(7, 13, 50)); moment();
    await act(async () => render(null, root));
    await start();
    expect(line()?.textContent).toContain("“Budget sheet” goes on until 1:50 PM, and “Slides” is planned for 1:30 PM.");
  });
});

it("offers nothing where the person's Only me events cannot be changed", async () => {
  lab.mine.readOnly = true;
  focus = session("Write the spec", on(7, 11, 10));
  await start();
  expect(line()).toBeNull();
  expect(root.textContent).not.toContain("Running late");
  await handOver({ restOfDay: true });
  await settle();
  expect(panel()).toBeNull();
  expect(root.textContent).toContain("Your Only me events are not open here, so nothing can be moved.");
});

it("is opened by the launcher, and only opened: no action, assistant or other app can move anything", async () => {
  expect(JSON.stringify(manifest.actions)).not.toMatch(/restOfDay|running late/i);
  await start();
  await handOver({ restOfDay: true, later: 60, move: true, ids: ["dentist"] });
  await settle();
  expect(panel()).toBeTruthy();
  expect(box("dentist").checked).toBe(false);
  expect(need(document.querySelector('[role="radio"][aria-checked="true"]'), "the choice").textContent).toBe("30 min");
  expect(lab.mine.batch).not.toHaveBeenCalled();
  // One that was restored with the window, and dealt with, does not open it again.
  await press("Cancel");
  await handOver({ restOfDay: true }, { initial: true });
  await settle();
  await press("Cancel");
  await handOver({ restOfDay: true }, { initial: true });
  await settle();
  expect(panel()).toBeNull();
  await handOver({ restOfDay: true, at: on(7, 9) });
  await settle();
  expect(panel()).toBeNull();
});

it("says where to turn it on when the launcher asks for it with the switch off", async () => {
  lab.settings = {};
  await start();
  await handOver({ restOfDay: true });
  await settle();
  expect(root.textContent).toContain("Move the rest of the day is off. Turn it on in Settings › Advanced › Labs, then try again.");
});

it("says so in a Schedule that the launcher opened for it, once", async () => {
  lab.settings = {};
  await start();
  await handOver({ restOfDay: true }, { initial: true });
  await settle();
  const off = "Move the rest of the day is off.";
  expect(root.textContent).toContain(off);
  // The same window, restored later with what it was opened with, does not say it again.
  await act(async () => render(null, root));
  await start();
  await handOver({ restOfDay: true }, { initial: true });
  await settle();
  expect(root.textContent).not.toContain(off);
});

it("in a narrow pane is a sheet, and Cancel gives it back untouched", async () => {
  await tearDown();
  setUp(on(7, 10, 40), 360);
  lab.settings = { labsRestOfDay: true };
  lab.mine.rows = [task("spec", "Write the spec", on(7, 10), on(7, 11)), task("budget", "Budget sheet", on(7, 11), on(7, 12))];
  await start();
  await running();
  const sheet = need(document.querySelector<HTMLElement>('[role="dialog"]'), "the sheet");
  expect(words("budget")).toBe("11:30 AM – 12:30 PM was 11 AM");
  expect(panel()).toBeNull();
  await press("Cancel", sheet);
  expect(lab.mine.batch).not.toHaveBeenCalled();
});

it("in a personal schedule, goes by who is on an event", async () => {
  lab.shared.scope.kind = "personal";
  lab.shared.rows = [
    task("spec", "Write the spec", on(7, 10), on(7, 11)), row("lunch", { title: "Lunch with Ben", attendees: [{ id: "name:ben", name: "Ben" }], start: on(7, 11, 30), end: on(7, 12, 30) }),
    row("gym", { title: "Gym", start: on(7, 17), end: on(7, 18) }),
  ];
  await start();
  await running();
  expect(words("spec")).toBe("Goes on until 11:30 AM was 11 AM");
  expect(document.querySelector('[data-rest="lunch"]')).toBeNull();
  expect(box("gym").checked).toBe(false);
  await press("Move 1 block");
  expect((need(lab.shared.get("spec"), "the block").value as ScheduleEvent).end).toBe(on(7, 11, 30));
});
