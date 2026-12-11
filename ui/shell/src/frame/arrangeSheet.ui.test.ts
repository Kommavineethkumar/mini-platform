// @vitest-environment happy-dom
// The ⌘/ sheet lists the Ctrl+Alt pane-arrangement keys, and they come from the same list that reserves them.
import { describe, expect, it } from "vitest";
import { ARRANGE_CHORDS, canonical, reservedChords, type Os } from "../state/shortcutsModel";
import { SHORTCUTS, findShortcuts } from "./Overlays";

const arrangeRows = () => SHORTCUTS.find(([g]) => g === "Arrange")?.[1] ?? [];

describe("the Arrange group on the ⌘/ sheet", () => {
  it("has a row for every Ctrl+Alt key, in words and with its chord", () => {
    const keyed = arrangeRows().flatMap(([name, k]) => (typeof k === "object" && !Array.isArray(k) ? [[name, k.sc]] : []));
    expect(keyed.filter(([, sc]) => sc?.startsWith("Ctrl+Alt+"))).toEqual(ARRANGE_CHORDS.map((c) => [c.does, c.chord]));
    expect(arrangeRows().map(([name]) => name).slice(0, 4)).toEqual(["Move a view", "Cancel a move", "Resize panes", "Reset sizes"]);
  });

  it("is found by searching for the action", () => {
    expect(findShortcuts("detach")[0]?.[1].map(([n]) => n)).toEqual(["Detach the pane to its own window"]);
    expect(findShortcuts("split")[0]?.[0]).toBe("Arrange");
  });

  it("keeps every listed chord reserved, so Settings cannot give it to another command", () => {
    for (const os of ["mac", "windows", "linux"] as Os[]) {
      const held = new Set(reservedChords(os).map((r) => r.chord));
      for (const c of ARRANGE_CHORDS) expect(held.has(canonical(c.chord, os) ?? c.chord)).toBe(true);
    }
  });

  it("names Ctrl and Alt on every platform", () => {
    expect(ARRANGE_CHORDS.every((c) => c.chord.startsWith("Ctrl+Alt+"))).toBe(true);
  });
});
