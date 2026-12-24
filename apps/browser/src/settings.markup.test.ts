import { describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import { DEFAULT_SETTINGS } from "./core/types";
import { readSettings } from "./state";

// Mark up a page is a Labs switch: off unless the person turns it on.
describe("Labs: Mark up a page setting", () => {
  const field = (manifest as { settings?: { key: string; type?: string; title?: string; default?: unknown }[] }).settings?.find((s) => s.key === "labsMarkup");
  it("is off by default, in the code and in the manifest", () => {
    expect(DEFAULT_SETTINGS.labsMarkup).toBe(false);
    expect(readSettings(undefined).labsMarkup).toBe(false);
    expect(field).toMatchObject({ type: "boolean", title: "Labs: Mark up a page", default: false });
  });
  it("follows a stored choice and ignores anything that is not a boolean", () => {
    expect(readSettings({ labsMarkup: true }).labsMarkup).toBe(true);
    expect(readSettings({ labsMarkup: "yes" }).labsMarkup).toBe(false);
  });
});
