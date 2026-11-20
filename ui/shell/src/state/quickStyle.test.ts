// @vitest-environment happy-dom
// The Look panel's open state (state/quickStyle.ts): open, close and toggle; never while the layout editor is on or Mini is
// locked, and it closes when either starts; ⌘⇧L on a Mac, Ctrl+Shift+L elsewhere.
import { afterEach, describe, expect, it } from "vitest";
import { FRAME_KEY_GAP_MS, closeQuickStyle, isQuickStyleKey, openQuickStyle, quickStyleBlocked, quickStyleOpen, toggleQuickStyle, toggleQuickStyleFromFrame } from "./quickStyle";
import { phase } from "./layoutEdit";
import { protection } from "./lock";

const locked = { state: "locked" } as never;
afterEach(() => { phase.value = "off"; protection.value = null; closeQuickStyle(); });

describe("a forwarded key from an app frame", () => {
  it("toggles once per press: a toggle right after another one (a menu hit for the same press) is dropped", () => {
    const t = Date.now();
    toggleQuickStyle(); // the native menu's `quickStyle.toggle`
    expect(quickStyleOpen.value).toBe(true);
    expect(toggleQuickStyleFromFrame(t + 20)).toBe(false); // the forwarded copy of the same press
    expect(quickStyleOpen.value).toBe(true);
    expect(toggleQuickStyleFromFrame(t + FRAME_KEY_GAP_MS + 50)).toBe(true); // a later press closes it
    expect(quickStyleOpen.value).toBe(false);
    expect(toggleQuickStyleFromFrame(Date.now() + FRAME_KEY_GAP_MS + 50)).toBe(true); // and opens it again
    expect(quickStyleOpen.value).toBe(true);
  });
  it("does nothing while the layout editor is on", () => {
    phase.value = "editing";
    expect(toggleQuickStyleFromFrame(Date.now() + 1000)).toBe(false);
    expect(quickStyleOpen.value).toBe(false);
  });
});

describe("open state", () => {
  it("opens, toggles and closes", () => {
    expect(quickStyleOpen.value).toBe(false);
    expect(openQuickStyle()).toBe(true);
    expect(quickStyleOpen.value).toBe(true);
    expect(toggleQuickStyle()).toBe(true);
    expect(quickStyleOpen.value).toBe(false);
    expect(toggleQuickStyle()).toBe(true);
    expect(quickStyleOpen.value).toBe(true);
    closeQuickStyle();
    expect(quickStyleOpen.value).toBe(false);
  });

  it("does nothing while the layout editor is on, and closes when it starts", () => {
    openQuickStyle();
    phase.value = "scope";
    expect(quickStyleOpen.value).toBe(false);
    expect(quickStyleBlocked()).toBe(true);
    expect(toggleQuickStyle()).toBe(false);
    expect(openQuickStyle()).toBe(false);
    expect(quickStyleOpen.value).toBe(false);
    phase.value = "off";
    expect(openQuickStyle()).toBe(true);
  });

  it("does nothing while Mini is locked, and closes when it locks", () => {
    openQuickStyle();
    protection.value = locked;
    expect(quickStyleOpen.value).toBe(false);
    expect(toggleQuickStyle()).toBe(false);
    protection.value = { state: "unlocked" } as never;
    expect(toggleQuickStyle()).toBe(true);
  });
});

describe("the shortcut", () => {
  const k = (o: Partial<KeyboardEvent>) => ({ key: "L", code: "KeyL", metaKey: false, ctrlKey: false, shiftKey: true, altKey: false, ...o });
  it("is ⌘⇧L on a Mac and Ctrl+Shift+L elsewhere, by key or physical key", () => {
    expect(isQuickStyleKey(k({ metaKey: true }), true)).toBe(true);
    expect(isQuickStyleKey(k({ ctrlKey: true }), false)).toBe(true);
    expect(isQuickStyleKey(k({ ctrlKey: true, key: "Д" }), false)).toBe(true); // another layout, same key
    expect(isQuickStyleKey(k({ ctrlKey: true }), true)).toBe(false);
    expect(isQuickStyleKey(k({ metaKey: true }), false)).toBe(false);
    expect(isQuickStyleKey(k({ metaKey: true, shiftKey: false, key: "l" }), true)).toBe(false); // ⌘L is the Browser's address bar
    expect(isQuickStyleKey(k({ metaKey: true, altKey: true }), true)).toBe(false);
    expect(isQuickStyleKey(k({ metaKey: true, key: "E", code: "KeyE" }), true)).toBe(false);
  });
});
