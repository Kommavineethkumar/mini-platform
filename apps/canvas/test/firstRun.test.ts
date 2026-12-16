import { describe, expect, it } from "vitest";
import { firstRunKeys } from "../src/FirstRun";
import { TOOL_ENTRIES } from "../src/kinds";
import { MENU_SHORTCUT } from "../src/navigation";

describe("the first-run card's keys", () => {
  it("names only keys the toolbar really has", () => {
    const keys = firstRunKeys(TOOL_ENTRIES, MENU_SHORTCUT);
    expect(keys.slice(0, 3)).toEqual([
      { key: "S", label: "Sticky note" },
      { key: "R", label: "Rectangle" },
      { key: "T", label: "Text" },
    ]);
    for (const k of keys.slice(0, 3)) expect(TOOL_ENTRIES.some((t) => t.key.toUpperCase() === k.key && t.label === k.label)).toBe(true);
    expect(keys[3]?.label).toBe("Command menu");
    expect(keys[3]?.key).toMatch(/J$/);
  });

  it("leaves out a starter tool the toolbar does not offer", () => {
    const keys = firstRunKeys(TOOL_ENTRIES.filter((t) => t.value !== "rect"), MENU_SHORTCUT);
    expect(keys.map((k) => k.label)).toEqual(["Sticky note", "Text", "Command menu"]);
  });
});
