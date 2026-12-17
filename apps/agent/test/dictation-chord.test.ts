// The dictation key against the shell's own key registry (ui/shell/src/state/shortcutsModel.ts): read, never changed here.
// Mod+Shift+U was the GTK and IBus Unicode-entry key on Linux, so it never reached the app there; the chord that replaced it must
// be free on every platform for everything the registry knows: the system's keys, text editing, the Browser's keys, pane
// arrangement, the shell's default keys and Hyper layer, and the Agent's own other shortcuts.
import { describe, expect, it } from "vitest";
import { SHORTCUTS } from "../src/ui/CommandPalette";
import { DICTATE_CHORD } from "../src/ui/shadesModel";
import { shortcutFor } from "../src/ui/shortcuts";
import { SHELL_KEYS, LAB_KEYS } from "../../../sdk/types/shellKeys";
import { DEFAULT_KEYS, HYPER_DEFAULTS, canonical, checkChord, platformKeys, reservedChords, type Os } from "../../../ui/shell/src/state/shortcutsModel";

const OSES: readonly Os[] = ["mac", "windows", "linux"];

describe("the dictation key", () => {
  it("is one chord that no system, text, Browser, arrange or shell key takes on any platform", () => {
    for (const os of OSES) {
      const chord = canonical(DICTATE_CHORD, os)!;
      expect(chord, os).toBeTruthy();
      expect(reservedChords(os).filter((r) => r.chord === chord), os).toEqual([]);
      expect(Object.values(DEFAULT_KEYS).map((k) => canonical(k, os)), os).not.toContain(chord);
      expect(Object.values(platformKeys(os)).map((k) => canonical(k, os)), os).not.toContain(chord);
      expect(Object.values(HYPER_DEFAULTS).map((k) => canonical(k, os)), os).not.toContain(chord);
      expect([...SHELL_KEYS, ...LAB_KEYS].map((k) => canonical(k, os)), os).not.toContain(chord);
      // The registry's own check, as Settings › Shortcuts runs it for a key the person records.
      expect(checkChord(DICTATE_CHORD, "someCommand", "key", {}, { os, hyper: false }), os).toEqual({ kind: "ok", chord });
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
