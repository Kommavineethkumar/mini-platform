import { describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import { DEFAULT_SETTINGS } from "./core/types";
import { readSettings } from "./state";

// Engine as a lens (browse.html#engine-lens) is a Labs switch: off unless the person turns it on.
describe("Labs: Engine as a lens setting", () => {
  const field = (manifest as { settings?: { key: string; type?: string; default?: unknown }[] }).settings?.find((s) => s.key === "labsLens");

  it("is off by default, in the code and in the manifest", () => {
    expect(DEFAULT_SETTINGS.labsLens).toBe(false);
    expect(readSettings(undefined).labsLens).toBe(false);
    expect(field?.type).toBe("boolean");
    expect(field?.default).toBe(DEFAULT_SETTINGS.labsLens);
  });

  it("follows a stored choice and ignores anything that is not a boolean", () => {
    expect(readSettings({ labsLens: true }).labsLens).toBe(true);
    expect(readSettings({ labsLens: false }).labsLens).toBe(false);
    expect(readSettings({ labsLens: "yes" }).labsLens).toBe(false);
  });
});
