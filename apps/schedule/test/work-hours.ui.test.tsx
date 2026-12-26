// @vitest-environment happy-dom
// "My working hours" (Labs) in the whole app: setting them, and what the screens then offer, say and shade.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { asha, button, buttons, click, field, lab, me, need, press, root, row, setLabs, setUp, tearDown, type } from "./labsHarness";

vi.mock("@mini/sdk", async (load) => (await import("./labsHarness")).sdkMock(await load<object>()));
vi.mock("@mini/kit", async (load) => (await import("./labsHarness")).kitMock(await load<object>()));
import { App } from "../src/App";

// Monday 5 February 2024.
const on = (d: number, h: number, m = 0) => new Date(2024, 1, d, h, m).getTime();
const reach = (from: number, to: number) => ({ from: from * 60, to: to * 60 });
const ten = reach(10, 19);
const rosa = { days: [ten, ten, ten, reach(10, 12), ten, null, null], lunch: reach(13, 14) };
const start = async () => {
  await act(async () => render(<App />, root));
  await vi.waitFor(() => expect(button("Week")).toBeTruthy());
};
const text = (sel: string) => document.querySelector(sel)?.textContent;
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
const openIt = async () => { await press("More"); await click(buttons().find((b) => b.textContent?.startsWith("My working hours…")), "My working hours"); };
const day = (name: string) => need(buttons(need(dialog(), "dialog")).find((b) => b.classList.contains("wh-day") && b.getAttribute("aria-label")?.startsWith(name)), name);
const choose = async (label: string, minutes: number) => {
  const s = need(document.querySelector<HTMLSelectElement>(`select[aria-label="${label}"]`), label);
  await act(async () => { s.value = String(minutes); s.dispatchEvent(new Event("change", { bubbles: true })); });
};
const said = () => text(".wh-said")?.replace(/\u00a0/g, " ");
const shades = () => [...document.querySelectorAll(".col")].map((c) => [...c.querySelectorAll<HTMLElement>(".rest")].map((r) => `${r.style.top} ${r.style.height}`));

beforeEach(() => { setUp(on(5, 7)); lab.settings = { labsWorkHours: true }; lab.shared.rows = []; });
afterEach(tearDown);

it("offers nothing with the switch off, and shades nothing until hours are set", async () => {
  lab.settings = { workingHours: rosa };
  await start();
  await press("More");
  expect(document.body.textContent).not.toContain("My working hours");
  expect(document.querySelector(".rest")).toBeNull();
  await setLabs({ labsWorkHours: true });
  expect(document.querySelector(".rest")).toBeNull();
  await setLabs({ labsWorkHours: true, workingHours: rosa });
  expect(document.querySelector(".rest")).toBeTruthy();
});

it("changes every day at once: two choices and Save, with an undo", async () => {
  await start();
  await openIt();
  expect(said()).toBe("8 AM to 6 PM, Monday to Friday");
  expect(button("Remove my hours")).toBeUndefined();
  await choose("Every working day, from", 600);
  await choose("Every working day, to", 1140);
  expect(said()).toBe("10 AM to 7 PM, Monday to Friday");
  expect(lab.settings.workingHours).toBeUndefined();
  await press("Save hours");
  expect(dialog()).toBeNull();
  expect(lab.settings.workingHours).toEqual({ days: [null, ten, ten, ten, ten, ten, null], lunch: null });
  expect(text(".notice")).toContain("Your working hours are 10 AM to 7 PM, Monday to Friday.");
  await press("Undo");
  expect(lab.settings.workingHours).toBeUndefined();
  expect(document.querySelector(".notice")).toBeNull();
});

it("presses days on and off, and will not keep a week with no working day", async () => {
  await start();
  await openIt();
  expect(day("Friday").getAttribute("aria-pressed")).toBe("true");
  await click(day("Friday"), "Friday");
  await click(day("Sunday"), "Sunday");
  expect(day("Friday").getAttribute("aria-label")).toBe("Friday, day off");
  expect(said()).toBe("8 AM to 6 PM, Sunday to Thursday");
  for (const d of ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday"]) await click(day(d), d);
  expect(document.querySelector('.work-hours [role="alert"]')?.textContent).toBe("Keep at least one working day.");
  expect(button("Save hours")?.disabled).toBe(true);
});

it("gives a day its own hours, copies them to another day, and takes them back", async () => {
  await start();
  await openIt();
  await press("A day with other hours");
  await press("Wednesday");
  expect(document.activeElement?.getAttribute("aria-label")).toBe("Wednesday, from");
  await choose("Wednesday, to", 780);
  expect(said()).toBe("8 AM to 6 PM, Monday to Friday, but 8 AM to 1 PM on Wednesday");
  await press("More for Wednesday");
  await press("Friday", need(document.querySelector('[aria-label="Days with these hours"]'), "menu") as HTMLElement);
  expect(said()).toBe("8 AM to 6 PM, Monday to Friday, but 8 AM to 1 PM on Wednesday and Friday");
  expect(day("Friday").getAttribute("aria-label")).toBe("Friday, 8 AM to 1 PM");
  await press("More for Wednesday and Friday");
  await press("Same as most days");
  expect(said()).toBe("8 AM to 6 PM, Monday to Friday");
});

it("keeps lunch free, says what that does, and when it does nothing", async () => {
  await start();
  await openIt();
  await press("Keep lunch free");
  expect(said()).toBe("8 AM to 6 PM, Monday to Friday, with lunch 12 PM to 1 PM");
  expect(document.querySelector(".wh-hint")?.textContent).toContain("No event is made, and nobody is told.");
  await choose("Every working day, from", 840);
  expect(document.querySelector(".wh-hint")?.textContent).toBe("Lunch is outside your hours, so it changes nothing.");
  await choose("Every working day, to", 1440);
  expect([...document.querySelectorAll(".wh-hint")].at(-1)?.textContent).toBe("A day ends at midnight here. A shift that goes on after it cannot be set yet.");
});

it("says when the hours could not be saved, and keeps what was filled in", async () => {
  await start();
  await openIt();
  await choose("Every working day, from", 600);
  lab.settingsFail = true;
  await press("Save hours");
  expect(document.querySelector('.work-hours [role="alert"]')?.textContent).toBe("Your hours could not be saved on this device. Try again.");
  expect(said()).toBe("10 AM to 6 PM, Monday to Friday");
  lab.settingsFail = false;
  await press("Save hours");
  expect(dialog()).toBeNull();
});

it("removes them, back to the common hours", async () => {
  lab.settings = { labsWorkHours: true, workingHours: rosa };
  await start();
  await openIt();
  await press("Remove my hours");
  expect(lab.settings.workingHours).toBeUndefined();
  expect(text(".notice")).toContain("Your working hours are Monday to Friday, 8 AM to 6 PM, as before.");
  expect(document.querySelector(".rest")).toBeNull();
});

it("follows another window: an untouched form shows the new hours, a touched one keeps what was typed", async () => {
  await start();
  await openIt();
  await setLabs({ labsWorkHours: true, workingHours: rosa });
  expect(said()).toBe("10 AM to 7 PM, Sunday to Thursday, but 10 AM to 12 PM on Wednesday, with lunch 1 PM to 2 PM");
  await choose("Most days, from", 660);
  await setLabs({ labsWorkHours: true });
  expect(said()).toContain("11 AM to 7 PM");
  // The undo of a save goes once another window has written over it.
  await press("Save hours");
  expect(text(".notice")).toContain("11 AM to 7 PM");
  await setLabs({ labsWorkHours: true, workingHours: rosa });
  expect(document.querySelector(".notice")).toBeNull();
});

it("closes with the switch", async () => {
  await start();
  await openIt();
  await setLabs({});
  expect(dialog()).toBeNull();
});

it("shades the rest of each day in the grid, a day off whole", async () => {
  lab.settings = { labsWorkHours: true, workingHours: rosa };
  await start();
  await press("Week");
  const order = [...document.querySelectorAll<HTMLElement>(".col")].map((c) => new Date(`${c.dataset.day}T12:00`).getDay());
  const of = (d: number) => shades()[order.indexOf(d)];
  expect(of(1)).toEqual(["0px 560px", "728px 56px", "1064px 280px"]);
  expect(of(3)).toEqual(["0px 560px", "672px 672px"]);
  expect(of(5)).toEqual(["0px 1344px"]);
  expect([...document.querySelectorAll(".rest")].every((r) => r.getAttribute("aria-hidden") === "true")).toBe(true);
});

it("goes by them in the Agenda, the day heads and the week's look back", async () => {
  lab.settings = { labsWorkHours: true, workingHours: rosa, labsDayLoad: true, labsWeekWent: true };
  lab.shared.rows = [row("a", { title: "Workshop", start: on(5, 10), end: on(5, 12) })];
  await start();
  expect([...root.querySelectorAll(".day-load .sr-only")].map((x) => x.textContent)).toContain(", 2 hr of 8 hr booked in working hours");
  await press("More");
  await press("Where the week went…");
  expect(document.body.textContent).toContain("Your working hours are 10 AM to 7 PM, Sunday to Thursday, but 10 AM to 12 PM on Wednesday, with lunch 1 PM to 2 PM.");
  await press("Close", need(dialog(), "dialog"));
  await press("Agenda");
  expect(text(".agenda-free")).toBe("6 hr free until 7 PM");
});

it("says nothing of free time on a day off", async () => {
  vi.setSystemTime(on(9, 9));
  lab.settings = { labsWorkHours: true, workingHours: rosa };
  lab.shared.rows = [row("a", { title: "Workshop", start: on(9, 10), end: on(9, 12) })];
  await start();
  await press("Agenda");
  expect(document.querySelector(".agenda-day")).toBeTruthy();
  expect(document.querySelector(".agenda-free")).toBeNull();
});

it("Fit my tasks finds times in them, says so with a way to change them, and looks again when they change", async () => {
  const TASKS = "teamboard.tasks.list.v1";
  const goes = () => [...document.querySelectorAll(".fit-by")].at(-1)?.textContent;
  lab.settings = { labsWorkHours: true, labsFitTasks: true };
  lab.actions = [{ id: TASKS }];
  lab.call.mockImplementation(async (a) => (a === TASKS ? { board: { columns: [{ id: "todo", name: "To do" }, { id: "done", name: "Done" }] }, tasks: [{ id: "t1", title: "Write the launch note", due: "2024-02-07", columnId: "todo" }] } : {}));
  await start();
  await vi.waitFor(() => expect(document.querySelector(".fit-line")).toBeTruthy());
  await press("Fit my tasks", need(document.querySelector<HTMLElement>(".fit-line"), "line"));
  await press("Find times");
  expect(text(".fit-when")).toBe("Mon 8 – 9 AM");
  expect(goes()).toContain("Weekdays, 8 AM to 6 PM. Change my hours");
  await press("Change my hours");
  await choose("Every working day, from", 600);
  await press("Save hours");
  expect(text(".fit-when")).toBe("Mon 10 – 11 AM");
  expect(goes()).toContain("Your working hours: 10 AM to 6 PM, Monday to Friday. Change my hours");
  await setLabs({ labsFitTasks: true });
  expect(goes()).toMatch(/Weekdays, 8 AM to 6 PM\.$/);
});

it("Copy my free times and Find a time offer them only, and say so", async () => {
  lab.settings = { labsWorkHours: true, workingHours: rosa, labsShareFree: true, labsFindTime: true };
  vi.setSystemTime(on(8, 18, 30));
  lab.shared.rows = [row("a", { title: "Sync", host: asha, attendees: [me], start: on(11, 10), end: on(11, 13) })];
  await start();
  await press("More");
  // One row over what fits in one list, so the rows about the person's own time are under one name.
  await press("Your time");
  await press("Copy my free times");
  expect(need(document.querySelector<HTMLTextAreaElement>(".share-text"), "text").value).toContain("- Sun 11 Feb, 2 PM to 7 PM");
  expect(need(document.querySelector<HTMLTextAreaElement>(".share-text"), "text").value).not.toMatch(/Fri|Sat/);
  expect(document.body.textContent).toContain("in your working hours: 10 AM to 7 PM, Sunday to Thursday");
  await press("Close", need(dialog(), "dialog"));
  await press("New event");
  await type("People", "Asha");
  expect(field("People").value).toBe("Asha");
  await vi.waitFor(() => expect(document.querySelector(".suit-slots")).toBeTruthy());
  expect([...document.querySelectorAll(".suit-slots button")].map((b) => b.textContent)).toEqual(["Sun, Feb 11, 2 – 3 PM", "Mon, Feb 12, 10 – 11 AM", "Mon, Feb 12, 12 – 1 PM", "Tue, Feb 13, 10 – 11 AM"]);
  expect(text(".suit > .suit-by:last-child")).toContain("In your working hours: 10 AM to 7 PM, Sunday to Thursday");
});
