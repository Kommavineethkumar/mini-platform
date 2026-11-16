import { describe, expect, it } from "vitest";
import { ROW_IDS, SECTION_KEYWORDS, searchSettings, stepIndex } from "./search";

const SECTIONS = [
  { value: "appearance", label: "Appearance", icon: "eye" },
  { value: "general", label: "General", icon: "gear" },
  { value: "voice", label: "Voice", icon: "mic" },
  { value: "models", label: "Models", icon: "cpu" },
  { value: "privacy", label: "Privacy and data", icon: "lock" },
  { value: "page:dev.mini.notes/prefs", label: "Notes preferences", icon: "grid", keywords: ["Sync folder"] },
];

describe("searchSettings", () => {
  it("finds sections by name", () => {
    expect(searchSettings(SECTIONS, "priv")[0]).toMatchObject({ value: "privacy", match: undefined });
  });
  it("finds sections by the settings they hold and says which matched", () => {
    expect(searchSettings(SECTIONS, "theme")[0]).toMatchObject({ value: "appearance", match: "Theme" });
    expect(searchSettings(SECTIONS, "api key")[0]).toMatchObject({ value: "models", match: "API key" });
    expect(searchSettings(SECTIONS, "recovery")[0]).toMatchObject({ value: "privacy", match: "Recovery key" });
    expect(searchSettings(SECTIONS, "quicklinks")[0]).toMatchObject({ value: "general", match: "Quicklinks" });
    expect(searchSettings(SECTIONS, "noise gate")[0]).toMatchObject({ value: "voice", match: "Noise gate" });
    expect(searchSettings(SECTIONS, "layout mode")[0]).toMatchObject({ value: "general" });
  });
  it("names the row to jump to when a setting matched, and none when only the section did", () => {
    expect(searchSettings(SECTIONS, "theme")[0]).toMatchObject({ row: "theme" });
    expect(searchSettings(SECTIONS, "dark mode")[0]).toMatchObject({ value: "appearance", row: "theme" });
    expect(searchSettings(SECTIONS, "start page")[0]).toMatchObject({ value: "general", row: "start-page" });
    expect(searchSettings(SECTIONS, "speaking rate")[0]).toMatchObject({ value: "voice", row: "voice-rate" });
    expect(searchSettings(SECTIONS, "recovery")[0]?.row).toBeUndefined();
    expect(searchSettings(SECTIONS, "priv")[0]?.row).toBeUndefined();
  });
  it("only names rows that exist: every ROW_IDS key is one of its section's keywords", () => {
    for (const [section, rows] of Object.entries(ROW_IDS)) for (const k of Object.keys(rows)) expect(SECTION_KEYWORDS[section]!.map((x) => x.toLowerCase()), `${section}: ${k}`).toContain(k);
  });
  it("searches app pages by their own keywords", () => {
    expect(searchSettings(SECTIONS, "sync")[0]).toMatchObject({ value: "page:dev.mini.notes/prefs", match: "Sync folder" });
  });
  it("returns nothing for empty or unmatched text", () => {
    expect(searchSettings(SECTIONS, " ")).toEqual([]);
    expect(searchSettings(SECTIONS, "qqqzzz")).toEqual([]);
  });
});

describe("stepIndex", () => {
  it("wraps and starts at the ends", () => {
    expect(stepIndex(-1, 3, 1)).toBe(0);
    expect(stepIndex(-1, 3, -1)).toBe(2);
    expect(stepIndex(2, 3, 1)).toBe(0);
    expect(stepIndex(0, 3, -1)).toBe(2);
    expect(stepIndex(0, 0, 1)).toBe(-1);
  });
});
