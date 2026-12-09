import { describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import { DEFAULT_SETTINGS } from "./core/types";
import { readSettings } from "./state";

// Typeset Reader (browse.html#typeset-reader) is a Labs switch: off unless the person turns it on.
describe("Labs: Typeset Reader setting", () => {
  const field = (manifest as { settings?: { key: string; type?: string; default?: unknown }[] }).settings?.find((s) => s.key === "labsTypeset");

  it("is off by default, in the code and in the manifest", () => {
    expect(DEFAULT_SETTINGS.labsTypeset).toBe(false);
    expect(readSettings(undefined).labsTypeset).toBe(false);
    expect(field?.type).toBe("boolean");
    expect(field?.default).toBe(DEFAULT_SETTINGS.labsTypeset);
  });

  it("follows a stored choice and ignores anything that is not a boolean", () => {
    expect(readSettings({ labsTypeset: true }).labsTypeset).toBe(true);
    expect(readSettings({ labsTypeset: false }).labsTypeset).toBe(false);
    expect(readSettings({ labsTypeset: "yes" }).labsTypeset).toBe(false);
  });
});
