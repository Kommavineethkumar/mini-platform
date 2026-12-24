// Keys of the Terminal's own chrome (barKeys.ts) and the way out of the terminal (keys.ts), as pure tables.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DIVIDER_STEP, dividerKey, tabStep } from "../src/barKeys";
import { shortcutFor, shortcutLabel, type KeyLike } from "../src/keys";
import { RATIO_MIN } from "../src/layout";

const k = (key: string, mods: Partial<KeyLike> = {}): KeyLike => ({ type: "keydown", key, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, ...mods });
const css = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8");

describe("leaving the terminal", () => {
  it("has a chord on every system, shown in that system's keys, and leaves Tab and Ctrl+X to the shell", () => {
    expect(shortcutFor(k("X", { metaKey: true, shiftKey: true }), "mac", false)).toBe("leave");
    for (const os of ["win", "linux"] as const) {
      expect(shortcutFor(k("X", { ctrlKey: true, shiftKey: true }), os, false), os).toBe("leave");
      expect(shortcutFor(k("x", { ctrlKey: true }), os, false), os).toBeNull();
      expect(shortcutLabel("leave", os)).toBe("Ctrl+Shift+X");
    }
    expect(shortcutFor(k("Tab"), "mac", false)).toBeNull();
    expect(shortcutLabel("leave", "mac")).toBe("⌘⇧X");
  });
});

describe("the row of tabs", () => {
  it("steps with the arrows, wrapping, and to its ends", () => {
    expect([tabStep("ArrowRight", 0, 3), tabStep("ArrowRight", 2, 3), tabStep("ArrowLeft", 0, 3), tabStep("Home", 2, 3), tabStep("End", 0, 3)]).toEqual([1, 0, 2, 0, 2]);
    expect(tabStep("a", 0, 3)).toBeNull();
    expect(tabStep("ArrowRight", -1, 0)).toBeNull();
  });
  it("shows a tab's close button while the keyboard is on the tab or the button", () => {
    expect(css).toMatch(/\.tabs \.tab-cell:is\(:hover, :focus-within\) \.tclose[^{]*\{ opacity: 1; \}/);
  });
});

describe("a divider between panes", () => {
  it("moves with the arrows across it only, stops at its limits and evens out on Enter", () => {
    expect(dividerKey("ArrowRight", "row", 0.5)).toBeCloseTo(0.5 + DIVIDER_STEP);
    expect(dividerKey("ArrowLeft", "row", 0.5)).toBeCloseTo(0.5 - DIVIDER_STEP);
    expect(dividerKey("ArrowDown", "row", 0.5)).toBeNull();
    expect(dividerKey("ArrowDown", "col", 0.5)).toBeCloseTo(0.5 + DIVIDER_STEP);
    expect(dividerKey("ArrowUp", "col", RATIO_MIN)).toBe(RATIO_MIN);
    expect(dividerKey("Home", "col", 0.5)).toBe(RATIO_MIN);
    expect(dividerKey("End", "row", 0.5)).toBe(1 - RATIO_MIN);
    expect(dividerKey("Enter", "row", 0.2)).toBe(0.5);
  });
  it("draws a ring", () => { expect(css).toMatch(/\.divider:focus-visible \{[^}]*outline: 2px solid var\(--focus-ring\)/); });
});
