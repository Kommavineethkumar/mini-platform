import { describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import { DEFAULT_SETTINGS } from "./core/types";
import { readSettings } from "./state";

// The web, rewritten for you (frontier.html#rewritten-web) is a Labs switch: off unless the person turns it on.
describe("Labs: The web, rewritten for you setting", () => {
  const field = (manifest as { settings?: { key: string; type?: string; default?: unknown }[] }).settings?.find((s) => s.key === "labsRewrite");

  it("is off by default, in the code and in the manifest", () => {
    expect(DEFAULT_SETTINGS.labsRewrite).toBe(false);
    expect(readSettings(undefined).labsRewrite).toBe(false);
    expect(field?.type).toBe("boolean");
    expect(field?.default).toBe(DEFAULT_SETTINGS.labsRewrite);
  });

  it("follows a stored choice and ignores anything that is not a boolean", () => {
    expect(readSettings({ labsRewrite: true }).labsRewrite).toBe(true);
    expect(readSettings({ labsRewrite: false }).labsRewrite).toBe(false);
    expect(readSettings({ labsRewrite: "yes" }).labsRewrite).toBe(false);
  });
});
