// @vitest-environment happy-dom
// Stage modes in the frame (docs/design/continuous-sidebar-and-modular-surfaces.md § 3, § 5): the launcher strip shows
// only the sidebar and attaches the stage when an app is opened from it; Mod+Shift+F makes the focused view the whole
// window and <SkinExit /> goes back to the stage it came from; the live regions are always mounted.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { Frame } from "./Frame";
import { apps, focusedId, layout, sidebarCollapsed, sidebarHidden, sidebarSheet, winW } from "../state/store";
import { layoutMode } from "../state/layoutModeModel";
import { STRIP_WIDTH, skinTarget, stageRequested } from "../state/stageModeModel";
import { attachStage, enterStrip, openOnStage, shellStageMode, stageHostResize } from "../state/stageMode";
import { fullScreen, receiveFullScreen } from "../state/fullScreen";
import { announce, resetAnnouncements } from "../state/announce";
import type { ShellLayout } from "../state/layout";

vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn() }));
vi.mock("./Panes", () => ({ Panes: () => null, isInteracting: () => false, ViewBody: () => null, PaneHeader: () => null, dropHoverSignal: { value: null }, arrange: vi.fn() }));
vi.mock("./layer/FrameLayer", () => ({ FrameLayer: () => null }));
vi.mock("../state/stageMode", async (orig) => {
  const m = await orig<typeof import("../state/stageMode")>();
  return { ...m, openOnStage: vi.fn(m.openOnStage) };
});
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, saveCoreSettings: vi.fn(async () => ({})), coreSettings: vi.fn(async () => ({})) } };
});

const APP = "dev.mini.notes";
const item = (id: string) => ({ id, appId: APP, viewId: "main", slot: "pane" });
const empty = () => ({ mode: 1, items: [] }) as ShellLayout;
let root: HTMLElement;
const shell = () => root.querySelector<HTMLElement>(".shell")!;
const skinKey = () => act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "F", code: "KeyF", shiftKey: true, metaKey: true, ctrlKey: true, bubbles: true, cancelable: true })); });

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  apps.value = [{ id: APP, version: "1.0.0", enabled: true, scope: { kind: "local" }, manifest: { name: "Notes", category: "productivity", capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: "Notes", slots: ["pane"] }] } } as never];
  winW.value = 1400; sidebarCollapsed.value = false; sidebarHidden.value = false; sidebarSheet.value = false; layoutMode.value = "shell";
  layout.value = empty(); focusedId.value = null;
  root = document.createElement("div"); document.body.appendChild(root);
  act(() => render(h(Frame, {}), root));
});
afterEach(() => {
  act(() => { receiveFullScreen(false); attachStage(); });
  stageHostResize.value = false; delete (window as { ipc?: unknown }).ipc;
  act(() => render(null, root)); root.remove();
  apps.value = []; layout.value = empty(); focusedId.value = null; skinTarget.value = null; layoutMode.value = "shell";
  resetAnnouncements(); vi.unstubAllGlobals(); vi.clearAllMocks();
});

it("draws the launcher strip: the full sidebar, a way back, and a stage that is named so CSS can take it away", () => {
  expect(shell().dataset.stage).toBe("full-shell");
  expect(root.querySelector('button[aria-label="Show the rest of the window"]')).toBeNull();
  act(() => { enterStrip(); });
  expect(shell().dataset.stage).toBe("launcher-strip");
  expect(shell().hasAttribute("data-skin")).toBe(false);
  expect(root.querySelector(".sidebar")).not.toBeNull();
  expect(shell().classList.contains("rail")).toBe(false);
  expect(shell().classList.contains("nosb")).toBe(false);
  // The band and the stage stay mounted (nothing is re-parented); styles.css hides them by `data-stage`.
  expect(root.querySelector(".topband")).not.toBeNull();
  expect(root.querySelector("main#main")).not.toBeNull();
  expect(root.querySelector('button[aria-label="Show the rest of the window"]')).not.toBeNull();
  expect(root.querySelector(".skin-exit")).toBeNull();
});

it("stays the full sidebar in the strip even when the window alone would make it a rail", () => {
  act(() => { sidebarCollapsed.value = true; });
  expect(shell().classList.contains("rail")).toBe(true);
  act(() => { enterStrip(); });
  expect(shell().classList.contains("rail")).toBe(false);
  expect(root.querySelector(".sidebar:not(.sheet)")).not.toBeNull();
  act(() => { attachStage(); });
  expect(shell().classList.contains("rail")).toBe(true);
});

it("opens an app from the strip through openOnStage, which attaches the full shell", () => {
  act(() => { enterStrip(); });
  const btn = root.querySelector<HTMLButtonElement>('.sidebar button.app-btn[aria-label="Notes"]');
  expect(btn, "the strip lists the installed app").not.toBeNull();
  vi.mocked(openOnStage).mockClear();
  act(() => btn!.click());
  expect(openOnStage).toHaveBeenCalledTimes(1);
  expect(stageRequested.value).toBe("full-shell");
  expect(shellStageMode.value).toBe("full-shell");
  expect(shell().dataset.stage).toBe("full-shell");
  expect(layout.value.items.some((i) => i.appId === APP)).toBe(true);
  expect(root.querySelector('button[aria-label="Show the rest of the window"]')).toBeNull();
});

it("leaves the strip from its own button", () => {
  act(() => { enterStrip(); });
  act(() => root.querySelector<HTMLButtonElement>('button[aria-label="Show the rest of the window"]')!.click());
  expect(shell().dataset.stage).toBe("full-shell");
});

it("attaches the stage when a pane appears some other way while only the strip shows", () => {
  act(() => { enterStrip(); });
  act(() => { layout.value = { mode: 1, items: [item("a")] } as ShellLayout; });
  expect(shell().dataset.stage).toBe("full-shell");
});

it("Mod+Shift+F fills the window with the focused view, and SkinExit returns to the full shell", () => {
  act(() => { layout.value = { mode: 1, items: [item("a")] } as ShellLayout; focusedId.value = "a"; });
  skinKey();
  expect(shell().dataset.stage).toBe("full-skin");
  expect(shell().dataset.skin).toBe("view");
  expect(skinTarget.value).toEqual({ kind: "view", id: "a" });
  expect(root.querySelector(".sidebar")).toBeNull();
  expect(root.querySelector(".skin-edge")).not.toBeNull();
  const exit = root.querySelector<HTMLButtonElement>(".skin-exit button")!;
  expect(exit.textContent).toContain("Exit full window");
  act(() => exit.click());
  expect(shell().dataset.stage).toBe("full-shell");
  expect(shell().hasAttribute("data-skin")).toBe(false);
  expect(skinTarget.value).toBeNull();
  expect(root.querySelector(".skin-exit")).toBeNull();
  expect(root.querySelector(".sidebar")).not.toBeNull();
});

it("the same key ends the skin, and a skin entered from the strip goes back to the strip", () => {
  act(() => { layout.value = { mode: 1, items: [item("a")] } as ShellLayout; focusedId.value = "a"; });
  act(() => { enterStrip(); });
  expect(shell().dataset.stage).toBe("launcher-strip");
  skinKey();
  expect(shell().dataset.stage).toBe("full-skin");
  expect(shell().dataset.skin).toBe("view");
  skinKey();
  expect(shell().dataset.stage).toBe("launcher-strip");
  skinKey();
  act(() => root.querySelector<HTMLButtonElement>(".skin-exit button")!.click());
  expect(shell().dataset.stage).toBe("launcher-strip");
});

it("does nothing without a focused view, and ends the skin when its view closes", () => {
  skinKey();
  expect(shell().dataset.stage).toBe("full-shell");
  act(() => { layout.value = { mode: 1, items: [item("a")] } as ShellLayout; focusedId.value = "a"; });
  skinKey();
  expect(shell().dataset.stage).toBe("full-skin");
  act(() => { layout.value = empty(); focusedId.value = null; });
  expect(shell().dataset.stage).toBe("full-shell");
  expect(root.querySelector(".skin-exit")).toBeNull();
});

it("leaves the key alone in a single-surface layout mode", () => {
  act(() => { layout.value = { mode: 1, items: [item("a")] } as ShellLayout; focusedId.value = "a"; layoutMode.value = "browser"; });
  skinKey();
  expect(stageRequested.value).toBe("full-shell");
  expect(root.querySelector(".skin-exit")).toBeNull();
  expect(shell().hasAttribute("data-skin")).toBe(false);
});

it("mounts both live regions in every stage, and they carry what is announced", async () => {
  const regions = () => ({ polite: root.querySelector<HTMLElement>('[data-live="polite"]'), assertive: root.querySelector<HTMLElement>('[data-live="assertive"]') });
  const check = () => {
    const { polite, assertive } = regions();
    expect(polite?.getAttribute("role")).toBe("status");
    expect(polite?.getAttribute("aria-live")).toBe("polite");
    expect(polite?.getAttribute("aria-atomic")).toBe("true");
    expect(assertive?.getAttribute("role")).toBe("alert");
    expect(assertive?.getAttribute("aria-live")).toBe("assertive");
    expect(root.querySelectorAll("[data-live]").length).toBe(2);
  };
  check();
  const before = regions().polite;
  act(() => { enterStrip(); });
  check();
  expect(regions().polite, "the region is the same node: a remounted live region is not read").toBe(before);
  act(() => { layout.value = { mode: 1, items: [item("a")] } as ShellLayout; focusedId.value = "a"; });
  skinKey();
  check();
  expect(regions().polite).toBe(before);
  vi.useFakeTimers();
  try {
    act(() => { announce("Pane moved left."); });
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    expect(regions().polite?.textContent).toBe("Pane moved left.");
  } finally { vi.useRealTimers(); }
});

const stageMessages = (post: ReturnType<typeof vi.fn>) => post.mock.calls.map((c) => JSON.parse(c[0] as string)).filter((m) => m.op === "stage");

it("does not ask the desktop for the strip in full screen, and asks once when full screen ends", () => {
  const post = vi.fn();
  (window as { ipc?: unknown }).ipc = { postMessage: post };
  act(() => { stageHostResize.value = true; receiveFullScreen(true); });
  expect(fullScreen.value).toBe(true);
  act(() => { enterStrip(); });
  expect(stageMessages(post)).toEqual([]);
  act(() => { receiveFullScreen(false); });
  expect(stageMessages(post)).toEqual([{ type: "window", op: "stage", value: "strip", width: STRIP_WIDTH }]);
});

it("does not ask the desktop for the full stage in full screen, and asks once when full screen ends", () => {
  const post = vi.fn();
  (window as { ipc?: unknown }).ipc = { postMessage: post };
  act(() => { stageHostResize.value = true; enterStrip(); });
  expect(stageMessages(post)).toHaveLength(1);
  post.mockClear();
  act(() => { receiveFullScreen(true); attachStage(); });
  expect(stageMessages(post)).toEqual([]);
  act(() => { receiveFullScreen(false); });
  expect(stageMessages(post)).toEqual([{ type: "window", op: "stage", value: "full" }]);
});
