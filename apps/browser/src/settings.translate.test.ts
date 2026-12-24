import { describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import { DEFAULT_SETTINGS } from "./core/types";
import { readSettings } from "./state";

const field = (key: string) => (manifest as { settings?: { key: string; type?: string; default?: unknown; description?: string }[] }).settings?.find((s) => s.key === key);

describe("Translate a page settings", () => {
  it("is off by default, in the manifest and here, and says where the text goes", () => {
    expect(field("labsTranslate")).toMatchObject({ type: "boolean", default: false });
    expect(DEFAULT_SETTINGS.labsTranslate).toBe(false);
    expect(readSettings(undefined).labsTranslate).toBe(false);
    expect(readSettings({ labsTranslate: true }).labsTranslate).toBe(true);
    expect(readSettings({ labsTranslate: "yes" }).labsTranslate).toBe(false);
    expect(field("labsTranslate")?.description).toContain("goes to the AI model you connected");
    expect(manifest.capabilities.find((c) => c.id === "condense")?.reason).toContain("translate a page when you press Translate");
  });
  it("keeps the last language as text the person can change", () => {
    expect(field("translateTo")).toMatchObject({ type: "string", default: "" });
    expect(readSettings({ translateTo: " fr " }).translateTo).toBe("fr");
    expect(readSettings({ translateTo: 4 }).translateTo).toBe("");
  });
});
