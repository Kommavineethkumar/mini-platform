// The Agent as the sidebar panel (flow SHL-07): what the Agent button does, as a pure choice.
import { expect, it } from "vitest";
import { agentPanelStep, agentShown } from "./agentPanel";
import type { ShellLayout } from "./layout";

const AG = { id: "dev.mini.agent", views: [{ id: "main", slots: ["full-page", "pane"] }, { id: "panel", slots: ["pane", "sidebar-panel"] }] };
const L = (items: ShellLayout["items"], mode: 1 | 2 | 3 = 1) => ({ mode, items }) as ShellLayout;
const notes = { id: "n1", appId: "dev.mini.notes", viewId: "main", slot: "pane" as const };

it("opens the panel view as the sidebar panel when the sidebar has room and the panel is free", () => {
  expect(agentPanelStep(L([notes]), AG, true)).toEqual({ kind: "side", viewId: "panel" });
});

it("opens a pane without room, with another app in the panel, or for an agent app with no panel view", () => {
  expect(agentPanelStep(L([notes]), AG, false)).toEqual({ kind: "pane" });
  expect(agentPanelStep(L([notes, { id: "s1", appId: "dev.mini.terminal", viewId: "main", slot: "sidebar-panel" }]), AG, true)).toEqual({ kind: "pane" });
  expect(agentPanelStep(L([notes]), { id: AG.id, views: [{ id: "main", slots: ["pane"] }] }, true)).toEqual({ kind: "pane" });
});

it("closes the Agent wherever it is: the sidebar panel first, else its pane", () => {
  expect(agentPanelStep(L([notes, { id: "a1", appId: AG.id, viewId: "panel", slot: "sidebar-panel" }]), AG, true)).toEqual({ kind: "close", id: "a1" });
  expect(agentPanelStep(L([notes, { id: "a2", appId: AG.id, viewId: "main", slot: "pane" }], 2), AG, true)).toEqual({ kind: "close", id: "a2" });
  expect(agentPanelStep(L([notes, { id: "a2", appId: AG.id, viewId: "main", slot: "pane" }], 2), AG, false)).toEqual({ kind: "close", id: "a2" });
});

it("reads as open in the sidebar panel or in a column, not when parked past the columns", () => {
  expect(agentShown(L([notes, { id: "a1", appId: AG.id, viewId: "panel", slot: "sidebar-panel" }]), AG.id)).toBe(true);
  expect(agentShown(L([{ id: "a2", appId: AG.id, viewId: "main", slot: "pane" }]), AG.id)).toBe(true);
  expect(agentShown(L([notes]), AG.id)).toBe(false);
});
