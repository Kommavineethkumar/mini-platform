// @vitest-environment happy-dom
// The sidebar view Mini chooses for the app in front (state/sidebar.ts `lensFor`): chosen once and kept while that app stays in
// front, so a row that arrives by itself does not turn the whole list into another one. Which view suits which app: threadModel.test.ts.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { LENS_SETTLE_MS, lensByApp, lensFor, lensIsAuto, setLens, sidebarEntries, sidebarLoaded } from "./sidebar";
import type { SbEntry } from "./sidebarModel";
import { apps, focusedId, layout } from "./store";

const items = ["recipes", "agent"].map((appId) => ({ id: `${appId}-view`, appId, viewId: "main", slot: "pane" as const }));
const front = (appId: string) => { focusedId.value = `${appId}-view`; };
const row = (appId: string, kind: SbEntry["kind"], id = "1"): SbEntry => ({ appId, id, kind, title: id });

beforeEach(() => {
  vi.useFakeTimers();
  layout.value = { mode: 2, items };
  apps.value = items.map(({ appId }) => ({ id: appId, enabled: true, scope: { kind: "local" }, manifest: { name: appId, capabilities: [] } })) as never;
  sidebarEntries.value = [row("agent", "chat")]; sidebarLoaded.value = true; lensByApp.value = {};
  front("agent"); front("recipes");
});
afterEach(() => { vi.useRealTimers(); sidebarEntries.value = []; sidebarLoaded.value = false; lensByApp.value = {}; apps.value = []; layout.value = { mode: 1, items: [] }; });

it("keeps the view it chose while the app stays in front, whatever arrives or goes", () => {
  expect(lensFor("recipes")).toBe("day");
  vi.advanceTimersByTime(LENS_SETTLE_MS);
  sidebarEntries.value = [...sidebarEntries.value, row("recipes", "item")];
  expect(lensFor("recipes")).toBe("day");
  expect(lensIsAuto("recipes")).toBe(true);
});

it("chooses afresh when the person comes back to the app", () => {
  expect(lensFor("recipes")).toBe("day");
  vi.advanceTimersByTime(LENS_SETTLE_MS);
  sidebarEntries.value = [...sidebarEntries.value, row("recipes", "item")];
  front("agent");
  expect(lensFor("agent")).toBe("tabs");
  front("recipes");
  expect(lensFor("recipes")).toBe("stacks");
  vi.advanceTimersByTime(LENS_SETTLE_MS);
  sidebarEntries.value = [row("agent", "chat")];
  expect(lensFor("recipes")).toBe("stacks");
});

it("follows an app that has just opened while it fills its list, and waits for the list itself", () => {
  expect(lensFor("recipes")).toBe("day");
  vi.advanceTimersByTime(LENS_SETTLE_MS - 1);
  sidebarEntries.value = [...sidebarEntries.value, row("recipes", "item")];
  expect(lensFor("recipes")).toBe("stacks");
  front("agent"); front("recipes");
  sidebarLoaded.value = false; sidebarEntries.value = [];
  vi.advanceTimersByTime(LENS_SETTLE_MS * 5);
  expect(lensFor("recipes")).toBe("day");
  sidebarEntries.value = [row("recipes", "item")]; sidebarLoaded.value = true;
  expect(lensFor("recipes")).toBe("stacks");
});

it("lets the person's own choice win at once, and goes back to the view it had kept", () => {
  expect(lensFor("recipes")).toBe("day");
  setLens("recipes", "tabs");
  expect(lensFor("recipes")).toBe("tabs");
  setLens("recipes", null);
  expect(lensFor("recipes")).toBe("day");
});
