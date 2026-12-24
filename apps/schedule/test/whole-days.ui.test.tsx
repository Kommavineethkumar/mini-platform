// @vitest-environment happy-dom
// Whole days on the schedule: what was sent arrives as one, in the All day row and in the form.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { button, click, field, handOver, lab, need, press, root, row, setUp, tearDown, type } from "./labsHarness";

vi.mock("@mini/sdk", async (load) => (await import("./labsHarness")).sdkMock(await load<object>()));
vi.mock("@mini/kit", async (load) => (await import("./labsHarness")).kitMock(await load<object>()));
import { App } from "../src/App";
import type { ScheduleEvent } from "../src/model";

const on = (d: number, h = 0, m = 0) => new Date(2026, 11, d, h, m).getTime();
const send = (text: string, title = "Plans") => handOver({ intent: "share.text", from: "dev.mini.notes", data: { title, text, back: { view: "main", params: { noteId: "n_1" } } } });
const start = async () => {
  await act(async () => render(<App />, root));
  await vi.waitFor(() => expect(button("Week")).toBeTruthy());
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
};
const made = () => lab.shared.rows.map((r) => r.value as ScheduleEvent).sort((a, b) => a.start - b.start);
const bar = (id: string) => need(root.querySelector<HTMLElement>(`.whole-ev[data-event="${id}"]`), id);
const allDay = () => need([...document.querySelectorAll<HTMLElement>('.event-form [role="checkbox"], .event-form input[type="checkbox"]')].find((c) => c.closest("label")?.textContent === "All day" || c.getAttribute("aria-label") === "All day" || c.textContent === "All day"), "All day");

beforeEach(() => { setUp(on(24, 9, 5)); lab.apps = [{ id: "dev.mini.notes", name: "Notes", enabled: true }]; lab.toast = vi.fn(); });
afterEach(tearDown);

it("one line with several days opens the form as those days, and makes one event over them", async () => {
  await start();
  await send("Off site Mon to Wed");
  expect(field("Title").value).toBe("Off site");
  expect([field("First day").value, field("Last day").value]).toEqual(["2026-12-28", "2026-12-30"]);
  expect(document.querySelector(".event-form")?.textContent).toMatch(/Monday to Wednesday, 3 days/);
  await press("Create event");
  expect(made()).toMatchObject([{ title: "Off site", start: on(28), end: on(31) }]);
  const it = need(root.querySelector<HTMLElement>(".whole-ev"), "bar");
  expect(it.style.gridColumn).toBe("2 / 5");
  expect(it.getAttribute("aria-label")).toMatch(/^Off site, Meeting, Monday, December 28, All day, Dec 28/);
  expect(root.querySelector(".ev-body")).toBeNull();
});

it("a day alone is that whole day, and it can have hours after all", async () => {
  await start();
  await send("Report due Dec 29");
  expect([field("First day").value, field("Last day").value]).toEqual(["2026-12-29", "2026-12-29"]);
  await click(allDay(), "All day");
  expect([field("Date").value, field("Starts").value]).toEqual(["2026-12-29", "09:30"]);
  await press("Create event");
  expect(made()).toMatchObject([{ title: "Report due", start: on(29, 9, 30), end: on(29, 10, 30) }]);
});

it("a list keeps “Jan 5 to 9” as one row with its last day", async () => {
  await start();
  await send("Dec 29: Submit the report\nJan 5 to 9: Lisbon\nJan 12, 10:00: Review");
  const rows = [...document.querySelectorAll<HTMLElement>(".sv-row")];
  expect(rows.map((r) => r.querySelector(".sv-line")?.textContent)).toEqual(["Whole day. Dec 29: Submit the report", "5 days. Jan 5 to 9: Lisbon", "Jan 12, 10:00: Review"]);
  expect(document.querySelector<HTMLInputElement>('[aria-label="Last day of “Lisbon”"]')?.value).toBe("2027-01-09");
  await press("Add 3 events");
  expect(made()).toMatchObject([{ title: "Submit the report", start: on(29), end: on(30) }, { title: "Lisbon", start: on(36), end: on(41) }, { title: "Review" }]);
});

it("an event of whole days opens as such, moves to the next day with the arrows, and its last day follows its first", async () => {
  lab.shared.rows = [row("trip", { title: "Lisbon", start: on(22), end: on(25) }), row("call", { title: "Call", start: on(24, 10), end: on(24, 11) })];
  await start();
  expect(bar("trip").style.gridColumn).toBe("3 / 6");
  // It is no card of something to join, though it is on.
  expect(root.querySelector(".next")).toBeNull();
  await act(async () => { bar("trip").dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", altKey: true, bubbles: true, cancelable: true })); await new Promise((r) => setTimeout(r, 0)); });
  expect(made()[0]).toMatchObject({ start: on(23), end: on(26) });
  await click(bar("trip"), "bar");
  await type("First day", "2026-12-28");
  expect(field("Last day").value).toBe("2026-12-30");
  await type("Last day", "2026-12-27");
  await press("Save");
  expect(document.querySelector(".event-form")?.textContent).toContain("The last day is before the first one.");
  await type("Last day", "2026-12-28");
  await press("Save");
  expect(made().find((e) => e.title === "Lisbon")).toMatchObject({ start: on(28), end: on(29) });
});
