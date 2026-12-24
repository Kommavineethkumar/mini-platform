// @vitest-environment happy-dom
// "Everyone's day" (Labs) in the Day view of the whole app.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { asha, ben, button, buttons, click, field, lab, need, press, root, row, setLabs, setUp, tearDown } from "./labsHarness";

vi.mock("@mini/sdk", async (load) => (await import("./labsHarness")).sdkMock(await load<object>()));
vi.mock("@mini/kit", async (load) => (await import("./labsHarness")).kitMock(await load<object>()));
import { App } from "../src/App";
import { HOUR_PX } from "../src/WeekGrid";

// Wednesday 7 February 2024.
const on = (d: number, h: number, m = 0) => new Date(2024, 1, d, h, m).getTime();
const view = () => root.querySelector<HTMLElement>(".together");
const heads = () => [...root.querySelectorAll(".together-name .t")].map((n) => n.textContent);
const column = (name: string) => need([...root.querySelectorAll(".together-col")].find((c) => c.getAttribute("aria-label") === name), `${name}'s column`);
const events = (name: string) => [...column(name).querySelectorAll(".ev .t")].map((e) => e.textContent);
const opens = () => [...root.querySelectorAll<HTMLButtonElement>(".together-open button")];
const menuRow = () => [...document.querySelectorAll<HTMLElement>('[role^="menuitem"]')].find((b) => b.textContent?.includes("Everyone’s day"));
const start = async (day = true) => {
  await act(async () => render(<App />, root));
  await vi.waitFor(() => expect(button("Week")).toBeTruthy());
  if (day) await click([...root.querySelectorAll<HTMLElement>('[role="tab"]')].find((t) => t.textContent === "Day"), "Day");
};
const turnOn = async () => { await press("More"); await click(menuRow(), "Everyone's day"); };

beforeEach(() => {
  setUp(on(7, 9));
  lab.settings = { labsEveryonesDay: true };
  lab.shared.rows = [
    row("a", { title: "Planning", attendees: [asha], start: on(7, 12), end: on(7, 13) }),
    row("b", { title: "Asha alone", host: asha, start: on(7, 15), end: on(7, 16) }),
    row("c", { title: "Last week", host: ben, start: on(1, 15), end: on(1, 16) }),
  ];
  lab.mine.rows = [row("p", { title: "Dentist", attendees: [asha], start: on(7, 16), end: on(7, 17) })];
});
afterEach(tearDown);

it("with the lab off the menu has no such row and Day is as it was", async () => {
  lab.settings = {};
  await start();
  await press("More");
  expect(menuRow()).toBeUndefined();
  expect(view()).toBeNull();
  expect(root.querySelectorAll(".cols .col")).toHaveLength(1);
});

it("is offered in Day only, and goes back to the usual day", async () => {
  await start(false);
  await press("More");
  expect(menuRow()).toBeUndefined();
  await press("More");
  await click([...root.querySelectorAll<HTMLElement>('[role="tab"]')].find((t) => t.textContent === "Day"), "Day");
  await turnOn();
  expect(view()).toBeTruthy();
  await turnOn();
  expect(view()).toBeNull();
  expect(root.querySelectorAll(".cols .col")).toHaveLength(1);
});

it("gives each person a list, with an Only me event as Busy in this person's own", async () => {
  await start();
  await turnOn();
  expect(heads()).toEqual(["You", "Asha", "Ben"]);
  expect(events("You")).toEqual(["Planning", "Busy"]);
  expect(events("Asha")).toEqual(["Planning", "Asha alone"]);
  expect(events("Ben")).toEqual([]);
  expect(column("Ben").querySelector("li")?.textContent).toBe("No events on this schedule this day");
  expect(view()?.outerHTML).not.toContain("Dentist");
  expect(view()?.textContent).toContain("Only events on this schedule count");
  expect(opens().map((b) => b.getAttribute("aria-label"))).toEqual([
    expect.stringMatching(/^Open, .*9.*12.*New event with Asha and Ben$/), expect.stringMatching(/1.*3/), expect.stringMatching(/5.*6/),
  ]);
});

it("opens an event as the Day view does", async () => {
  await start();
  await turnOn();
  await click(column("Asha").querySelector<HTMLElement>(".ev-body"), "Planning");
  expect(field("Title").value).toBe("Planning");
  await press("Cancel");
  await click(column("You").querySelectorAll<HTMLElement>(".ev-body")[1], "Busy");
  expect(field("Title").value).toBe("Dentist");
});

it("starts a new event where an open time is pressed, with the people shown, and saves nothing by itself", async () => {
  await start();
  await turnOn();
  await click(opens()[1], "the open time after lunch"); // As from the keyboard: at its beginning.
  expect([field("Starts").value, field("Ends").value]).toEqual(["13:00", "14:00"]);
  await act(async () => need(buttons().find((b) => b.textContent?.startsWith("More options")), "More options").click());
  expect(field("People").value).toBe("Asha, Ben");
  expect(lab.shared.update).not.toHaveBeenCalled();
  await press("Cancel");
  const band = need(opens()[0], "the open time of the morning");
  band.getBoundingClientRect = () => new DOMRect(0, 100, 300, 3 * HOUR_PX);
  await act(async () => { band.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1, clientY: 100 + HOUR_PX * 1.6 })); });
  expect([field("Starts").value, field("Ends").value]).toEqual(["10:30", "11:30"]);
});

it("leaves someone out and brings them back, and focus always has a place", async () => {
  await start();
  await turnOn();
  await press("Leave out Asha");
  expect(heads()).toEqual(["You", "Ben"]);
  expect(document.activeElement?.getAttribute("aria-label")).toBe("Leave out Ben");
  expect(opens()[1]?.getAttribute("aria-label")).toMatch(/1.*4.*New event with Ben$/);
  await press("Leave out Ben");
  expect(document.activeElement?.textContent).toBe("Bring back 2 left out");
  expect(opens()[0]?.getAttribute("aria-label")).toMatch(/New event$/);
  await press("Bring back 2 left out");
  expect(heads()).toEqual(["You", "Asha", "Ben"]);
  expect(document.activeElement?.getAttribute("aria-label")).toBe("Leave out Asha");
});

it("shows eight columns, then more", async () => {
  lab.shared.rows = [row("big", { title: "All hands", start: on(7, 12), end: on(7, 13), attendees: Array.from({ length: 20 }, (_, i) => ({ id: `p${i}`, name: `Person ${String(i).padStart(2, "0")}` })) })];
  await start();
  await turnOn();
  expect(heads()).toHaveLength(8);
  await press("Show 8 more");
  expect(heads()).toHaveLength(16);
  expect(document.activeElement?.getAttribute("aria-label")).toBe("Leave out Person 07");
  await press("Show 5 more");
  expect(heads()).toHaveLength(21);
  expect(buttons(root).some((b) => /^Show \d/.test(b.textContent ?? ""))).toBe(false);
});

it("marks open times without a button for someone who can add nothing, and says when nobody else is named", async () => {
  lab.shared.readOnly = true;
  lab.mine.readOnly = true;
  lab.shared.rows = [];
  lab.mine.rows = [];
  await start();
  await turnOn();
  expect(heads()).toEqual(["You"]);
  expect(view()?.textContent).toContain("No event here names anyone else yet");
  expect(root.querySelectorAll(".together-open li")).toHaveLength(1);
  expect(opens()).toHaveLength(0);
});

it("calls no time open on a day that has passed", async () => {
  await start();
  await turnOn();
  await press("Previous day");
  expect(root.querySelector(".together-open")).toBeNull();
  expect(view()?.textContent).toContain("This day has passed");
});

it("goes at once when switched off, and does not come back by itself", async () => {
  await start();
  await turnOn();
  await setLabs({});
  expect(view()).toBeNull();
  expect(root.querySelectorAll(".cols .col")).toHaveLength(1);
  await setLabs({ labsEveryonesDay: true });
  expect(view()).toBeNull();
});

it("works with every Schedule lab on", async () => {
  lab.settings = Object.fromEntries(["River", "FindTime", "HoldFocus", "SecondClock", "TypeEvent", "DayLoad", "EndEarly", "ShareFree", "EveryonesDay"].map((k) => [`labs${k}`, true]));
  lab.kv.set("schedule:secondClock", { zone: "Asia/Tokyo", name: "Tokyo" });
  await start();
  await turnOn();
  await vi.waitFor(() => expect(view()?.querySelectorAll(".zone-hour").length).toBe(23));
  expect(root.querySelector(".hold-line")).toBeTruthy();
  await click(opens()[1], "the open time after lunch");
  // End a little early shortens an hour that was not chosen; Find a time is in the form with the people.
  expect([field("Starts").value, field("Ends").value]).toEqual(["13:00", "13:50"]);
  expect(document.querySelector(".suit")).toBeTruthy();
});
