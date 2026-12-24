// The key for a new worktree thread against the shell's own key registry (ui/shell/src/state/shortcutsModel.ts): read, never
// changed here. It was Mod+Shift+W, which closes the window: on a Mac the menu took it first and the window went away.
import { describe, expect, it } from "vitest";
import { SHORTCUTS } from "../src/ui/CommandPalette";
import { shortcutFor } from "../src/ui/shortcuts";
import { LAB_KEYS, SHELL_KEYS } from "../../../sdk/types/shellKeys";
import { DEFAULT_KEYS, HYPER_DEFAULTS, canonical, checkChord, platformKeys, reservedChords, type Os } from "../../../ui/shell/src/state/shortcutsModel";

const press = (key: string) => shortcutFor({ key, metaKey: false, ctrlKey: true, shiftKey: true, altKey: false, isComposing: false });

describe("the key for a new worktree thread", () => {
  const listed = SHORTCUTS.filter((s) => s.label === "New chat with its own branch and folder");

  it("is the one the shortcut list shows, and leaves the key that closes the window alone", () => {
    expect(listed.map((s) => s.keys)).toEqual(["mod+shift+x"]);
    expect(press("X")).toBe("worktree");
    expect(DEFAULT_KEYS.closeWindow).toBe("Mod+Shift+W");
    expect(press("W")).toBeUndefined();
  });

  it("is taken by nothing else in Mini on a Mac, on Windows or on Linux", () => {
    for (const os of ["mac", "windows", "linux"] as const satisfies readonly Os[]) {
      const chord = canonical("Mod+Shift+X", os);
      const taken = [...Object.values(DEFAULT_KEYS), ...Object.values(platformKeys(os)), ...Object.values(HYPER_DEFAULTS), ...SHELL_KEYS, ...LAB_KEYS];
      expect(taken.map((k) => canonical(k, os)), os).not.toContain(chord);
      expect(reservedChords(os).filter((r) => r.chord === chord), os).toEqual([]);
      expect(SHORTCUTS.filter((s) => canonical(s.keys, os) === chord), os).toHaveLength(1);
      expect(checkChord("Mod+Shift+X", "someCommand", "key", {}, { os, hyper: false }), os).toEqual({ kind: "ok", chord });
    }
  });
});
