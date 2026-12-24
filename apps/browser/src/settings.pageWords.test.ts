import { describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import { DEFAULT_SETTINGS } from "./core/types";
import { readSettings } from "./state";

// Change the words on your page is a Labs switch: off unless the person turns it on.
describe("Labs: Change the words on your page setting", () => {
  const field = (manifest as { settings?: { key: string; type?: string; title?: string; default?: unknown }[] }).settings?.find((s) => s.key === "labsPageWords");

  it("is off by default, in the code and in the manifest", () => {
    expect(DEFAULT_SETTINGS.labsPageWords).toBe(false);
    expect(readSettings(undefined).labsPageWords).toBe(false);
    expect(field?.type).toBe("boolean");
    expect(field?.title).toBe("Labs: Change the words on your page");
    expect(field?.default).toBe(DEFAULT_SETTINGS.labsPageWords);
  });

  it("follows a stored choice and ignores anything that is not a boolean", () => {
    expect(readSettings({ labsPageWords: true }).labsPageWords).toBe(true);
    expect(readSettings({ labsPageWords: false }).labsPageWords).toBe(false);
    expect(readSettings({ labsPageWords: "yes" }).labsPageWords).toBe(false);
    expect(readSettings({ labsPageWords: 1 }).labsPageWords).toBe(false);
  });
});
