// @vitest-environment happy-dom
// The menu of an event where it stands, Delete on the one that has the keyboard, the names of the days, and the letters.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { asha, click, event, field, lab, need, press, root, row, setUp, tearDown } from "./labsHarness";

vi.mock("@mini/sdk", async (load) => (await import("./labsHarness")).sdkMock(await load<object>()));
vi.mock("@mini/kit", async (load) => (await import("./labsHarness")).kitMock(await load<object>()));
import { App } from "../src/App";
import { movesFor } from "../src/EventMenu";
import type { ScheduleEvent } from "../src/model";

const on = (d: number, h: number, m = 0) => new Date(2024, 1, d, h, m).getTime();
const cards = (id: string) => [...root.querySelectorAll<HTMLElement>(`button[data-event="${id}"]`)];
const card = (id: string, i = 0) => need(cards(id)[i], id);
const menu = () => document.querySelector<HTMLElement>('[role="menu"]');
const rows = () => [...(menu()?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])].map((r) => r.querySelector(".mi-label, .t")?.textContent ?? r.textContent);
const pick = async (text: string) => click([...(menu()?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])].find((r) => r.textContent?.startsWith(text)), text);
const rightClick = (el: HTMLElement) => act(async () => { el.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 40, clientY: 50 })); });
const key = (el: EventTarget, k: string, o: KeyboardEventInit = {}) => act(async () => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...o })); });
const viewNow = () => root.querySelector('[role="tab"][aria-selected="true"]')?.textContent;
const start = async () => { await act(async () => render(<App />, root)); await vi.waitFor(() => expect(cards("plan").length).toBeGreaterThan(0)); };
const mine = (id: string) => lab.mine.rows.find((r) => r.id === id)?.value as ScheduleEvent | undefined;

beforeEach(() => {
  setUp(on(7, 8)); // a Wednesday
  lab.shared.rows = [row("plan", { title: "Planning", start: on(6, 10), end: on(6, 11, 30), host: asha }), row("daily", { title: "Standup", start: on(5, 9), end: on(5, 9, 15), repeat: "weekdays" })];
  lab.mine.rows = [row("dentist", { title: "Dentist", start: on(7, 9), end: on(7, 10) }), row("walk", { title: "Walk", start: on(5, 18), end: on(5, 19), repeat: "weekdays" })];
});
afterEach(tearDown);

it("names the days an event can go to from where it is", () => {
  const e = (start: number, end: number) => event({ start, end });
  const said = (v: ScheduleEvent, now: number) => movesFor(v, now).map((m) => [m.label, new Date(m.to.start).toString().slice(0, 21)]);
  expect(said(e(on(7, 9), on(7, 10)), on(7, 8))).toEqual([["Move to tomorrow", "Thu Feb 08 2024 09:00"], ["Move to next week", "Wed Feb 14 2024 09:00"]]);
  expect(said(e(on(9, 9), on(9, 10)), on(7, 8))[0]).toEqual(["Move to the day after", "Sat Feb 10 2024 09:00"]);
  // One that is over goes to today, and to the same weekday still to come.
  expect(said(e(on(6, 10), on(6, 11)), on(21, 8))).toEqual([["Move to today", "Wed Feb 21 2024 10:00"], ["Move to next week", "Tue Feb 27 2024 10:00"]]);
});

it("moves an event from its menu, keeps its hours, and Undo takes it back", async () => {
  await start();
  await rightClick(card("dentist"));
  expect(rows().join("|")).toMatch(/Open.*Duplicate.*Move to tomorrow.*Move to next week.*Delete/);
  await pick("Move to tomorrow");
  expect(menu()).toBeNull();
  await vi.waitFor(() => expect(mine("dentist")).toMatchObject({ start: on(8, 9), end: on(8, 10) }));
  await key(document.body, "z", { ctrlKey: true });
  await vi.waitFor(() => expect(mine("dentist")).toMatchObject({ start: on(7, 9), end: on(7, 10) }));
});

it("opens with the menu key, copies into a new event, and opens what it is on", async () => {
  await start();
  await key(card("dentist"), "F10", { shiftKey: true });
  await pick("Duplicate");
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain("New event");
  expect([field("Title").value, field("Date").value]).toEqual(["Dentist", "2024-02-14"]);
});

it("deletes with one key what is only yours, that day alone when it repeats, and can put it back", async () => {
  await start();
  const walks = cards("walk").length;
  card("walk", 1).focus();
  await key(card("walk", 1), "Delete");
  await vi.waitFor(() => expect(cards("walk")).toHaveLength(walks - 1));
  await key(document.body, "z", { ctrlKey: true });
  await vi.waitFor(() => expect(cards("walk")).toHaveLength(walks));
  await rightClick(card("dentist"));
  await pick("Delete");
  await vi.waitFor(() => expect(mine("dentist")).toBeUndefined());
  await key(document.body, "z", { ctrlKey: true });
  await vi.waitFor(() => expect(mine("dentist")?.title).toBe("Dentist"));
});

it("leaves the deleting of what others see to the event itself", async () => {
  await start();
  await key(card("plan"), "Delete");
  expect(cards("plan")).toHaveLength(1);
  await rightClick(card("plan"));
  expect(rows().some((r) => r?.startsWith("Delete"))).toBe(false);
  expect(lab.shared.update).not.toHaveBeenCalled();
});

it("offers no move for one that repeats, and works the same in the month and the agenda", async () => {
  await start();
  await rightClick(card("walk"));
  expect(rows().join("|")).not.toContain("Move to");
  expect(rows().join("|")).toContain("Delete this day only");
  await key(need(menu(), "the menu"), "Escape");
  for (const view of ["Month", "Agenda"]) {
    await press(view);
    await rightClick(card("dentist"));
    expect(rows().join("|")).toContain("Move to tomorrow");
    await key(need(menu(), "the menu"), "Escape");
  }
});

it("goes to a view with its letter, to the day the keyboard is on, and starts an event with N", async () => {
  await start();
  await key(document.body, "m"); expect(viewNow()).toBe("Month");
  await key(document.body, "a"); expect(viewNow()).toBe("Agenda");
  await key(document.body, "w"); expect(viewNow()).toBe("Week");
  card("plan").focus();
  await key(card("plan"), "d");
  expect(viewNow()).toBe("Day");
  expect(root.querySelector(".day-head .dom")?.textContent).toBe("6");
  await key(document.body, "n");
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain("New event");
  await key(need(document.querySelector('[role="dialog"] input'), "the title"), "w");
  expect(viewNow()).toBe("Day");
});

it("opens a day of the week with a press on its name", async () => {
  await start();
  const heads = () => [...root.querySelectorAll<HTMLElement>(".day-head")];
  await click(heads().find((h) => h.querySelector(".dom")?.textContent === "8"), "the 8th");
  expect([viewNow(), heads().length, heads()[0]?.querySelector(".dom")?.textContent]).toEqual(["Day", 1, "8"]);
  expect(heads()[0]?.classList.contains("opens")).toBe(false);
});
