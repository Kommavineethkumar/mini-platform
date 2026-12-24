import { describe, expect, it } from "vitest";
import { judge, parseAccelerator, shortcutLabel } from "../src/shortcut";

// The Voice shortcut in words: the key a Windows keyboard prints is Enter, and it has no Option key.
describe("the talk shortcut's words", () => {
  it("says Enter on Windows and Linux, Return on a Mac", () => {
    expect(shortcutLabel("Mod+Shift+Enter", "windows")).toBe("Ctrl+Shift+Enter");
    expect(shortcutLabel("Mod+Shift+Enter", "linux")).toBe("Ctrl+Shift+Enter");
    expect(shortcutLabel("Mod+Shift+Enter", "mac")).toBe("⇧⌘Return");
  });
  it("names the modifiers this keyboard has", () => {
    const warn = (p: "windows" | "mac") => { const v = judge(parseAccelerator("Shift+KeyM", p === "mac"), p); return v.ok ? v.warn : v.reason; };
    expect(warn("windows")).toBe("With only Shift held this key can type a character. Add Ctrl or Alt.");
    expect(warn("mac")).toBe("With only Shift or Option held this key can type a character. Add Ctrl or the system key.");
    const bare = judge(parseAccelerator("KeyM", false), "windows");
    expect(bare.ok ? "" : bare.reason).toContain("the Windows key");
  });
});
