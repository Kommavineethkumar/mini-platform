import { afterEach, describe, expect, it } from "vitest";
import { formatShortcut, isApplePlatform, keyNow, shortcutTitle } from "./platform";

const g = globalThis as { __miniMovedKeys?: [string, string | null][] };
afterEach(() => { delete g.__miniMovedKeys; });

describe("a shortcut the person moved", () => {
  it("is written where it is now, however it was spelt", () => {
    g.__miniMovedKeys = [["Mod+E", "Mod+Shift+Y"], ["Mod+Alt+ArrowUp", "F3"], ["C", "N"], ["Mod+P", null]];
    const y = isApplePlatform() ? "⇧⌘Y" : "Ctrl+Shift+Y";
    expect(formatShortcut("Mod+E")).toBe(y);
    expect(formatShortcut("mod+e")).toBe(y);
    expect(formatShortcut("Alt+Mod+Up")).toBe("F3");
    expect(shortcutTitle("Print", "Mod+P")).toBe("Print (no key)");
    expect([keyNow("C"), keyNow("J"), keyNow("↑")]).toEqual(["N", "J", "↑"]);
  });
  it("reads the Mac's glyphs in any order, and leaves other platforms' words alone", () => {
    g.__miniMovedKeys = [["Mod+Shift+D", "Mod+J"]];
    expect(formatShortcut("Mod+Shift+D", isApplePlatform() ? "windows" : "mac")).toBe(isApplePlatform() ? "Ctrl+Shift+D" : "⇧⌘D");
    expect(keyNow("Ctrl+Shift+D", "other")).toBe(isApplePlatform() ? "Ctrl+Shift+D" : "Ctrl+J");
    expect(keyNow("⌘⇧D", "mac")).toBe("⌘J");
  });
  it("is the app's own with none moved", () => { expect(formatShortcut("Mod+E")).toBe(isApplePlatform() ? "⌘E" : "Ctrl+E"); });
});
