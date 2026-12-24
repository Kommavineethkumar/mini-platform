// @vitest-environment happy-dom
// What a person on their own computer reads when they first open each view.
import { afterEach, expect, it, vi } from "vitest";
import { click, mount, reset, root } from "./labsHarness";

vi.mock("@mini/sdk", async () => ({ mini: (await import("./labsHarness")).fake }));
const { App } = await import("../src/App");
afterEach(reset);

it("Release gates says what a milestone is, and names its box once", async () => {
  await mount(App);
  await click("Release gates");
  expect(root.textContent).toContain("A milestone is something to finish, like a release or an event.");
  expect(root.textContent).not.toMatch(/local milestone/i);
  expect([...root.querySelectorAll("label")].map(l => l.textContent?.trim())).toEqual(["Name"]);
});

it("Weekly check says who it is for and where to set one up", async () => {
  await mount(App);
  await click("Weekly check");
  expect(root.textContent).toContain("A weekly check is for a shared project");
  expect(root.textContent).toContain("Open a project in a team workspace to set one up.");
});
