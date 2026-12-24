// @vitest-environment happy-dom
// What a screen reader is told in Check-in: a choice of a value is a group of radio buttons, not tabs that promise a page.
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { body, click, local, mount, must, post, reset, root, SHARED, state } from "./labsHarness";
vi.mock("@mini/sdk", async () => ({ mini: (await import("./labsHarness")).fake }));
import { App } from "../src/App";

const NOW = local(2026, 12, 10, 16);
const people = [{ id: "u1", name: "Asha", email: "a@example.com", role: "member" }, { id: "u2", name: "Sam", email: "s@example.com", role: "member" }];
const list = [post("2", local(2026, 12, 10, 9), body("- Demo", "", ""), { id: "u1", name: "Asha" }), post("1", local(2026, 12, 8), body("- Plan", "", ""), { id: "u2", name: "Sam" })];
const group = (name: string) => must(document.querySelector(`[role="radiogroup"][aria-label="${name}"]`), name);
const chosen = (name: string) => [...group(name).querySelectorAll('[role="radio"]')].filter((r) => r.getAttribute("aria-checked") === "true").map((r) => r.textContent);
beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"], now: NOW }); Object.assign(state, { context: SHARED, updates: list, people }); });
afterEach(async () => { await reset(); vi.useRealTimers(); });

it("offers the days to count as radio buttons and says which is chosen", async () => {
  await mount(App, { labsWhosIn: true });
  await act(() => must(root.querySelector<HTMLButtonElement>(".who-line"), "line").click());
  expect(chosen("Count check-ins from")).toEqual(["This week"]);
  await click("Today");
  expect(chosen("Count check-ins from")).toEqual(["Today"]);
});

it("offers the week and the grouping of the round-up as radio buttons", async () => {
  await mount(App, { labsRoundUp: true });
  await click("Round-up");
  expect([chosen("Week"), chosen("Group by")]).toEqual([["This week"], ["By person"]]);
  expect(must(document.querySelector('[role="dialog"]'), "round-up").querySelectorAll('[role="tab"]')).toHaveLength(0);
});
