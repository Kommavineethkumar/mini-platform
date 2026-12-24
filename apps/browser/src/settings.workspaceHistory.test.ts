import { expect, it } from "vitest";
import manifest from "../manifest.json";
import { DEFAULT_SETTINGS } from "./core/types";
import { readSettings } from "./state";

it("History by workspace is off by default, in the manifest and here, and says who cannot read it", () => {
  const field = (manifest as { settings?: { key: string; type?: string; default?: unknown; description?: string }[] }).settings?.find((s) => s.key === "labsWorkspaceHistory");
  expect(field).toMatchObject({ type: "boolean", default: false });
  expect(field?.description).toContain("No Agent or other app can read which workspace a page was opened in");
  expect(DEFAULT_SETTINGS.labsWorkspaceHistory).toBe(false);
  expect(readSettings({ labsWorkspaceHistory: true }).labsWorkspaceHistory).toBe(true);
  expect(readSettings({ labsWorkspaceHistory: "yes" }).labsWorkspaceHistory).toBe(false);
});
