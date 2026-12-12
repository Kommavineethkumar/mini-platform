// @vitest-environment happy-dom
// The ⌘/ sheet lists the Ctrl+Alt pane-arrangement keys, and they come from the same list that reserves them.
import { afterEach, describe, expect, it } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { ARRANGE_CHORDS, canonical, reservedChords, type Os } from "../state/shortcutsModel";
import { ARRANGE_FIXED_NOTE, SHORTCUTS, ShortcutsSheet, findShortcuts } from "./Overlays";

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

describe("the fixed-keys label", () => {
  const root = document.createElement("div");
  afterEach(() => { act(() => { render(null, root); }); root.remove(); });
  const show = () => { document.body.append(root); act(() => { render(h(ShortcutsSheet, {}), root); }); };

  it("says the Ctrl+Alt keys cannot be changed, once, under the Arrange group", () => {
    show();
    const notes = [...document.querySelectorAll("p")].filter((p) => p.textContent === ARRANGE_FIXED_NOTE);
    expect(notes).toHaveLength(1);
    expect(notes[0]?.previousElementSibling?.textContent).toContain("Alt");
  });

  it("is not shown when a search leaves no Ctrl+Alt row", () => {
    expect(findShortcuts("sidebar").every(([g]) => g !== "Arrange")).toBe(true);
    show();
    const input = document.querySelector("input") as HTMLInputElement;
    act(() => { input.value = "sidebar"; input.dispatchEvent(new Event("input", { bubbles: true })); });
    expect([...document.querySelectorAll("p")].some((p) => p.textContent === ARRANGE_FIXED_NOTE)).toBe(false);
  });
});
