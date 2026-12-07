// @vitest-environment happy-dom
// The palette names the focused pane it acts on (vision, command screen 07).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { apps, focusedId, layout, paletteOpen } from "../state/store";
import { emptyLayout, type ViewItem } from "../state/layout";
import { Palette } from "./Palette";

vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, actions: async () => [], coreSettings: async () => ({}), iconUrl: () => "" } };
});
vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn() }));

let root: HTMLElement;
const flush = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const anchor = () => root.querySelector(".pal-anchor");

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  apps.value = [];
  layout.value = emptyLayout();
  focusedId.value = null;
  paletteOpen.value = true;
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => { act(() => render(null, root)); root.remove(); paletteOpen.value = false; vi.unstubAllGlobals(); vi.clearAllMocks(); });

describe("palette anchor", () => {
  it("shows no anchor when no pane is open", async () => {
    act(() => render(h(Palette, {}), root)); await flush();
    expect(anchor()).toBeNull();
  });

  const openPanes = () => {
    const notes: ViewItem = { id: "n1", appId: "dev.mini.notes", viewId: "main", slot: "pane" };
    const term: ViewItem = { id: "t1", appId: "dev.mini.terminal", viewId: "main", slot: "pane" };
    apps.value = [
      { id: "dev.mini.notes", enabled: true, version: "1", scope: { kind: "personal" }, manifest: { name: "Notes", views: [{ id: "main", title: "Notes" }] } },
      { id: "dev.mini.terminal", enabled: true, version: "1", scope: { kind: "personal" }, manifest: { name: "Terminal", views: [{ id: "main", title: "Terminal" }] } },
    ] as never;
    layout.value = { mode: 1, items: [notes, term] } as never;
    focusedId.value = "n1";
  };

  it("names the focused pane, and follows focus", async () => {
    openPanes();
    act(() => render(h(Palette, {}), root)); await flush();
    expect(anchor()?.textContent).toBe("in Notes");
    act(() => { focusedId.value = "t1"; });
    expect(anchor()?.textContent).toBe("in Terminal");
  });

  it("is never shown in the standalone palette window, even with a focused pane", async () => {
    openPanes();
    act(() => render(h(Palette, { standalone: true }), root)); await flush();
    expect(anchor()).toBeNull();
  });
});
