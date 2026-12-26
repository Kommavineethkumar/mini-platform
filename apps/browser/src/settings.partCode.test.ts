import { describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import { DEFAULT_SETTINGS } from "./core/types";
import { readSettings } from "./state";

// Open the code for this part is a Labs switch: off unless the person turns it on.
describe("Labs: Open the code for this part setting", () => {
  const field = (manifest as { settings?: { key: string; type?: string; title?: string; default?: unknown }[] }).settings?.find((s) => s.key === "labsPartCode");

  it("is off by default, in the code and in the manifest", () => {
    expect(DEFAULT_SETTINGS.labsPartCode).toBe(false);
    expect(readSettings(undefined).labsPartCode).toBe(false);
    expect(field?.type).toBe("boolean");
    expect(field?.title).toBe("Labs: Open the code for this part");
    expect(field?.default).toBe(DEFAULT_SETTINGS.labsPartCode);
  });

  it("follows a stored choice and ignores anything that is not a boolean", () => {
    expect(readSettings({ labsPartCode: true }).labsPartCode).toBe(true);
    expect(readSettings({ labsPartCode: false }).labsPartCode).toBe(false);
    expect(readSettings({ labsPartCode: "yes" }).labsPartCode).toBe(false);
    expect(readSettings({ labsPartCode: 1 }).labsPartCode).toBe(false);
  });
});
