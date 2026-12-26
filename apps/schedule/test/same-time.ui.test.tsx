// @vitest-environment happy-dom
// The event form says what is already on at its time, in the whole app.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { click, lab, need, press, root, row, setUp, tearDown } from "./labsHarness";

vi.mock("@mini/sdk", async (load) => (await import("./labsHarness")).sdkMock(await load<object>()));
vi.mock("@mini/kit", async (load) => (await import("./labsHarness")).kitMock(await load<object>()));
import { App } from "../src/App";

const on = (d: number, h: number, m = 0) => new Date(2024, 1, d, h, m).getTime();
const card = (id: string) => root.querySelector<HTMLElement>(`button[data-event="${id}"]`);
const input = (selector: string, at = 0) => need(document.querySelectorAll<HTMLInputElement>(`[role="dialog"] ${selector}`)[at], selector);
const type = (el: HTMLInputElement, value: string) => act(() => { el.value = value; el.dispatchEvent(new Event("input", { bubbles: true })); });

beforeEach(async () => {
  setUp(on(5, 9, 30));
  lab.shared.rows = [row("plan", { title: "Planning", start: on(6, 10), end: on(6, 11) }), row("call", { title: "Call", start: on(6, 11), end: on(6, 11, 30) })];
  await act(async () => render(<App />, root));
  await vi.waitFor(() => expect(card("plan")).toBeTruthy());
});
afterEach(tearDown);

it("says what is already on at the time of a new event, and moves it to the next open time", async () => {
  await press("New event");
  const dialog = () => document.querySelector('[role="dialog"]')?.textContent ?? "";
  expect(dialog()).not.toContain("You also have");
  await type(input('input[type="date"]'), "2024-02-06");
  await type(input('input[type="time"]'), "10:30");
  expect(dialog()).toContain("You also have “Planning” then");
  const use = need([...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] .same-time button')][0], "the next open time");
  await click(use, "use");
  expect([input('input[type="time"]').value, input('input[type="time"]', 1).value]).toEqual(["11:30", "12:30"]);
  expect(dialog()).not.toContain("You also have");
  expect(document.activeElement).toBe(input('input[type="time"]'));
});

it("says nothing about an event that is only opened, until its time is changed", async () => {
  await click(card("call"), "call");
  expect(document.querySelector(".same-time")).toBeNull();
  await type(input('input[type="time"]'), "10:15");
  expect(document.querySelector(".same-time")?.textContent).toContain("Planning");
});
