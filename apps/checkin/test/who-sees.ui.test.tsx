// @vitest-environment happy-dom
// In a team's workspace: who reads a check-in that is written with no project open, and what an empty project says.
import { afterEach, expect, it, vi } from "vitest";
import { click, fake, mount, must, request, reset, root, SHARED, state } from "./labsHarness";
vi.mock("@mini/sdk", async () => ({ mini: (await import("./labsHarness")).fake }));
import { App } from "../src/App";
import { ONLY_YOU, ONLY_YOU_HERE } from "../src/example";

const { project: _, ...TEAM } = SHARED;
afterEach(async () => { await reset(); });

it("says that only you see it while no project is open, until it goes to the organisation too", async () => {
  state.context = TEAM;
  await mount(App);
  expect(root.textContent).toContain(ONLY_YOU_HERE);
  expect(root.textContent).not.toContain(ONLY_YOU);
  const share = must([...root.querySelectorAll<HTMLElement>('input[type="checkbox"], [role="checkbox"]')][0], "share");
  share.click();
  await vi.waitFor(() => expect(root.textContent).not.toContain(ONLY_YOU_HERE));
});
it("speaks of the team in a project, where everyone reads it", async () => {
  state.context = SHARED;
  await mount(App);
  expect(root.textContent).toContain("What you and your team post shows up here.");
  expect(root.textContent).not.toContain("Only you can see");
});
it("takes you to the Board's form for the first milestone", async () => {
  state.context = SHARED;
  const open = vi.spyOn(fake.ui, "openView"), usual = must(request.getMockImplementation(), "portal");
  request.mockImplementation(async (account, method, path, body) => (path.includes("/milestones") ? { milestones: [] } : usual(account, method, path, body)));
  await mount(App);
  await click("Milestones");
  await click("Add a milestone on the Board");
  expect(open).toHaveBeenCalledExactlyOnceWith({ app: "dev.mini.teamboard", view: "main", params: { milestones: true } });
  request.mockImplementation(usual);
});
