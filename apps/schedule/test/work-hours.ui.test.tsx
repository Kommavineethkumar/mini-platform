// @vitest-environment happy-dom
// "Working hours" in the whole app: the dialog from More, what it saves, and the grid, the Agenda and the lines that follow it.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { button, buttons, field, lab, need, press, root, row, setLabs, setUp, tearDown, type } from "./labsHarness";

vi.mock("@mini/sdk", async (load) => (await import("./labsHarness")).sdkMock(await load<object>()));
vi.mock("@mini/kit", async (load) => (await import("./labsHarness")).kitMock(await load<object>()));
import { App } from "../src/App";

// Wednesday 7 February 2024.
const on = (d: number, h: number, m = 0) => new Date(2024, 1, d, h, m).getTime();
const start = async () => {
  await act(async () => render(<App />, root));
  await vi.waitFor(() => expect(button("Week")).toBeTruthy());
};
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
const open = async () => {
  await press("More");
  await press("Working hours");
  return need(dialog(), "the dialog");
};
const said = () => document.querySelector(".hours-sum")?.textContent;
const days = () => [...document.querySelectorAll<HTMLButtonElement>(".hours-day")];
const day = (name: string) => need(days().find((b) => b.getAttribute("aria-label")?.startsWith(name)), name);
const toggle = (name: string) => act(async () => { day(name).click(); });
const tick = (text: string) => act(async () => { need([...document.querySelectorAll("label")].find((l) => l.textContent?.startsWith(text))?.querySelector("input"), text).click(); });
const shades = (col: number) => [...need(root.querySelectorAll(".col")[col], "a day").querySelectorAll<HTMLElement>(".off-hours")].map((e) => [parseFloat(e.style.top) / 56, parseFloat(e.style.height) / 56]);
const labelled = (label: string) => need(document.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`), label);

beforeEach(() => {
  setUp(on(7, 9, 5));
  lab.shared.rows = [row("a", { title: "Planning", start: on(7, 12), end: on(7, 13) })];
});
afterEach(tearDown);

it("changes nothing for someone who never opens it", async () => {
  await start();
  expect(root.querySelector(".off-hours")).toBeNull();
  expect(lab.save).not.toHaveBeenCalled();
  await open();
  expect(said()).toBe("Weekdays, 8 AM to 6 PM.");
  expect(button("Use the usual hours")).toBeUndefined();
  expect(days().map((d) => d.getAttribute("aria-pressed"))).toHaveLength(7);
  expect(day("Saturday").getAttribute("aria-label")).toBe("Saturday, off");
  await press("Cancel");
  expect(dialog()).toBeNull();
  expect(lab.save).not.toHaveBeenCalled();
});

it("sets a week of one's own, which the grid, the Agenda and a line above the days follow at once", async () => {
  lab.settings = { labsHoldFocus: true };
  await start();
  expect(root.querySelector(".hold-line")?.textContent).toContain("Hold Thu 8 – 10 AM");
  await open();
  await toggle("Sunday"); await toggle("Friday");
  await type("Starts", "10:00"); await type("Ends", "19:00");
  await tick("Keep a break free");
  const [, restFrom] = [...document.querySelectorAll<HTMLInputElement>('.hours-form input[type="time"]')].filter((_, i) => i % 2 === 0);
  expect(restFrom?.value).toBe("12:00");
  expect(said()).toBe("Sunday to Thursday, 10 AM to 7 PM; 12 PM to 1 PM kept free.");
  await press("Save");
  await vi.waitFor(() => expect(dialog()).toBeNull());
  const week = need(lab.save.mock.calls[0], "a save")[0].workingHours as { days: { on: boolean; from: number; to: number }[]; rest: unknown };
  expect(week.days.map((d) => d.on)).toEqual([true, true, true, true, true, false, false]);
  expect([week.days[0], week.rest]).toEqual([{ on: true, from: 600, to: 1140 }, { from: 720, to: 780 }]);
  expect(root.querySelector(".hold-line")?.textContent).toMatch(/Hold (Thu|Wed|Sun) 1 – 3 PM/);
  // The week starts on Sunday or Monday by the locale; a day off is shaded whole, a working day around its hours and its break.
  const friday = [...root.querySelectorAll<HTMLElement>(".col")].findIndex((c) => c.dataset.day === "2024-02-09");
  expect(shades(friday)).toEqual([[0, 24]]);
  expect(shades(friday - 1)).toEqual([[0, 10], [12, 1], [19, 5]]);
  await press("Agenda");
  expect(root.querySelector(".agenda-free")?.textContent).toBe("8 hr free until 7 PM");
});

it("gives each day its own hours, and one row for each day worked", async () => {
  await start();
  await open();
  await tick("Same for all days");
  expect(document.querySelectorAll(".hours-rows li")).toHaveLength(5);
  await act(async () => { const f = labelled("Friday, ends"); f.value = "12:00"; f.dispatchEvent(new Event("input", { bubbles: true })); });
  expect(said()).toBe("Monday to Thursday, 8 AM to 6 PM; Friday, 8 AM to 12 PM.");
  await toggle("Monday");
  expect(document.querySelectorAll(".hours-rows li")).toHaveLength(4);
  // Together again: the first working day's hours for all.
  // Only the day that is wrong is marked.
  await act(async () => { const f = labelled("Friday, ends"); f.value = "07:00"; f.dispatchEvent(new Event("input", { bubbles: true })); });
  expect([labelled("Friday, ends"), labelled("Tuesday, ends")].map((f) => f.getAttribute("aria-invalid"))).toEqual(["true", null]);
  await tick("Same for all days");
  expect(said()).toBe("Tuesday to Friday, 8 AM to 6 PM.");
});

it("says why it cannot be saved, and keeps what was typed when saving fails", async () => {
  await start();
  await open();
  const save = () => need(button("Save"), "Save") as HTMLButtonElement;
  await type("Starts", "22:00"); await type("Ends", "06:00");
  expect(said()).toContain("Hours that run past midnight cannot be kept yet");
  expect([save().disabled, field("Ends").getAttribute("aria-invalid")]).toEqual([true, "true"]);
  await type("Ends", "00:00");
  expect([said(), save().disabled]).toEqual(["Weekdays, 10 PM to midnight.", false]);
  await type("Ends", "");
  expect(said()).toBe("Fill in every start and end.");
  await type("Ends", "23:00");
  lab.save.mockRejectedValueOnce(new Error("no"));
  await press("Save");
  await vi.waitFor(() => expect(said()).toBe("Your hours could not be saved. Try again."));
  expect(field("Starts").value).toBe("22:00");
  await press("Use the usual hours");
  expect(said()).toBe("Weekdays, 8 AM to 6 PM.");
  await press("Save");
  expect(lab.save).toHaveBeenLastCalledWith({ workingHours: {} });
});

it("follows hours set in another window, and opens a day at its own start", async () => {
  await start();
  const days7 = [0, 1, 2, 3, 4, 5, 6].map((d) => ({ on: d > 0 && d < 6, from: 11 * 60, to: 20 * 60 }));
  await setLabs({ workingHours: { days: days7, rest: null } });
  expect(root.querySelectorAll(".off-hours").length).toBeGreaterThan(7);
  await press("Day");
  await press("Next day");
  expect(root.querySelector(".grid-scroll")?.scrollTop).toBe(11 * 56);
  // An event can still be put anywhere: the shade takes no press.
  expect(buttons(root).some((b) => b.closest(".off-hours"))).toBe(false);
});
