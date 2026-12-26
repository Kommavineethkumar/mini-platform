// @vitest-environment happy-dom
// "Type an event" (Labs) from New event to a saved event, in the whole app.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { asha, button, field, lab, need, press, root, row, setLabs, setUp, tearDown, type } from "./labsHarness";

vi.mock("@mini/sdk", async (load) => (await import("./labsHarness")).sdkMock(await load<object>()));
vi.mock("@mini/kit", async (load) => (await import("./labsHarness")).kitMock(await load<object>()));
import { App } from "../src/App";

// Wednesday 7 February 2024.
const on = (d: number, h: number, m = 0) => new Date(2024, 1, d, h, m).getTime();
const LINE = "Type an event";
const hasLine = () => [...document.querySelectorAll("label")].some((l) => l.textContent === LINE);
const chips = () => [...document.querySelectorAll(".type-chips li")].map((l) => l.textContent);
const said = () => document.querySelector(".type-said")?.textContent ?? "";
const enter = () => act(async () => { field(LINE).dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
const start = async () => {
  await act(async () => render(<App />, root));
  await vi.waitFor(() => expect(button("Week")).toBeTruthy());
};

beforeEach(() => {
  setUp(on(7, 9, 5));
  lab.settings = { labsTypeEvent: true };
  lab.shared.rows = [row("a", { title: "Planning", attendees: [asha], start: on(7, 12), end: on(7, 13) })];
});
afterEach(tearDown);

it("with the lab off New event opens the form, as today", async () => {
  lab.settings = {};
  await start();
  await press("New event");
  expect(hasLine()).toBe(false);
  expect(field("Title").value).toBe("");
});

it("shows what it understands while typing, and Enter opens the filled form without saving", async () => {
  await start();
  button("New event")?.focus();
  await press("New event");
  expect(document.activeElement).toBe(field(LINE));
  expect(chips()).toEqual([]);
  expect(said()).toBe("");
  await type(LINE, "Design review Tue 3pm 45 min with asha");
  expect(chips()).toHaveLength(4);
  expect(chips().slice(2)).toEqual(["45 min", "With Asha"]);
  expect(said()).toMatch(/^Opens as .*13.*Title: Design review$/);
  await enter();
  expect(hasLine()).toBe(false);
  expect([field("Title").value, field("Date").value, field("Starts").value, field("Ends").value, field("People").value]).toEqual(["Design review", "2024-02-13", "15:00", "15:45", "Asha"]);
  expect(document.activeElement).toBe(field("Title"));
  expect(lab.shared.update).not.toHaveBeenCalled();
  await press("Create event");
  expect(lab.shared.update).toHaveBeenCalledExactlyOnceWith(expect.any(String), expect.objectContaining({ title: "Design review", start: on(13, 15), end: on(13, 15, 45), attendees: [asha] }), { ifSeq: 0 });
  expect(document.activeElement?.textContent).toBe("New event");
});

it("says so when nothing is recognised, and an empty line opens the plain form", async () => {
  await start();
  await press("New event");
  await type(LINE, "Réunion mardi 15h");
  expect(chips()).toEqual([]);
  expect(said()).toContain("Only English words are read.");
  await type(LINE, "");
  expect(said()).toBe("");
  await press("Open the form");
  expect([field("Title").value, field("Date").value, field("Starts").value, field("Ends").value]).toEqual(["", "2024-02-07", "09:30", "10:30"]);
});

it("Escape and Cancel close it with nothing kept", async () => {
  await start();
  await press("New event");
  await type(LINE, "Lunch 1pm");
  await press("Cancel");
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  await press("New event");
  expect(field(LINE).value).toBe("");
  await act(async () => { field(LINE).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(lab.shared.update).not.toHaveBeenCalled();
});

it("goes at once when the lab is switched off, and stays gone when it is switched on again", async () => {
  await start();
  await press("New event");
  await type(LINE, "Lunch 1pm");
  await setLabs({});
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  await setLabs({ labsTypeEvent: true });
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  await press("New event");
  await type(LINE, "Lunch 1pm");
  await enter();
  await setLabs({});
  // The form is the ordinary one: it stays, as filled in.
  expect(need(field("Title"), "Title").value).toBe("Lunch");
});

it("starts from the day in view when the line names neither a day nor a time, and as Only me on a schedule this person cannot change", async () => {
  lab.shared.readOnly = true;
  await start();
  await press("Next week");
  await press("New event");
  await type(LINE, "Offsite prep 2 hours");
  await enter();
  expect(field("Date").value).not.toBe("2024-02-07");
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain("Only you, on this device");
  await press("Create event");
  expect(lab.shared.update).not.toHaveBeenCalled();
  expect(lab.mine.update).toHaveBeenCalledTimes(1);
});

it("closing the filled form asks first, as it does about what is typed in the form; with nothing typed it just closes", async () => {
  await start();
  const pressEscape = () => act(async () => { field("Title").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
  await press("New event");
  await enter();
  await pressEscape();
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  await press("New event");
  await type(LINE, "Design review Tue 3pm with asha");
  await enter();
  await pressEscape();
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain("Discard unsaved changes to this event?");
  await press("Keep editing");
  expect(field("Title").value).toBe("Design review");
});
