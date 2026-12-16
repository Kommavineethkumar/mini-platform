// @vitest-environment happy-dom
// Full screen from the shell (state/fullScreen.ts): the request goes to the desktop as one boolean, and the shell's own
// state only ever changes when the desktop reports the window's real state.
import { afterEach, describe, expect, it, vi } from "vitest";
import { fullScreen, fullScreenAvailable, isFullScreenKey, receiveFullScreen, requestFullScreen } from "./fullScreen";

const posted = vi.fn();
const desktop = (platform: "macos" | "windows" | "linux") => {
  vi.stubGlobal("__MINI__", { token: "msh_test", desktop: true, platform, windowId: "main" });
  vi.stubGlobal("ipc", { postMessage: posted });
};
const f11 = (m: Partial<KeyboardEvent> = {}) => ({ key: "F11", ctrlKey: false, altKey: false, shiftKey: false, metaKey: false, repeat: false, isComposing: false, defaultPrevented: false, ...m }) as KeyboardEvent;

afterEach(() => { vi.unstubAllGlobals(); posted.mockReset(); receiveFullScreen(false); });

describe("requestFullScreen", () => {
  it("asks the desktop for an explicit boolean, never a toggle", () => {
    desktop("windows");
    expect(requestFullScreen(true)).toBe(true);
    expect(requestFullScreen(false)).toBe(true);
    expect(posted.mock.calls.map(([m]) => JSON.parse(m))).toEqual([
      { type: "window", op: "fullscreen", value: true },
      { type: "window", op: "fullscreen", value: false },
    ]);
  });
  it("does not change the shell's own state: only the desktop's report does", () => {
    desktop("linux");
    requestFullScreen(true);
    expect(fullScreen.value).toBe(false);
    receiveFullScreen(true);
    expect(fullScreen.value).toBe(true);
  });
  it("does nothing in a browser or without the desktop's channel", () => {
    expect(requestFullScreen(true)).toBe(false);
    vi.stubGlobal("__MINI__", { token: "t", desktop: true, platform: "windows", windowId: "main" });
    expect(requestFullScreen(true)).toBe(false);
  });
  it("survives a closing window", () => {
    vi.stubGlobal("__MINI__", { token: "t", desktop: true, platform: "windows", windowId: "main" });
    vi.stubGlobal("ipc", { postMessage: () => { throw new Error("closed"); } });
    expect(requestFullScreen(true)).toBe(false);
  });
});

describe("fullScreenAvailable", () => {
  it("is true on the desktop of every platform, and false in a browser", () => {
    expect(fullScreenAvailable(false)).toBe(false);
    for (const p of ["macos", "windows", "linux"] as const) { desktop(p); expect(fullScreenAvailable(false), p).toBe(true); }
  });
  it("is false in the launcher strip, which native full screen does not take", () => {
    desktop("windows");
    expect(fullScreenAvailable(true)).toBe(false);
  });
});

describe("isFullScreenKey", () => {
  it("is a bare F11 on Windows and Linux", () => {
    for (const p of ["windows", "linux"] as const) { desktop(p); expect(isFullScreenKey(f11()), p).toBe(true); }
  });
  it("is not claimed on a Mac, where the system uses F11, or in a browser", () => {
    desktop("macos");
    expect(isFullScreenKey(f11())).toBe(false);
    vi.unstubAllGlobals();
    expect(isFullScreenKey(f11())).toBe(false);
  });
  it("ignores held keys, other keys, modifiers, composing and keys already handled", () => {
    desktop("windows");
    for (const e of [f11({ repeat: true }), f11({ key: "F10" }), f11({ ctrlKey: true }), f11({ altKey: true }), f11({ shiftKey: true }), f11({ metaKey: true }), f11({ isComposing: true }), f11({ defaultPrevented: true })]) {
      expect(isFullScreenKey(e)).toBe(false);
    }
  });
});
