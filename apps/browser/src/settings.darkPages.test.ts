import { describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import { DEFAULT_SETTINGS } from "./core/types";
import { readSettings } from "./state";

const field = (key: string) => (manifest as { settings?: { key: string; type?: string; default?: unknown; description?: string }[] }).settings?.find((s) => s.key === key);

describe("Dark websites settings", () => {
  it("is off by default, in the manifest and here, and says what stays as it is", () => {
    expect(field("labsDarkPages")).toMatchObject({ type: "boolean", default: false });
    expect(DEFAULT_SETTINGS.labsDarkPages).toBe(false);
    expect(readSettings(undefined).labsDarkPages).toBe(false);
    expect(readSettings({ labsDarkPages: true }).labsDarkPages).toBe(true);
    expect(readSettings({ labsDarkPages: "yes" }).labsDarkPages).toBe(false);
    for (const w of ["photos untouched", "private tabs", "the Agent's tabs", "printed pages"]) expect(field("labsDarkPages")?.description).toContain(w);
  });
});
