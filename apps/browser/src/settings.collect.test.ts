import { describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import { DEFAULT_SETTINGS } from "./core/types";
import { readSettings } from "./state";

// Save what's on this page is a Labs switch: off unless the person turns it on.
describe("Labs: Save what's on this page setting", () => {
  const field = (manifest as { settings?: { key: string; type?: string; title?: string; default?: unknown }[] }).settings?.find((s) => s.key === "labsCollect");
  it("is off by default, in the code and in the manifest", () => {
    expect(DEFAULT_SETTINGS.labsCollect).toBe(false);
    expect(readSettings(undefined).labsCollect).toBe(false);
    expect(field).toMatchObject({ type: "boolean", title: "Labs: Save what's on this page", default: false });
  });
  it("follows a stored choice and ignores anything that is not a boolean", () => {
    expect(readSettings({ labsCollect: true }).labsCollect).toBe(true);
    expect(readSettings({ labsCollect: "yes" }).labsCollect).toBe(false);
  });
});
