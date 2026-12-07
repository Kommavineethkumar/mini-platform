import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS } from "./types";

type Setting = { key?: unknown; default?: unknown };

function findSetting(node: unknown, key: string): Setting | undefined {
  if (!node || typeof node !== "object") return undefined;
  const rec = node as Setting & Record<string, unknown>;
  if (rec.key === key && "default" in rec) return rec;
  for (const value of Object.values(rec)) {
    const hit = findSetting(value, key);
    if (hit) return hit;
  }
  return undefined;
}

describe("tab sleep default (BRW-29)", () => {
  it("puts idle tabs to sleep after 3 minutes, in code and in the manifest setting", () => {
    // vitest runs each package with its own directory as cwd.
    const manifest: unknown = JSON.parse(readFileSync(join(process.cwd(), "manifest.json"), "utf8"));
    expect(DEFAULT_SETTINGS.sleepAfterMinutes).toBe(3);
    expect(findSetting(manifest, "sleepAfterMinutes")?.default).toBe(3);
  });
});
