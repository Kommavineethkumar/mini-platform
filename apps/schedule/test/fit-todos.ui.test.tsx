// @vitest-environment happy-dom
// Dated to-dos from notes in "Fit my tasks" (Labs), in the whole app: listed beside the Board's tasks, half an hour each, placed
// as Only me blocks that open their note at the line, and nothing said or asked where Notes is not here.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { button, click, lab, need, press, root, row, setUp, tearDown } from "./labsHarness";
import type { ScheduleEvent } from "../src/model";
import { todoKey } from "../src/about";

vi.mock("@mini/sdk", async (load) => (await import("./labsHarness")).sdkMock(await load<object>()));
vi.mock("@mini/kit", async (load) => (await import("./labsHarness")).kitMock(await load<object>()));
import { App } from "../src/App";

// Wednesday 7 February 2024, a little after nine.
const on = (d: number, h: number, m = 0) => new Date(2024, 1, d, h, m).getTime();
const TASKS = "teamboard.tasks.list.v1", DATED = "notes.todos.dated.v1", FOCUS = "focus.session.start.v1";
const BANK = { id: "n1:2", noteId: "n1", note: "Home", text: "Call the bank", due: "2024-02-08", open: "2:Call the bank by Feb 8" };
const LATER = { id: "n2:0", noteId: "n2", note: "Trip", text: "Pack the jackets", due: "2024-02-20", open: "0:Pack the jackets Feb 20" };
const key = (t: typeof BANK) => todoKey(t.noteId, t.open, t.text);
let todos: (typeof BANK)[] = [];
let board: () => unknown = () => ({});
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 20)); });
const start = async () => {
  await act(async () => render(<App />, root));
  await vi.waitFor(() => expect(button("Week")).toBeTruthy());
  await settle();
};
const line = () => root.querySelector<HTMLElement>(".fit-line");
const panel = () => need(root.querySelector<HTMLElement>(".fit-panel"), "the panel");
const taskRow = (t: typeof BANK) => root.querySelector<HTMLElement>(`[data-task="${key(t)}"]`);
const open = async () => { await press("Fit my tasks", need(line(), "the line")); await settle(); };
const written = () => lab.mine.rows.map((r) => r.value as ScheduleEvent).filter((v) => v.about);
const again = async () => { await act(async () => { window.dispatchEvent(new Event("focus")); }); await settle(); };

beforeEach(() => {
  setUp(on(7, 9, 5));
  lab.settings = { labsFitTasks: true };
  lab.actions = [{ id: TASKS }, { id: DATED }, { id: FOCUS }];
  todos = [BANK, LATER];
  board = () => ({ board: { columns: [{ id: "todo", name: "To do" }, { id: "done", name: "Done" }] }, tasks: [{ id: "t1", title: "Write the launch note", due: "2024-02-09", columnId: "todo" }] });
  lab.call.mockImplementation(async (action) => (action === TASKS ? board() : action === DATED ? { todos, more: false } : {}));
});
afterEach(tearDown);

it("lists them with the tasks and adds a half hour that opens the note at its line", async () => {
  await start();
  expect(line()?.textContent).toContain("2 tasks due this week have no time set aside.");
  await open();
  expect([...panel().querySelectorAll("section .fit-task .fit-title")].map((x) => x.textContent).slice(0, 2)).toEqual(["Call the bank", "Write the launch note"]);
  expect(taskRow(BANK)?.querySelector(".fit-sub")?.textContent).toBe("Due tomorrow · Notes");
  expect(taskRow(BANK)?.querySelector("select")?.value).toBe("30");
  expect(panel().textContent).toContain("Other open tasks (1)"); // dated later
  await press("Find times"); await press("Add 2 blocks"); await settle();
  const [bank, note] = written();
  expect(bank).toMatchObject({ title: "Call the bank", start: on(7, 9, 15), end: on(7, 9, 45), attendees: [], about: { app: "dev.mini.notes", task: "n1", title: "Call the bank", at: BANK.open } });
  expect(note?.about?.app).toBe("dev.mini.teamboard");
  expect(lab.shared.rows.some((r) => (r.value as ScheduleEvent).about)).toBe(false);
  expect(taskRow(BANK)?.textContent).toContain("Set aside");
  await click(root.querySelector<HTMLElement>(`[data-event="${lab.mine.rows.find((r) => (r.value as ScheduleEvent).title === "Call the bank")?.id}"]`), "the block");
  expect(document.querySelector(".about-line")?.textContent).toBe("For a to-do in Notes: Call the bank");
  await press("Start focus");
  expect(lab.sendIntent).toHaveBeenCalledExactlyOnceWith({ intent: "focus.start", data: { title: "Call the bank", minutes: 30, expectedWorkspace: "team:first" } });
  await press("Call the bank", need(document.querySelector(".about-line"), "the line"));
  expect(lab.openView).toHaveBeenCalledWith({ app: "dev.mini.notes", view: "main", params: { noteId: "n1", todo: BANK.open } });
});

it("takes back a proposed time once the line is ticked in its note", async () => {
  await start(); await open(); await press("Find times");
  expect(panel().querySelectorAll(".fit-when")).toHaveLength(2);
  todos = [];
  await again();
  expect([taskRow(BANK), panel().querySelectorAll(".fit-when").length]).toEqual([null, 1]);
});

it("brings up a block that passed with its line still open, and leaves one that is ticked alone", async () => {
  lab.mine.rows = [row("b1", { title: "Call the bank", kind: "build", start: on(6, 10), end: on(6, 11), about: { app: "dev.mini.notes", task: "n1", title: "Call the bank", at: BANK.open } })];
  await start(); await open();
  expect(panel().querySelector(".fit-slipped")?.textContent).toContain("Call the bank");
  todos = [LATER];
  await again();
  expect(panel().querySelector(".fit-slipped")).toBeNull();
});

it("works with Notes alone, and still says when the Board gives no answer", async () => {
  lab.actions = [{ id: DATED }];
  await start(); await open();
  expect([taskRow(BANK) !== null, panel().textContent?.includes("Board is not installed")]).toEqual([true, false]);
  await act(async () => { render(null, root); });
  lab.actions = [{ id: TASKS }, { id: DATED }];
  board = () => { throw new Error("no"); };
  await start();
  await press("More"); await press("Fit my tasks"); await settle();
  expect([taskRow(BANK) !== null, panel().textContent?.includes("The Board did not answer")]).toEqual([true, true]);
});

it("says nothing and asks nothing without Notes, and nothing when Notes fails or the switch is off", async () => {
  lab.actions = [{ id: TASKS }];
  await start(); await open();
  expect([panel().textContent?.includes("Notes"), lab.call.mock.calls.some(([a]) => a === DATED)]).toEqual([false, false]);
  await act(async () => { render(null, root); });
  lab.actions = [{ id: TASKS }, { id: DATED }];
  lab.call.mockImplementation(async (action) => { if (action === DATED) throw new Error("no"); return action === TASKS ? board() : {}; });
  await start(); await open();
  expect(panel().textContent?.includes("Notes")).toBe(false);
  await act(async () => { render(null, root); });
  lab.settings = {}; lab.call.mockClear();
  await start();
  expect(lab.call.mock.calls.some(([a]) => a === DATED)).toBe(false);
});
