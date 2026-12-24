// @vitest-environment happy-dom
// "Tick off from Schedule" (Labs) in the whole app: which of an app's actions are run, what is said, and the way back.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { button, click, lab, press, root, row, setUp, tearDown } from "./labsHarness";

vi.mock("@mini/sdk", async (load) => (await import("./labsHarness")).sdkMock(await load<object>()));
vi.mock("@mini/kit", async (load) => (await import("./labsHarness")).kitMock(await load<object>()));
import { App } from "../src/App";
import { undoOffered } from "../src/whoseUndo";

// Monday 5 February 2024, before the working day.
const on = (d: number, h: number) => new Date(2024, 1, d, h).getTime();
const act1 = (id: string, o: object = {}) => ({ id, appId: "dev.mini.chores", appName: "Chores", sideEffect: "local", handler: "worker", ...o });
const DONE = { label: "Mark done", said: "Marked done", action: "chores.done.v1", input: { id: "c1" } };
const chore = (o: object = {}) => ({ id: "c1", title: "Water the plants", day: "2024-02-06", open: { view: "main", params: { chore: "c1" } }, done: DONE, ...o });
let dates: unknown[], answer: unknown;
const ran = () => lab.call.mock.calls.filter(([a]) => !String(a).endsWith(".dates.list.v1"));
const chip = () => root.querySelector<HTMLElement>(".ov-chip.app");
const rows = () => [...document.querySelectorAll<HTMLElement>('[role="menu"] [role="menuitem"]')];
const rowOf = (words: string) => rows().find((r) => r.textContent?.includes(words));
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 20)); });
const start = async () => { await act(async () => render(<App />, root)); await vi.waitFor(() => expect(button("Week")).toBeTruthy()); await settle(); };
const undo = () => act(async () => { lab.onCommand?.({ name: "toast.action", args: { action: "Undo" } }); await new Promise((r) => setTimeout(r, 10)); });
const tick = async () => { await click(chip(), "the chore"); await click(rowOf("Mark done"), "Mark done"); await settle(); };

beforeEach(() => {
  setUp(on(5, 7));
  lab.toast = vi.fn();
  lab.settings = { labsAppDates: true, labsDateDone: true };
  lab.apps = [{ id: "dev.mini.chores", name: "Chores", enabled: true }];
  lab.actions = [act1("chores.dates.list.v1", { sideEffect: "none" }), act1("chores.done.v1"), act1("chores.entry.remove.v1"), act1("chores.delete.v1", { sideEffect: "destructive" }), act1("notes.update.v1", { appId: "dev.mini.notes" })];
  lab.kv.set("schedule:dates-from", ["dev.mini.chores"]);
  dates = [chore()];
  answer = { undo: { action: "chores.entry.remove.v1", input: { id: "c1", date: "2024-02-05" } } };
  lab.call.mockImplementation(async (action) => { if (action === "chores.dates.list.v1") return { icon: "check", dates }; if (answer instanceof Error) throw answer; return answer; });
});
afterEach(() => { lab.toast = undefined; tearDown(); });

it("marks it done in its app with one press, reads the dates again, and takes it back", async () => {
  await start();
  // The Up next widget's line spoke last: this message's Undo is the screen's all the same.
  undoOffered("typed");
  await click(chip(), "the chore");
  // Without "Time for your dates" there is nothing about setting time aside.
  expect(rows().map((r) => r.textContent)).toEqual(["Mark done", "Open in Chores"]);
  dates = [chore({ day: "2024-02-08", done: undefined })];
  await click(rowOf("Mark done"), "Mark done");
  await settle();
  expect(ran()).toEqual([["chores.done.v1", { id: "c1" }]]);
  expect(lab.toast).toHaveBeenLastCalledWith("Marked done in Chores: Water the plants", "Undo");
  dates = [chore()];
  await undo();
  expect(ran().at(-1)).toEqual(["chores.entry.remove.v1", { id: "c1", date: "2024-02-05" }]);
  expect(lab.toast).toHaveBeenLastCalledWith("Taken back in Chores: Water the plants");
  // Only once.
  await undo();
  expect(ran()).toHaveLength(2);
  expect(lab.shared.update).not.toHaveBeenCalled();
  expect(lab.mine.update).not.toHaveBeenCalled();
});

it.each([["one that deletes", "chores.delete.v1"], ["another app's", "notes.update.v1"], ["one that is not there", "chores.gone.v1"]])("runs no other action an answer names: %s", async (_what, action) => {
  dates = [chore({ done: { ...DONE, action } })];
  await start();
  await click(chip(), "the chore");
  // Nothing to tick off: a press opens the app, as without the switch.
  expect(rows()).toEqual([]);
  expect(lab.openView).toHaveBeenCalledWith({ app: "dev.mini.chores", view: "main", params: { chore: "c1" } });
  expect(ran()).toEqual([]);
});

it("offers no Undo for a way back that is not the app's own", async () => {
  answer = { undo: { action: "notes.update.v1", input: {} } };
  await start();
  await tick();
  expect(lab.toast).toHaveBeenLastCalledWith("Marked done in Chores: Water the plants");
  await undo();
  expect(ran()).toHaveLength(1);
});

it("says what the app said when it refuses", async () => {
  answer = new Error("That chore was deleted.");
  await start();
  await tick();
  expect(root.textContent).toContain("Chores could not do that: That chore was deleted.");
});

it("undoes the last thing done, here or there", async () => {
  lab.settings = { labsAppDates: true, labsDateDone: true, labsDateTime: true };
  await start();
  await tick();
  await click(chip(), "the chore");
  await click(rowOf("Mon"), "an hour");
  await settle();
  expect(lab.mine.rows).toHaveLength(1);
  await undo();
  expect(lab.mine.rows).toHaveLength(0);
  expect(ran()).toHaveLength(1);
});

it("has the same button on the event set aside for it", async () => {
  lab.mine.rows = [row("m", { title: "Plants", start: on(6, 9), end: on(6, 10), about: { app: "dev.mini.chores", task: "c1", title: "Water the plants", day: "2024-02-06" } })];
  await start();
  await click([...root.querySelectorAll<HTMLElement>("button[data-event]")].find((b) => b.textContent?.includes("Plants")), "the event");
  await settle();
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain("Chores has this on Tue, Feb 6.");
  await press("Mark done");
  await settle();
  expect(ran()).toEqual([["chores.done.v1", { id: "c1" }]]);
  expect(document.querySelector('[role="dialog"]')).toBeNull();
});

it("only opens the app with the switch off", async () => {
  lab.settings = { labsAppDates: true };
  await start();
  await click(chip(), "the chore");
  expect(rows()).toEqual([]);
  expect(lab.openView).toHaveBeenCalled();
});
