// @vitest-environment happy-dom
// "Find a time" (Labs) in the event dialog of the whole app.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { asha, ben, button, buttons, field, lab, me, need, press, root, row, setLabs, setUp, tearDown, type } from "./labsHarness";

vi.mock("@mini/sdk", async (load) => (await import("./labsHarness")).sdkMock(await load<object>()));
vi.mock("@mini/kit", async (load) => (await import("./labsHarness")).kitMock(await load<object>()));
import { App } from "../src/App";

// Monday 5 February 2024.
const on = (d: number, h: number, m = 0) => new Date(2024, 1, d, h, m).getTime();
const suit = () => document.querySelector<HTMLElement>(".suit");
const slots = () => [...document.querySelectorAll<HTMLButtonElement>(".suit-slots button")];
const times = () => [field("Date").value, field("Starts").value, field("Ends").value];
const start = async () => {
  await act(async () => render(<App />, root));
  await vi.waitFor(() => expect(button("Week")).toBeTruthy());
};
const newWith = async (people: string) => {
  await press("New event");
  await act(async () => need(buttons().find((b) => b.textContent?.startsWith("More options")), "More options").click());
  await type("People", people);
};

beforeEach(() => {
  setUp(on(5, 9, 5));
  lab.settings = { labsFindTime: true };
  lab.shared.rows = [
    row("review", { title: "Design review", host: asha, start: on(5, 10), end: on(5, 11) }),
    row("standup", { title: "Standup", host: me, attendees: [asha], start: on(5, 11), end: on(5, 12), repeat: "daily" }),
  ];
  lab.mine.rows = [row("dentist", { title: "Dentist appointment", start: on(5, 12), end: on(5, 14) })];
});
afterEach(tearDown);

it("shows nothing with the lab off, and nothing until someone is on the event", async () => {
  lab.settings = {};
  await start();
  await newWith("Asha");
  expect(suit()).toBeNull();
  await setLabs({ labsFindTime: true });
  expect(suit()).toBeTruthy();
  await type("People", "");
  expect(suit()).toBeNull();
});

it("says who is busy then, offers the next open times, and a press fills in the form without saving", async () => {
  await start();
  await newWith("Asha");
  await type("Starts", "10:30");
  await type("Ends", "12:30");
  const said = need(suit(), "the section").textContent ?? "";
  expect(said).toContain("Asha is busy then: Design review.");
  expect(said).toContain("You and Asha are busy then: Standup.");
  expect(said).toContain("You are busy then, with an Only me event.");
  expect(said).not.toContain("Dentist");
  expect(said).toContain("Other calendars are not visible here.");
  // Two hours: today is only open from 2 PM; tomorrow 8 to 11 and from noon.
  expect(slots().map((b) => b.textContent)).toHaveLength(4);
  expect(slots()[0]?.textContent).toMatch(/^Today, /);
  expect(slots().every((b) => b.getAttribute("aria-pressed") === "false" && b.type === "button")).toBe(true);
  const before = slots().map((b) => b.textContent);
  await act(async () => slots()[1]?.click());
  expect(times()).toEqual(["2024-02-06", "08:00", "10:00"]);
  // The list stays put and marks the choice.
  expect(slots().map((b) => b.textContent)).toEqual(before);
  expect(slots()[1]?.getAttribute("aria-pressed")).toBe("true");
  expect(suit()?.textContent).not.toContain("busy then");
  expect(lab.shared.update).not.toHaveBeenCalled();
  expect(lab.mine.update).not.toHaveBeenCalled();
  await type("Title", "Kickoff");
  await press("Create event");
  expect(lab.shared.update).toHaveBeenCalledExactlyOnceWith(expect.any(String), expect.objectContaining({ title: "Kickoff", start: on(6, 8), end: on(6, 10) }), { ifSeq: 0 });
});

it("goes when the lab is switched off mid-use and keeps the time that was filled in", async () => {
  await start();
  await newWith("Asha");
  await act(async () => slots()[0]?.click());
  const filled = times();
  await setLabs({});
  expect(suit()).toBeNull();
  expect(times()).toEqual(filled);
});

it("an event being edited is not in its own way; a series is not offered another first day", async () => {
  await start();
  await act(async () => need(buttons(root).find((b) => b.getAttribute("aria-label")?.startsWith("Standup")), "Standup").click());
  expect(suit()?.textContent).toContain("already repeats");
  expect(slots()).toHaveLength(0);
  await press("Cancel");
  lab.shared.rows = [row("sync", { title: "Sync", attendees: [ben], start: on(6, 9), end: on(6, 10) })];
  await act(async () => lab.shared.tell());
  await act(async () => need(buttons(root).find((b) => b.getAttribute("aria-label")?.startsWith("Sync")), "Sync").click());
  expect(suit()?.textContent).not.toContain("busy then");
  expect(suit()?.textContent).toContain("No event here names Ben");
  expect(slots()[0]?.textContent).toMatch(/^Tomorrow, /);
});

it("says so when no time is long enough, and when nobody's days line up", async () => {
  await start();
  await newWith("Asha");
  await type("Starts", "07:00");
  await type("Ends", "19:00");
  expect(suit()?.textContent).toContain("longer than your working hours have room for");
  await type("Starts", "09:00");
  await type("Ends", "18:00");
  expect(suit()?.textContent).toContain("No day in the next 4 weeks has room for everyone in your working hours");
  expect(slots()).toHaveLength(0);
});

it("is not offered on an event this person can only read", async () => {
  lab.shared.readOnly = true;
  await start();
  await act(async () => need(buttons(root).find((b) => b.getAttribute("aria-label")?.startsWith("Standup")), "Standup").click());
  expect(document.querySelector('[role="dialog"]')).toBeTruthy();
  expect(suit()).toBeNull();
});
