import { describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import { DEFAULT_SETTINGS } from "./core/types";
import { readSettings } from "./state";

// Make a how-to guide is a Labs switch: off unless the person turns it on.
describe("Labs: Make a how-to guide setting", () => {
  const field = (manifest as { settings?: { key: string; type?: string; title?: string; default?: unknown }[] }).settings?.find((s) => s.key === "labsGuide");
  it("is off by default, in the code and in the manifest", () => {
    expect(DEFAULT_SETTINGS.labsGuide).toBe(false);
    expect(readSettings(undefined).labsGuide).toBe(false);
    expect(field).toMatchObject({ type: "boolean", title: "Labs: Make a how-to guide", default: false });
  });
  it("follows a stored choice and ignores anything that is not a boolean", () => {
    expect(readSettings({ labsGuide: true }).labsGuide).toBe(true);
    expect(readSettings({ labsGuide: "yes" }).labsGuide).toBe(false);
  });
});
