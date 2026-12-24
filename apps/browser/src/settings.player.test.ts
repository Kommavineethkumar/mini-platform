import { expect, it } from "vitest";
import manifest from "../manifest.json";
import { DEFAULT_SETTINGS } from "./core/types";
import { readSettings } from "./state";

// Controls for what's playing is a Labs switch: off unless the person turns it on.
it("Labs: Controls for what's playing is off by default, in the code and in the manifest, and follows a stored choice", () => {
  const field = (manifest as { settings?: { key: string; type?: string; default?: unknown }[] }).settings?.find((s) => s.key === "labsPlayer");
  expect(field).toMatchObject({ type: "boolean", default: DEFAULT_SETTINGS.labsPlayer });
  expect([readSettings(undefined).labsPlayer, readSettings({ labsPlayer: true }).labsPlayer, readSettings({ labsPlayer: "yes" }).labsPlayer]).toEqual([false, true, false]);
});
