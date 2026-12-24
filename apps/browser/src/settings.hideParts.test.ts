import { expect, it } from "vitest";
import manifest from "../manifest.json";
import { DEFAULT_SETTINGS } from "./core/types";
import { readSettings } from "./state";

it("Hide parts of a site is off by default, in the manifest and here, and says what stays", () => {
  const field = (manifest as { settings?: { key: string; type?: string; default?: unknown; description?: string }[] }).settings?.find((s) => s.key === "labsHideParts");
  expect(field).toMatchObject({ type: "boolean", default: false });
  expect(DEFAULT_SETTINGS.labsHideParts).toBe(false); expect(readSettings(undefined).labsHideParts).toBe(false);
  expect(readSettings({ labsHideParts: true }).labsHideParts).toBe(true); expect(readSettings({ labsHideParts: "yes" }).labsHideParts).toBe(false);
  for (const w of ["password and payment forms", "cookie notices", "subscribe or sign in", "private tab", "the Agent's tabs"]) expect(field?.description).toContain(w);
});
