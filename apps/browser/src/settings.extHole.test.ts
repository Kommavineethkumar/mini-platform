import { describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import { DEFAULT_SETTINGS } from "./core/types";
import { readSettings } from "./state";

// The extension-shaped hole (browse.html#extensions) is a Labs switch: off unless the person turns it on.
describe("Labs: The extension-shaped hole setting", () => {
  const field = (manifest as { settings?: { key: string; type?: string; default?: unknown }[] }).settings?.find((s) => s.key === "labsExtHole");

  it("is off by default, in the code and in the manifest", () => {
    expect(DEFAULT_SETTINGS.labsExtHole).toBe(false);
    expect(readSettings(undefined).labsExtHole).toBe(false);
    expect(field?.type).toBe("boolean");
    expect(field?.default).toBe(DEFAULT_SETTINGS.labsExtHole);
  });

  it("follows a stored choice and ignores anything that is not a boolean", () => {
    expect(readSettings({ labsExtHole: true }).labsExtHole).toBe(true);
    expect(readSettings({ labsExtHole: false }).labsExtHole).toBe(false);
    expect(readSettings({ labsExtHole: "yes" }).labsExtHole).toBe(false);
  });
});
