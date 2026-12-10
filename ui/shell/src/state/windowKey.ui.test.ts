// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from "vitest";
import { receiveWindowKey, windowKey } from "./windowKey";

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
});
