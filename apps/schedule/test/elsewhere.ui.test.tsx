// @vitest-environment happy-dom
// A search in Schedule also leads to matches on other days: the line under the header, and what a press on it does.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { button, click, lab, need, press, root, row, setUp, tearDown } from "./labsHarness";

vi.mock("@mini/sdk", async (load) => (await import("./labsHarness")).sdkMock(await load<object>()));
vi.mock("@mini/kit", async (load) => (await import("./labsHarness")).kitMock(await load<object>()));
import { App } from "../src/App";

const on = (month: number, d: number, h: number) => new Date(2024, month - 1, d, h).getTime();
const line = () => root.querySelector<HTMLElement>(".elsewhere");
const chips = () => [...(line()?.querySelectorAll("button") ?? [])];
const box = () => need(root.querySelector<HTMLInputElement>('input[aria-label="Search events"]'), "search");
const look = (words: string) => act(async () => { box().value = words; box().dispatchEvent(new Event("input", { bubbles: true })); });
const start = async () => {
  await act(async () => render(<App />, root));
  await vi.waitFor(() => expect(button("Week")).toBeTruthy());
};

beforeEach(() => {
  setUp(on(2, 5, 9));
  lab.shared.rows = [
    row("plan", { title: "Planning", start: on(2, 6, 10), end: on(2, 6, 11) }),
    row("plan2", { title: "Planning the offsite", start: on(3, 14, 20), end: on(3, 14, 21) }),
  ];
  lab.mine.rows = [row("dentist", { title: "Dentist", start: on(4, 9, 9), end: on(4, 9, 10) })];
});
afterEach(tearDown);

it("shows nothing without a search, or when all that matches is on screen", async () => {
  await start();
  expect(line()).toBeNull();
  await look("zzz");
  expect(line()).toBeNull();
  expect(root.querySelector(".hint")?.textContent).toBe("No event matches “zzz”.");
});

it("offers the match on another day, and a press goes there with the event in hand", async () => {
  await start();
  await look("dentist");
  expect(line()?.textContent).toContain("No match here. At other times:");
  expect(root.querySelector(".hint")).toBeNull();
  const chip = need(chips()[0], "the match");
  expect(chip.textContent).toMatch(/^Dentist .*9/);
  chip.focus();
  await click(chip, "the match");
  expect(box().value).toBe("dentist");
  expect(root.querySelector('[data-day="2024-04-09"] [data-event="dentist"]')).toBe(document.activeElement);
  expect(line()).toBeNull();
});

it("says both when there are matches here and at other times, in every view but the River", async () => {
  await start();
  await look("planning");
  expect(line()?.textContent).toContain("Also at other times:");
  expect(chips()).toHaveLength(1);
  for (const view of ["Month", "Agenda"]) { await press(view); expect(chips()).toHaveLength(1); }
  await press("Day");
  expect(chips()).toHaveLength(2);
  await click(chips()[1], "the offsite");
  expect(root.querySelector('[data-day="2024-03-14"]')).toBeTruthy();
});

it("goes to the first match with Enter, only when nothing here matches", async () => {
  await start();
  const enter = () => act(async () => { box().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
  await look("planning");
  await enter();
  expect(root.querySelector('[data-day="2024-02-06"]')).toBeTruthy();
  await look("dentist");
  await enter();
  expect(root.querySelector('[data-day="2024-04-09"]')).toBeTruthy();
});

it("shows a few, and the rest when asked, with the keyboard on the first of them", async () => {
  lab.shared.rows = Array.from({ length: 6 }, (_, i) => row(`r${i}`, { title: `Review ${i}`, start: on(3 + i, 5, 10), end: on(3 + i, 5, 11) }));
  await start();
  await look("review");
  expect(chips().map((c) => c.textContent?.replace(/ .*/, ""))).toEqual(["Review", "Review", "Review", "3"]);
  await press("3 more");
  expect(chips()).toHaveLength(6);
  expect(document.activeElement).toBe(chips()[3]);
  await look("review ");
  expect(chips()).toHaveLength(6);
  await look("rev");
  expect(chips()).toHaveLength(4);
});

it("clears the search from the box, with Escape or a press, and stays in it", async () => {
  await start();
  await look("dentist");
  await click(need(root.querySelector<HTMLElement>('button[aria-label="Clear search"]'), "clear"), "clear");
  expect(box().value).toBe("");
  expect(document.activeElement).toBe(box());
  expect(root.querySelector('button[aria-label="Clear search"]')).toBeNull();
  await look("dentist");
  await act(async () => { box().dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
  expect(box().value).toBe("");
  expect(root.querySelector('[data-event="plan"]')).toBeTruthy();
});

it("Enter goes to the first match on screen, and hours that show no match go to it", async () => {
  await start();
  const grid = need(root.querySelector<HTMLElement>(".grid-scroll"), "the hours");
  // The hours show from 600 px on; Planning stands above them.
  let top = 100;
  grid.getBoundingClientRect = () => new DOMRect(0, 200, 800, 400);
  const was = HTMLElement.prototype.getBoundingClientRect;
  HTMLElement.prototype.getBoundingClientRect = function () { return this.classList.contains("ev-body") ? new DOMRect(0, top, 100, 40) : was.call(this); };
  try {
    grid.scrollTop = 600;
    await look("planning");
    expect(grid.scrollTop).toBeLessThan(500);
    // A match that can be seen moves nothing.
    top = 300; grid.scrollTop = 600;
    await look("plann");
    expect(grid.scrollTop).toBe(600);
  } finally { HTMLElement.prototype.getBoundingClientRect = was; }
  await act(async () => { box().focus(); box().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
  expect(document.activeElement).toBe(root.querySelector('[data-day="2024-02-06"] [data-event="plan"]'));
});

it("T goes back to now when today is on screen already", async () => {
  await start();
  const grid = need(root.querySelector<HTMLElement>(".grid-scroll"), "the hours"), now = grid.scrollTop;
  grid.scrollTop = now + 700;
  await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "t", cancelable: true })); });
  expect(grid.scrollTop).toBe(now);
});

it("another week with nothing in the hours it opens on goes to its first event", async () => {
  lab.shared.rows = [...lab.shared.rows, row("film", { title: "Film", start: on(2, 13, 21), end: on(2, 13, 23) })];
  await start();
  const grid = need(root.querySelector<HTMLElement>(".grid-scroll"), "the hours"), was = HTMLElement.prototype.getBoundingClientRect;
  let top = 900;
  grid.getBoundingClientRect = () => new DOMRect(0, 200, 800, 400);
  HTMLElement.prototype.getBoundingClientRect = function () { return this.classList.contains("ev-body") ? new DOMRect(0, top, 100, 80) : was.call(this); };
  try {
    await press("Next week");
    expect(root.querySelector('[data-day="2024-02-13"] [data-event="film"]')).toBeTruthy();
    const evening = grid.scrollTop;
    // One that can be seen moves nothing: the week opens on the morning.
    top = 300;
    await press("Previous week"); await press("Next week");
    expect(evening).toBeGreaterThan(grid.scrollTop + 500);
  } finally { HTMLElement.prototype.getBoundingClientRect = was; }
});
