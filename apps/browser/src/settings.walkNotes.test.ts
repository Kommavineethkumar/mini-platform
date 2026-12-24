import { describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import { DEFAULT_SETTINGS } from "./core/types";
import { readSettings } from "./state";

// Keep what a walkthrough showed is a Labs switch: off unless the person turns it on.
describe("Labs: Keep what a walkthrough showed setting", () => {
  const field = (manifest as { settings?: { key: string; type?: string; title?: string; default?: unknown }[] }).settings?.find((s) => s.key === "labsWalkNotes");
  it("is off by default, in the code and in the manifest", () => {
    expect(DEFAULT_SETTINGS.labsWalkNotes).toBe(false);
    expect(readSettings(undefined).labsWalkNotes).toBe(false);
    expect(field).toMatchObject({ type: "boolean", title: "Labs: Keep what a walkthrough showed", default: false });
  });
  it("follows a stored choice and ignores anything that is not a boolean", () => {
    expect(readSettings({ labsWalkNotes: true }).labsWalkNotes).toBe(true);
    expect(readSettings({ labsWalkNotes: "yes" }).labsWalkNotes).toBe(false);
  });
});
