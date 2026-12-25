// @vitest-environment happy-dom
// "Days away" (Labs, labsAway) in the whole app: the tick, the one line above the week, the list, and an Undo for every press.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { asha, ben, button, buttons, click, field, lab, me, need, press, root, row, setUp, tearDown, type } from "./labsHarness";
import type { ScheduleEvent } from "../src/model";

vi.mock("@mini/sdk", async (load) => (await import("./labsHarness")).sdkMock(await load<object>()));
vi.mock("@mini/kit", async (load) => (await import("./labsHarness")).kitMock(await load<object>()));
import { App } from "../src/App";

// Monday 5 February 2024, nine o'clock. The days away are Thursday and Friday.
const on = (d: number, h = 0) => new Date(2024, 1, d, h).getTime();
const LIST = "teamboard.tasks.list.v1", GET = "teamboard.task.get.v1", UPDATE = "teamboard.task.update.v1", KEY = "schedule.away.v1/team";
const settle = (ms = 10) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const start = async () => { await act(async () => render(<App />, root)); await vi.waitFor(() => expect(button("Week")).toBeTruthy()); await settle(); };
const openEvent = async (title: string) => { await click(need([...root.querySelectorAll<HTMLElement>("button")].find((e) => e.getAttribute("aria-label")?.startsWith(title) || e.textContent?.trim() === title), title), title); await settle(); };
const dialog = () => document.querySelector<HTMLElement>(".mini-dialog");
const line = () => root.querySelector<HTMLElement>(".away-line");
const tick = () => need([...document.querySelectorAll<HTMLLabelElement>(".away-tick label")][0], "the tick").querySelector("input") as HTMLInputElement;
const rows = () => [...document.querySelectorAll(".away-group .away-row")].map((r) => r.querySelector(".away-title")?.textContent);
const news = () => document.querySelector(".away-news .away-said")?.textContent;
const wrong = () => document.querySelector(".away-news .mini-error-note")?.textContent;
const starts = (text: string) => need(buttons().find((b) => b.getAttribute("aria-label")?.startsWith(text)), text);
const holiday = (o: Partial<ScheduleEvent> = {}) => row("trip", { title: "Holiday", start: on(8), end: on(10), ...o });
const mark = () => lab.kv.set(KEY, { v: 1, ids: ["trip"] });
let due: Record<string, string | null>;

beforeEach(() => {
  setUp(on(5, 9));
  lab.settings = { labsAway: true };
  lab.actions = [LIST, GET, UPDATE].map((id) => ({ id }));
  due = { t1: "2024-02-09", t2: "2024-02-12", t3: "2024-02-08" };
  lab.call.mockImplementation(async (action, input) => {
    const { id, due: to, assignee } = input as { id: string; due: string; assignee?: string };
    if (action === GET) return { id, due: due[id] };
    if (action === UPDATE) { due[id] = to; return { task: { id } }; }
    if (action !== LIST) return {};
    const tasks = [["t1", "Write the launch post"], ["t2", "Send the invoice"], ["t3", "Ben's own task"]].map(([id = "", title]) => ({ id, title, due: due[id], columnId: "todo" }));
    return { board: { columns: [{ id: "todo", name: "To do" }, { id: "done", name: "Done" }] }, tasks: assignee ? tasks.slice(0, 2) : tasks };
  });
  lab.shared.rows = [
    holiday(),
    row("demo", { title: "Product demo", host: ben, attendees: [me], start: on(8, 10), end: on(8, 11) }),
    row("daily", { title: "Standup", host: asha, attendees: [me, ben], start: on(1, 9), end: on(1, 10), repeat: "weekdays" }),
    row("lead", { title: "Budget review", attendees: [ben], start: on(9, 14), end: on(9, 15) }),
  ];
  lab.mine.rows = [row("block", { title: "Write the launch post", kind: "build", start: on(8, 14), end: on(8, 15), about: { app: "dev.mini.teamboard", task: "t1", title: "Write the launch post" } })];
});
afterEach(tearDown);

const openList = async () => { mark(); await start(); await openEvent("Holiday"); await click(need([...document.querySelectorAll<HTMLElement>(".away-tick .mini-disc-head")][0], "the list"), "the list"); await settle(); };

it("is nowhere while its switch is off", async () => {
  lab.settings = {};
  mark();
  await start();
  await openEvent("Holiday");
  expect(document.querySelector(".away-tick")).toBeNull();
  expect(line()).toBeNull();
});

it("offers the tick unticked when the title says it, says who sees the event, and keeps the mark on this device alone", async () => {
  await start();
  await openEvent("Holiday");
  expect(tick().checked).toBe(false);
  expect(document.querySelector(".away-tick")?.textContent).toContain("Everyone in Team sees this event. The tick is only for you.");
  expect(lab.kv.get(KEY)).toBeUndefined();
  await click(tick(), "the tick");
  await settle();
  expect(lab.kv.get(KEY)).toEqual({ v: 1, ids: ["trip"] });
  expect(document.querySelector(".away-tick .known-said")?.textContent).toBe(", 3 meetings, 1 task due, 1 block");
  expect(lab.shared.update).not.toHaveBeenCalled();
  await click(tick(), "the tick");
  await settle();
  expect(lab.kv.get(KEY)).toEqual({ v: 1, ids: [] });
});

it("has the tick in the menu for any other whole day, and none for a time of day or somebody else's days", async () => {
  lab.shared.rows = [holiday({ title: "Berlin" }), row("theirs", { title: "Asha on holiday", host: asha, attendees: [me], start: on(6), end: on(7) })];
  await start();
  await openEvent("Berlin");
  expect(document.querySelector(".away-tick")).toBeNull();
  await click(need(dialog(), "the dialog").querySelector<HTMLElement>('[aria-label="More"]'), "More");
  await click(need(buttons().find((b) => b.textContent?.trim() === "I’m away then"), "the row"), "I'm away then");
  expect(tick().checked).toBe(true);
  await press("Cancel");
  await openEvent("Asha on holiday");
  expect(document.querySelector(".away-tick")).toBeNull();
  expect(buttons().some((b) => b.textContent?.trim() === "I’m away then")).toBe(false);
});

it("says what falls in the days right after such an event was added, in one line that opens the list and can be put away", async () => {
  lab.shared.rows = lab.shared.rows.filter((r) => r.id !== "trip");
  await start();
  await press("New event");
  await type("Title", "Day off");
  await click(need([...document.querySelectorAll<HTMLInputElement>(".when-lines input")][0], "All day"), "All day");
  await act(async () => { for (const [name, v] of [["First day", "2024-02-08"], ["Last day", "2024-02-09"]] as const) { const f = field(name); f.value = v; f.dispatchEvent(new Event("input", { bubbles: true })); await new Promise((r) => setTimeout(r, 0)); } });
  expect(tick().checked).toBe(false);
  await click(tick(), "the tick");
  expect(lab.kv.get(KEY)).toBeUndefined();
  await press("Create event");
  await vi.waitFor(() => expect(line()?.textContent).toContain("While you are away: 3 meetings, 1 task due, 1 block"));
  expect(root.querySelectorAll(".hold-line")).toHaveLength(1);
  await press("See them");
  expect(rows()).toEqual(["Standup", "Product demo", "Budget review", "Write the launch post", "Write the launch post"]);
  await press("Close");
  await press("Hide this line");
  expect(line()).toBeNull();
});

const tells = () => buttons().filter((b) => b.textContent === "Say you are away…");
const openDays = async () => { mark(); await start(); await openEvent("Holiday"); await type("Title", "Holiday in Goa"); await act(async () => { const f = field("Last day"); f.value = "2024-02-12"; f.dispatchEvent(new Event("input", { bubbles: true })); }); await press("Save"); await vi.waitFor(() => expect(line()).toBeTruthy()); };
it("goes on to telling the team, with the days filled in and nothing else, and shares only on the press there", async () => {
  await openDays();
  await press("See them");
  expect(tells()).toHaveLength(2);
  await click(tells()[1] as HTMLElement, "the button in the list");
  expect(document.querySelectorAll(".mini-dialog")).toHaveLength(1);
  expect([field("First day").value, field("Last day").value]).toEqual(["2024-02-08", "2024-02-12"]);
  expect(dialog()?.textContent).not.toContain("Goa");
  expect(lab.away.update).not.toHaveBeenCalled();
  await press("Share with everyone in Team");
  expect(lab.away.update.mock.calls.map((c) => c[1])).toEqual([{ from: "2024-02-08", to: "2024-02-12", name: me.name }]);
});

it("does not offer to tell the team what it was told, nor to one who only reads", async () => {
  lab.away.rows = [{ id: `k~${me.id}`, by: me.id, seq: 1, value: { from: "2024-02-08", to: "2024-02-09", name: me.name } }];
  await openDays();
  expect(tells()).toHaveLength(0);
  await act(async () => { lab.away.rows = []; lab.away.readOnly = true; lab.away.tell(); });
  expect(tells()).toHaveLength(0);
  await act(async () => { lab.away.readOnly = false; lab.away.tell(); });
  expect(tells()).toHaveLength(1);
});

it("says it again when a marked event gets other days, and keeps the mark when it becomes an Only me event", async () => {
  mark();
  await start();
  expect(line()).toBeNull();
  await openEvent("Holiday");
  await act(async () => { const f = field("Last day"); f.value = "2024-02-08"; f.dispatchEvent(new Event("input", { bubbles: true })); });
  await press("Only me");
  await press("Save");
  await settle();
  expect(need(lab.mine.get("trip"), "the event").value).toMatchObject({ end: on(9) });
  expect(line()?.textContent).toContain("While you are away: 2 meetings, 1 block");
});

it("adds no line for an event that was not ticked", async () => {
  await start();
  await press("New event");
  await type("Title", "Day off");
  await click(need([...document.querySelectorAll<HTMLInputElement>(".when-lines input")][0], "All day"), "All day");
  await press("Create event");
  await settle();
  expect(line()).toBeNull();
  expect(lab.kv.get(KEY)).toBeUndefined();
});

it("says I can't come for exactly the dates inside, once for two presses, and takes it back", async () => {
  await openList();
  const b = starts("I can’t come: Standup");
  await act(async () => { b.click(); b.click(); await new Promise((r) => setTimeout(r, 0)); });
  expect(lab.replies.batch).toHaveBeenCalledTimes(1);
  expect(lab.replies.rows.map((r) => r.id).sort()).toEqual([`daily~2024-02-08~${me.id}`, `daily~2024-02-09~${me.id}`]);
  expect(lab.replies.rows.every((r) => (r.value as { answer: string }).answer === "no")).toBe(true);
  expect(rows()).not.toContain("Standup");
  expect(news()).toBe("Sent “I can’t come” for “Standup”, 2 times. Everyone in Team sees it there.");
  expect(document.activeElement?.classList.contains("away-news")).toBe(true);
  await press("Undo: Sent “I can’t come” for “Standup”, 2 times");
  expect(lab.replies.rows).toEqual([]);
  expect(rows()).toContain("Standup");
});

it("answers all of them with one press, says who sees it, and Undo gives an earlier answer back as it was", async () => {
  const had = { answer: "maybe", start: on(8, 10), of: on(8, 10), name: "Rico", note: "Late" };
  lab.replies.rows = [{ id: `demo~2024-02-08~${me.id}`, seq: 1, by: me.id, at: 1, value: had }];
  await openList();
  expect(document.querySelector(".away-group")?.textContent).toContain("Everyone in Team sees your answer on the meetings. Nothing else is sent.");
  await press("I can’t come to both");
  expect(lab.replies.rows).toHaveLength(3);
  expect(rows()).toEqual(["Budget review", "Write the launch post", "Write the launch post"]);
  expect(news()).toBe("Sent “I can’t come” for 2 meetings. Everyone in Team sees it there.");
  await press("Undo: Sent “I can’t come” for 2 meetings");
  expect(lab.replies.rows.map((r) => r.value)).toEqual([had]);
});

it("leaves an answer that was changed since, and says so", async () => {
  await openList();
  await click(starts("I can’t come: Product demo"), "I can't come");
  await act(async () => { lab.replies.write([{ op: "set", id: `demo~2024-02-08~${me.id}`, value: { answer: "yes", start: on(8, 10), of: on(8, 10), name: "Rico" } }]); });
  await click(starts("Undo: Sent"), "Undo");
  expect(wrong()).toContain("That changed since, so it was left as it is.");
  expect(need(lab.replies.rows[0], "the answer").value).toMatchObject({ answer: "yes" });
});

it("gives a task the first working day after or the last one before, through the Board, and puts its own date back", async () => {
  await openList();
  expect([...document.querySelectorAll(".away-group .who-say")].map((p) => p.textContent)).toContain("You are back on Mon, Feb 12. Your last working day before is Wed, Feb 7. Everyone on the Board sees a new date.");
  await click(starts("Due when I’m back"), "Due when I'm back");
  await settle();
  expect(lab.call).toHaveBeenCalledWith(UPDATE, { id: "t1", due: "2024-02-12" });
  expect(news()).toBe("“Write the launch post” is now due Mon, Feb 12.");
  expect(document.querySelector(".away-tick .known-said")?.textContent).toBe(", 3 meetings, 1 block");
  await click(starts("Undo: “Write"), "Undo");
  await settle();
  expect(news()).toBe("“Write the launch post” is due Fri, Feb 9 again.");
  expect(due.t1).toBe("2024-02-09");
  await click(starts("Before I go"), "Before I go");
  await settle();
  expect(due.t1).toBe("2024-02-07");
});

it("never writes over a date that was changed on the Board meanwhile", async () => {
  await openList();
  due.t1 = "2024-02-20";
  await click(starts("Before I go"), "Before I go");
  await settle();
  expect(due.t1).toBe("2024-02-20");
  expect(wrong()).toContain("That task has another date on the Board now, so it was left as it is.");
  expect(rows()).not.toContain("Due");
  expect(lab.call.mock.calls.some(([a]) => a === UPDATE)).toBe(false);
});

it("opens the task instead where this person may not change the board", async () => {
  const was = need(lab.call.getMockImplementation(), "the Board");
  lab.call.mockImplementation(async (a, i) => { const r = await was(a, i); return a === LIST ? { ...(r as { board: object }), board: { ...(r as { board: object }).board, readOnly: true } } : r; });
  await openList();
  await click(starts("Open it on the Board"), "Open it");
  expect(lab.openView).toHaveBeenLastCalledWith({ app: "dev.mini.teamboard", view: "main", params: { task: "t1" } });
});

it("frees the person's own time, or moves it to the first open time once they are back, and both come back", async () => {
  lab.mine.rows = [...lab.mine.rows, row("busy", { title: "Dentist", start: on(12, 8), end: on(12, 9) })];
  await openList();
  const was = lab.mine.get("block")?.value;
  await click(starts("Move to when I’m back"), "Move");
  expect(lab.mine.get("block")?.value).toEqual({ ...(was as ScheduleEvent), start: on(12, 10), end: on(12, 11) }); // after the dentist and the standup
  expect(news()).toBe("Moved “Write the launch post” to Mon, Feb 12, 10 – 11 AM.");
  await click(starts("Undo: Moved"), "Undo");
  expect(lab.mine.get("block")?.value).toEqual(was);
  await click(starts("Free this time"), "Free");
  expect(lab.mine.get("block")).toBeUndefined();
  await click(starts("Undo: Freed"), "Undo");
  expect(lab.mine.get("block")?.value).toEqual(was);
});

it("takes only the one date out of time that repeats, and makes the series whole again", async () => {
  const series = row("block", { title: "Reading", start: on(6, 14), end: on(6, 15), repeat: "daily", count: 3, about: { app: "dev.mini.teamboard", task: "t9", title: "Reading" } });
  lab.mine.rows = [series];
  await openList();
  await click(starts("Move to when I’m back"), "Move");
  expect(lab.mine.get("block")?.value).toMatchObject({ skipped: ["2024-02-08"] });
  const made = lab.mine.rows.find((r) => r.id !== "block")?.value as ScheduleEvent;
  expect([made.start, made.repeat]).toEqual([on(12, 8), undefined]);
  await click(starts("Undo: Moved"), "Undo");
  expect(lab.mine.rows.map((r) => r.value)).toEqual([series.value]);
});

it("opens a meeting the person leads, and comes back to the list when it is closed", async () => {
  await openList();
  await click(starts("Move it… Budget review"), "Move it");
  expect(field("Title").value).toBe("Budget review");
  await press("Cancel");
  expect(dialog()?.textContent).toContain("While you are away");
  expect(rows()).toContain("Budget review");
});

it("does not open another event over changes that are not saved", async () => {
  await openList();
  await type("Title", "Holiday in Rome");
  expect((starts("Move it… Budget review") as HTMLButtonElement).disabled).toBe(true);
});

it("says that nothing falls in those days, and asks no Board that is not here", async () => {
  lab.shared.rows = [holiday()];
  lab.mine.rows = [];
  lab.actions = [];
  await openList();
  expect(document.querySelector(".away-list")?.textContent).toBe("Nothing falls in those days.");
  expect(lab.call.mock.calls.some(([a]) => a === LIST)).toBe(false);
});

it("says when the Board did not answer, and still lists the rest", async () => {
  lab.call.mockRejectedValue(new Error("down"));
  await openList();
  expect(document.querySelector(".away-list")?.textContent).toContain("The Board did not answer, so tasks due then are not listed.");
  expect(rows()).toContain("Product demo");
});

it("keeps the tick off when this device could not keep it", async () => {
  await start();
  await openEvent("Holiday");
  lab.kvFails = true;
  await click(tick(), "the tick");
  await settle();
  expect(tick().checked).toBe(false);
  expect(document.querySelector(".away-tick")?.textContent).toContain("This device could not keep that just now. Try again.");
});
