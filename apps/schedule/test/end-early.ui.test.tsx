// @vitest-environment happy-dom
// "End a little early" (Labs) in the New event form of the whole app, and beside Find a time and Type an event.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { asha, button, buttons, field, lab, need, press, root, row, setLabs, setUp, tearDown, type } from "./labsHarness";

vi.mock("@mini/sdk", async (load) => (await import("./labsHarness")).sdkMock(await load<object>()));
vi.mock("@mini/kit", async (load) => (await import("./labsHarness")).kitMock(await load<object>()));
import { mini } from "@mini/sdk";
import { App } from "../src/App";
import { HOUR_PX } from "../src/WeekGrid";

// Wednesday 7 February 2024.
const on = (d: number, h: number, m = 0) => new Date(2024, 1, d, h, m).getTime();
const note = () => document.querySelector(".early-note");
const times = () => [field("Starts").value, field("Ends").value];
const start = async () => {
  await act(async () => render(<App />, root));
  await vi.waitFor(() => expect(button("Week")).toBeTruthy());
};
/** Presses on Wednesday's column at one minute and lets go at another. */
const draw = async (from: number, to: number) => {
  const cols = need(root.querySelector(".cols"), "the days");
  const wednesday = need([...root.querySelectorAll(".col")].find((c) => c.getAttribute("aria-label")?.includes("Wednesday")), "Wednesday");
  const x = [...root.querySelectorAll(".col")].indexOf(wednesday) * 100 + 50;
  cols.getBoundingClientRect = () => new DOMRect(0, 0, 700, 24 * HOUR_PX);
  const fire = (on: EventTarget, name: string, minute: number) => act(async () => { on.dispatchEvent(new PointerEvent(name, { pointerId: 7, button: 0, clientX: x, clientY: minute * HOUR_PX / 60, bubbles: true })); });
  await fire(wednesday, "pointerdown", from);
  if (to !== from) await fire(window, "pointermove", to);
  await fire(window, "pointerup", to);
};

beforeEach(() => {
  setUp(on(7, 9, 5));
  lab.settings = { labsEndEarly: true };
  lab.shared.rows = [row("a", { title: "Planning", attendees: [asha], start: on(7, 12), end: on(7, 13) })];
});
afterEach(tearDown);

it("with the lab off a new event is an hour and says nothing", async () => {
  lab.settings = {};
  await start();
  await press("New event");
  expect(times()).toEqual(["09:30", "10:30"]);
  expect(note()).toBeNull();
});

it("a new event starts at 50 minutes; one press uses the full hour, and another goes back", async () => {
  await start();
  await press("New event");
  expect(times()).toEqual(["09:30", "10:20"]);
  expect(note()?.textContent).toContain("Ends 10 minutes early");
  button("Use the full hour")?.focus();
  await press("Use the full hour");
  expect(times()).toEqual(["09:30", "10:30"]);
  // The same button, so the keyboard keeps its place.
  expect(document.activeElement?.textContent).toBe("End 10 minutes early");
  await press("End 10 minutes early");
  await type("Title", "Review");
  await press("Create event");
  expect(lab.shared.update).toHaveBeenCalledExactlyOnceWith(expect.any(String), expect.objectContaining({ start: on(7, 9, 30), end: on(7, 10, 20) }), { ifSeq: 0 });
});

it("leaves an end the person sets, and says no more about it", async () => {
  await start();
  await press("New event");
  await type("Ends", "10:30");
  expect(times()).toEqual(["09:30", "10:30"]);
  expect(note()).toBeNull();
  await type("Ends", "10:20");
  expect(note()).toBeNull();
});

it("shortens the hour a click on the grid gives, not a time that was drawn", async () => {
  await start();
  await draw(15 * 60, 15 * 60);
  expect(times()).toEqual(["15:00", "15:50"]);
  await press("Cancel");
  await draw(15 * 60, 16 * 60);
  expect(times()).toEqual(["15:00", "16:00"]);
  expect(note()).toBeNull();
});

it("never changes an event that exists", async () => {
  await start();
  await act(async () => need(buttons(root).find((b) => b.getAttribute("aria-label")?.startsWith("Planning")), "Planning").click());
  expect(times()).toEqual(["12:00", "13:00"]);
  expect(note()).toBeNull();
});

it("leaves a live session that was planned from another app", async () => {
  const params = vi.spyOn(mini, "onViewParams").mockImplementation((cb) => { cb({ plan: { title: "Jam", kind: "brainstorm" } }, {} as never); return () => {}; });
  try {
    await start();
    expect(field("Title").value).toBe("Jam");
    expect(times()).toEqual(["09:30", "10:30"]);
    expect(note()).toBeNull();
  } finally { params.mockRestore(); }
});

it("switched off with the form open, the note goes and the hour comes back, with nothing to discard", async () => {
  await start();
  await press("New event");
  await setLabs({});
  expect(note()).toBeNull();
  expect(times()).toEqual(["09:30", "10:30"]);
  await setLabs({ labsEndEarly: true });
  expect(note()).toBeNull();
  await act(async () => { field("Title").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
  expect(document.querySelector('[role="dialog"]')).toBeNull();
});

it("Find a time offers times of the length in the form", async () => {
  lab.settings = { labsEndEarly: true, labsFindTime: true };
  await start();
  await press("New event");
  await act(async () => need(buttons().find((b) => b.textContent?.startsWith("More options")), "More options").click());
  await type("People", "Asha");
  const first = need(document.querySelectorAll<HTMLButtonElement>(".suit-slots button")[1], "a time");
  await act(async () => first.click());
  const [from = "", to = ""] = times();
  const minutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
  expect(minutes(to) - minutes(from)).toBe(50);
  await press("Use the full hour");
  expect(times()[0]).toBe(from);
  expect(minutes(times()[1] ?? "") - minutes(from)).toBe(60);
});

it("Type an event keeps a length or an end that was typed, and says the end the form will show", async () => {
  lab.settings = { labsEndEarly: true, labsTypeEvent: true };
  await start();
  const open = async (line: string) => {
    await press("New event");
    await type("Type an event", line);
    const said = document.querySelector(".type-said")?.textContent;
    await press("Open the filled form");
    const shown = times();
    const noted = !!note();
    await press("Cancel");
    return { said, shown, noted };
  };
  const plain = await open("Review tomorrow 15:00");
  expect(plain).toMatchObject({ shown: ["15:00", "15:50"], noted: true });
  expect(plain.said).toContain("3:50");
  expect(await open("Review tomorrow 15:00 1 hour")).toMatchObject({ shown: ["15:00", "16:00"], noted: false });
  expect(await open("Review tomorrow 3-4pm")).toMatchObject({ shown: ["15:00", "16:00"], noted: false });
});

it("works with every Schedule lab on, from a typed line to a saved event", async () => {
  lab.settings = Object.fromEntries(["River", "FindTime", "HoldFocus", "SecondClock", "TypeEvent", "DayLoad", "EndEarly"].map((k) => [`labs${k}`, true]));
  await start();
  expect(root.querySelector(".day-load")).toBeTruthy();
  await press("New event");
  await type("Type an event", "Catch-up tomorrow 14:00 with Asha");
  await press("Open the filled form");
  expect(document.querySelector(".suit")).toBeTruthy();
  expect(note()).toBeTruthy();
  await press("Create event");
  expect(lab.shared.update).toHaveBeenCalledExactlyOnceWith(expect.any(String), expect.objectContaining({ title: "Catch-up", start: on(8, 14), end: on(8, 14, 50), attendees: [asha] }), { ifSeq: 0 });
});
