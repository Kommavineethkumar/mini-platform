import { describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import { DEFAULT_SETTINGS } from "./core/types";
import { readSettings } from "./state";

// BRW-29: the vision puts an idle background tab to sleep after 3 minutes.
describe("tab sleep default (BRW-29)", () => {
  const field = (manifest as { settings?: { key: string; default?: unknown }[] }).settings?.find((s) => s.key === "sleepAfterMinutes");

  it("sleeps idle tabs after 3 minutes by default", () => {
    expect(DEFAULT_SETTINGS.sleepAfterMinutes).toBe(3);
    expect(readSettings(undefined).sleepAfterMinutes).toBe(3);
  });

  it("keeps the manifest setting default in step with the code default", () => {
    expect(field?.default).toBe(DEFAULT_SETTINGS.sleepAfterMinutes);
  });

  it("still honours a stored choice, including 0 for off", () => {
    expect(readSettings({ sleepAfterMinutes: 30 }).sleepAfterMinutes).toBe(30);
    expect(readSettings({ sleepAfterMinutes: 0 }).sleepAfterMinutes).toBe(0);
  });
});
