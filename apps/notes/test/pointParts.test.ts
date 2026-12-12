// "Change it by pointing" inside Notes: the part map names only regions App.tsx really marks, each with a label and a row that is
// one of Notes' own settings, and `watchPointParts` hands it to the SDK (and does nothing where the SDK has no pointing).
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { parsePointPartDef, isPointPartId } from "@mini/types/pointParts";
import { NOTES_POINT_PARTS, watchPointParts } from "../src/pointParts";

const app = readFileSync(new URL("../src/App.tsx", import.meta.url), "utf8");
const manifest = JSON.parse(readFileSync(new URL("../manifest.json", import.meta.url), "utf8")) as { settings?: { key: string }[] };

describe("Notes' part map", () => {
  it("names regions App.tsx marks, with valid entries", () => {
    expect(Object.keys(NOTES_POINT_PARTS).length).toBeGreaterThan(0);
    for (const [id, def] of Object.entries(NOTES_POINT_PARTS)) {
      expect(isPointPartId(id)).toBe(true);
      expect(app).toContain(`data-mini-region="${id}"`);
      expect(parsePointPartDef(def)).toEqual(def);
    }
  });

  it("every row is one of Notes' own settings", () => {
    const keys = new Set((manifest.settings ?? []).map((s) => s.key));
    for (const def of Object.values(NOTES_POINT_PARTS)) if (def.row) expect(keys.has(def.row)).toBe(true);
  });

  it("hands the map to the SDK, and is harmless without pointing", () => {
    const stop = vi.fn();
    const parts = vi.fn(() => stop);
    watchPointParts({ parts })();
    expect(parts).toHaveBeenCalledWith(NOTES_POINT_PARTS);
    expect(stop).toHaveBeenCalled();
    expect(() => watchPointParts(undefined)()).not.toThrow();
  });
});
