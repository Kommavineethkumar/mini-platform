import { describe, expect, it } from "vitest";
import { searchSettings, stepIndex } from "./search";

const SECTIONS = [
  { value: "general", label: "General", icon: "gear" },
  { value: "models", label: "Models", icon: "cpu" },
  { value: "privacy", label: "Privacy and data", icon: "lock" },
  { value: "page:dev.mini.notes/prefs", label: "Notes preferences", icon: "grid", keywords: ["Sync folder"] },
];

describe("searchSettings", () => {
  it("finds sections by name", () => {
    expect(searchSettings(SECTIONS, "priv")[0]).toMatchObject({ value: "privacy", match: undefined });
  });
  it("finds sections by the settings they hold and says which matched", () => {
    expect(searchSettings(SECTIONS, "theme")[0]).toMatchObject({ value: "general", match: "Theme" });
    expect(searchSettings(SECTIONS, "api key")[0]).toMatchObject({ value: "models", match: "API key" });
    expect(searchSettings(SECTIONS, "recovery")[0]).toMatchObject({ value: "privacy", match: "Recovery key" });
    expect(searchSettings(SECTIONS, "quicklinks")[0]).toMatchObject({ value: "general", match: "Quicklinks" });
    expect(searchSettings(SECTIONS, "layout mode")[0]).toMatchObject({ value: "general" });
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
