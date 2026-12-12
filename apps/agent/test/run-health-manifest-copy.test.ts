// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// The failure-alert switch's text is read by people in three places: the manifest, the catalog copy
// of it, and the mock host's settings row. It must say "top bar" (the alert is a declared top-bar
// activity), say the do-not-disturb rule once, and never call it an island.

interface Setting {
  key: string;
  description?: string;
}
interface Manifest {
  settings: Setting[];
}

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), "utf8");
const descriptionIn = (manifest: Manifest): string => {
  const setting = manifest.settings.find((s) => s.key === "failureAlerts");
  if (!setting?.description) throw new Error("failureAlerts has no description");
  return setting.description;
};
const count = (text: string, part: string): number => text.split(part).length - 1;

const manifest = JSON.parse(read("../manifest.json")) as Manifest;
const catalog = JSON.parse(read("../../../packages/catalog.json")) as Array<{
  packageId: string;
  manifest: Manifest;
}>;
const description = descriptionIn(manifest);

describe("failure-alert setting text", () => {
  it("does not call the alert an island", () => {
    expect(description).not.toMatch(/island/i);
  });

  it('says "top bar" exactly once', () => {
    expect(count(description, "top bar")).toBe(1);
  });

  it("states the do-not-disturb rule once and keeps the chat sentence", () => {
    expect(count(description, "do-not-disturb")).toBe(1);
    expect(description).toContain("Chats never trigger it.");
  });

  it("matches in the mock host's settings row", () => {
    const row = read("../../../ui/mock/agent.js")
      .split("\n")
      .find((line) => line.includes("Tell me when a bot fails while I am away"));
    expect(row).toBeDefined();
    expect(row).not.toMatch(/island/i);
    expect(row).toContain("top-bar");
  });

  it("is the same text in the catalog's copy of the agent manifest", () => {
    const entry = catalog.find((e) => e.packageId === "dev.mini.agent");
    expect(entry).toBeDefined();
    expect(descriptionIn(entry?.manifest as Manifest)).toBe(description);
  });
});
