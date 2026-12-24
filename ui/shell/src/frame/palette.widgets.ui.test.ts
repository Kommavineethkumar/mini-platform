// @vitest-environment happy-dom
// The person's own widgets in the command bar: typed by name, the card stands beside the list with its buttons (palette/WidgetBeside.tsx)
// and is read only once the selection rests there; someone without a widget has no such row.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";

const { invoke, read, watch } = vi.hoisted(() => ({
  invoke: vi.fn(async () => ({ status: "ok", output: {} })), watch: vi.fn(async () => ({ watching: 1 })),
  read: vi.fn(async (app: string, widget: string) => ({ key: "k", appId: app, widget, status: "ok", updatedAt: Date.now(), refreshSec: 60, effectiveRefreshSec: 60, throttled: false, visible: true,
    data: { kind: "list", items: [{ id: "t1", title: "Send the invoice", action: { id: "board.done.v1", label: "Mark done", icon: "check", input: { id: "t1" } } }], glance: { text: "1 open" } } })),
}));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, actions: async () => [], coreSettings: async () => ({}), iconUrl: () => "", invoke, widgetRead: read, widgetWatch: watch } };
});

import { apps, layout, paletteOpen } from "../state/store";
import { sidebarWidgets, topbarWidgets, widgetStates } from "../state/widgets";
import { must } from "../testSupport";
import { Palette } from "./Palette";
import { widgetPaletteCommands } from "./widgetGlanceCommands";

const APP = "dev.test.board";
let root: HTMLElement;
const settle = async (ms = 30) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const card = () => root.querySelector<HTMLElement>('[data-testid="palette-widget"] .tb-peek');
beforeEach(async () => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  apps.value = [{ id: APP, enabled: true, version: "1", scope: { kind: "personal" }, manifest: { id: APP, name: "Board", views: [{ id: "main", title: "Main" }], capabilities: [], actions: [{ id: "board.done.v1", title: "Done", sideEffect: "local", handler: "worker" }], widgets: [{ id: "open", title: "My open tasks", placements: ["sidebar"] }] } }] as never;
  layout.value = { mode: 1, items: [] }; widgetStates.value = {}; topbarWidgets.value = [];
  sidebarWidgets.value = [{ id: "a", app: APP, widget: "open" }];
  root = document.createElement("div"); document.body.appendChild(root);
  paletteOpen.value = true;
  act(() => render(h(Palette, {}), root));
  await settle();
});
afterEach(() => { act(() => render(null, root)); root.remove(); paletteOpen.value = false; apps.value = []; sidebarWidgets.value = []; widgetStates.value = {}; vi.unstubAllGlobals(); vi.clearAllMocks(); });

it("shows the widget's card for its name, and a tick there is done in place", async () => {
  const f = must(root.querySelector<HTMLInputElement>('[role="combobox"]'));
  act(() => { f.value = "my open tasks"; f.dispatchEvent(new Event("input", { bubbles: true })); });
  await settle();
  expect(root.querySelector('[aria-selected="true"] .a')?.textContent).toBe("My open tasks");
  expect(card()).toBeNull();
  expect(watch).not.toHaveBeenCalled();
  await settle(400);
  expect(watch).toHaveBeenCalledWith("palette", [{ app: APP, widget: "open", input: undefined }]);
  expect(card()?.textContent).toContain("Send the invoice");
  // Its name is over the card already.
  expect(card()?.querySelector("h2")).toBeNull();
  await act(async () => { must(card()?.querySelector<HTMLElement>("[data-wact]")).click(); });
  await settle();
  expect(invoke).toHaveBeenCalledWith(expect.objectContaining({ action: "board.done.v1", input: { id: "t1" } }));
  expect(paletteOpen.value).toBe(true);
  act(() => render(null, root));
  expect(watch).toHaveBeenLastCalledWith("palette", []);
});

it("has no row for someone without a widget", () => {
  sidebarWidgets.value = [];
  expect(widgetPaletteCommands()).toEqual([]);
});

it("draws an app's own launcher command as any row: what such a row holds is not a widget's name", async () => {
  const [board] = apps.peek();
  act(() => { apps.value = [{ ...must(board), manifest: { ...must(board).manifest, launcher: { commands: [{ id: "done", title: "Finish everything", mode: "run", action: "board.done.v1" }] } } }] as never; });
  const f = must(root.querySelector<HTMLInputElement>('[role="combobox"]'));
  act(() => { f.value = "finish everything"; f.dispatchEvent(new Event("input", { bubbles: true })); });
  await settle();
  expect(root.querySelector('[aria-selected="true"] .a')?.textContent).toBe("Finish everything");
  expect(root.querySelector(".pal-detail")?.textContent).toContain("Finish everything");
  expect(card()).toBeNull();
});
