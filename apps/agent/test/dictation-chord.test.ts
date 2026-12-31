// The dictation key against the shell's own key registry (ui/shell/src/state/shortcutsModel.ts): read, never changed here.
// Mod+Shift+U was the GTK and IBus Unicode-entry key on Linux, so it never reached the app there; the chord that replaced it must
// belong to the Agent alone on every platform: not the system's, text editing's, the Browser's or pane arrangement's, no default
// or Hyper key of the shell, and no other Agent shortcut. The registry reserves it, so nobody records it for one of Mini's actions.
import { describe, expect, it } from "vitest";
import { SHORTCUTS } from "../src/ui/CommandPalette";
import { DICTATE_CHORD } from "../src/ui/shadesModel";
import { shortcutFor } from "../src/ui/shortcuts";
import { SHELL_KEYS, LAB_KEYS } from "../../../sdk/types/shellKeys";
import { DEFAULT_KEYS, HYPER_DEFAULTS, canonical, checkChord, platformKeys, reservedChords, type Os } from "../../../ui/shell/src/state/shortcutsModel";

const OSES: readonly Os[] = ["mac", "windows", "linux"];

describe("the dictation key", () => {
  it("is reserved for the Agent on every platform, and nothing else takes it", () => {
    for (const os of OSES) {
      const chord = canonical(DICTATE_CHORD, os);
      expect(chord, os).toBeTruthy();
      const owner = "the Agent, when an Agent pane has focus";
      expect(reservedChords(os).filter((r) => r.chord === chord).map((r) => r.owner), os).toEqual([owner]);
      expect(Object.values(DEFAULT_KEYS).map((k) => canonical(k, os)), os).not.toContain(chord);
      expect(Object.values(platformKeys(os)).map((k) => canonical(k, os)), os).not.toContain(chord);
      expect(Object.values(HYPER_DEFAULTS).map((k) => canonical(k, os)), os).not.toContain(chord);
      expect([...SHELL_KEYS, ...LAB_KEYS].map((k) => canonical(k, os)), os).not.toContain(chord);
      // The registry's own check, as Settings › Shortcuts runs it for a key the person records.
      expect(checkChord(DICTATE_CHORD, "someCommand", "key", {}, { os, hyper: false }), os).toMatchObject({ kind: "reserved", chord, owner });
    }
  });

  it("is not the Linux Unicode-entry key the registry reserves, and no other Agent shortcut uses it", () => {
    const unicode = reservedChords("linux").find((r) => r.chord === canonical("Mod+Shift+U", "linux"));
    expect(unicode?.note).toMatch(/Unicode/);
    expect(canonical(DICTATE_CHORD, "linux")).not.toBe(unicode?.chord);
    for (const os of OSES) {
      const others = SHORTCUTS.map((s) => canonical(s.keys, os));
      expect(others, os).not.toContain(canonical(DICTATE_CHORD, os));
    }
    expect(shortcutFor({ key: "J", metaKey: true, ctrlKey: false, shiftKey: true, altKey: false, isComposing: false })).toBe("dictate");
    expect(shortcutFor({ key: "U", metaKey: true, ctrlKey: false, shiftKey: true, altKey: false, isComposing: false })).toBeUndefined();
  });
});
