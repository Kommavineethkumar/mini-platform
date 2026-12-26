// @vitest-environment happy-dom
// View options from the More menu, in the whole app: what goes out of sight is counted, and one press brings it back.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { button, click, lab, press, root, row, setUp, tearDown } from "./labsHarness";

vi.mock("@mini/sdk", async (load) => (await import("./labsHarness")).sdkMock(await load<object>()));
vi.mock("@mini/kit", async (load) => (await import("./labsHarness")).kitMock(await load<object>()));
import { App } from "../src/App";

// Wednesday 7 February 2024.
const on = (d: number, h: number) => new Date(2024, 1, d, h).getTime();
const heads = () => document.querySelectorAll(".day-head").length;
const item = (name: string) => [...document.querySelectorAll<HTMLElement>('[role^="menuitem"]')].find((b) => b.textContent?.includes(name));
const choose = async (name: string) => {
  await press("More");
  if (item("View options")?.getAttribute("aria-expanded") !== "true") await click(item("View options"), "View options");
  await click(item(name), name);
};

beforeEach(async () => {
  setUp(on(7, 9));
  lab.shared.rows = [row("a", { title: "Planning", start: on(7, 12), end: on(7, 13) }), row("b", { title: "Party", start: on(10, 18), end: on(10, 22) })];
  await act(async () => render(<App />, root));
  await vi.waitFor(() => expect(button("Week")).toBeTruthy());
});
afterEach(tearDown);

it("hides the weekend, says what is on it, and shows it again", async () => {
  expect(heads()).toBe(7);
  await choose("Show weekends");
  expect(heads()).toBe(5);
  expect(root.textContent).not.toContain("Party");
  await press("1 at the weekend");
  expect(heads()).toBe(7);
  expect(root.textContent).toContain("Party");
  expect(button("1 at the weekend")).toBeUndefined();
});

it("goes three days at a time, beginning with today", async () => {
  await choose("Three days at a time");
  expect(heads()).toBe(3);
  expect(document.querySelector(".day-head")?.textContent).toContain("7");
  await press("Next three days");
  expect(document.querySelector(".day-head")?.textContent).toContain("10");
  expect(root.textContent).toContain("Party");
});

it("draws hours taller, and an event with them", async () => {
  const height = () => Number.parseFloat(document.querySelector<HTMLElement>(".ev")?.style.height ?? "0");
  expect(height()).toBe(56);
  await choose("Large hours");
  expect(height()).toBe(84);
});
