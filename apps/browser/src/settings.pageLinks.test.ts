import { expect, it } from "vitest";
import manifest from "../manifest.json";
import { DEFAULT_SETTINGS } from "./core/types";
import { readSettings } from "./state";

it("Labs: What links to this page is off by default, in the code and in the manifest, and follows a stored choice", () => {
  const field = (manifest as { settings: { key: string }[] }).settings.find((s) => s.key === "labsPageLinks");
  expect(DEFAULT_SETTINGS.labsPageLinks).toBe(false);
  expect(field).toMatchObject({ type: "boolean", default: false });
  expect(readSettings({ labsPageLinks: true }).labsPageLinks).toBe(true);
  expect(readSettings({ labsPageLinks: "yes" }).labsPageLinks).toBe(false);
});
