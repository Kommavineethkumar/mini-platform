import { describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import { DEFAULT_SETTINGS } from "./core/types";
import { readSettings } from "./state";

// Downloads land (browse.html#downloads-land) is a Labs switch: off unless the person turns it on.
describe("Labs: Downloads land setting", () => {
  const field = (manifest as { settings?: { key: string; type?: string; default?: unknown }[] }).settings?.find((s) => s.key === "labsDownloads");

  it("is off by default, in the code and in the manifest", () => {
    expect(DEFAULT_SETTINGS.labsDownloads).toBe(false);
    expect(readSettings(undefined).labsDownloads).toBe(false);
    expect(field?.type).toBe("boolean");
    expect(field?.default).toBe(DEFAULT_SETTINGS.labsDownloads);
  });

  it("follows a stored choice and ignores anything that is not a boolean", () => {
    expect(readSettings({ labsDownloads: true }).labsDownloads).toBe(true);
    expect(readSettings({ labsDownloads: false }).labsDownloads).toBe(false);
    expect(readSettings({ labsDownloads: "yes" }).labsDownloads).toBe(false);
  });
});
