import { describe, expect, it } from "vitest";
import { shortcutFor, type KeyLike } from "../src/keys";

const k = (key: string, mods: Partial<KeyLike> = {}): KeyLike => ({ type: "keydown", key, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, ...mods });

describe("macOS shortcuts", () => {
  it("Cmd+K clears, Cmd+F finds, Cmd+G / Shift+Cmd+G step", () => {
    expect(shortcutFor(k("k", { metaKey: true }), "mac", false)).toBe("clear");
    expect(shortcutFor(k("f", { metaKey: true }), "mac", false)).toBe("find");
    expect(shortcutFor(k("g", { metaKey: true }), "mac", false)).toBe("findNext");
    expect(shortcutFor(k("G", { metaKey: true, shiftKey: true }), "mac", false)).toBe("findPrev");
  });
  it("Cmd+plus, Cmd+minus and Cmd+0 change the font size", () => {
    expect(shortcutFor(k("=", { metaKey: true }), "mac", false)).toBe("zoomIn");
    expect(shortcutFor(k("+", { metaKey: true, shiftKey: true }), "mac", false)).toBe("zoomIn");
    expect(shortcutFor(k("-", { metaKey: true }), "mac", false)).toBe("zoomOut");
    expect(shortcutFor(k("0", { metaKey: true }), "mac", false)).toBe("zoomReset");
  });
  it("Cmd+C copies only with a selection; Cmd+V is left to the paste event; Cmd+Shift+A asks the agent", () => {
    expect(shortcutFor(k("c", { metaKey: true }), "mac", true)).toBe("copy");
    expect(shortcutFor(k("c", { metaKey: true }), "mac", false)).toBeNull();
    expect(shortcutFor(k("v", { metaKey: true }), "mac", false)).toBeNull();
    expect(shortcutFor(k("A", { metaKey: true, shiftKey: true }), "mac", false)).toBe("askAgent");
  });
  it("leaves Control chords to the shell", () => {
    for (const key of ["c", "k", "f", "l", "a", "e", "r", "0", "-"]) expect(shortcutFor(k(key, { ctrlKey: true }), "mac", true)).toBeNull();
  });
  it("ignores Option chords, key repeats of other types and plain keys", () => {
    expect(shortcutFor(k("k", { metaKey: true, altKey: true }), "mac", false)).toBeNull();
    expect(shortcutFor({ ...k("k", { metaKey: true }), type: "keyup" }, "mac", false)).toBeNull();
    expect(shortcutFor(k("k"), "mac", false)).toBeNull();
  });
});

describe("Windows and Linux shortcuts", () => {
  it("use Ctrl+Shift so plain Ctrl+letter still reaches the shell", () => {
    expect(shortcutFor(k("K", { ctrlKey: true, shiftKey: true }), "linux", false)).toBe("clear");
    expect(shortcutFor(k("F", { ctrlKey: true, shiftKey: true }), "win", false)).toBe("find");
    expect(shortcutFor(k("C", { ctrlKey: true, shiftKey: true }), "linux", true)).toBe("copy");
    expect(shortcutFor(k("V", { ctrlKey: true, shiftKey: true }), "linux", false)).toBe("paste");
    expect(shortcutFor(k("+", { ctrlKey: true, shiftKey: true }), "linux", false)).toBe("zoomIn");
    expect(shortcutFor(k("_", { ctrlKey: true, shiftKey: true }), "linux", false)).toBe("zoomOut");
    expect(shortcutFor(k("A", { ctrlKey: true, shiftKey: true }), "linux", false)).toBe("askAgent");
    for (const key of ["c", "k", "f", "v", "a", "l", "r", "0"]) expect(shortcutFor(k(key, { ctrlKey: true }), "linux", true), `ctrl+${key}`).toBeNull();
  });
});

describe("command history shortcut", () => {
  it("is Ctrl+Alt+R on every OS, and plain Ctrl+R stays with the shell", () => {
    for (const os of ["mac", "win", "linux"] as const) {
      expect(shortcutFor(k("r", { ctrlKey: true, altKey: true }), os, false), os).toBe("history");
      expect(shortcutFor(k("r", { ctrlKey: true }), os, false), os).toBeNull();
      expect(shortcutFor(k("r", { ctrlKey: true, altKey: true, shiftKey: true }), os, false), os).toBeNull();
      expect(shortcutFor(k("r", { ctrlKey: true, altKey: true, metaKey: true }), os, false), os).toBeNull();
      expect(shortcutFor(k("r", { altKey: true }), os, false), os).toBeNull();
      expect(shortcutFor({ ...k("r", { ctrlKey: true, altKey: true }), type: "keyup" }, os, false), os).toBeNull();
    }
  });
});
