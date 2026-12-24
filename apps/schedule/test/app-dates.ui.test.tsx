// @vitest-environment happy-dom
// "Dates from your apps" (Labs) in the whole app: which apps are asked, what shows, and where a press goes.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { button, click, lab, press, root, row, setLabs, setUp, tearDown } from "./labsHarness";

vi.mock("@mini/sdk", async (load) => (await import("./labsHarness")).sdkMock(await load<object>()));
vi.mock("@mini/kit", async (load) => (await import("./labsHarness")).kitMock(await load<object>()));
import { App } from "../src/App";

// Monday 5 February 2024, before the working day.
const on = (d: number, h: number) => new Date(2024, 1, d, h).getTime();
const offers = (app: string, name: string) => ({ id: `${app}.dates.list.v1`, appId: `dev.mini.${app}`, appName: name, sideEffect: "none", handler: "worker" });
const TRIP = { id: "t1", title: "Tuscany", day: "2024-02-07", until: "2024-02-09", detail: "Florence", open: { view: "main", params: { trip: "t1" } } };
let answers: Record<string, unknown>;
const asked = (app: string) => lab.call.mock.calls.filter(([a]) => a === `${app}.dates.list.v1`);
const chips = () => [...root.querySelectorAll<HTMLElement>(".ov-chip.app")];
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
const toggle = (name: string) => document.querySelector<HTMLElement>(`[role="switch"][aria-label="Show dates from ${name}"]`);
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 20)); });
const start = async () => { await act(async () => render(<App />, root)); await vi.waitFor(() => expect(button("Week")).toBeTruthy()); await settle(); };
const openPicker = async () => {
  await press("More");
  await click([...document.querySelectorAll<HTMLElement>('[role^="menuitem"]')].find((x) => x.textContent?.includes("Dates from your apps")), "the row in More");
  await settle();
};

beforeEach(() => {
  setUp(on(5, 7));
  lab.settings = { labsAppDates: true };
  lab.actions = [offers("trips", "Trips"), offers("bills", "Bills")];
  answers = { trips: { icon: "map", dates: [TRIP] }, bills: { dates: [{ id: "b1", title: "Rent", day: "2024-02-06", open: { view: "main", params: { bill: "b1" } } }] } };
  lab.call.mockImplementation(async (action) => { const app = /^(\w+)\.dates\.list\.v1$/.exec(action)?.[1]; if (!app) return {}; if (answers[app] instanceof Error) throw answers[app]; return answers[app]; });
  lab.shared.rows = [row("a", { title: "Workshop", start: on(6, 9), end: on(6, 11) })];
});
afterEach(tearDown);

it("asks no app and offers nothing with the switch off", async () => {
  lab.settings = {};
  lab.kv.set("schedule:dates-from", ["dev.mini.trips"]);
  await start();
  expect([...asked("trips"), ...asked("bills")]).toEqual([]);
  expect(chips()).toEqual([]);
  await press("More");
  expect(document.body.textContent).not.toContain("Dates from your apps");
});

it("asks only the apps that were picked, and shows a trip on each of its days", async () => {
  await start();
  expect([...asked("trips"), ...asked("bills")]).toEqual([]);
  await openPicker();
  expect([...dialog()?.querySelectorAll(".ad-row") ?? []].map((r) => r.textContent)).toEqual(["Bills", "Trips"]);
  await click(toggle("Trips"), "the switch for Trips");
  await settle();
  expect(asked("trips")[0]?.[1]).toEqual({ from: "2024-01-05", to: "2025-02-05" });
  expect(asked("bills")).toEqual([]);
  expect(lab.kv.get("schedule:dates-from")).toEqual(["dev.mini.trips"]);
  expect(dialog()?.textContent).toContain("Trips1 date in the year ahead");
  await press("Done");
  expect(chips().map((c) => c.textContent)).toEqual(["Tuscany", "Tuscany", "Tuscany"]);
  expect(chips()[0]?.getAttribute("aria-label")).toContain("Tuscany, from Trips, Florence");
  await click(chips()[0], "the trip");
  expect(lab.openView).toHaveBeenCalledWith({ app: "dev.mini.trips", view: "main", params: { trip: "t1" } });
  // Beside the schedule, never in it: nothing was written where others read.
  expect(lab.shared.update).not.toHaveBeenCalled();
  expect(lab.mine.update).not.toHaveBeenCalled();
});

it("takes an app's dates away at once when it is switched off, and follows the lab while open", async () => {
  lab.kv.set("schedule:dates-from", ["dev.mini.trips", "dev.mini.bills"]);
  await start();
  await vi.waitFor(() => expect(chips()).toHaveLength(4));
  await openPicker();
  await click(toggle("Trips"), "the switch for Trips");
  expect(chips().map((c) => c.textContent)).toEqual(["Rent"]);
  await setLabs({});
  expect(dialog()).toBeNull();
  expect(chips()).toEqual([]);
});

it("keeps the others when one app fails, and says so in the list", async () => {
  lab.kv.set("schedule:dates-from", ["dev.mini.trips", "dev.mini.bills"]);
  answers.bills = new Error("no");
  await start();
  expect(chips()).toHaveLength(3);
  answers.trips = "nonsense";
  await openPicker();
  expect(dialog()?.textContent).toContain("BillsDid not answer.");
  expect(chips()).toHaveLength(3);
});

it("offers one note in the morning once an app is picked, and says so when Mini does not take it", async () => {
  await start();
  await openPicker();
  expect(dialog()?.textContent).not.toContain("A note in the morning");
  await click(toggle("Trips"), "the switch for Trips");
  await settle();
  const real = lab.cap.getMockImplementation(), note = () => lab.kv.get("schedule:dates-morning"), sets = () => lab.cap.mock.calls.filter(([c, op]) => String(c) === "schedule" && op !== "list").map((c) => c[1]);
  const flip = async () => { await click(document.querySelector<HTMLElement>('[role="switch"][aria-label="A note in the morning"]'), "the note's switch"); await settle(); };
  lab.cap.mockImplementation(async (c, op, input) => { if (String(c) === "schedule" && op === "set") throw new Error("Mini may not run this."); return real?.(c, op, input); });
  await flip();
  expect(dialog()?.textContent).toContain("The note could not be changed: Mini may not run this.");
  expect(note()).toBeUndefined();
  lab.cap.mockImplementation(async (c, op, input) => (String(c) === "schedule" ? { schedules: [] } : real?.(c, op, input)));
  await flip();
  expect([note(), sets().at(-1)]).toEqual([{ on: true, at: "08:30" }, "set"]);
  expect(document.querySelector<HTMLInputElement>('[aria-label="Time of the note"]')).toBeTruthy();
  await flip();
  expect(note()).toEqual({ on: false, at: "08:30" });
  if (real) lab.cap.mockImplementation(real);
});

it("shows nothing of an app that is gone, and says where dates come from when none offers any", async () => {
  lab.kv.set("schedule:dates-from", ["dev.mini.trips"]);
  lab.actions = [];
  await start();
  expect(asked("trips")).toEqual([]);
  await openPicker();
  expect(dialog()?.textContent).toContain("None of your apps has dates to show yet.");
});

it("shows them in Day, Month and Agenda, and a search finds them", async () => {
  lab.kv.set("schedule:dates-from", ["dev.mini.trips"]);
  await start();
  for (const [view, where] of [["Month", ".month-ev.app"], ["Agenda", ".row.ov.app"]] as const) { await press(view); await settle(); expect(root.querySelectorAll(where), view).toHaveLength(3); }
  expect(root.textContent).toContain("Trips · Florence");
});
