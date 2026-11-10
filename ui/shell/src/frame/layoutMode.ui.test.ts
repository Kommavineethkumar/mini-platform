// @vitest-environment happy-dom
// X8: a focused `layout.mode` drops the sidebar and pane controls, keeps ⌘K, and offers the way back.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { Frame } from "./Frame";
import { apps, paletteOpen, sidebarCollapsed, winW } from "../state/store";
import { layoutMode } from "../state/layoutModeModel";
import { PALETTE_COMMANDS } from "./commands";

vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn() }));
vi.mock("./Panes", () => ({ Panes: () => null, isInteracting: () => false, ViewBody: () => null, PaneHeader: () => null, dropHoverSignal: { value: null } }));
vi.mock("./layer/FrameLayer", () => ({ FrameLayer: () => null }));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, saveCoreSettings: vi.fn(async () => ({})), coreSettings: vi.fn(async () => ({})) } };
});

let root: HTMLElement;
beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  apps.value = [{ id: "dev.mini.browser", enabled: true, scope: { kind: "local" }, manifest: { name: "Browser", category: "browser", capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: "Browser", slots: ["pane"] }] } } as never];
  winW.value = 1400; sidebarCollapsed.value = false; layoutMode.value = "shell";
  root = document.createElement("div"); document.body.appendChild(root);
  act(() => render(h(Frame, {}), root));
});
afterEach(() => { act(() => render(null, root)); root.remove(); layoutMode.value = "shell"; paletteOpen.value = false; vi.unstubAllGlobals(); vi.clearAllMocks(); });

it("shows only the surface in a focused mode and returns to the workspace", () => {
  expect(root.querySelector(".sidebar")).not.toBeNull();
  expect(root.querySelector(".tb-layouts")).not.toBeNull();
  act(() => { layoutMode.value = "browser"; });
  const shell = root.querySelector<HTMLElement>(".shell")!;
  expect(shell.dataset.layoutMode).toBe("browser");
  expect(shell.classList.contains("focus-mode")).toBe(true);
  expect(root.querySelector(".sidebar")).toBeNull();
  expect(root.querySelector(".tb-layouts")).toBeNull();
  const chip = root.querySelector<HTMLButtonElement>(".tb-mode")!;
  expect(chip.getAttribute("aria-label")).toBe("Browser mode. Show the workspace");
  // ⌘K still works.
  act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", metaKey: true, ctrlKey: true, bubbles: true })); });
  expect(paletteOpen.value).toBe(true);
  act(() => { paletteOpen.value = false; });
  act(() => chip.click());
  expect(layoutMode.value).toBe("shell");
  expect(root.querySelector(".sidebar")).not.toBeNull();
});

it("lists the modes it can switch to in the palette", () => {
  const names = PALETTE_COMMANDS.filter((c) => c.available()).map((c) => c.name);
  expect(names).toContain("layout.browser");
  expect(names).not.toContain("layout.shell");
  expect(names).not.toContain("layout.ide");
  act(() => { layoutMode.value = "browser"; });
  expect(PALETTE_COMMANDS.filter((c) => c.available()).map((c) => c.name)).toContain("layout.shell");
});
