// Doorway (Labs) in Creative: its own switch, declared in the manifest and off by default.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { doorwayLab } from "@mini/kit";

const manifest = JSON.parse(readFileSync(new URL("../manifest.json", import.meta.url), "utf8")) as { settings?: { key: string; type: string; title: string; description: string; default: unknown }[] };

describe("Doorway switch", () => {
  it("is a boolean app setting, off by default", () => {
    expect(manifest.settings?.find((s) => s.key === "labsDoorway")).toMatchObject({ type: "boolean", default: false });
  });
  it("is named in plain words, and a search for the old name still finds it", () => {
    const s = manifest.settings?.find((x) => x.key === "labsDoorway");
    expect(s?.title).toBe("Labs: Show people arriving and leaving");
    expect(s?.title).not.toContain("Doorway");
    expect(s?.description).toContain("Doorway");
  });
  it("turns on only for an explicit true", () => {
    expect(doorwayLab({})).toBe(false);
    expect(doorwayLab({ labsDoorway: 1 })).toBe(false);
    expect(doorwayLab({ labsDoorway: true })).toBe(true);
  });
});
