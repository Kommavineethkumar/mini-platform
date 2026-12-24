// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { readSettings } from "../src/core/settings";

// The background-reading switches are read by core/settings.ts, so they must be declared in the
// manifest (settings are shown from it), copied into the catalog, and listed in the mock host.
// The switch is behind one thing, "What went wrong?" on a run, and its text must say that nothing is sent on its own.

interface Setting {
  key: string;
  type: string;
  title?: string;
  description?: string;
  default: unknown;
}
interface Manifest {
  version: string;
  settings: Setting[];
}

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), "utf8");
const manifest = JSON.parse(read("../manifest.json")) as Manifest;
const catalog = JSON.parse(read("../../../packages/catalog.json")) as Array<{ packageId: string; manifest: Manifest }>;
const mock = read("../../../ui/mock/agent.js");
const KEYS = ["backgroundAi", "backgroundModel", "backgroundDailyBudgetUsd"] as const;
const setting = (key: string): Setting => {
  const s = manifest.settings.find((x) => x.key === key);
  if (!s) throw new Error(`${key} is not declared`);
  return s;
};

describe("the background settings in the manifest", () => {
  it("has the version the app list offers", () => {
    expect(manifest.version).toBe(catalog.find((e) => e.packageId === "dev.mini.agent")?.manifest.version);
  });

  it("declares the three settings with their types and defaults", () => {
    expect(setting("backgroundAi")).toMatchObject({ type: "boolean", default: false });
    expect(setting("backgroundModel")).toMatchObject({ type: "string", default: "" });
    expect(setting("backgroundDailyBudgetUsd")).toMatchObject({ type: "string", default: "0.25" });
  });

  it("says what the switch is for and that nothing is sent on its own", () => {
    const text = setting("backgroundAi").description ?? "";
    expect(text).toContain("What went wrong?");
    expect(text).toContain("Nothing is sent on its own");
  });

  it("never calls anything an island", () => {
    for (const key of KEYS) expect(setting(key).description ?? "").not.toMatch(/island/i);
  });

  it("has defaults the readers agree with", () => {
    const declared = readSettings({
      backgroundAi: false,
      backgroundModel: "",
      backgroundDailyBudgetUsd: "0.25",
    });
    const empty = readSettings({});
    for (const key of KEYS) expect(declared[key]).toEqual(empty[key]);
  });

  it("is copied into the catalog", () => {
    const entry = catalog.find((e) => e.packageId === "dev.mini.agent");
    const keys = entry?.manifest.settings.map((s) => s.key) ?? [];
    for (const key of KEYS) expect(keys).toContain(key);
  });

  it("is listed in the mock host", () => {
    for (const key of KEYS) expect(mock.includes(key), `${key} is in the mock`).toBe(true);
    expect(mock.includes("Let Mini read finished runs with a cheaper model")).toBe(true);
  });
});
