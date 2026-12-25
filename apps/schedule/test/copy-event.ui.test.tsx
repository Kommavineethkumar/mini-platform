// @vitest-environment happy-dom
// Duplicate in the event form: a new event from an old one.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { asha, button, click, event, field, lab, me, need, press, root, row, setUp, tearDown, type } from "./labsHarness";

vi.mock("@mini/sdk", async (load) => (await import("./labsHarness")).sdkMock(await load<object>()));
vi.mock("@mini/kit", async (load) => (await import("./labsHarness")).kitMock(await load<object>()));
import { App } from "../src/App";
import { copyDraft } from "../src/copyEvent";
import { newDraft } from "../src/form";
import type { ScheduleEvent } from "../src/model";

const on = (d: number, h: number, m = 0) => new Date(2024, 1, d, h, m).getTime();
const card = (id: string) => root.querySelector<HTMLElement>(`button[data-event="${id}"]`);
const start = async () => { await act(async () => render(<App />, root)); await vi.waitFor(() => expect(card("plan")).toBeTruthy()); };

beforeEach(() => {
  setUp(on(7, 8));
  lab.shared.rows = [row("plan", { title: "Planning", start: on(6, 10), end: on(6, 11, 30), host: asha, notes: "Bring the numbers", link: "https://example.com/plan"})];
  lab.mine.rows = [row("dentist", { title: "Dentist", start: on(7, 9), end: on(7, 10) })];
});
afterEach(tearDown);

it("starts on the same day of the next week still to come, or beside a series on a day it leaves free", () => {
  const draft = { ...newDraft(on(6, 9), { start: on(6, 10), end: on(6, 11) }), repeat: "weekly" as const, count: "5", people: "Ben" };
  const o = { from: event({ start: on(6, 10), end: on(6, 11) }), me, visibility: "everyone" as const, day: on(6, 10) };
  expect(copyDraft(draft, { ...o, now: on(7, 9) })).toMatchObject({ date: "2024-02-13", start: "10:00", people: "Ben", repeat: "none", count: "" });
  expect(copyDraft(draft, { ...o, now: on(27, 9) }).date).toBe("2024-02-27");
  expect(copyDraft(draft, { ...o, from: { ...o.from, host: asha }, now: on(7, 9) }).people).toBe("Asha, Ben");
  const weekdays = { ...o.from, repeat: "weekdays" as const };
  expect(copyDraft(draft, { ...o, from: weekdays, now: on(7, 9) }).date).toBe("2024-02-10");
  expect(copyDraft(draft, { ...o, from: { ...weekdays, repeat: "daily" }, now: on(7, 9) }).date).toBe("2024-02-07");
});

it("opens a new event with everything filled in, saves nothing until Create, and shows it", async () => {
  await start();
  await click(card("plan"), "Planning");
  await press("More", need(document.querySelector(".mini-dialog"), "the dialog"));
  await press("Duplicate");
  expect(lab.shared.update).not.toHaveBeenCalled();
  expect(document.querySelectorAll('[role="dialog"]')).toHaveLength(1);
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain("New event");
  expect([field("Title").value, field("Date").value, field("Starts").value, field("Ends").value]).toEqual(["Planning", "2024-02-13", "10:00", "11:30"]);
  await type("Title", "Planning, again");
  await press("Create event");
  const made = lab.shared.rows.find((r) => r.id !== "plan");
  expect(made?.value as ScheduleEvent).toMatchObject({ title: "Planning, again", start: on(13, 10), end: on(13, 11, 30), host: me, attendees: [asha], notes: "Bring the numbers", link: "https://example.com/plan" });
  // It is on another week: that week is what is shown now.
  expect(card(made?.id ?? "")).toBeTruthy();
});

it("shows a copy that the search it was made in would leave out", async () => {
  await start();
  const search = () => need(root.querySelector<HTMLInputElement>('input[aria-label="Search events"]'), "the search");
  await act(async () => { search().value = "Planning"; search().dispatchEvent(new Event("input", { bubbles: true })); });
  await click(card("plan"), "Planning");
  await press("More", need(document.querySelector(".mini-dialog"), "the dialog"));
  await press("Duplicate");
  await type("Title", "Review");
  await press("Create event");
  const made = lab.shared.rows.find((r) => r.id !== "plan");
  expect(card(made?.id ?? "")).toBeTruthy();
  expect(search().value).toBe("");
});

it("says who sees an event once that changed", async () => {
  const said: string[] = [];
  lab.toast = (text) => { said.push(text); };
  await start();
  for (const [who, words] of [["Everyone here", /^Everyone in .+ sees “Dentist” now$/], ["Only me", /^Only you see “Dentist” now$/]] as const) {
    await click(card("dentist"), "Dentist");
    await press(who);
    await press("Save");
    await vi.waitFor(() => expect(said.at(-1)).toMatch(words));
  }
});

it("keeps a copy of an Only me event for the person alone, and of one they can only look at too", async () => {
  await start();
  await click(card("dentist"), "Dentist");
  await press("More", need(document.querySelector(".mini-dialog"), "the dialog"));
  await press("Duplicate");
  await press("Create event");
  expect(lab.mine.rows).toHaveLength(2);
  expect(lab.shared.rows).toHaveLength(1);
  await act(async () => { lab.shared.readOnly = true; lab.shared.tell(); });
  await vi.waitFor(() => expect(button("Previous week")).toBeTruthy());
  await press("Previous week");
  await click(card("plan"), "Planning");
  await press("More", need(document.querySelector(".mini-dialog"), "the dialog"));
  await press("Duplicate");
  await press("Create event");
  expect(lab.mine.rows).toHaveLength(3);
  expect(lab.shared.rows).toHaveLength(1);
});
