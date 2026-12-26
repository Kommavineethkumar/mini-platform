// @vitest-environment happy-dom
// "Clashes" in the More menu, in the whole app: a move to a free time, and the way back from the dialog.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { click, lab, press, root, row, setUp, tearDown } from "./labsHarness";

vi.mock("@mini/sdk", async (load) => (await import("./labsHarness")).sdkMock(await load<object>()));
vi.mock("@mini/kit", async (load) => (await import("./labsHarness")).kitMock(await load<object>()));
import { App } from "../src/App";

const on = (d: number, h: number, m = 0) => new Date(2024, 1, d, h, m).getTime();
const menuRow = () => [...document.querySelectorAll<HTMLElement>('[role^="menuitem"]')].find((b) => b.textContent?.includes("Clashes"));
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
const inDialog = (words: string) => [...(dialog()?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find((b) => b.textContent?.includes(words));
const starts = () => Object.fromEntries(lab.shared.rows.map((r) => [r.id, (r.value as { start: number }).start]));
const start = async () => { await act(async () => render(<App />, root)); await vi.waitFor(() => expect(root.querySelector('button[data-event="plan"]')).toBeTruthy()); };

beforeEach(() => {
  setUp(on(5, 9, 30));
  lab.shared.rows = [row("plan", { title: "Planning", start: on(6, 10), end: on(6, 11) }), row("call", { title: "Call", start: on(6, 10, 30), end: on(6, 11, 30) })];
});
afterEach(tearDown);

it("moves one of the two to the next free time, and takes it back", async () => {
  await start();
  const before = starts();
  await press("More");
  expect(menuRow()?.textContent).toContain("1 in the next 4 weeks");
  await click(menuRow(), "Clashes");
  await click(inDialog("Move “Call” to 11"), "move");
  await vi.waitFor(() => expect(starts()).toEqual({ ...before, call: on(6, 11) }));
  expect(dialog()?.textContent).toContain("Nothing is at the same time");
  await click(inDialog("Undo"), "undo");
  await vi.waitFor(() => expect(starts()).toEqual(before));
  expect(dialog()?.textContent).toContain("Planning");
});

it("leaves one as it is, and is not in the menu where nothing clashes", async () => {
  await start();
  await press("More"); await click(menuRow(), "Clashes");
  await click(inDialog("Leave it"), "leave");
  expect(dialog()?.textContent).toContain("1 left as it is");
  await vi.waitFor(() => expect(lab.kv.get("schedule.clashes.left.v1")).toHaveLength(1));
  await click(inDialog("Close"), "close");
  await press("More");
  expect(menuRow()?.textContent).toContain("None new");
  await act(async () => { await lab.shared.remove("call"); });
  expect(menuRow()).toBeUndefined();
});
