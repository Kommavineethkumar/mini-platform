// @vitest-environment happy-dom
// The island's list: what Mini itself says there (a hand-over, a timer, who follows you) has a row with its buttons, as an app's entry
// has. Requests keep the one row they have below, never two.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { ApprovalRequest } from "@mini/types";

vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn() }));

import { activityState, receiveActivity, shellActivities } from "../state/islandActivities";
import { presenter } from "../state/islandWire";
import { islandOpen, pendingRequests } from "../state/store";
import { IslandCard } from "./Island";

const OWNER = "core.test";
let root: HTMLElement;
const draw = () => act(() => { islandOpen.value = true; render(h(IslandCard, {}), root); });
const rows = () => [...root.querySelectorAll<HTMLElement>(".isl-act")];
const button = (name: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === name || b.getAttribute("aria-label") === name);

beforeEach(() => {
  presenter.value = "builtin";
  root = document.createElement("div"); document.body.append(root);
  receiveActivity({ appId: OWNER, v: 1, op: "start", id: "x", activity: { id: "x", kind: "generic", title: "Ben is following you", actions: [{ id: "alone", label: "Go on alone" }] } });
});
afterEach(() => {
  act(() => { render(null, root); }); root.remove();
  islandOpen.value = false; pendingRequests.value = []; shellActivities.delete(OWNER);
  activityState.value = { ...activityState.value, items: {} };
});

it("gives Mini's own entry a row, and its button answers and closes the list", () => {
  const pressed = vi.fn(() => true); shellActivities.set(OWNER, pressed);
  draw();
  expect(rows()).toHaveLength(1);
  expect(rows()[0]?.querySelector(".isl-run")?.textContent).toBe("Ben is following you");
  act(() => button("Go on alone")?.click());
  expect(pressed).toHaveBeenCalledWith("action", "alone", "x");
  expect(islandOpen.value).toBe(false);
});
it("lets it be put away", () => {
  const pressed = vi.fn(() => true); shellActivities.set(OWNER, pressed);
  draw();
  act(() => button("Dismiss Ben is following you")?.click());
  expect(pressed.mock.calls[0]?.[0 as never]).toBe("dismiss");
});
it("has one way to put it away when it brings its own Not now", () => {
  receiveActivity({ appId: OWNER, v: 1, op: "start", id: "x", activity: { id: "x", kind: "generic", title: "Ben handed you Plan", actions: [{ id: "open", label: "Open" }, { id: "later", label: "Not now" }] } });
  draw();
  const row = rows().find((r) => r.textContent?.includes("Ben handed you Plan"));
  expect([...(row?.querySelectorAll(".isl-tools button") ?? [])].map((b) => b.textContent)).toEqual(["Open", "Not now"]);
});
it("keeps one row for a request", () => {
  pendingRequests.value = [{ id: "a", kind: "action", actor: { kind: "agent", runId: "r", appId: "dev.mini.agent" }, appId: "dev.mini.notes", summary: "Edit a note", detail: null, risk: "low", status: "pending", limits: null, createdAt: Date.now(), expiresAt: Date.now() + 3_600_000, routedTo: "user" } as unknown as ApprovalRequest];
  draw();
  expect(rows()).toHaveLength(1);
  expect(root.querySelectorAll(".isl-need")).toHaveLength(1);
});
