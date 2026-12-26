// An app that uses the SDK without the kit gets Shift+Tab named "Tab" too (WebKitGTK calls it "Unidentified").
import { afterEach, expect, it, vi } from "vitest";
import { createMini } from "../src/mini";

afterEach(() => { vi.unstubAllGlobals(); });

it("createMini names Shift+Tab before the app adds a key listener, once per window", () => {
  const win = new EventTarget();
  const add = vi.spyOn(win, "addEventListener");
  vi.stubGlobal("window", win);
  createMini(); createMini();
  expect(add.mock.calls.filter(([t]) => t === "keydown")).toHaveLength(1);
  let key = "";
  win.addEventListener("keydown", (e) => { key = (e as KeyboardEvent).key; }, true);
  win.dispatchEvent(Object.assign(new Event("keydown"), { key: "Unidentified", code: "Tab", keyCode: 9, shiftKey: true }));
  expect(key).toBe("Tab");
});
