import { describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import { DEFAULT_SETTINGS } from "./core/types";
import { readSettings } from "./state";

// Change how it looks is a Labs switch: off unless the person turns it on.
describe("Labs: Change how it looks setting", () => {
  const field = (manifest as { settings?: { key: string; type?: string; title?: string; default?: unknown }[] }).settings?.find((s) => s.key === "labsPageLook");

  it("is off by default, in the code and in the manifest", () => {
    expect(DEFAULT_SETTINGS.labsPageLook).toBe(false);
    expect(readSettings(undefined).labsPageLook).toBe(false);
    expect(field?.type).toBe("boolean");
    expect(field?.title).toBe("Labs: Change how it looks");
    expect(field?.default).toBe(DEFAULT_SETTINGS.labsPageLook);
  });

  it("follows a stored choice and ignores anything that is not a boolean", () => {
    expect(readSettings({ labsPageLook: true }).labsPageLook).toBe(true);
    expect(readSettings({ labsPageLook: false }).labsPageLook).toBe(false);
    expect(readSettings({ labsPageLook: "yes" }).labsPageLook).toBe(false);
    expect(readSettings({ labsPageLook: 1 }).labsPageLook).toBe(false);
  });
});
