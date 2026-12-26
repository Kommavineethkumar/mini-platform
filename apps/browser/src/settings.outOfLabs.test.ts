import { describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import { DEFAULT_SETTINGS } from "./core/types";
import { readSettings } from "./state";

// Tools that came out of Labs (docs/design/default-surface.md): on for everyone, under the key they always had, so whoever had turned
// one off keeps it off.
const TOOLS = ["labsMarkup", "labsCollect", "labsDownloads", "labsGathered", "labsFrameRefused"] as const;
const fields = (manifest as { settings: { key: string; type?: string; title?: string; description?: string; default?: unknown }[] }).settings;

describe.each(TOOLS)("%s", (key) => {
  it("is on by default, in the code and in the manifest, and no longer calls itself an experiment", () => {
    const field = fields.find((s) => s.key === key);
    expect(DEFAULT_SETTINGS[key]).toBe(true);
    expect(readSettings(undefined)[key]).toBe(true);
    expect(field).toMatchObject({ type: "boolean", default: true });
    expect(`${field?.title} ${field?.description}`).not.toMatch(/Labs|Off by default/);
  });
  it("stays off for a person who turned it off, and ignores anything that is not a boolean", () => {
    expect(readSettings({ [key]: false })[key]).toBe(false);
    expect(readSettings({ [key]: true })[key]).toBe(true);
    expect(readSettings({ [key]: "no" })[key]).toBe(true);
  });
});
