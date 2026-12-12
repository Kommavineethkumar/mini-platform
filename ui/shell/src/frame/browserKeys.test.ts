// The Browser's keys in the shell's document (frame/browserKeys.ts): BRW-07 puts Reader on ⇧⌘R and keeps ⌥⌘R.
import { describe, expect, it } from "vitest";
import { browserShortcutCommand } from "./browserKeys";

const key = (key: string, code: string, mods: { shift?: boolean; alt?: boolean } = {}) =>
  ({ key, code, metaKey: true, ctrlKey: false, shiftKey: !!mods.shift, altKey: !!mods.alt }) as KeyboardEvent;

describe("browserShortcutCommand", () => {
  it("⇧⌘R toggles Reader (BRW-07), ⌥⌘R still does (Option types ® on a Mac), ⌘R reloads", () => {
    expect(browserShortcutCommand(key("R", "KeyR", { shift: true }), true)).toBe("browser.reader");
    expect(browserShortcutCommand(key("®", "KeyR", { alt: true }), true)).toBe("browser.reader");
    expect(browserShortcutCommand(key("r", "KeyR"), true)).toBe("browser.reload");
  });
  it("without the main modifier R is the page's", () => {
    expect(browserShortcutCommand(key("R", "KeyR", { shift: true }), false)).toBeNull();
  });
  it("opens downloads and history with platform shortcuts, preserving Hide, Redo and alternate chords", () => {
    const ctrl = (k: string, shift = false) => ({ ...key(k, `Key${k.toUpperCase()}`, { shift }), metaKey: false, ctrlKey: true });
    expect(browserShortcutCommand(key("J", "KeyJ", { shift: true }), true)).toBe("browser.downloads");
    expect(browserShortcutCommand(ctrl("j"), true)).toBe("browser.downloads");
    expect(browserShortcutCommand(key("y", "KeyY"), true)).toBe("browser.history");
    expect(browserShortcutCommand(ctrl("h"), true)).toBe("browser.history");
    expect(browserShortcutCommand(key("н", "KeyY"), true)).toBe("browser.history");
    for (const e of [key("z", "KeyY"), key("h", "KeyH"), ctrl("y"), ctrl("J", true), key("j", "KeyJ"),
      { ...ctrl("j"), altKey: true }, { ...ctrl("j"), metaKey: true }, { ...ctrl("j"), isComposing: true }, { ...ctrl("h"), repeat: true }]) {
      expect(browserShortcutCommand(e, true)).toBeNull();
    }
    expect(browserShortcutCommand(ctrl("j"), false)).toBeNull();
  });
  it("leaves the other keys where they were", () => {
    expect(browserShortcutCommand(key("T", "KeyT", { shift: true }), true)).toBe("browser.reopenClosedTab");
    expect(browserShortcutCommand(key("N", "KeyN", { shift: true }), true)).toBe("browser.newPrivateTab");
    expect(browserShortcutCommand(key("d", "KeyD"), true)).toBe("browser.bookmark");
  });
});
