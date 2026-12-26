// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { KEY_BACK_MS, receiveWindowKey, windowKey } from "./windowKey";
import { receiveGlanceWatch } from "./desktopBridge";

describe("windowKey: the desktop tells the shell whether its window is key", () => {
  afterEach(() => { receiveWindowKey(true); });

  it("starts key, with no class: a browser or a shell that was never told keeps its chrome", () => {
    expect(windowKey.value).toBe(true);
    expect(document.documentElement.classList.contains("mini-inactive")).toBe(false);
  });
  it("marks <html> while the window is not key and clears it when it is key again", () => {
    expect(receiveWindowKey(false)).toBe(true);
    expect(windowKey.value).toBe(false);
    expect(document.documentElement.classList.contains("mini-inactive")).toBe(true);
    expect(receiveWindowKey(true)).toBe(true);
    expect(document.documentElement.classList.contains("mini-inactive")).toBe(false);
  });
  it("refuses anything but a boolean and changes nothing", () => {
    receiveWindowKey(false);
    for (const v of ["false", 0, null, undefined, {}]) expect(receiveWindowKey(v)).toBe(false);
    expect(windowKey.value).toBe(false);
    expect(document.documentElement.classList.contains("mini-inactive")).toBe(true);
  });

  it("does not dim for Mini's own menu bar window, and dims once the person went from there to another app", () => {
    vi.useFakeTimers();
    try {
      const dim = () => document.documentElement.classList.contains("mini-inactive");
      // The desktop shows the window, says so, and then that this one is not key.
      receiveGlanceWatch({ open: true }); receiveWindowKey(false);
      expect(dim()).toBe(false);
      // Closed, and this window is key again a moment later.
      receiveGlanceWatch({ open: false }); receiveWindowKey(true); vi.advanceTimersByTime(KEY_BACK_MS * 2);
      expect(dim()).toBe(false);
      // Closed by a click in another app: nobody says that this one is key again.
      receiveGlanceWatch({ open: true }); receiveWindowKey(false);
      receiveGlanceWatch({ open: false }); vi.advanceTimersByTime(KEY_BACK_MS + 1);
      expect(dim()).toBe(true);
      // Opened from another app, it does not light this one up.
      receiveGlanceWatch({ open: true });
      expect(dim()).toBe(true);
    } finally { receiveGlanceWatch({ open: false }); vi.useRealTimers(); }
  });
});
