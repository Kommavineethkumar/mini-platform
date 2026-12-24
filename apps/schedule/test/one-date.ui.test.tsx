// @vitest-environment happy-dom
// Changing one date of a repeating event: from its form, and after a drag that moved every time.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { type FakeRoom, button, click, field, lab, need, press, root, row, setUp, tearDown, type } from "./labsHarness";

vi.mock("@mini/sdk", async (load) => (await import("./labsHarness")).sdkMock(await load<object>()));
vi.mock("@mini/kit", async (load) => (await import("./labsHarness")).kitMock(await load<object>()));
import { App } from "../src/App";
import type { ScheduleEvent } from "../src/model";

const on = (d: number, h: number, m = 0) => new Date(2024, 1, d, h, m).getTime();
const toast = vi.fn();
const kept = (room: FakeRoom, id: string) => room.get(id)?.value as ScheduleEvent | undefined;
const others = (room: FakeRoom, id: string) => room.rows.filter((r) => r.id !== id).map((r) => r.value as ScheduleEvent);
const cards = (id: string) => [...root.querySelectorAll<HTMLElement>(`button[data-event="${id}"]`)];
const inDay = (id: string, day: string) => cards(id).find((c) => c.closest<HTMLElement>("[data-day]")?.dataset.day === day);
const open = (id: string, day: string) => click(inDay(id, day), `${id} on ${day}`);
const dialog = () => document.querySelector('[role="dialog"]');
const undo = () => act(async () => { need(lab.onCommand, "command listener")({ name: "toast.action", args: { action: "Undo" } }); await new Promise((r) => setTimeout(r, 0)); });
const nudge = (el: HTMLElement | undefined, key: string) => act(async () => { need(el, "event").dispatchEvent(new KeyboardEvent("keydown", { key, altKey: true, bubbles: true, cancelable: true })); await new Promise((r) => setTimeout(r, 0)); });
const only = () => [...root.querySelectorAll<HTMLElement>(".notice button")].find((b) => b.textContent?.startsWith("Change only"));

beforeEach(async () => {
  setUp(on(6, 8));
  toast.mockReset();
  lab.toast = toast;
  // Weekly since January, so the day on screen is not the first.
  lab.shared.rows = [
    row("class", { title: "Class", start: new Date(2024, 0, 10, 18).getTime(), end: new Date(2024, 0, 10, 19).getTime(), repeat: "weekly", link: "https://example.com/class" }),
    row("daily", { title: "Standup", start: on(5, 9), end: on(5, 9, 30), repeat: "daily" }),
  ];
  await act(async () => render(<App />, root));
  await vi.waitFor(() => expect(cards("class")).toHaveLength(1));
});
afterEach(tearDown);

it("changes the time and title of only the date that was opened, and takes it back", async () => {
  const was = kept(lab.shared, "class");
  await open("class", "2024-02-07");
  expect(field("Date").value).toBe("2024-01-10");
  await click(button("Only Wed, Feb 7"), "only this date");
  expect(field("Date").value).toBe("2024-02-07");
  expect(dialog()?.textContent).toContain("The other dates stay as they are.");
  // How it repeats and who sees it belong to the series.
  expect(dialog()?.textContent).not.toContain("Does not repeat");
  expect(button("Only me")).toBeUndefined();
  await type("Starts", "19:00"); await type("Ends", "20:30"); await type("Title", "Class, later");
  await press("Save");
  expect(dialog()).toBeNull();
  expect(kept(lab.shared, "class")).toEqual({ ...was, skipped: ["2024-02-07"] });
  expect(others(lab.shared, "class").find((e) => e.title === "Class, later")).toEqual({ ...need(was, "series"), title: "Class, later", start: on(7, 19), end: on(7, 20, 30), repeat: undefined });
  expect(toast).toHaveBeenLastCalledWith("Changed only Wed, Feb 7", "Undo");
  await undo();
  expect(kept(lab.shared, "class")).toEqual(was);
  expect(others(lab.shared, "class").map((e) => e.title)).toEqual(["Standup"]);
});

it("still changes every time unless one date is chosen, and a moved day goes along with the choice", async () => {
  await open("class", "2024-02-07");
  await click(button("Only Wed, Feb 7"), "only this date");
  await type("Date", "2024-02-08");
  await click(button("Every time"), "every time");
  expect(field("Date").value).toBe("2024-01-11");
  await press("Save");
  expect(kept(lab.shared, "class")).toMatchObject({ repeat: "weekly", start: new Date(2024, 0, 11, 18).getTime() });
  expect(lab.shared.rows).toHaveLength(2);
});

it("writes nothing when the date was not changed", async () => {
  await open("class", "2024-02-07");
  await click(button("Only Wed, Feb 7"), "only this date");
  await press("Save");
  expect(dialog()).toBeNull();
  expect(lab.shared.update).not.toHaveBeenCalled();
});

it("keeps the form open and the series whole when the date cannot be saved", async () => {
  const was = kept(lab.shared, "class");
  await open("class", "2024-02-07");
  await click(button("Only Wed, Feb 7"), "only this date");
  await type("Title", "Class, later");
  const write = need(lab.shared.update.getMockImplementation(), "update");
  lab.shared.update.mockImplementation(async (id, value) => { if (id !== "class") throw new Error("The portal did not answer."); return write(id, value); });
  await press("Save");
  expect(dialog()?.textContent).toContain("The portal did not answer.");
  expect(field("Title").value).toBe("Class, later");
  expect(kept(lab.shared, "class")).toEqual(was);
  expect(toast).not.toHaveBeenCalled();
});

it("offers no such choice to someone who can only look, or on a single event", async () => {
  await act(async () => { lab.shared.readOnly = true; lab.shared.rows = [...lab.shared.rows, row("once", { title: "Once", start: on(8, 12), end: on(8, 13) })]; lab.shared.tell(); });
  await open("class", "2024-02-07");
  expect(button("Every time")).toBeUndefined();
  await press("Close");
  await act(async () => { lab.shared.readOnly = false; lab.shared.tell(); });
  await open("once", "2024-02-08");
  expect(button("Every time")).toBeUndefined();
});

it("turns a move of every time into a move of one date, with one Undo for it", async () => {
  const was = kept(lab.shared, "class");
  await nudge(inDay("class", "2024-02-07"), "ArrowDown");
  await nudge(inDay("class", "2024-02-07"), "ArrowRight");
  expect(only()).toBeUndefined();
  await vi.waitFor(() => expect(only()).toBeTruthy(), { timeout: 2000 });
  expect(only()?.textContent).toBe("Change only Wed, Feb 7");
  await click(only(), "change only");
  expect(only()).toBeUndefined();
  expect(kept(lab.shared, "class")).toEqual({ ...was, skipped: ["2024-02-07"] });
  expect(others(lab.shared, "class").find((e) => e.title === "Class")).toMatchObject({ start: on(8, 18, 15), end: on(8, 19, 15) });
  await undo();
  expect(kept(lab.shared, "class")).toEqual(was);
  expect(lab.shared.rows).toHaveLength(2);
  // The move of every time it replaced is not a step of its own any more.
  lab.shared.update.mockClear();
  await undo();
  expect(lab.shared.update).not.toHaveBeenCalled();
});

it("moves one day of a daily event to another day, which every day at once cannot do", async () => {
  await nudge(inDay("daily", "2024-02-06"), "ArrowRight");
  expect(root.querySelector(".notice")?.textContent).toContain("didn’t change the schedule");
  await vi.waitFor(() => expect(only()).toBeTruthy(), { timeout: 2000 });
  await click(only(), "change only");
  expect(kept(lab.shared, "daily")?.skipped).toEqual(["2024-02-06"]);
  expect(others(lab.shared, "daily").find((e) => e.title === "Standup")).toMatchObject({ start: on(7, 9) });
});

it("takes the offer away once someone else changed the series", async () => {
  await nudge(inDay("class", "2024-02-07"), "ArrowDown");
  await vi.waitFor(() => expect(only()).toBeTruthy(), { timeout: 2000 });
  await act(async () => { lab.shared.rows = lab.shared.rows.map((r) => (r.id === "class" ? { ...r, seq: 900 } : r)); lab.shared.tell(); });
  expect(only()).toBeUndefined();
});
