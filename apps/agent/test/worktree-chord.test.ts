// A new worktree thread has no key of its own: it was Mod+Shift+W, which closes the window, then for a day Mod+Shift+X, which
// goes to what the run waits on (waiting-card.ui.test.tsx). It is one press in the chat list and in the command list.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { SHORTCUTS } from "../src/ui/CommandPalette";
import { shortcutFor } from "../src/ui/shortcuts";
import { WAITING_KEYS } from "../src/ui/waitingCard";
import { canonical, DEFAULT_KEYS } from "../../../ui/shell/src/state/shortcutsModel";

const press = (key: string) => shortcutFor({ key, metaKey: false, ctrlKey: true, shiftKey: true, altKey: false, isComposing: false });

describe("the Agent's keys", () => {
  it("leave the key that closes the window and the one to a waiting request alone", () => {
    expect(DEFAULT_KEYS.closeWindow).toBe("Mod+Shift+W");
    expect(press("W")).toBeUndefined();
    expect(press("X")).toBeUndefined();
  });

  it("mean one thing each in the shortcuts list", () => {
    for (const os of ["mac", "windows", "linux"] as const) {
      // Enter and other bare keys change with the place; a chord with Shift works everywhere in the app.
      const keys = SHORTCUTS.filter((s) => s.keys.startsWith("mod+shift+")).map((s) => canonical(s.keys, os));
      expect(keys.filter((k, i) => keys.indexOf(k) !== i), os).toEqual([]);
    }
    expect(SHORTCUTS.filter((s) => s.keys === WAITING_KEYS)).toHaveLength(1);
  });

  it("shows no key beside New worktree thread in the command list", () => {
    const palette = readFileSync(new URL("../src/ui/CommandPalette.tsx", import.meta.url), "utf8");
    const row = palette.split("\n").find((l) => l.includes('id: "chat.worktree"')) ?? "";
    expect(row).toContain("worktreeDialog: true");
    expect(row).not.toContain("keys:");
  });
});
