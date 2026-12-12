import { describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import { DEFAULT_SETTINGS } from "./core/types";
import { readSettings } from "./state";

// Visible hands (agent.html#hands) is a Labs switch: off unless the person turns it on.
describe("Labs: Visible hands setting", () => {
  const field = (manifest as { settings?: { key: string; type?: string; default?: unknown }[] }).settings?.find((s) => s.key === "labsHands");

  it("is off by default, in the code and in the manifest", () => {
    expect(DEFAULT_SETTINGS.labsHands).toBe(false);
    expect(readSettings(undefined).labsHands).toBe(false);
    expect(field?.type).toBe("boolean");
    expect(field?.default).toBe(DEFAULT_SETTINGS.labsHands);
  });

  it("follows a stored choice and ignores anything that is not a boolean", () => {
    expect(readSettings({ labsHands: true }).labsHands).toBe(true);
    expect(readSettings({ labsHands: false }).labsHands).toBe(false);
    expect(readSettings({ labsHands: "yes" }).labsHands).toBe(false);
  });
});
