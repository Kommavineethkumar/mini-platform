// @vitest-environment happy-dom
// "Time for your dates" (Labs) in the whole app: the menu on a date, the event it makes, and the offer when the date moves.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { asha, button, click, lab, press, root, row, setLabs, setUp, tearDown } from "./labsHarness";

vi.mock("@mini/sdk", async (load) => (await import("./labsHarness")).sdkMock(await load<object>()));
vi.mock("@mini/kit", async (load) => (await import("./labsHarness")).kitMock(await load<object>()));
import { App } from "../src/App";

// Monday 5 February 2024, before the working day.
const on = (d: number, h: number) => new Date(2024, 1, d, h).getTime();
const TRIP = { id: "t1", title: "Tuscany", day: "2024-02-07", detail: "Florence", open: { view: "main", params: { trip: "t1" } } };
let dates: unknown;
const ABOUT = { app: "dev.mini.trips", task: "t1", title: "Tuscany", day: "2024-02-07" };
const chip = () => root.querySelector<HTMLElement>(".ov-chip.app");
const menu = () => document.querySelector<HTMLElement>('[role="menu"]');
const rows = () => [...(menu()?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];
const rowOf = (words: string) => rows().find((r) => r.textContent?.includes(words));
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 20)); });
const start = async () => { await act(async () => render(<App />, root)); await vi.waitFor(() => expect(button("Week")).toBeTruthy()); await settle(); };
const said = () => root.textContent ?? "";
const undo = () => act(async () => { lab.onCommand?.({ name: "toast.action", args: { action: "Undo" } }); await new Promise((r) => setTimeout(r, 10)); });
const only = () => lab.mine.rows[0]?.value as Record<string, unknown>;

beforeEach(() => {
  setUp(on(5, 7));
  lab.settings = { labsAppDates: true, labsDateTime: true };
  lab.apps = [{ id: "dev.mini.trips", name: "Trips", enabled: true }];
  lab.actions = [{ id: "trips.dates.list.v1", appId: "dev.mini.trips", appName: "Trips", sideEffect: "none", handler: "worker" } as { id: string }];
  lab.kv.set("schedule:dates-from", ["dev.mini.trips"]);
  dates = [TRIP];
  lab.call.mockImplementation(async (action) => { if (action !== "trips.dates.list.v1") return {}; if (dates instanceof Error) throw dates; return { icon: "map", dates }; });
  lab.shared.rows = [row("a", { title: "Workshop", start: on(5, 8), end: on(5, 12), attendees: [asha] })];
});
afterEach(tearDown);

it("opens the app at once with the switch off, or without the dates it needs", async () => {
  lab.settings = { labsAppDates: true };
  await start();
  await click(chip(), "the trip");
  expect(menu()).toBeNull();
  expect(lab.openView).toHaveBeenCalledWith({ app: "dev.mini.trips", view: "main", params: { trip: "t1" } });
  await setLabs({ labsDateTime: true });
  expect(chip()).toBeNull();
});

it("sets an open hour aside where only the person sees it, and opens it from the date again", async () => {
  lab.toast = vi.fn();
  await start();
  await click(chip(), "the trip");
  expect(lab.openView).not.toHaveBeenCalled();
  expect(menu()?.textContent).toContain("Florence");
  // Around the workshop of this morning.
  expect(rows().map((r) => r.textContent)).toEqual(["Open in Trips", expect.stringContaining("Mon 12"), expect.stringContaining("Tue 8"), expect.stringContaining("Tue 12"), "Another time…"]);
  await click(rows()[1], "the first hour");
  await settle();
  expect(menu()).toBeNull();
  expect(lab.shared.update).not.toHaveBeenCalled();
  expect(only()).toMatchObject({ title: "Tuscany", start: on(5, 12), end: on(5, 13), about: ABOUT });
  expect(lab.toast).toHaveBeenCalledWith(expect.stringContaining("Set aside Mon 12"), expect.anything());
  await click(chip(), "the trip");
  await click(rowOf("Your time for it: Mon 12"), "the time");
  await settle();
  const dialog = document.querySelector('[role="dialog"]');
  expect(dialog?.textContent).toContain("Trips");
  expect(dialog?.textContent).not.toContain("no longer shows");
});

it("opens the app from the menu, and the form for another time", async () => {
  await start();
  await click(chip(), "the trip");
  await click(rowOf("Open in Trips"), "Open in Trips");
  expect(lab.openView).toHaveBeenCalledWith({ app: "dev.mini.trips", view: "main", params: { trip: "t1" } });
  await click(chip(), "the trip");
  await click(rowOf("Another time…"), "Another time");
  await settle();
  expect(document.querySelector<HTMLInputElement>('[role="dialog"] input')?.value).toBe("Tuscany");
  await press("Create event");
  await settle();
  expect(only()).toMatchObject({ title: "Tuscany", about: ABOUT, from: { app: "dev.mini.trips" } });
  expect(lab.shared.update).not.toHaveBeenCalled();
});

it("lists the person's events on a trip's days in its menu, and one opens there", async () => {
  dates = [{ ...TRIP, until: "2024-02-09" }];
  lab.shared.rows = [row("a", { title: "Workshop", start: on(5, 8), end: on(5, 12), attendees: [asha] }), row("b", { title: "Design review", start: on(8, 10), end: on(8, 11) })];
  await start();
  await click(chip(), "the trip");
  expect(menu()?.textContent).toContain("Your events on these days");
  expect(rows().filter((r) => r.textContent?.includes("Workshop"))).toHaveLength(0);
  await click(rowOf("Design review"), "the review");
  await settle();
  expect(document.querySelector<HTMLInputElement>('[role="dialog"] input')?.value).toBe("Design review");
  // And the event says what it falls on, only for this person: nothing is written.
  expect(document.querySelector(".also-then")?.textContent).toBe("This is during Tuscany in Trips, until Fri, Feb 9.");
  expect(lab.shared.update).not.toHaveBeenCalled();
});

it("fills in an Away event for the others here, which nobody sees until it is created", async () => {
  dates = [{ ...TRIP, until: "2024-02-09" }];
  await start();
  await click(chip(), "the trip");
  await click(rowOf("Say you’re away…"), "Say you’re away");
  await settle();
  expect(document.querySelector<HTMLInputElement>('[role="dialog"] input')?.value).toBe("Away");
  expect(lab.shared.update).not.toHaveBeenCalled();
  await press("Create event");
  await settle();
  const sent = lab.shared.update.mock.calls[0]?.[1];
  expect(sent).toMatchObject({ title: "Away", start: on(7, 0), end: on(10, 0) });
  expect(JSON.stringify(sent)).not.toMatch(/Tuscany|Florence|trips/i);
  // Said once: it is not offered again.
  await click(chip(), "the trip");
  expect(rowOf("Say you’re away…")).toBeUndefined();
});

it("says nothing of a trip on an event the person is not on", async () => {
  dates = [{ ...TRIP, until: "2024-02-09" }];
  lab.shared.rows = [row("b", { title: "Their review", start: on(8, 10), end: on(8, 11), host: asha, attendees: [asha] })];
  await start();
  await click(chip(), "the trip");
  expect(menu()?.textContent).not.toContain("Your events on these days");
});

it("offers to move the time when the date moved, and moves nothing by itself", async () => {
  lab.toast = vi.fn();
  lab.mine.rows = [row("m", { title: "Pack", start: on(6, 9), end: on(6, 10), about: ABOUT })];
  dates = [{ ...TRIP, day: "2024-02-09" }];
  await start();
  expect(said()).toContain("“Tuscany” moved from Wed, Feb 7 to Fri, Feb 9 in Trips. Your time for it is Tue 9");
  expect(lab.mine.update).not.toHaveBeenCalled();
  await click([...root.querySelectorAll("button")].find((b) => b.textContent?.startsWith("Move it to Thu 9")), "Move it");
  await settle();
  expect(only()).toMatchObject({ title: "Pack", start: on(8, 9), end: on(8, 10), about: { ...ABOUT, day: "2024-02-09" } });
  expect(said()).not.toContain("“Tuscany” moved from");
  await undo();
  expect(only()).toMatchObject({ start: on(6, 9), about: ABOUT });
});

it("takes the hour back with Undo", async () => {
  lab.toast = vi.fn();
  await start();
  await click(chip(), "the trip");
  await click(rows()[1], "the first hour");
  await settle();
  await undo();
  expect(lab.mine.rows).toEqual([]);
});

it("leaves the time where it is when the line is closed, and does not ask again", async () => {
  lab.mine.rows = [row("m", { title: "Pack", start: on(6, 9), end: on(6, 10), about: ABOUT })];
  dates = [{ ...TRIP, day: "2024-02-09" }];
  await start();
  await click(root.querySelector<HTMLElement>('.banner [aria-label^="Dismiss"], .banner [aria-label^="Close"], [aria-label="Dismiss"]'), "the line's close");
  await settle();
  expect(only()).toMatchObject({ start: on(6, 9), about: { day: "2024-02-09" } });
  expect(said()).not.toContain("moved from");
});

it.each([["is gone", [], true], ["is not known, its app did not answer", new Error("no"), false]])("says in the event only what it knows when the date %s", async (_what, missing, gone) => {
  lab.mine.rows = [row("m", { title: "Pack", start: on(6, 9), end: on(6, 10), about: ABOUT })];
  dates = missing;
  await start();
  const open = async () => { await click(root.querySelector<HTMLElement>('button[data-event^="m"], button[data-event*="m@"], button[data-event*=":m"]') ?? [...root.querySelectorAll<HTMLElement>("button[data-event]")].find((b) => b.textContent?.includes("Pack")), "Pack"); await settle(); };
  await open();
  expect(document.querySelector('[role="dialog"]')?.textContent?.includes("Trips no longer shows the date this is for.")).toBe(gone);
});

it("closes the menu when the switch goes off", async () => {
  await start();
  await click(chip(), "the trip");
  expect(menu()).not.toBeNull();
  await setLabs({ labsAppDates: true });
  expect(menu()).toBeNull();
});

it("offers the same from Month and Agenda", async () => {
  await start();
  for (const [view, where] of [["Month", ".month-ev.app"], ["Agenda", ".row.ov.app .row-open"]] as const) {
    await press(view);
    await settle();
    await click(root.querySelector<HTMLElement>(where), view);
    expect(rowOf("Another time…"), view).toBeTruthy();
    await click(rowOf("Open in Trips"), "Open in Trips");
  }
});

const FOR = { app: "dev.mini.trips", id: "t1", title: "Tuscany", day: "2024-02-07", open: { view: "main", params: { trip: "t1" } } };
it("opens the form for a date asked for from its own app, though its dates are not shown here", async () => {
  lab.kv.set("schedule:dates-from", []);
  await start();
  await act(async () => { lab.onParams?.({ dateFor: FOR, at: Date.now() }); });
  await settle();
  expect(document.querySelector<HTMLInputElement>('[role="dialog"] input')?.value).toBe("Tuscany");
  await press("Create event");
  await settle();
  expect(only()).toMatchObject({ title: "Tuscany", start: on(5, 12), about: ABOUT, from: { app: "dev.mini.trips", back: { view: "main", params: { trip: "t1" } } } });
  expect(lab.shared.update).not.toHaveBeenCalled();
});

it("asks nothing of a date with the switch off", async () => {
  lab.settings = { labsAppDates: true };
  await start();
  await act(async () => { lab.onParams?.({ dateFor: FOR, at: Date.now() }); });
  await settle();
  expect(document.querySelector('[role="dialog"]')).toBeNull();
});
