// @vitest-environment happy-dom
// Going to any date from the title of the days on screen, in the whole app.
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
const key = (k: string) => act(async () => { document.body.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); });
const title = () => need(root.querySelector<HTMLButtonElement>("h1.range button"), "title");
const shownDays = () => [...root.querySelectorAll<HTMLElement>("[data-day]")].map((d) => d.dataset.day);

beforeEach(async () => {
  setUp(on(5, 9, 30));
  lab.shared.rows = [row("plan", { title: "Planning", start: on(6, 10), end: on(6, 11) }), row("call", { title: "Call", start: on(6, 11), end: on(6, 11, 30) })];
  await act(async () => render(<App />, root));
  await vi.waitFor(() => expect(card("plan")).toBeTruthy());
});
afterEach(tearDown);

it("goes to any date from the title, and gives the keyboard back to it", async () => {
  await click(title(), "title");
  expect(input('input[type="date"]').value).toBe("2024-02-05");
  await type(input('input[type="date"]'), "2024-09-18");
  await press("Go");
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(shownDays()).toContain("2024-09-18");
  expect(document.activeElement).toBe(title());
});

it("opens with G and refuses what is no day", async () => {
  await key("g");
  await type(input('input[type="date"]'), "");
  await press("Go");
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain("Choose a real day.");
  expect(shownDays()).toContain("2024-02-05");
});
