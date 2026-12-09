import { describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import { DEFAULT_SETTINGS } from "./core/types";
import { readSettings } from "./state";

// Look again (browse.html#look-again) is a Labs switch: off unless the person turns it on.
describe("Labs: Look again setting", () => {
  const field = (manifest as { settings?: { key: string; type?: string; default?: unknown }[] }).settings?.find((s) => s.key === "labsLookAgain");

  it("is off by default, in the code and in the manifest", () => {
    expect(DEFAULT_SETTINGS.labsLookAgain).toBe(false);
    expect(readSettings(undefined).labsLookAgain).toBe(false);
    expect(field?.type).toBe("boolean");
    expect(field?.default).toBe(DEFAULT_SETTINGS.labsLookAgain);
  });

  it("follows a stored choice and ignores anything that is not a boolean", () => {
    expect(readSettings({ labsLookAgain: true }).labsLookAgain).toBe(true);
    expect(readSettings({ labsLookAgain: false }).labsLookAgain).toBe(false);
    expect(readSettings({ labsLookAgain: "yes" }).labsLookAgain).toBe(false);
  });
});
