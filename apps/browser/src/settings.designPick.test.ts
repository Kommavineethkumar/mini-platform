import { describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import { DEFAULT_SETTINGS } from "./core/types";
import { readSettings } from "./state";

// Point it out to the Agent is a Labs switch: off unless the person turns it on.
describe("Labs: Point it out to the Agent setting", () => {
  const field = (manifest as { settings?: { key: string; type?: string; title?: string; default?: unknown }[] }).settings?.find((s) => s.key === "labsDesignPick");

  it("is off by default, in the code and in the manifest", () => {
    expect(DEFAULT_SETTINGS.labsDesignPick).toBe(false);
    expect(readSettings(undefined).labsDesignPick).toBe(false);
    expect(field?.type).toBe("boolean");
    expect(field?.title).toBe("Labs: Point it out to the Agent");
    expect(field?.default).toBe(DEFAULT_SETTINGS.labsDesignPick);
  });

  it("follows a stored choice and ignores anything that is not a boolean", () => {
    expect(readSettings({ labsDesignPick: true }).labsDesignPick).toBe(true);
    expect(readSettings({ labsDesignPick: false }).labsDesignPick).toBe(false);
    expect(readSettings({ labsDesignPick: "yes" }).labsDesignPick).toBe(false);
    expect(readSettings({ labsDesignPick: 1 }).labsDesignPick).toBe(false);
  });
});
