import { describe, expect, it } from "vitest";
import { shortcutFor, shortcutLabel, type KeyLike } from "../src/keys";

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
    // Terminal or Chat for the focused pane: Ctrl+Shift+M here, ⌘⇧M on a Mac.
    expect(shortcutFor(k("M", { ctrlKey: true, shiftKey: true }), "linux", false)).toBe("chatView");
    expect(shortcutFor(k("M", { metaKey: true, shiftKey: true }), "mac", false)).toBe("chatView");
    expect(shortcutFor(k("m", { metaKey: true }), "mac", false)).toBeNull();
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

describe("tab, split and integration shortcuts", () => {
  it("macOS: Cmd+T/D/W, Cmd+Shift+D, Cmd+[ ], Cmd+Shift+[ ], Cmd+arrows, Cmd+1..9", () => {
    expect(shortcutFor(k("t", { metaKey: true }), "mac", false)).toBe("newTab");
    expect(shortcutFor(k("d", { metaKey: true }), "mac", false)).toBe("splitRight");
    expect(shortcutFor(k("D", { metaKey: true, shiftKey: true }), "mac", false)).toBe("splitDown");
    expect(shortcutFor(k("w", { metaKey: true }), "mac", false)).toBe("closePane");
    expect(shortcutFor(k("]", { metaKey: true }), "mac", false)).toBe("nextPane");
    expect(shortcutFor(k("}", { metaKey: true, shiftKey: true }), "mac", false)).toBe("nextTab");
    expect(shortcutFor(k("{", { metaKey: true, shiftKey: true }), "mac", false)).toBe("prevTab");
    expect(shortcutFor(k("ArrowUp", { metaKey: true }), "mac", false)).toBe("prevPrompt");
    expect(shortcutFor(k("ArrowDown", { metaKey: true }), "mac", false)).toBe("nextPrompt");
    expect(shortcutFor(k("3", { metaKey: true }), "mac", false)).toBe("tab3");
    expect(shortcutFor(k("B", { metaKey: true, shiftKey: true }), "mac", false)).toBe("broadcast");
    expect(shortcutFor(k("S", { metaKey: true, shiftKey: true }), "mac", false)).toBe("export");
    expect(shortcutFor(k("P", { metaKey: true, shiftKey: true }), "mac", false)).toBe("snippets");
    expect(shortcutFor(k("ArrowLeft", { metaKey: true, altKey: true }), "mac", false)).toBe("focusLeft");
  });
  it("Windows and Linux: Ctrl+Shift chords, Ctrl+PageUp/PageDown, Alt+Shift+arrows", () => {
    expect(shortcutFor(k("T", { ctrlKey: true, shiftKey: true }), "linux", false)).toBe("newTab");
    expect(shortcutFor(k("E", { ctrlKey: true, shiftKey: true }), "win", false)).toBe("splitDown");
    expect(shortcutFor(k("Enter", { ctrlKey: true, shiftKey: true }), "win", false)).toBe("fillPane");
    expect(shortcutFor(k("Z", { ctrlKey: true, shiftKey: true }), "linux", false)).toBe("reopenTab");
    expect(shortcutFor(k("T", { metaKey: true, shiftKey: true }), "mac", false)).toBe("reopenTab");
    expect(shortcutFor(k("Enter", { metaKey: true, shiftKey: true }), "mac", false)).toBe("fillPane");
    expect(shortcutFor(k("Enter", { metaKey: true }), "mac", false)).toBeNull();
    expect(shortcutFor(k("PageDown", { ctrlKey: true }), "linux", false)).toBe("nextTab");
    expect(shortcutFor(k("PageUp", { ctrlKey: true }), "win", false)).toBe("prevTab");
    expect(shortcutFor(k("ArrowRight", { altKey: true, shiftKey: true }), "linux", false)).toBe("focusRight");
    expect(shortcutFor(k("B", { ctrlKey: true, shiftKey: true }), "linux", false)).toBe("broadcast");
    // Plain Ctrl+letters still belong to the shell.
    for (const key of ["t", "d", "w", "e", "b", "s", "p", "z"]) expect(shortcutFor(k(key, { ctrlKey: true }), "linux", false)).toBeNull();
    // Cmd+1 is a Mac-only chord.
    expect(shortcutFor(k("1", { ctrlKey: true, shiftKey: true }), "linux", false)).toBeNull();
  });
});

describe("the command list's shortcut", () => {
  it("exists only while that lab is on, and never takes plain Ctrl+O or Cmd+O", () => {
    const mac = k("O", { metaKey: true, shiftKey: true }), other = k("O", { ctrlKey: true, shiftKey: true });
    expect(shortcutFor(mac, "mac", false)).toBeNull();
    expect(shortcutFor(other, "linux", false)).toBeNull();
    expect(shortcutFor(mac, "mac", false, true)).toBe("commands");
    expect(shortcutFor(other, "linux", false, true)).toBe("commands");
    expect(shortcutFor(k("o", { metaKey: true }), "mac", false, true)).toBeNull();
    expect(shortcutFor(k("o", { ctrlKey: true }), "linux", false, true)).toBeNull();
    expect(shortcutLabel("commands", "mac")).toBe("⌘⇧O");
  });
});

describe("run a script's shortcut", () => {
  it("exists only while that lab is on, and never takes plain Ctrl+J, which is a line feed", () => {
    const mac = k("J", { metaKey: true, shiftKey: true }), other = k("J", { ctrlKey: true, shiftKey: true });
    expect(shortcutFor(mac, "mac", false, true)).toBeNull();
    expect(shortcutFor(other, "linux", false, true)).toBeNull();
    expect(shortcutFor(mac, "mac", false, false, false, true)).toBe("scripts");
    expect(shortcutFor(other, "win", false, false, false, true)).toBe("scripts");
    expect(shortcutFor(k("j", { ctrlKey: true }), "linux", false, false, false, true)).toBeNull();
    expect(shortcutLabel("scripts", "linux")).toBe("Ctrl+Shift+J");
  });
});

describe("run the last command again", () => {
  it("is Cmd+Shift+Y, or Ctrl+Shift+Y, and leaves every other Y to the shell", () => {
    expect(shortcutFor(k("y", { metaKey: true, shiftKey: true }), "mac", false)).toBe("runAgain");
    for (const os of ["win", "linux"] as const) expect(shortcutFor(k("y", { ctrlKey: true, shiftKey: true }), os, false)).toBe("runAgain");
    for (const os of ["mac", "win", "linux"] as const) {
      for (const mods of [{}, { shiftKey: true }, { ctrlKey: true }, { metaKey: true }, { altKey: true }]) expect(shortcutFor(k("y", mods), os, false)).toBeNull();
      expect(shortcutLabel("runAgain", os)).toBe(os === "mac" ? "⌘⇧Y" : "Ctrl+Shift+Y");
    }
  });
});

it("the shortcut of Say what you want done exists only while that lab is on", () => {
  const mac = k("I", { metaKey: true, shiftKey: true }), other = k("I", { ctrlKey: true, shiftKey: true });
  expect([shortcutFor(mac, "mac", false, true), shortcutFor(other, "linux", false, true)]).toEqual([null, null]);
  expect([shortcutFor(mac, "mac", false, false, true), shortcutFor(other, "win", false, false, true)]).toEqual(["sayIt", "sayIt"]);
  expect(shortcutFor(k("i", { ctrlKey: true }), "linux", false, false, true)).toBeNull();
});

describe("find any action", () => {
  it("is F1 alone and a chord, on every computer, and leaves F1 with a modifier to the program", () => {
    for (const os of ["mac", "win", "linux"] as const) {
      expect(shortcutFor(k("F1"), os, false)).toBe("actions");
      expect(shortcutFor(k("F1", { ctrlKey: true }), os, false)).toBeNull(); expect(shortcutFor(k("F1", { shiftKey: true }), os, false)).toBeNull();
    }
    expect(shortcutFor(k("N", { metaKey: true, shiftKey: true }), "mac", false)).toBe("actions");
    expect(shortcutFor(k("N", { ctrlKey: true, shiftKey: true }), "linux", false)).toBe("actions");
    expect(shortcutFor(k("n", { ctrlKey: true }), "linux", false)).toBeNull(); // the next line of history, in the shell
  });
});
