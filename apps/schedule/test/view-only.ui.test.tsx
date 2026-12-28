// @vitest-environment happy-dom
// Somebody who may only look at the team's schedule still keeps events of their own here, and is offered no way to share one.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { button, handOver, lab, need, openFolds, press, root, setUp, tearDown, type } from "./labsHarness";

vi.mock("@mini/sdk", async (load) => (await import("./labsHarness")).sdkMock(await load<object>()));
vi.mock("@mini/kit", async (load) => (await import("./labsHarness")).kitMock(await load<object>()));
import { App } from "../src/App";

const start = async () => {
  await act(async () => render(<App />, root));
  await vi.waitFor(() => expect(button("Week")).toBeTruthy());
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
};
const dialog = () => need(document.querySelector<HTMLElement>('[role="dialog"]'), "the dialog");
const choices = () => [...dialog().querySelectorAll('[role="radio"]')].map((r) => r.textContent).filter((t) => t === "Everyone here" || t === "Only me");

beforeEach(() => { setUp(new Date(2026, 11, 24, 9).getTime()); });
afterEach(tearDown);

it("a new event is theirs alone, with no choice to share it or make it live, and it saves", async () => {
  lab.shared.readOnly = true;
  await start();
  await press("New event");
  expect(choices()).toEqual([]);
  expect(dialog().querySelector(".who-sees")?.textContent).toMatch(/Only me.*Stays on this device/);
  await openFolds();
  expect(dialog().textContent).not.toContain("Live in Mini");
  await type("Title", "Dentist");
  await press("Create event");
  expect(lab.mine.update).toHaveBeenCalledTimes(1);
  expect(lab.shared.update).not.toHaveBeenCalled();
});

it("a member still chooses", async () => {
  await start();
  await press("New event");
  expect(choices()).toEqual(["Everyone here", "Only me"]);
});

it("several events sent at once are theirs alone too", async () => {
  lab.shared.readOnly = true;
  await start();
  await handOver({ intent: "share.text", from: "dev.mini.notes", data: { title: "Dates", text: "Mon 28 Dec\n10:40 Flight\n15:00 Check in\nTue 29 Dec\n9:30 Walk through Alfama", back: { view: "main", params: { noteId: "n" } } } });
  expect(dialog().textContent).toContain("Who can see them");
  expect(choices()).toEqual([]);
});
