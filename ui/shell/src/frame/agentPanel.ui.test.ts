// @vitest-environment happy-dom
// The Agent button (flow SHL-07, shell.html#flow=SHL-07): the band's Agent button opens the Agent's panel view as a pane
// on the right of what is open (never in the sidebar), reads "Close agent panel" while it is there, and closes it on a
// second press. In front of a Browser page it also asks the Browser (`browser.askAgent`), which hands the open panel the page.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { Frame } from "./Frame";
import { apps, focusedId, layout, openView, sidebarCollapsed, sidebarHidden, sidebarSheet, winW } from "../state/store";
import { layoutMode } from "../state/layoutModeModel";
import { attachStage } from "../state/stageMode";
import type { ShellLayout } from "../state/layout";

vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn() }));
const notifyView = vi.fn(async () => {});
vi.mock("./appCommand", () => ({ notifyView: (...a: unknown[]) => notifyView(...(a as [])) }));
vi.mock("./Panes", () => ({ Panes: () => null, isInteracting: () => false, ViewBody: () => null, PaneHeader: () => null, dropHoverSignal: { value: null }, arrange: vi.fn() }));
vi.mock("./layer/FrameLayer", () => ({ FrameLayer: () => null }));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, saveCoreSettings: vi.fn(async () => ({})), coreSettings: vi.fn(async () => ({})) } };
});

const AGENT = "dev.mini.agent";
const NOTES = "dev.mini.notes";
const BROWSER = "dev.mini.browser";
const app = (id: string, name: string, category: string, views: { id: string; title: string; slots: string[] }[]) =>
  ({ id, version: "1.0.0", enabled: true, scope: { kind: "local" }, manifest: { name, category, capabilities: [], entry: { ui: "index.html" }, views } }) as never;
const empty = () => ({ mode: 1, items: [{ id: "n1", appId: NOTES, viewId: "main", slot: "pane" }] }) as ShellLayout;
let root: HTMLElement;
const button = () => root.querySelector<HTMLButtonElement>('.topband button[aria-label="Open agent panel"], .topband button[aria-label="Close agent panel"]');
const press = () => act(() => { button()?.click(); });
const agentItems = () => layout.value.items.filter((i) => i.appId === AGENT);

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  apps.value = [
    app(AGENT, "Agent", "agent", [{ id: "main", title: "Agent", slots: ["full-page", "pane"] }, { id: "panel", title: "Agent", slots: ["pane", "sidebar-panel"] }]),
    app(NOTES, "Notes", "productivity", [{ id: "main", title: "Notes", slots: ["pane", "sidebar-panel"] }]),
    app(BROWSER, "Browser", "productivity", [{ id: "main", title: "Browser", slots: ["pane"] }]),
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

it("with the sidebar in full, the Agent opens as a pane on the right of the layout, and a second press closes it", () => {
  expect(button()?.getAttribute("aria-label")).toBe("Open agent panel");
  press();
  expect(agentItems()).toEqual([expect.objectContaining({ viewId: "panel", slot: "pane" })]);
  expect(layout.value.mode).toBe(2);
  expect(layout.value.items.filter((i) => i.slot === "pane").map((i) => i.appId)).toEqual([NOTES, AGENT]); // the page stays, on the left
  expect(button()?.getAttribute("aria-label")).toBe("Close agent panel");
  press();
  expect(agentItems()).toEqual([]);
  expect(button()?.getAttribute("aria-label")).toBe("Open agent panel");
});

it("with the sidebar as a rail, it opens the same way", () => {
  act(() => { sidebarCollapsed.value = true; });
  press();
  expect(agentItems()).toEqual([expect.objectContaining({ viewId: "panel", slot: "pane" })]);
  press();
  expect(agentItems()).toEqual([]);
});

const page = { prompt: "", page: { url: "https://example.com/", title: "Example" } };
/** What the Browser answers `browser.askAgent` with, as it comes back through the host. */
const browserAnswers = () => act(() => { openView({ appId: AGENT, viewId: "panel", slot: "pane", params: page }); });

it("in front of a Browser page it opens with the press, and the Browser hands it the page", async () => {
  act(() => { layout.value = { mode: 1, items: [{ id: "b1", appId: BROWSER, viewId: "main", slot: "pane" }] } as ShellLayout; focusedId.value = "b1"; });
  press();
  expect(layout.value.items.map((i) => i.appId)).toEqual([BROWSER, AGENT]); // before the Browser has heard of it
  const id = agentItems()[0]?.id;
  await vi.waitFor(() => expect(notifyView).toHaveBeenCalledWith("b1", "browser.askAgent"));
  browserAnswers();
  expect(agentItems()).toEqual([expect.objectContaining({ id, viewId: "panel", slot: "pane", params: page })]);
});

it("closed again before the Browser answered, it stays closed, and the next press opens it", () => {
  act(() => { layout.value = { mode: 1, items: [{ id: "b1", appId: BROWSER, viewId: "main", slot: "pane" }] } as ShellLayout; focusedId.value = "b1"; });
  press(); press();
  browserAnswers();
  expect(agentItems()).toEqual([]);
  press(); press(); // no answer to this one
  press();
  expect(agentItems()).toHaveLength(1);
  browserAnswers();
  expect(agentItems()).toHaveLength(1);
});

it("the Browser opening the panel in a pane puts it beside the page, never in its place", () => {
  act(() => { layout.value = { mode: 1, items: [{ id: "b1", appId: BROWSER, viewId: "main", slot: "pane" }] } as ShellLayout; focusedId.value = "b1"; });
  act(() => { openView({ appId: AGENT, viewId: "panel", slot: "pane", params: { prompt: "", page: { url: "https://example.com/", title: "Example" } } }); });
  expect(layout.value.items.filter((i) => i.slot === "pane").map((i) => i.appId)).toEqual([BROWSER, AGENT]);
});

it("another app in the sidebar panel keeps its place", () => {
  act(() => { layout.value = { mode: 1, items: [{ id: "n1", appId: NOTES, viewId: "main", slot: "sidebar-panel" }] } as ShellLayout; });
  press();
  expect(layout.value.items.find((i) => i.id === "n1")?.slot).toBe("sidebar-panel");
  expect(agentItems()).toEqual([expect.objectContaining({ slot: "pane" })]);
});
