import { describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import { DEFAULT_SETTINGS } from "./core/types";
import { readSettings } from "./state";

// Change the words on your page is a Labs switch: off unless the person turns it on.
describe("Labs: Change the words on your page setting", () => {
  const field = (manifest as { settings?: { key: string; type?: string; title?: string; default?: unknown }[] }).settings?.find((s) => s.key === "labsEditWords");

  it("is off by default, in the code and in the manifest", () => {
    expect(DEFAULT_SETTINGS.labsEditWords).toBe(false);
    expect(readSettings(undefined).labsEditWords).toBe(false);
    expect(field?.type).toBe("boolean");
    expect(field?.title).toBe("Labs: Change the words on your page");
    expect(field?.default).toBe(DEFAULT_SETTINGS.labsEditWords);
  });

  it("follows a stored choice and ignores anything that is not a boolean", () => {
    expect(readSettings({ labsEditWords: true }).labsEditWords).toBe(true);
    expect(readSettings({ labsEditWords: false }).labsEditWords).toBe(false);
    expect(readSettings({ labsEditWords: "yes" }).labsEditWords).toBe(false);
    expect(readSettings({ labsEditWords: 1 }).labsEditWords).toBe(false);
  });
});
