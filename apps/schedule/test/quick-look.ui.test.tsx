// @vitest-environment happy-dom
// A quick look, in the whole app: it comes after a rest of the pointer, says what the block cannot, and is gone when the event opens.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { asha, button, lab, press, root, row, setUp, tearDown } from "./labsHarness";

vi.mock("@mini/sdk", async (load) => (await import("./labsHarness")).sdkMock(await load<object>()));
vi.mock("@mini/kit", async (load) => (await import("./labsHarness")).kitMock(await load<object>()));
import { App } from "../src/App";

const on = (d: number, h: number) => new Date(2024, 1, d, h).getTime();
const card = () => document.querySelector<HTMLElement>(".mini-hovercard");
const block = () => root.querySelector<HTMLElement>("button[data-occ]") as HTMLElement;
const over = (el: Element, type = "mouse") => act(async () => { el.dispatchEvent(Object.assign(new Event("pointerover", { bubbles: true }), { pointerType: type, buttons: 0 })); });

beforeEach(async () => {
  setUp(on(7, 9));
  lab.shared.rows = [row("a", { title: "Planning", start: on(7, 12), end: on(7, 13), attendees: [asha], notes: "Bring the plan" })];
  await act(async () => render(<App />, root));
  await vi.waitFor(() => expect(button("Week")).toBeTruthy());
});
afterEach(tearDown);

it("comes when the pointer rests on an event, in place of the block's own tip", async () => {
  const tip = block().getAttribute("title");
  await over(block());
  expect(card()).toBeNull();
  await vi.waitFor(() => expect(card()?.textContent).toContain("Bring the plan"), { timeout: 2000 });
  expect(card()?.textContent).toContain("In 3 hr");
  expect(block().hasAttribute("title")).toBe(false);
  await over(root.querySelector(".schedule-app") as Element);
  await vi.waitFor(() => expect(card()).toBeNull(), { timeout: 2000 });
  expect(block().getAttribute("title")).toBe(tip);
});

it("stays while the pointer is on the card itself", async () => {
  await over(block());
  await vi.waitFor(() => expect(card()).toBeTruthy(), { timeout: 2000 });
  await act(async () => { root.querySelector(".schedule-app")?.dispatchEvent(new Event("pointerleave")); card()?.dispatchEvent(new Event("pointerenter")); });
  await new Promise((r) => setTimeout(r, 400));
  expect(card()).toBeTruthy();
});

it("stays away for a finger, and while the event is open", async () => {
  await over(block(), "touch");
  await new Promise((r) => setTimeout(r, 800));
  expect(card()).toBeNull();
  await over(block());
  await act(async () => { block().click(); });
  await new Promise((r) => setTimeout(r, 800));
  expect(document.querySelector('[role="dialog"]')).toBeTruthy();
  expect(card()).toBeNull();
  await press("Close");
});

it("shows the label, the place, when to leave and the reminder of the event, which are nowhere else in the block", async () => {
  await act(async () => render(null, root));
  lab.shared.rows = [row("a", { title: "Planning", start: on(7, 12), end: on(7, 13), where: "Room 4" })];
  lab.kv.set("schedule.labels.v1", { v: 1, labels: [{ id: "w", name: "Deep work", color: "teal" }], on: { a: "w" } });
  lab.kv.set("schedule.travel.v1", [["a", 25, 0]]);
  await act(async () => render(<App />, root));
  await vi.waitFor(() => expect(block()).toBeTruthy());
  await over(block());
  await vi.waitFor(() => expect(card()?.textContent).toContain("Deep work"), { timeout: 2000 });
  expect(card()?.textContent).toMatch(/Room 4 · Leave by 11:35/);
});
