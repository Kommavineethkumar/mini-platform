import { describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import { DEFAULT_SETTINGS } from "./core/types";
import { readSettings } from "./state";

const field = (manifest as { settings?: { key: string; type?: string; default?: unknown; description?: string }[] }).settings?.find((s) => s.key === "labsPageWords");

describe("Find pages by what they said settings", () => {
  it("is off by default, in the manifest and here, and says what is never kept", () => {
    expect(field).toMatchObject({ type: "boolean", default: false });
    expect(DEFAULT_SETTINGS.labsPageWords).toBe(false);
    expect(readSettings(undefined).labsPageWords).toBe(false);
    expect(readSettings({ labsPageWords: true }).labsPageWords).toBe(true);
    expect(readSettings({ labsPageWords: "yes" }).labsPageWords).toBe(false);
    for (const w of ["private tabs", "the Agent's tabs", "bank", "your own network", "No Agent or other app"]) expect(field?.description).toContain(w);
  });
});
