// @vitest-environment happy-dom
// What a person on their own computer reads when they first open each view.
import { afterEach, expect, it, vi } from "vitest";
import { click, mount, reset, root, SHARED, state } from "./labsHarness";

vi.mock("@mini/sdk", async () => ({ mini: (await import("./labsHarness")).fake }));
const { App } = await import("../src/App");
afterEach(reset);

it("Milestones says what a milestone is, and names its box once", async () => {
  await mount(App);
  await click("Milestones");
  expect(root.textContent).toContain("A milestone is something to finish, like a release or an event.");
  expect(root.textContent).not.toMatch(/local milestone/i);
  expect([...root.querySelectorAll("label")].map(l => l.textContent?.trim())).toEqual(["Name"]);
});

it("offers the weekly check, which only a team project can have, once there is one", async () => {
  await mount(App);
  const tabs = () => [...root.querySelectorAll(".viewbar button, .viewbar [role=radio]")].map(b => b.textContent?.trim());
  expect(tabs()).toEqual(["Check-ins", "Calendar", "Highlights", "Milestones"]);
  await reset();
  state.context = SHARED;
  await mount(App);
  expect(tabs()).toEqual(["Check-ins", "Calendar", "Highlights", "Milestones", "Weekly check"]);
});
