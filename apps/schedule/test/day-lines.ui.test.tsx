// @vitest-environment happy-dom
// A line of your own for a day, in the whole app: turned on under View options, written in place, and there again in the month.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { button, lab, press, root, row, setUp, tearDown } from "./labsHarness";

vi.mock("@mini/sdk", async (load) => (await import("./labsHarness")).sdkMock(await load<object>()));
vi.mock("@mini/kit", async (load) => (await import("./labsHarness")).kitMock(await load<object>()));
import { App } from "../src/App";
import { LINES_KEY } from "../src/dayLines";

const on = (d: number, h: number) => new Date(2024, 1, d, h).getTime();
const field = () => root.querySelector<HTMLInputElement>(".day-line-edit input");
const line = (words: string) => [...root.querySelectorAll<HTMLButtonElement>("button.day-line")].find((b) => b.getAttribute("aria-label")?.includes(words));
const key = (k: string) => act(async () => { field()?.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); });
const type = (words: string) => act(async () => { const f = field() as HTMLInputElement; f.value = words; f.dispatchEvent(new Event("input", { bubbles: true })); });
const start = async () => { await act(async () => render(<App />, root)); await vi.waitFor(() => expect(button("Week")).toBeTruthy()); };
const kept = () => (lab.kv.get(LINES_KEY) as { days?: Record<string, string> } | undefined)?.days ?? {};

beforeEach(() => { setUp(on(7, 9)); lab.shared.rows = [row("a", { title: "Planning", start: on(7, 12), end: on(7, 13) })]; lab.kv.set("schedule.view.v1", { lines: true }); });
afterEach(tearDown);

it("takes no room until it is turned on", async () => {
  lab.kv.delete("schedule.view.v1");
  await start();
  expect(root.querySelector(".day-lines")).toBeNull();
});

it("is written in place, kept on Enter, and in the month as well", async () => {
  await start();
  await vi.waitFor(() => expect(line("Add a line for Wednesday, February 7")).toBeTruthy());
  await act(async () => line("Wednesday, February 7")?.click());
  expect(field()?.getAttribute("aria-label")).toBe("Line for Wednesday, February 7");
  await type("Finish the draft");
  await key("Enter");
  await vi.waitFor(() => expect(kept()).toEqual({ "2024-02-07": "Finish the draft" }));
  expect(line("Finish the draft")).toBeTruthy();
  await press("Month");
  await vi.waitFor(() => expect(root.querySelector('.month-day[data-day="2024-02-07"] .day-line')?.textContent).toBe("Finish the draft"));
});

it("goes back to what it was on Escape, and is gone when it is emptied", async () => {
  lab.kv.set(LINES_KEY, { v: 1, days: { "2024-02-07": "Rest" } });
  await start();
  await vi.waitFor(() => expect(line("Rest")).toBeTruthy());
  await act(async () => line("Rest")?.click());
  await type("Something else");
  await key("Escape");
  expect(line("Rest")).toBeTruthy();
  expect(kept()).toEqual({ "2024-02-07": "Rest" });
  await act(async () => line("Rest")?.click());
  await type("");
  await key("Enter");
  await vi.waitFor(() => expect(kept()).toEqual({}));
  expect(line("Rest")).toBeUndefined();
});
