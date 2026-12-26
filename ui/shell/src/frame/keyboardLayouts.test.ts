// Shortcuts on other keyboards: AZERTY, QWERTZ, Dvorak, Colemak and the AltGr key of Windows and Linux. Each row is a key press
// as a real keyboard reports it ({key, code, modifiers}); what works today is pinned, and what fails is fixed in the code.
import { describe, expect, it, vi } from "vitest";

vi.mock("../api/client", () => ({ api: {} }));

import { browserShortcutCommand } from "./browserKeys";
import { chordFromEvent } from "../state/shortcutsModel";

type Mods = Partial<Record<"ctrl" | "alt" | "shift" | "meta" | "altGr", boolean>>;
const press = (key: string, code: string, m: Mods = {}) =>
  ({
    key, code, ctrlKey: !!m.ctrl, altKey: !!m.alt, shiftKey: !!m.shift, metaKey: !!m.meta, repeat: false, isComposing: false, keyCode: 0,
    getModifierState: (name: string) => name === "AltGraph" && !!m.altGr,
  }) as unknown as KeyboardEvent;
// Windows reports AltGr as Ctrl+Alt, with the AltGraph state set; Linux reports Alt (and AltGraph) without Ctrl.
const altGrWindows: Mods = { ctrl: true, alt: true, altGr: true };
const altGrLinux: Mods = { alt: true, altGr: true };

describe("browser keys on other layouts (Ctrl on Windows and Linux, ⌘ on a Mac)", () => {
  const layouts: { name: string; mod: Mods; mac: boolean; rows: [string, KeyboardEvent, string | null][] }[] = [
    { name: "AZERTY on Windows", mod: { ctrl: true }, mac: false, rows: [
      ["Ctrl+T", press("t", "KeyT", { ctrl: true }), "browser.newTab"],
      ["Ctrl+F", press("f", "KeyF", { ctrl: true }), "browser.find"],
      ["Ctrl+R", press("r", "KeyR", { ctrl: true }), "browser.reload"],
      ["Ctrl+L", press("l", "KeyL", { ctrl: true }), "browser.focusAddress"],
      ["Ctrl+- (the 6 key)", press("-", "Digit6", { ctrl: true }), "browser.zoomOut"],
      ["Ctrl+Shift+0 (the à key)", press("0", "Digit0", { ctrl: true, shift: true }), "browser.zoomReset"],
      ["Ctrl+A is the Q key and is not a Browser chord", press("a", "KeyQ", { ctrl: true }), null],
      ["Ctrl+Z is the W key and is not a Browser chord", press("z", "KeyW", { ctrl: true }), null],
    ] },
    { name: "QWERTZ on Windows", mod: { ctrl: true }, mac: false, rows: [
      ["Ctrl+T", press("t", "KeyT", { ctrl: true }), "browser.newTab"],
      ["Ctrl+Y is the Z key: not Redo's, so not History", press("y", "KeyZ", { ctrl: true }), null],
      ["Ctrl+H", press("h", "KeyH", { ctrl: true }), "browser.history"],
      ["Ctrl+- (the ß/? side key)", press("-", "Slash", { ctrl: true }), "browser.zoomOut"],
      ["Ctrl+Shift+T", press("T", "KeyT", { ctrl: true, shift: true }), "browser.reopenClosedTab"],
    ] },
    { name: "Dvorak on Windows", mod: { ctrl: true }, mac: false, rows: [
      ["Ctrl+R is the P key", press("r", "KeyP", { ctrl: true }), "browser.reload"],
      ["Ctrl+Shift+P is the L key (Pin)", press("P", "KeyL", { ctrl: true, shift: true }), "browser.pinTab"],
      ["Ctrl+L is the P key position's neighbour, by meaning", press("l", "KeyP", { ctrl: true }), "browser.focusAddress"],
    ] },
    { name: "Colemak on a Mac", mod: { meta: true }, mac: true, rows: [
      ["⌘R is the P key", press("r", "KeyP", { meta: true }), "browser.reload"],
      ["⇧⌘R is Reader", press("R", "KeyP", { meta: true, shift: true }), "browser.reader"],
      ["⇧⌘P is Pin, whatever key it is on", press("P", "KeyR", { meta: true, shift: true }), "browser.pinTab"],
      ["⌘J is Downloads' key only with ⇧ on a Mac", press("j", "KeyN", { meta: true }), null],
    ] },
  ];
  for (const layout of layouts) {
    describe(layout.name, () => {
      for (const [label, event, want] of layout.rows) {
        it(label, () => expect(browserShortcutCommand(event, true)).toBe(want));
      }
    });
  }
});

describe("AltGr never runs a Browser chord (Windows reports it as Ctrl+Alt, Linux as Alt)", () => {
  const typed: [string, string, string][] = [
    ["®, the R key on US International", "®", "KeyR"],
    ["ĸ, the K key", "ĸ", "KeyK"],
    ["þ, the T key", "þ", "KeyT"],
    ["€, the E key on German", "€", "KeyE"],
    ["@, the Q key on German", "@", "KeyQ"],
    ["[, the 8 key on German", "[", "Digit8"],
    ["ł, the L key on Polish", "ł", "KeyL"],
  ];
  for (const [label, key, code] of typed) {
    it(`typing ${label} is not a shortcut`, () => {
      expect(browserShortcutCommand(press(key, code, altGrWindows), true)).toBeNull();
      expect(browserShortcutCommand(press(key, code, { ...altGrWindows, shift: true }), true)).toBeNull();
      expect(browserShortcutCommand(press(key, code, altGrLinux), true)).toBeNull();
    });
  }

  it("Ctrl+Alt+R still opens Reader where Alt is just Alt (no AltGr key)", () => {
    expect(browserShortcutCommand(press("®", "KeyR", { ctrl: true, alt: true }), true)).toBe("browser.reader");
  });
  it("Ctrl+Alt+K is Agent storage and Ctrl+Alt+Shift+T reopens the window, where Alt is just Alt", () => {
    expect(browserShortcutCommand(press("k", "KeyK", { ctrl: true, alt: true }), true)).toBe("browser.agentStorage");
    expect(browserShortcutCommand(press("T", "KeyT", { ctrl: true, alt: true, shift: true }), true)).toBe("browser.reopenWindow");
  });
});

describe("the chord a key press is stays the physical key", () => {
  // Pinned on purpose: reading letters by meaning would change every chord already saved on a non-QWERTY layout.
  it("is the key's place on the keyboard, not the letter it types", () => {
    expect(chordFromEvent(press("a", "KeyQ", { ctrl: true }), "windows")).toBe("Mod+Q"); // AZERTY
    expect(chordFromEvent(press("y", "KeyZ", { ctrl: true }), "windows")).toBe("Mod+Z"); // QWERTZ
    expect(chordFromEvent(press("r", "KeyP", { meta: true }), "mac")).toBe("Mod+P"); // Dvorak
    expect(chordFromEvent(press("r", "KeyP", { meta: true }), "mac")).toBe("Mod+P"); // Colemak
  });
});
