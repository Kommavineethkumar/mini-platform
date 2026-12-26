// @vitest-environment happy-dom
// Reminders of an event's own on the screen: chosen in the form, kept beside the schedule and never on the event others see.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { asha, click, lab, me, press, root, setUp, tearDown, type } from "./labsHarness";

vi.mock("@mini/sdk", async (load) => (await import("./labsHarness")).sdkMock(await load<object>()));
vi.mock("@mini/kit", async (load) => (await import("./labsHarness")).kitMock(await load<object>()));
import { App } from "../src/App";
import { MINDS_KEY, readMinds } from "../src/ownRemind";

const at = (day: number, hour: number) => new Date(2024, 1, day, hour).getTime();
// Monday 5 February 2024, 9 in the morning.
beforeEach(() => { setUp(at(5, 9)); lab.settings = { meetingReminders: true }; });
afterEach(tearDown);

const start = async () => { await act(async () => render(<App />, root)); await vi.waitFor(() => expect(root.querySelector(".grid")).toBeTruthy()); };
const kept = () => Object.fromEntries(readMinds(lab.kv.get(MINDS_KEY)).own);
const head = () => [...document.querySelectorAll<HTMLElement>(".event-form .mini-disc-head")].find((b) => b.textContent?.startsWith("Reminders"))!;
const openEvent = async (title: string) => { await click([...root.querySelectorAll<HTMLElement>(".ev-body")].find((e) => e.textContent?.includes(title)), title); };
const open = () => act(async () => { head().click(); });
const radio = (name: string) => act(async () => { [...document.querySelectorAll<HTMLElement>('.remind [role="radio"]')].find((b) => b.textContent === name)!.click(); });
const time = (name: string) => act(async () => { document.querySelector<HTMLElement>(`.remind [aria-label="${name}"]`)!.click(); });
const team = (o = {}) => ({ id: "t1", seq: 4, value: { title: "Planning", kind: "meeting", start: at(6, 10), end: at(6, 11), host: asha, attendees: [me], ...o } });

it("a new event keeps its times beside it, and nothing of them is on the event", async () => {
  await start();
  await press("New event");
  await type("Title", "Dentist");
  expect(head().textContent).toContain("5 minutes before");
  await open(); await radio("Choose times"); await time("1 day before"); await time("5 minutes before");
  await press("Create event");
  await vi.waitFor(() => expect(Object.values(kept())).toEqual([{ times: [1440] }]));
  const row = [...lab.shared.rows, ...lab.mine.rows][0]!;
  expect(Object.keys(kept())).toEqual([row.id]);
  expect(JSON.stringify(row.value)).not.toMatch(/remind|1440/);
});

it("changing only the reminders of a team's event writes nothing to the schedule, and shows a bell with its words", async () => {
  lab.shared.rows = [team()];
  await start();
  await openEvent("Planning");
  await open(); await radio("Choose times"); await time("30 minutes before");
  await press("Save");
  await vi.waitFor(() => expect(kept()).toEqual({ t1: { times: [30, 5] } }));
  expect(lab.shared.update).not.toHaveBeenCalled();
  expect(lab.shared.rows).toEqual([team()]);
  await vi.waitFor(() => expect(root.querySelector('[data-event="t1"]')?.getAttribute("aria-label")).toContain("reminds you 30 minutes before and 5 minutes before"));
});

it("one date of a series can have none, and the others keep theirs", async () => {
  lab.shared.rows = [team({ repeat: "daily" })];
  await start();
  await openEvent("Planning");
  await act(async () => { [...document.querySelectorAll<HTMLElement>('.which-dates [role="radio"]')].at(-1)!.click(); });
  await open(); await radio("None");
  await press("Save");
  await vi.waitFor(() => expect(kept()).toEqual({ "t1@2024-02-06": { times: [] } }));
  expect(lab.shared.update).not.toHaveBeenCalled();
});

it("while reminders are off it says so, and can turn them on for chosen events alone", async () => {
  lab.settings = {};
  await start();
  await press("New event");
  expect(head().textContent).toContain("Off");
  await open(); await radio("Choose times");
  expect(document.querySelector(".remind-off")?.textContent).toContain("Reminders are turned off");
  await press("Only for events I choose");
  await vi.waitFor(() => expect(lab.settings.meetingReminders).toBe(true));
  expect(readMinds(lab.kv.get(MINDS_KEY)).usual).toEqual({ timed: [], whole: [] });
  expect(document.querySelector(".remind-off")).toBeNull();
});

it("someone who can only look at a team's event still chooses when to be reminded of it, at once and for them alone", async () => {
  lab.shared.rows = [team({ attendees: [] })];
  lab.shared.readOnly = true;
  await start();
  await openEvent("Planning");
  expect(head().textContent).toContain("None");
  await open(); await radio("Choose times"); await time("1 hour before");
  await vi.waitFor(() => expect(kept()).toEqual({ t1: { times: [60, 10] } }));
  expect(lab.shared.update).not.toHaveBeenCalled();
  await press("Close", document.querySelector(".mini-dialog, [role=dialog]") ?? document);
  expect(document.querySelector(".event-form")).toBeNull();
});
