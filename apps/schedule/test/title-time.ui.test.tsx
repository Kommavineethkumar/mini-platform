// @vitest-environment happy-dom
// A day and time typed in a new event's title go to the fields in one press, and are only ever offered. The first event made with
// a time ahead asks once whether to be reminded.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { field, lab, press, root, row, setUp, tearDown, type } from "./labsHarness";

vi.mock("@mini/sdk", async (load) => (await import("./labsHarness")).sdkMock(await load<object>()));
vi.mock("@mini/kit", async (load) => (await import("./labsHarness")).kitMock(await load<object>()));
import { App } from "../src/App";
import { remindable, ASKED_KEY, REMIND_ASK } from "../src/remindOffer";
import type { ScheduleEvent } from "../src/model";
import { fromTitle } from "../src/TitleTime";
import type { Draft } from "../src/form";

// Monday 5 February 2024, 9:10 in the morning.
const NOW = new Date(2024, 1, 5, 9, 10).getTime();
const DRAFT = { title: "", kind: "meeting", date: "2024-02-05", start: "09:30", end: "10:00", repeat: "none", every: "1", until: "", count: "", people: "Asha", notes: "", link: "" } as unknown as Draft;
const read = (title: string, over: Partial<Draft> = {}) => fromTitle({ ...DRAFT, title, ...over }, [], NOW, 1, true);

beforeEach(() => setUp(NOW));
afterEach(tearDown);

it("reads a day, a time, a length and a repeat out of a title, and leaves the rest of it", () => {
  expect(read("Lunch with Asha tomorrow 12:30")).toEqual({ label: "Set to Tue, Feb 6, 12:30 – 1 PM", fields: { title: "Lunch with Asha", date: "2024-02-06", start: "12:30", end: "13:00" } });
  expect(read("Call Sam at 3pm for 45 min")?.fields).toEqual({ title: "Call Sam", date: "2024-02-05", start: "15:00", end: "15:45" });
  expect(read("Standup every weekday 9:15")).toMatchObject({ label: "Set to Mon, Feb 5, 9:15 – 9:45 AM, every weekday", fields: { title: "Standup", repeat: "weekdays" } });
  expect(read("Friday plan")?.fields).toMatchObject({ title: "Plan", date: "2024-02-09" });
});

it("keeps the day the form is for when the title names only a time, and the next one round when that day is today", () => {
  expect(read("Lunch at 1pm for 45 min", { date: "2024-02-08" })?.fields).toEqual({ title: "Lunch", date: "2024-02-08", start: "13:00", end: "13:45" });
  expect(read("Lunch at 1pm on Friday", { date: "2024-02-08" })?.fields.date).toBe("2024-02-09");
  expect(read("Swim at 7am", { date: "2024-02-05" })?.fields.date).toBe("2024-02-06");
});

it("reads a whole day, on the day the form is for when the title names none", () => {
  expect(read("Stock count all day", { date: "2024-02-08" })).toMatchObject({ label: "Set to Thu, Feb 8, all day", fields: { title: "Stock count", date: "2024-02-08", lastDay: "2024-02-08" } });
  expect(read("Dentist Friday, all day")).toMatchObject({ label: "Set to Fri, Feb 9, all day", fields: { title: "Dentist", date: "2024-02-09", lastDay: "2024-02-09" } });
});

it("offers nothing for a title that only looks like a time, or says what was picked", () => {
  for (const title of ["", "Lunch with Asha", "Q3 planning", "Room 12 tour", "Sprint 5-9", "1:1 with Sam", "Friday's plan", "Tomorrow", "24/7 on call"]) expect(read(title), title).toBeNull();
  expect(read("Friday plan", { date: "2024-02-09", start: "15:00", end: "16:00" })).toBeNull();
  expect(read("Offsite tomorrow", { lastDay: "2024-02-05" })).toBeNull();
});

const start = async () => { await act(async () => render(<App />, root)); await vi.waitFor(() => expect(root.querySelector(".grid")).toBeTruthy()); };
const made = () => [...lab.shared.rows, ...lab.mine.rows].map((r) => r.value as ScheduleEvent);
const asks = () => root.textContent?.includes(REMIND_ASK);
const make = async (title: string) => { await press("New event"); await type("Title", title); };

it("fills the fields in one press, goes away, and the event is saved as the fields say", async () => {
  await start();
  await make("Lunch with Asha tomorrow 12:30");
  expect(field("Starts").value).not.toBe("12:30");
  await press("Set to Tue, Feb 6, 12:30 – 1:30 PM");
  expect([field("Title").value, field("Date").value, field("Starts").value]).toEqual(["Lunch with Asha", "2024-02-06", "12:30"]);
  expect(document.querySelector(".title-time")?.textContent).toBe("");
  expect(document.activeElement).toBe(field("Title"));
  await press("Create event");
  expect(made().map((e) => [e.title, new Date(e.start).toString().slice(0, 21)])).toEqual([["Lunch with Asha", "Tue Feb 06 2024 12:30"]]);
});

const enter = async (el: Element, more: KeyboardEventInit = {}) => { await act(async () => { el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, ...more })); }); };

it("moves a time in the title to the fields at the first Enter, and saves at the next", async () => {
  await start();
  await make("Lunch with Asha tomorrow 12:30");
  await enter(field("Title"));
  expect([field("Title").value, field("Date").value, field("Starts").value, made().length]).toEqual(["Lunch with Asha", "2024-02-06", "12:30", 0]);
  await enter(field("Title"));
  expect(made().map((e) => e.title)).toEqual(["Lunch with Asha"]);
});

it("saves with Ctrl+Enter from any field, also from the notes", async () => {
  await start();
  await make("Dentist");
  const notes = document.querySelector<HTMLTextAreaElement>("[role=dialog] textarea");
  if (!notes) throw new Error("Missing the notes");
  await enter(notes);
  expect(made()).toHaveLength(0);
  await enter(notes, { ctrlKey: true });
  expect(made().map((e) => e.title)).toEqual(["Dentist"]);
});

it("sets how long it is in one press, and marks the length it has", async () => {
  await start();
  await make("Dentist");
  const marked = () => [...document.querySelectorAll('.lengths [aria-pressed="true"]')].map((b) => b.textContent);
  expect(marked()).toEqual(["1 hr"]);
  await press("1 hr 30 min");
  expect(marked()).toEqual(["1.5 hr"]);
  await press("Create event");
  expect(made().map((e) => (e.end - e.start) / 60_000)).toEqual([90]);
});

it("asks before a new event is left, with creating it as one of the answers", async () => {
  await start();
  await make("Dentist");
  await act(async () => { document.querySelector("[role=dialog]")?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
  expect(document.querySelector("[role=dialog]")?.textContent).toContain("Discard unsaved changes to this event?");
  await press("Create event");
  expect([made().length, document.querySelector("[role=dialog]")]).toEqual([1, null]);
});

it("asks about reminders once, after the first event with a time ahead, and turns them on in one press", async () => {
  await start();
  expect(asks()).toBe(false);
  await make("Dentist"); await press("Create event");
  await vi.waitFor(() => expect(asks()).toBe(true));
  expect(lab.kv.get(ASKED_KEY)).toBe(true);
  await press("Remind me");
  await vi.waitFor(() => expect(lab.settings.meetingReminders).toBe(true));
  expect(asks()).toBe(false);
});

it("never asks again after a no, nor when reminders are on already or nothing can be reminded of", async () => {
  lab.kv.set(ASKED_KEY, true);
  await start();
  await make("Dentist"); await press("Create event");
  expect([made().length, asks()]).toEqual([1, false]);
  const value = row("a", { start: NOW + 3600_000, end: NOW + 7200_000 }).value as ScheduleEvent;
  expect(remindable(value, NOW)).toBe(true);
  expect(remindable({ ...value, start: NOW + 240_000 }, NOW)).toBe(false);
});

it("says when reminders could not be turned on, and still offers it", async () => {
  lab.settingsFail = true;
  await start();
  await make("Dentist"); await press("Create event");
  await vi.waitFor(() => expect(asks()).toBe(true));
  await press("Remind me");
  await vi.waitFor(() => expect(root.textContent).toContain("Reminders could not be turned on."));
});
