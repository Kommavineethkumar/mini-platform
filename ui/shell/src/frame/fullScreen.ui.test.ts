// @vitest-environment happy-dom
// The frame's keys for full screen and for AltGr: F11 on Windows and Linux (and not on a Mac), and AltGr typing left alone.
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";

vi.mock("./Panes", () => ({ Panes: () => null, isInteracting: () => false, ViewBody: () => null, PaneHeader: () => null, dropHoverSignal: { value: null } }));
vi.mock("./layer/FrameLayer", () => ({ FrameLayer: () => null }));
const ran: string[] = [];
vi.mock("./commandsLoader", () => ({ runCommandSoon: (n: string) => { ran.push(n); return true; }, loadCommands: async () => ({ PALETTE_COMMANDS: [], COMMANDS: {} }) }));

let root: HTMLElement | undefined;
function unmount() {
  if (root) { const el = root; root = undefined; act(() => render(null, el)); el.remove(); }
}
// The first load of the whole frame is most of the time here, on a busy machine more than a test has.
beforeAll(async () => { await import("./Frame"); vi.resetModules(); }, 120_000);
afterEach(() => {
  unmount();
  vi.unstubAllGlobals();
  vi.resetModules();
  ran.length = 0;
});

async function mountOn(platform: "macos" | "windows" | "linux" | undefined) {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  if (platform) {
    vi.stubGlobal("__MINI__", { token: "msh_test", hostUrl: "http://127.0.0.1:7410", desktop: true, platform, windowId: "main" });
    vi.stubGlobal("ipc", { postMessage: vi.fn() });
  }
  const { Frame } = await import("./Frame");
  const el = document.createElement("div");
  root = el;
  document.body.appendChild(el);
  act(() => render(h(Frame, {}), el));
  return { fullScreen: (await import("../state/fullScreen")).receiveFullScreen };
}

// happy-dom reports AltGraph whenever Alt is held; a real keyboard does only for the AltGr key.
function press(init: KeyboardEventInit, altGr = false): KeyboardEvent {
  const e = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
  Object.defineProperty(e, "getModifierState", { value: (m: string) => m === "AltGraph" && altGr });
  act(() => { document.body.dispatchEvent(e); });
  return e;
}

describe("F11", () => {
  it("toggles full screen on Windows and Linux, and the page does not get it", async () => {
    for (const platform of ["windows", "linux"] as const) {
      await mountOn(platform);
      const e = press({ key: "F11", code: "F11" });
      expect(e.defaultPrevented, platform).toBe(true);
      expect(ran, platform).toEqual(["toggleFullScreen"]);
      unmount(); vi.resetModules(); vi.unstubAllGlobals(); ran.length = 0;
    }
  }, 30_000);
  it("is left to the system on a Mac, and does nothing in a browser", async () => {
    for (const platform of ["macos", undefined] as const) {
      await mountOn(platform);
      const e = press({ key: "F11", code: "F11" });
      expect(e.defaultPrevented).toBe(false);
      expect(ran).toEqual([]);
      unmount(); vi.resetModules(); vi.unstubAllGlobals();
    }
  }, 30_000);
  it("is not a toggle while held, or with a modifier", async () => {
    await mountOn("windows");
    for (const init of [{ repeat: true }, { ctrlKey: true }, { shiftKey: true }, { altKey: true }]) {
      expect(press({ key: "F11", code: "F11", ...init }).defaultPrevented).toBe(false);
    }
    expect(ran).toEqual([]);
  }, 30_000);
  it("is also the way out of full screen", async () => {
    const { fullScreen } = await mountOn("windows");
    fullScreen(true);
    expect(press({ key: "F11", code: "F11" }).defaultPrevented).toBe(true);
    expect(ran).toEqual(["toggleFullScreen"]);
  }, 30_000);
});

describe("AltGr", () => {
  it("typing with AltGr+\\ does not peek at the sidebar or enter Focus mode, and is not cancelled", async () => {
    await mountOn("windows");
    const typed = press({ key: "\\", code: "Backslash", ctrlKey: true, altKey: true }, true);
    expect(typed.defaultPrevented).toBe(false);
    expect(ran).toEqual([]);
  }, 30_000);
  it("Ctrl+Alt+\\ without AltGr still peeks at the sidebar", async () => {
    await mountOn("linux");
    const e = press({ key: "\\", code: "Backslash", ctrlKey: true, altKey: true }, false);
    expect(e.defaultPrevented).toBe(true);
    expect(ran).toEqual(["peekSidebar"]);
  }, 30_000);
});
