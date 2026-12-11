// @vitest-environment happy-dom
// The Agent as the sidebar panel (flow SHL-07, shell.html#flow=SHL-07): the band's Agent button opens the Agent's panel view
// as the single sidebar panel beside the layout while the sidebar shows in full, reads "Close agent panel" while it is there,
// and closes it on a second press. With the sidebar as a rail, or another app in the panel, it opens as a pane as before.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { Frame } from "./Frame";
import { apps, focusedId, layout, sidebarCollapsed, sidebarHidden, sidebarSheet, winW } from "../state/store";
import { layoutMode } from "../state/layoutModeModel";
import { attachStage } from "../state/stageMode";
import { sidePanelRoom } from "../state/agentPanel";
import type { ShellLayout } from "../state/layout";

vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn() }));
vi.mock("./Panes", () => ({ Panes: () => null, isInteracting: () => false, ViewBody: () => null, PaneHeader: () => null, dropHoverSignal: { value: null }, arrange: vi.fn() }));
vi.mock("./layer/FrameLayer", () => ({ FrameLayer: () => null }));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, saveCoreSettings: vi.fn(async () => ({})), coreSettings: vi.fn(async () => ({})) } };
});

const AGENT = "dev.mini.agent";
const NOTES = "dev.mini.notes";
const app = (id: string, name: string, category: string, views: { id: string; title: string; slots: string[] }[]) =>
  ({ id, version: "1.0.0", enabled: true, scope: { kind: "local" }, manifest: { name, category, capabilities: [], entry: { ui: "index.html" }, views } }) as never;
const empty = () => ({ mode: 1, items: [{ id: "n1", appId: NOTES, viewId: "main", slot: "pane" }] }) as ShellLayout;
let root: HTMLElement;
const button = () => root.querySelector<HTMLButtonElement>('.topband button[aria-label="Open agent panel"], .topband button[aria-label="Close agent panel"]');
const press = () => act(() => { button()!.click(); });
const agentItems = () => layout.value.items.filter((i) => i.appId === AGENT);

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  apps.value = [
    app(AGENT, "Agent", "agent", [{ id: "main", title: "Agent", slots: ["full-page", "pane"] }, { id: "panel", title: "Agent", slots: ["pane", "sidebar-panel"] }]),
    app(NOTES, "Notes", "productivity", [{ id: "main", title: "Notes", slots: ["pane", "sidebar-panel"] }]),
  ];
  winW.value = 1400; sidebarCollapsed.value = false; sidebarHidden.value = false; sidebarSheet.value = false; layoutMode.value = "shell";
  layout.value = empty(); focusedId.value = null;
  root = document.createElement("div"); document.body.appendChild(root);
  act(() => render(h(Frame, {}), root));
});
afterEach(() => {
  act(() => { attachStage(); });
  act(() => render(null, root)); root.remove();
  apps.value = []; layout.value = empty(); focusedId.value = null; layoutMode.value = "shell";
  vi.unstubAllGlobals(); vi.clearAllMocks();
});

it("with the sidebar in full, the Agent opens as the sidebar panel beside the layout, and a second press closes it", () => {
  expect(sidePanelRoom.value).toBe(true);
  expect(button()?.getAttribute("aria-label")).toBe("Open agent panel");
  press();
  expect(agentItems()).toEqual([expect.objectContaining({ viewId: "panel", slot: "sidebar-panel" })]);
  expect(layout.value.items.find((i) => i.id === "n1")?.slot).toBe("pane"); // the layout stays as it was
  expect(root.querySelector('.sidebar [role="region"][aria-label="Sidebar panel"]')).not.toBeNull();
  expect(button()?.getAttribute("aria-label")).toBe("Close agent panel");
  press();
  expect(agentItems()).toEqual([]);
  expect(button()?.getAttribute("aria-label")).toBe("Open agent panel");
});

it("with the sidebar as a rail, it opens as a pane beside what is open, as before", () => {
  act(() => { sidebarCollapsed.value = true; });
  expect(sidePanelRoom.value).toBe(false);
  press();
  expect(agentItems()).toEqual([expect.objectContaining({ slot: "pane" })]);
  expect(button()?.getAttribute("aria-label")).toBe("Close agent panel");
  press();
  expect(agentItems()).toEqual([]);
});

it("another app in the sidebar panel keeps its place: the Agent opens as a pane", () => {
  act(() => { layout.value = { mode: 1, items: [{ id: "n1", appId: NOTES, viewId: "main", slot: "sidebar-panel" }] } as ShellLayout; });
  press();
  expect(layout.value.items.find((i) => i.id === "n1")?.slot).toBe("sidebar-panel");
  expect(agentItems()).toEqual([expect.objectContaining({ slot: "pane" })]);
});
