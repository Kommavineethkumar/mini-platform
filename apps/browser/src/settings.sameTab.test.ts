import { expect, it } from "vitest";
import manifest from "../manifest.json";
import { DEFAULT_SETTINGS } from "./core/types";
import { readSettings } from "./state";

it("Labs: A link goes to the page you already have open is off by default, in the code and in the manifest, and follows a stored choice", () => {
  const field = (manifest as { settings: { key: string }[] }).settings.find((s) => s.key === "labsSameTab");
  expect(DEFAULT_SETTINGS.labsSameTab).toBe(false);
  expect(field).toMatchObject({ type: "boolean", default: false });
  expect(readSettings({ labsSameTab: true }).labsSameTab).toBe(true);
  expect(readSettings({ labsSameTab: "yes" }).labsSameTab).toBe(false);
});
