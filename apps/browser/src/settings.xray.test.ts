import { describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import { DEFAULT_SETTINGS } from "./core/types";
import { readSettings } from "./state";

// X-ray (browse.html#xray) is a Labs switch: off unless the person turns it on.
describe("Labs: X-ray setting", () => {
  const field = (manifest as { settings?: { key: string; type?: string; default?: unknown }[] }).settings?.find((s) => s.key === "labsXray");

  it("is off by default, in the code and in the manifest", () => {
    expect(DEFAULT_SETTINGS.labsXray).toBe(false);
    expect(readSettings(undefined).labsXray).toBe(false);
    expect(field?.type).toBe("boolean");
    expect(field?.default).toBe(DEFAULT_SETTINGS.labsXray);
  });

  it("follows a stored choice and ignores anything that is not a boolean", () => {
    expect(readSettings({ labsXray: true }).labsXray).toBe(true);
    expect(readSettings({ labsXray: false }).labsXray).toBe(false);
    expect(readSettings({ labsXray: "yes" }).labsXray).toBe(false);
  });
});
