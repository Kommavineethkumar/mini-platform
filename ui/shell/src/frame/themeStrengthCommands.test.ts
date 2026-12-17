// @vitest-environment happy-dom
// Theme strength in the command bar: three entries that make the same choice as the Themes page, and say which one is in use.
import { beforeEach, describe, expect, it } from "vitest";
import { PACK_STRENGTH_LS, packStrength } from "../state/packStrength";
import { paletteOpen } from "../state/store";
import { COMMANDS } from "./commands";
import { THEME_STRENGTH_COMMANDS, THEME_STRENGTH_PALETTE_COMMANDS, themeStrengthCommand } from "./themeStrengthCommands";

beforeEach(() => { localStorage.clear(); packStrength.value = "medium"; paletteOpen.value = true; });

const entry = (s: "low" | "medium" | "high") => THEME_STRENGTH_PALETTE_COMMANDS.find((c) => c.name === themeStrengthCommand(s));

describe("theme strength commands", () => {
  it("lists Low, Medium and High, always available, in plain words with no ids", () => {
    expect(THEME_STRENGTH_PALETTE_COMMANDS.map((c) => c.title)).toEqual(["Theme strength: Low", "Theme strength: Medium", "Theme strength: High"]);
    for (const c of THEME_STRENGTH_PALETTE_COMMANDS) {
      expect(c.available()).toBe(true);
      expect(c.sub).not.toMatch(/theme\.|strength\.|\d\.\d/);
      expect(c.keywords).toContain("strength");
    }
  });

  it("is wired into the shell's commands under the same names", () => {
    for (const c of THEME_STRENGTH_PALETTE_COMMANDS) expect(typeof COMMANDS[c.name]).toBe("function");
  });

  it("running one makes that choice, saves it and closes the bar", () => {
    THEME_STRENGTH_COMMANDS[themeStrengthCommand("high")]?.();
    expect(packStrength.value).toBe("high");
    expect(localStorage.getItem(PACK_STRENGTH_LS)).toBe('"high"');
    expect(paletteOpen.value).toBe(false);
    THEME_STRENGTH_COMMANDS[themeStrengthCommand("medium")]?.();
    expect(packStrength.value).toBe("medium");
    expect(localStorage.getItem(PACK_STRENGTH_LS)).toBeNull();
  });

  it("says which strength is in use now", () => {
    expect(entry("medium")?.sub.startsWith("In use now.")).toBe(true);
    expect(entry("low")?.sub.startsWith("In use now.")).toBe(false);
    packStrength.value = "low";
    expect(entry("low")?.sub.startsWith("In use now.")).toBe(true);
    expect(entry("medium")?.sub.startsWith("In use now.")).toBe(false);
  });
});
