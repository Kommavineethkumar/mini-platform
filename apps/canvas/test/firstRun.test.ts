import { describe, expect, it } from "vitest";
import { firstRunKeys, toolHint } from "../src/FirstRun";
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

it("says what a picked tool does on the empty board, and nothing for Select", () => {
  expect(TOOL_ENTRIES.map((t) => toolHint(t.value, TOOL_ENTRIES)).filter((h) => h === null)).toHaveLength(1);
  expect(toolHint("sticky", TOOL_ENTRIES)).toBe("Click to add a sticky note, or drag to size it.");
  expect(toolHint("ellipse", TOOL_ENTRIES)).toBe("Click to add an ellipse, or drag to size it.");
  expect(toolHint("connector", TOOL_ENTRIES)).toBe("Drag to draw a line.");
});
