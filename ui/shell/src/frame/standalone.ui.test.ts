// @vitest-environment happy-dom
// Fledge (Labs; docs/design/fledge.md): the standalone window wears Mini's own window chrome. Its satellite takes the window
// ops and the appearance (state/windowOps.ts) and nothing else of the desktop's; the bar drags the window on macOS and
// Windows, keeps the traffic lights' corner on macOS (given back in full screen), and ends in the caption buttons on Windows.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";

vi.mock("./Panes", () => ({ Panes: () => null, isInteracting: () => false, ViewBody: () => null, PaneHeader: () => null, dropHoverSignal: { value: null } }));
vi.mock("./layer/FrameLayer", () => ({ FrameLayer: () => null }));
vi.mock("./FrameOverlays", () => ({ Overlays: () => null }));

import { StandaloneWindow, wireStandaloneChrome } from "./Standalone";
import { isStandaloneSatellite, postWindowOp, windowChromePlatform } from "../state/windowOps";
import { closeThisWindow, isDesktop } from "../state/popWindows";
import { fullScreen, receiveFullScreen, resetFullScreenForTest, sizeSaysFullScreen } from "../state/fullScreen";
import { apps, layout, themePref } from "../state/store";

const NOTES = "dev.mini.notes";
const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("missing"); return v; };
const W = window as unknown as Record<string, unknown>;
const postMessage = vi.fn();
const sent = () => postMessage.mock.calls.map((c) => JSON.parse(c[0] as string) as Record<string, unknown>);

/** A satellite's window, as its init script describes it. */
const standalone = (platform: string) => {
  W.__MINI__ = Object.freeze({ token: "msh_t", hostUrl: "http://127.0.0.1:7410", desktop: false, platform, standalone: Object.freeze({ appId: NOTES, name: "Notes" }) });
  W.ipc = { postMessage };
};
const desktop = (platform: string) => { W.__MINI__ = { token: "msh_t", desktop: true, platform }; W.ipc = { postMessage }; };
const browser = () => { W.__MINI__ = { token: "msh_t", desktop: false }; delete W.ipc; };

let root: HTMLElement;
beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  postMessage.mockReset();
  resetFullScreenForTest();
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => {
  act(() => render(null, root)); root.remove();
  delete W.__MINI__; delete W.ipc;
  resetFullScreenForTest();
  vi.unstubAllGlobals();
});

describe("postWindowOp", () => {
  it("reaches the satellite in a standalone window, with the window ops and the appearance only", () => {
    standalone("macos");
    expect(isStandaloneSatellite()).toBe(true);
    expect(isDesktop()).toBe(false); // no desktop services
    for (const op of ["startDrag", "titleDoubleClick", "minimize", "zoom", "close"] as const) expect(postWindowOp(op)).toBe(true);
    expect(postWindowOp("appearance", "dark")).toBe(true);
    expect(postWindowOp("moveBack" as never)).toBe(false);
    expect(postWindowOp("appearance", "sepia" as never)).toBe(false);
    expect(sent()).toEqual([
      { type: "window", op: "startDrag" }, { type: "window", op: "titleDoubleClick" }, { type: "window", op: "minimize" },
      { type: "window", op: "zoom" }, { type: "window", op: "close" }, { type: "window", op: "appearance", value: "dark" },
    ]);
  });

  it("still reaches Mini's desktop, and nothing in a browser or a window that only claims to stand alone", () => {
    desktop("windows");
    expect(postWindowOp("minimize")).toBe(true);
    browser();
    expect(postWindowOp("minimize")).toBe(false);
    expect(windowChromePlatform()).toBeUndefined();
    W.__MINI__ = { desktop: false, platform: "macos", standalone: { appId: NOTES } }; // no line to a satellite
    expect(postWindowOp("close")).toBe(false);
    expect(sent()).toEqual([{ type: "window", op: "minimize" }]);
  });

  it("closes a standalone window through its satellite", () => {
    standalone("windows");
    const close = vi.spyOn(window, "close").mockImplementation(() => {});
    closeThisWindow();
    expect(sent()).toEqual([{ type: "window", op: "close" }]);
    expect(close).not.toHaveBeenCalled();
  });
});

describe("the standalone window's bar", () => {
  const bar = () => must(root.querySelector<HTMLElement>(".pop.standalone .pop-bar"));
  const show = () => {
    vi.stubGlobal("screen", { width: 3000, height: 2000, availWidth: 3000, availHeight: 1970 }); // a window, not full screen
    apps.value = [{ id: NOTES, enabled: true, manifest: { id: NOTES, name: "Notes", views: [{ id: "main", slots: ["pane"] }] } } as never];
    layout.value = { mode: 1, items: [{ id: "v_a", appId: NOTES, viewId: "main", slot: "pane" }] } as never;
    act(() => render(h(StandaloneWindow, {}), root));
  };

  it("drags the window on macOS through the satellite, and not from Back to Mini", () => {
    standalone("macos");
    show();
    bar().dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
    must(bar().querySelector(".app")).dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
    expect(sent()).toContainEqual({ type: "window", op: "startDrag" });
    const before = postMessage.mock.calls.length;
    must(bar().querySelector(".sa-back")).dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
    expect(postMessage.mock.calls.length).toBe(before);
    // A double press does what the system's setting says (the satellite reads it).
    bar().dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, detail: 2 }));
    expect(sent().at(-1)).toEqual({ type: "window", op: "titleDoubleClick" });
  });

  it("does not ask a Linux satellite to drag: the window manager's frame does", () => {
    standalone("linux");
    show();
    postMessage.mockReset();
    bar().dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
    expect(sent().filter((m) => m.op === "startDrag")).toEqual([]);
  });

  it("keeps the traffic lights' corner on macOS, and gives it back in full screen", () => {
    standalone("macos");
    show();
    expect(bar().hasAttribute("data-traffic")).toBe(true);
    expect(document.querySelector(".win-caption, .win-room")).toBeNull();
    act(() => { receiveFullScreen(true); });
    expect(bar().hasAttribute("data-traffic")).toBe(false);
    act(() => { receiveFullScreen(false); });
    expect(bar().hasAttribute("data-traffic")).toBe(true);
  });

  it("ends in the caption buttons on Windows, which reach the satellite", () => {
    standalone("windows");
    show();
    expect(bar().hasAttribute("data-traffic")).toBe(false);
    expect(must(bar().lastElementChild).matches(".win-room")).toBe(true);
    const caption = must(document.querySelector<HTMLElement>(".win-caption"));
    postMessage.mockReset();
    act(() => { must(caption.querySelector<HTMLButtonElement>('[aria-label="Minimize"]')).click(); });
    act(() => { must(caption.querySelector<HTMLButtonElement>('[aria-label="Maximize"]')).click(); });
    expect(sent()).toEqual([{ type: "window", op: "minimize" }, { type: "window", op: "zoom" }]);
  });

  it("is a plain toolbar on Linux, and Back to Mini is a named button", () => {
    standalone("linux");
    show();
    expect(bar().hasAttribute("data-traffic")).toBe(false);
    expect(document.querySelector(".win-caption, .win-room")).toBeNull();
    const back = must(bar().querySelector<HTMLButtonElement>("button.sa-back"));
    expect(back.textContent).toContain("Back to Mini");
    expect(back.disabled).toBe(false);
  });
});

describe("wireStandaloneChrome", () => {
  it("tells the satellite Mini's light or dark, and follows a change", () => {
    standalone("macos");
    const was = themePref.peek();
    themePref.value = "light";
    const stop = wireStandaloneChrome();
    themePref.value = "dark";
    stop();
    themePref.value = "light";
    expect(sent().filter((m) => m.op === "appearance")).toEqual([{ type: "window", op: "appearance", value: "light" }, { type: "window", op: "appearance", value: "dark" }]);
    themePref.value = was;
  });

  it("does nothing outside a standalone window", () => {
    desktop("macos");
    wireStandaloneChrome()();
    browser();
    wireStandaloneChrome()();
    expect(postMessage).not.toHaveBeenCalled();
  });

  it("guesses full screen from the window's size on macOS until the satellite reports it", () => {
    standalone("macos");
    const saved = { w: Object.getOwnPropertyDescriptor(window, "innerWidth"), h: Object.getOwnPropertyDescriptor(window, "innerHeight") };
    vi.stubGlobal("screen", { width: 1512, height: 982, availWidth: 1512, availHeight: 944 });
    Object.defineProperty(window, "innerWidth", { value: 1512, configurable: true });
    Object.defineProperty(window, "innerHeight", { value: 944, configurable: true }); // zoomed: stops at the menu bar
    const stop = wireStandaloneChrome();
    expect(fullScreen.value).toBe(false);
    Object.defineProperty(window, "innerHeight", { value: 982, configurable: true });
    window.dispatchEvent(new Event("resize"));
    expect(fullScreen.value).toBe(true);
    expect(document.documentElement.classList.contains("mini-fullscreen")).toBe(true);
    receiveFullScreen(false); // the satellite's word wins from now on
    window.dispatchEvent(new Event("resize"));
    expect(fullScreen.value).toBe(false);
    stop();
    for (const [k, d] of [["innerWidth", saved.w], ["innerHeight", saved.h]] as const) {
      if (d) Object.defineProperty(window, k, d); else delete (window as unknown as Record<string, unknown>)[k];
    }
  });

  it("reads a window as tall as its screen as full screen", () => {
    const screen = { width: 1440, height: 900 } as Screen;
    expect(sizeSaysFullScreen({ innerWidth: 1440, innerHeight: 900, screen })).toBe(true);
    expect(sizeSaysFullScreen({ innerWidth: 1440, innerHeight: 875, screen })).toBe(false);
    expect(sizeSaysFullScreen({ innerWidth: 0, innerHeight: 0, screen: { width: 0, height: 0 } as Screen })).toBe(false);
  });
});
