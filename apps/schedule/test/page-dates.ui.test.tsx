// @vitest-environment happy-dom
// The dates of a web page, handed over by the Browser: one opens the filled form, several a list of which the person ticks some.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { button, click, field, handOver, lab, need, press, root, row, setUp, tearDown } from "./labsHarness";

vi.mock("@mini/sdk", async (load) => (await import("./labsHarness")).sdkMock(await load<object>()));
vi.mock("@mini/kit", async (load) => (await import("./labsHarness")).kitMock(await load<object>()));
import { App } from "../src/App";
import type { ScheduleEvent } from "../src/model";

const URL = "https://acme.example/launch", back = { view: "main", params: { url: URL } };
const on = (d: number, h = 0, m = 0) => new Date(2027, 0, d, h, m).getTime();
const send = (events: unknown[], lines: unknown[] = []) => handOver({ intent: "pick.dates", from: "dev.mini.browser", data: { title: "Winter talks", url: URL, events, lines, back } });
const TALKS = [{ title: "On ice", start: "2027-01-11T18:00", place: "Room 2" }, { title: "On snow", start: "2027-01-18T18:00" }, { title: "On fog", start: "2027-01-25T18:00" }, { title: "Fair", start: "2027-01-28", end: "2027-01-30" }];
const start = async () => {
  await act(async () => render(<App />, root));
  await vi.waitFor(() => expect(button("Week")).toBeTruthy());
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
};
const dialog = () => document.querySelector<HTMLElement>(".mini-dialog");
const rows = () => [...document.querySelectorAll<HTMLElement>(".sv-row")];
const tick = (i: number) => click(rows()[i]?.querySelector<HTMLElement>("input[type=checkbox], [role=checkbox]"), `tick ${i}`);
const made = () => lab.shared.rows.map((r) => r.value as ScheduleEvent).sort((a, b) => a.start - b.start);

beforeEach(() => { setUp(new Date(2026, 11, 24, 9, 5).getTime()); lab.apps = [{ id: "dev.mini.browser", name: "Browser", enabled: true }]; lab.toast = vi.fn(); });
afterEach(tearDown);

it("ticks nothing by itself, adds only what the person ticked, and one Undo takes it back", async () => {
  await start();
  await send(TALKS);
  expect(dialog()?.textContent).toContain("Dates on “Winter talks”");
  expect(dialog()?.textContent).toContain("Tick the ones you want.");
  expect(rows()).toHaveLength(4);
  expect(button("Add")?.disabled).toBe(true);
  expect(button("Make one event")).toBeUndefined();
  expect(made()).toEqual([]);
  await tick(0);
  await tick(3);
  await press("Add 2 events");
  expect(dialog()).toBeNull();
  expect(made()).toMatchObject([{ title: "On ice", start: on(11, 18), end: on(11, 19), notes: `Room 2\n${URL}` }, { title: "Fair", start: on(28), end: on(31), notes: URL }]);
  // The way back stays on this device; the others get the page's address in the notes, which the list says it keeps.
  expect(made().every((e) => e.from === undefined)).toBe(true);
  expect(lab.kv.get("schedule.origins.v1")).toHaveLength(2);
  expect(lab.toast).toHaveBeenCalledWith("Added 2 events", "Undo");
});

it("is a list to read until a date is ticked, and only then has the fields to change it", async () => {
  await start();
  await send(TALKS);
  expect(document.querySelectorAll(".sv-row .inp")).toHaveLength(0);
  expect(rows()[0]?.textContent).toMatch(/^On iceMon, Jan 11, 2027, 6:00/);
  expect(rows()[3]?.textContent).toContain("Thu, Jan 28, 2027 to Sat, Jan 30, 2027, 3 days");
  const box = rows()[0]?.querySelector<HTMLInputElement>("input[type=checkbox]");
  box?.focus();
  await tick(0);
  expect([...document.querySelectorAll<HTMLInputElement>(".sv-row .inp")].map((i) => i.value)).toEqual(["On ice", "2027-01-11", "18:00"]);
  // The box is the same one, so the keyboard stays on it.
  expect(document.activeElement).toBe(box);
});

it("closed by Escape or a press beside it, the list of the same page comes back as it was left; after Cancel it does not", async () => {
  await start();
  await send(TALKS);
  await tick(1);
  const shut = () => act(async () => { (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
  const ticks = () => rows().map((r) => r.querySelector<HTMLInputElement>("input[type=checkbox]")?.checked);
  await shut();
  expect(dialog()).toBeNull();
  await send(TALKS);
  expect(ticks()).toEqual([false, true, false, false]);
  expect(made()).toEqual([]);
  await press("Cancel");
  await send(TALKS);
  expect(ticks()).toEqual([false, false, false, false]);
});

it("ticks all at once, but not what is on the schedule already", async () => {
  lab.shared.rows = [row("a", { title: "On ice", start: on(11, 18), end: on(11, 19) })];
  await start();
  await send([...TALKS, { title: "Close", start: "2027-01-31" }]);
  expect(rows()[0]?.textContent).toContain("On your schedule already.");
  const all = [...document.querySelectorAll("label")].find((l) => l.textContent?.trim() === "All 4");
  await click(all?.querySelector("input") ?? all, "All 4");
  await press("Add 4 events");
  expect(made().filter((e) => e.title === "On ice")).toHaveLength(1);
  expect(made()).toHaveLength(5);
});

it("one date opens the New event form, which the person saves", async () => {
  await start();
  await send(TALKS.slice(0, 1));
  expect(rows()).toHaveLength(0);
  expect(field("Title").value).toBe("On ice");
  expect(field("Date").value).toBe("2027-01-11");
  expect(field("Notes").value).toBe(`Room 2\n${URL}`);
  expect(need(dialog(), "form").textContent).toContain("From Browser: Winter talks");
  expect(made()).toEqual([]);
});

it("says so when every date is over, and opens nothing", async () => {
  await start();
  await send([{ title: "Old", start: "2026-01-11" }]);
  expect(dialog()).toBeNull();
  expect(root.textContent).toContain("The dates on “Winter talks” are all over, so there is nothing to add.");
  await send([], [{ text: "Copyright 2026" }]);
  expect(root.textContent).toContain("No date still ahead was found on “Winter talks”.");
});

it("shows a page's words as text, and what to check first", async () => {
  await start();
  await send([{ title: "<img src=x onerror=alert(1)>", start: "2027-01-11", off: "postponed" }, ...TALKS]);
  expect(dialog()?.querySelector("img[src='x']")).toBeNull();
  expect(rows()[0]?.querySelector("strong")?.textContent).toBe("The page says it is postponed. ");
});
