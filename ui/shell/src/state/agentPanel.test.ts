// The Agent button (flow SHL-07): what it does, as a pure choice.
import { expect, it } from "vitest";
import { agentPanelStep, agentPanelView, agentShown, sidebarViewOf } from "./agentPanel";
import type { ShellLayout } from "./layout";

const BROWSER = "dev.mini.browser";
const AG = { id: "dev.mini.agent", views: [{ id: "main", slots: ["full-page", "pane"] }, { id: "panel", slots: ["pane", "sidebar-panel"] }] };
const L = (items: ShellLayout["items"], mode: 1 | 2 | 3 = 1) => ({ mode, items }) as ShellLayout;
const notes = { id: "n1", appId: "dev.mini.notes", viewId: "main", slot: "pane" as const };
const page = { id: "b1", appId: BROWSER, viewId: "main", slot: "pane" as const };

it("opens the panel view as a pane on the right, never as the sidebar panel", () => {
  expect(agentPanelStep(L([notes]), AG, notes, BROWSER)).toEqual({ kind: "pane", viewId: "panel" });
  expect(agentPanelStep(L([notes]), AG, null, BROWSER)).toEqual({ kind: "pane", viewId: "panel" });
  expect(agentPanelStep(L([notes]), { id: AG.id, views: [{ id: "main", slots: ["pane"] }] }, notes, BROWSER)).toEqual({ kind: "pane" });
});

it("in front of a Browser page, the Browser opens it so the page goes along", () => {
  expect(agentPanelStep(L([page]), AG, page, BROWSER)).toEqual({ kind: "page", itemId: "b1" });
  // Another Browser view (a pop-out reader, the sidebar list) does not carry a page.
  expect(agentPanelStep(L([page]), AG, { ...page, viewId: "history" }, BROWSER)).toEqual({ kind: "pane", viewId: "panel" });
  expect(agentPanelStep(L([page]), AG, { ...page, slot: "sidebar-panel" }, BROWSER)).toEqual({ kind: "pane", viewId: "panel" });
});

it("closes the Agent wherever it is: the sidebar panel first, else its pane", () => {
  expect(agentPanelStep(L([notes, { id: "a1", appId: AG.id, viewId: "panel", slot: "sidebar-panel" }]), AG, notes, BROWSER)).toEqual({ kind: "close", id: "a1" });
  expect(agentPanelStep(L([page, { id: "a2", appId: AG.id, viewId: "panel", slot: "pane" }], 2), AG, page, BROWSER)).toEqual({ kind: "close", id: "a2" });
});

it("returns to the exact retained companion only when the Browser is on stage and the companion is not", () => {
  const panel = { id: "a1", appId: AG.id, viewId: "panel", slot: "pane" as const };
  const both = L([page, panel], 2);
  expect(agentPanelStep(both, AG, page, BROWSER, new Set([page.id]))).toEqual({ kind: "show", id: panel.id });
  expect(agentPanelStep(both, AG, page, BROWSER, new Set([page.id, panel.id]))).toEqual({ kind: "close", id: panel.id });
  expect(agentPanelStep(both, AG, panel, BROWSER, new Set([page.id]))).toEqual({ kind: "show", id: panel.id });
  expect(agentPanelStep(both, AG, panel, BROWSER, new Set([panel.id]))).toEqual({ kind: "close", id: panel.id });
  expect(agentPanelStep(both, AG, page, BROWSER, new Set())).toEqual({ kind: "close", id: panel.id });
  expect(agentPanelStep(both, AG, notes, BROWSER, new Set([notes.id]))).toEqual({ kind: "close", id: panel.id });
  expect(agentPanelStep(L([page]), AG, page, BROWSER, new Set([page.id]))).toEqual({ kind: "page", itemId: page.id });
  expect(agentPanelStep(L([page, { ...panel, slot: "sidebar-panel" }]), AG, page, BROWSER, new Set([page.id]))).toEqual({ kind: "close", id: panel.id });
  expect(agentPanelStep(L([page, panel]), AG, page, BROWSER, new Set([page.id]))).toEqual({ kind: "close", id: panel.id });
  expect(agentPanelStep(L([page, { ...panel, viewId: "main" }], 2), AG, page, BROWSER, new Set([page.id]))).toEqual({ kind: "close", id: panel.id });
});

it("names the companion view: the one that fits a pane and the sidebar panel", () => {
  expect(agentPanelView(AG)).toBe("panel");
  expect(agentPanelView({ id: AG.id, views: [{ id: "main", slots: ["full-page", "pane"] }] })).toBeUndefined();
});

it("reads as open in the sidebar panel or in a column, not when parked past the columns", () => {
  expect(agentShown(L([notes, { id: "a1", appId: AG.id, viewId: "panel", slot: "sidebar-panel" }]), AG.id)).toBe(true);
  expect(agentShown(L([{ id: "a2", appId: AG.id, viewId: "main", slot: "pane" }]), AG.id)).toBe(true);
  expect(agentShown(L([notes]), AG.id)).toBe(false);
});

it("keeps the sidebar on the view the Agent pane sits beside while the Agent has focus", () => {
  const side = { id: "a1", appId: AG.id, viewId: "panel", slot: "pane" as const };
  const l = L([page, side], 2);
  expect(sidebarViewOf(l, side, AG.id)).toBe(page);
  expect(sidebarViewOf(l, page, AG.id)).toBe(page);
  // The Agent's own full view, or the Agent alone, is followed as itself.
  const full = { id: "a2", appId: AG.id, viewId: "main", slot: "pane" as const };
  expect(sidebarViewOf(L([page, full], 2), full, AG.id)).toBe(full);
  expect(sidebarViewOf(L([side]), side, AG.id)).toBe(side);
  expect(sidebarViewOf(l, null, AG.id)).toBe(null);
});
