// @vitest-environment happy-dom
// Flow TAB-27, the last step: with the sidebar hidden, the pointer at the window's edge slides it over the panes.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { readFileSync } from "node:fs";
import { Frame } from "./Frame";
import { peekSidebar } from "./focusMode";
import { sidebarCommand } from "./sidebar/commands";
import { apps, focusedId, hideSidebarOnCollapse, layout, sidebarCollapsed, sidebarHidden, sidebarHoverReveal, sidebarSheet, sidebarWidth, winW } from "../state/store";
import { layoutMode } from "../state/layoutModeModel";
import { presenting, shieldFromGlance } from "../state/audience";
import { protection } from "../state/lock";
import { edgeRevealBlocked, putPeekAway, sidebarPeeking } from "../state/sidebarPeek";
import { PEEK_DELAY_MS } from "../state/sidebarPeekModel";
import type { SbEntry } from "../state/sidebarModel";

vi.mock("./Panes", () => ({ Panes: () => null, isInteracting: () => false, ViewBody: () => null, PaneHeader: () => null, dropHoverSignal: { value: null } }));
vi.mock("./layer/FrameLayer", () => ({ FrameLayer: () => null }));

let root: HTMLElement;
let outside: HTMLButtonElement;
beforeEach(() => {
  vi.useFakeTimers(); vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {}))); vi.stubGlobal("innerWidth", 1400);
  winW.value = 1400; sidebarCollapsed.value = false; sidebarHidden.value = true; sidebarHoverReveal.value = true; sidebarSheet.value = false; sidebarWidth.value = 252;
  layoutMode.value = "shell"; presenting.value = false; shieldFromGlance.value = false; protection.value = null;
  outside = document.createElement("button"); outside.textContent = "Somewhere in a pane"; document.body.appendChild(outside); outside.focus();
  root = document.createElement("div"); document.body.appendChild(root); act(() => render(h(Frame, {}), root));
});
afterEach(() => {
  act(() => render(null, root)); root.remove(); outside.remove(); document.documentElement.removeAttribute("dir");
  sidebarHidden.value = false; sidebarHoverReveal.value = true; sidebarSheet.value = false; presenting.value = false; shieldFromGlance.value = false; protection.value = null;
  apps.value = []; layout.value = { mode: 1, items: [] }; focusedId.value = null;
  vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals();
});

const edge = () => root.querySelector<HTMLElement>(".sb-edge");
// Overlay mode keeps a closed, inert sheet mounted between peeks.
const sheet = () => root.querySelector<HTMLElement>(".shell > .sidebar.sheet, .sb-overlay-host.open > .sidebar.sheet");
function must<T>(x: T | null | undefined, what: string): T { if (x == null) throw new Error(`${what} is not on screen`); return x; }
const edgeEl = () => must(edge(), "the edge");
const sheetEl = () => must(sheet(), "the sheet");
function hoverEdge() { act(() => { edgeEl().dispatchEvent(new MouseEvent("mouseenter")); vi.advanceTimersByTime(PEEK_DELAY_MS); }); }

describe("edge reveal", () => {
  it("slides the hidden sidebar over the panes after a short rest, without a scrim and without taking focus", () => {
    expect(root.querySelector(".sidebar:not(.sheet)")).toBeNull();
    expect(edgeEl().getAttribute("aria-hidden")).toBe("true");
    act(() => { edgeEl().dispatchEvent(new MouseEvent("mouseenter")); vi.advanceTimersByTime(PEEK_DELAY_MS - 1); });
    expect(sheet()).toBeNull();
    act(() => { vi.advanceTimersByTime(1); });
    expect(sheet()).not.toBeNull();
    expect(sidebarPeeking.value).toBe(true);
    expect(root.querySelector(".sb-scrim")).toBeNull();
    expect(document.activeElement).toBe(outside);
    // An overlay: the sidebar stays hidden, so the panes keep their room.
    expect(sidebarHidden.value).toBe(true);
    expect(must(root.querySelector<HTMLElement>(".shell"), "the shell").style.getPropertyValue("--sbw")).toBe("0px");
  });

  it("does not reveal when the pointer passes by quickly", () => {
    act(() => { edgeEl().dispatchEvent(new MouseEvent("mouseenter")); vi.advanceTimersByTime(PEEK_DELAY_MS / 2); });
    act(() => { edgeEl().dispatchEvent(new MouseEvent("mouseleave", { relatedTarget: document.body })); vi.advanceTimersByTime(PEEK_DELAY_MS * 3); });
    expect(sheet()).toBeNull();
  });

  it("goes away when the pointer moves away", () => {
    hoverEdge();
    act(() => { edge()?.dispatchEvent(new MouseEvent("mouseleave", { relatedTarget: sheet() })); sheetEl().dispatchEvent(new MouseEvent("mouseenter")); });
    expect(sheet()).not.toBeNull();
    act(() => { sheetEl().dispatchEvent(new MouseEvent("mouseleave", { relatedTarget: document.body })); });
    expect(sheet()).toBeNull();
    expect(sidebarPeeking.value).toBe(false);
  });

  it("goes away on Escape while focus stays outside it", () => {
    hoverEdge();
    act(() => { outside.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(sheet()).toBeNull();
    expect(document.activeElement).toBe(outside);
  });

  it("reveals at once on a press of the edge, keeping focus where it was", () => {
    const down = new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 });
    act(() => { edgeEl().dispatchEvent(down); });
    expect(down.defaultPrevented).toBe(true);
    expect(sheet()).not.toBeNull();
    expect(document.activeElement).toBe(outside);
    act(() => { vi.advanceTimersByTime(PEEK_DELAY_MS * 2); });
    expect(sheet()).not.toBeNull();
  });

  it("ignores a right-button press", () => {
    act(() => { edgeEl().dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 2 })); });
    expect(sheet()).toBeNull();
  });
});

describe("picking a row", () => {
  it("puts a pointer peek away, but not a sheet opened on purpose", () => {
    hoverEdge();
    act(() => putPeekAway());
    expect(sheet()).toBeNull();
    act(() => { sidebarSheet.value = true; });
    expect(sidebarPeeking.value).toBe(false);
    act(() => putPeekAway());
    expect(sheet()).not.toBeNull();
  });

  it("activating a row from the peek closes it", async () => {
    apps.value = [{ id: "browser", enabled: true, scope: { kind: "local" }, manifest: { name: "Browser", capabilities: [], views: [{ id: "main" }] } } as never];
    layout.value = { mode: 1, items: [{ id: "browser-view", appId: "browser", viewId: "main", slot: "pane" }] };
    hoverEdge();
    const entry = { appId: "browser", id: "a", kind: "tab", title: "A tab" } as SbEntry;
    await act(async () => { await sidebarCommand(entry, "activate"); });
    expect(sheet()).toBeNull();
    expect(focusedId.value).toBe("browser-view");
  });
});

describe("in a window too narrow for the sidebar beside the page", () => {
  beforeEach(() => { act(() => { sidebarHidden.value = false; hideSidebarOnCollapse.value = true; winW.value = 1000; }); });

  it("reveals from the edge as well, although nobody hid it", () => {
    expect(root.querySelector(".sidebar:not(.sheet)")).toBeNull();
    hoverEdge();
    expect(sheet()).not.toBeNull();
    act(() => { edgeEl().dispatchEvent(new MouseEvent("mouseleave", { relatedTarget: document.body })); });
    expect(sheet()).toBeNull();
  });

  it("has no edge while the sidebar is a rail of icons, which reveals it itself", () => {
    act(() => { hideSidebarOnCollapse.value = false; });
    expect(root.querySelector(".sidebar.rail")).not.toBeNull();
    expect(edge()).toBeNull();
    hideSidebarOnCollapse.value = true;
  });

  it("puts a sheet opened on purpose away once a row of the app in front is picked, so the page is not covered", async () => {
    apps.value = [{ id: "browser", enabled: true, scope: { kind: "local" }, manifest: { name: "Browser", capabilities: [], views: [{ id: "main" }] } } as never];
    layout.value = { mode: 1, items: [{ id: "browser-view", appId: "browser", viewId: "main", slot: "pane" }] };
    act(() => { sidebarSheet.value = true; });
    expect(sidebarPeeking.value).toBe(false);
    await act(async () => { await sidebarCommand({ appId: "browser", id: "a", kind: "tab", title: "A tab" } as SbEntry, "activate"); });
    expect(sheet()).toBeNull();
  });
});

describe("when it is off", () => {
  for (const [name, set] of [
    ["the setting is off", () => { sidebarHoverReveal.value = false; }],
    ["presenting", () => { presenting.value = true; }],
    ["locked", () => { protection.value = { state: "locked" } as never; }],
    ["Glance-safe shields the window", () => { shieldFromGlance.value = true; }],
  ] as const) {
    it(`has no edge and puts an open peek away while ${name}`, () => {
      hoverEdge();
      expect(sheet()).not.toBeNull();
      act(set);
      expect(edgeRevealBlocked.value).not.toBeNull();
      expect(sheet()).toBeNull();
      expect(edge()).toBeNull();
    });
  }

  it("stops a reveal already on its way", () => {
    act(() => { edgeEl().dispatchEvent(new MouseEvent("mouseenter")); vi.advanceTimersByTime(PEEK_DELAY_MS / 2); });
    act(() => { presenting.value = true; vi.advanceTimersByTime(PEEK_DELAY_MS * 2); });
    expect(sheet()).toBeNull();
  });

  it("keeps the keyboard shortcut working while presenting", () => {
    act(() => { presenting.value = true; });
    act(() => peekSidebar());
    expect(sheet()).not.toBeNull();
    expect(sidebarPeeking.value).toBe(false);
  });

  it("does not peek from the rail while presenting", () => {
    act(() => { sidebarHidden.value = false; sidebarCollapsed.value = true; presenting.value = true; });
    act(() => { must(root.querySelector<HTMLElement>(".sidebar.rail"), "the rail").dispatchEvent(new MouseEvent("mouseenter")); vi.advanceTimersByTime(PEEK_DELAY_MS * 2); });
    expect(sheet()).toBeNull();
  });

  it("comes back when the block lifts", () => {
    act(() => { presenting.value = true; });
    expect(edge()).toBeNull();
    act(() => { presenting.value = false; });
    hoverEdge();
    expect(sheet()).not.toBeNull();
  });
});

describe("right to left", () => {
  it("reveals from the right edge and slides in from that side", () => {
    act(() => { document.documentElement.setAttribute("dir", "rtl"); sidebarHidden.value = false; });
    act(() => { sidebarHidden.value = true; });
    expect(edgeEl().getAttribute("data-edge")).toBe("right");
    hoverEdge();
    expect(sheetEl().getAttribute("data-edge")).toBe("right");
  });

  it("uses the left edge otherwise", () => {
    expect(edgeEl().getAttribute("data-edge")).toBe("left");
    hoverEdge();
    expect(sheetEl().getAttribute("data-edge")).toBe("left");
  });

  it("a sheet opened on purpose is not tagged as a peek", () => {
    act(() => peekSidebar());
    expect(sheetEl().hasAttribute("data-edge")).toBe(false);
  });
});

it("the stylesheet puts the right edge on the right and keeps reduced motion to a fade", () => {
  const css = readFileSync("src/sidebar.css", "utf8");
  expect(css).toContain('.sb-edge[data-edge="right"] { left: auto; right: 0; }');
  expect(css).toMatch(/\.sidebar\.sheet\[data-edge="right"\] \{[^}]*right: calc\(8px \+ var\(--safe-right, 0px\)\); animation-name: sb-in-end; \}/);
  // The reduced-motion rules outrank the slide from the right (more specific), so a peek only fades in.
  expect(css).toContain(':root[data-motion="reduced"] .sidebar.sheet, :root[data-motion="reduced"] .sb-onscreen { animation-name: mini-fade; }');
});
