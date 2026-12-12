// "Change it by pointing" inside the Island: the part map names only regions the docked island really marks, each tied to rows of
// the Island's own settings, and `watchPointParts` hands it to the SDK once the bar view is drawn (and does nothing where the SDK has
// no pointing). The shell's side, asking this frame from the top bar's middle, is in ui/shell pointIsland.ui.test.ts.
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { isPointPartId, parsePointPartDef, POINT_PART_ROWS_MAX } from "@mini/types/pointParts";
import { ISLAND_POINT_PARTS, watchPointParts } from "../src/pointParts";

const here = dirname(fileURLToPath(import.meta.url));
const read = (p: string) => readFileSync(resolve(here, p), "utf8");
const dock = read("../src/ui/Dock.tsx");
const boot = read("../src/main.tsx");
const manifest = JSON.parse(read("../manifest.json")) as { settings?: { key: string; type: string }[] };

describe("the Island's part map", () => {
  it("names regions the docked island marks, with valid entries tied to rows of its own settings", () => {
    const keys = new Set((manifest.settings ?? []).map((s) => s.key));
    expect(Object.keys(ISLAND_POINT_PARTS).sort()).toEqual(["pill", "voice-button"]);
    for (const [id, def] of Object.entries(ISLAND_POINT_PARTS)) {
      expect(isPointPartId(id)).toBe(true);
      expect(dock).toContain(`data-mini-region="${id}" data-mini-region-label="${def.label}"`);
      expect(parsePointPartDef(def)).toEqual(def);
      expect(def.row && keys.has(def.row), def.row).toBe(true);
      for (const r of def.rows ?? []) expect(keys.has(r), r).toBe(true);
      expect(1 + (def.rows?.length ?? 0)).toBeLessThanOrEqual(POINT_PART_ROWS_MAX);
    }
    // Entries shown is a number, so it only ever opens the Island's settings; the Voice button is the one plain choice.
    expect(manifest.settings?.find((s) => s.key === "maxVisible")?.type).toBe("number");
    expect(manifest.settings?.find((s) => s.key === "voiceButton")?.type).toBe("boolean");
  });

  it("marks the Voice button inside the pill, so a point on it finds the button and not the pill", () => {
    const pill = dock.indexOf('data-mini-region="pill"');
    const button = dock.indexOf('data-mini-region="voice-button"');
    const card = dock.indexOf('class="card"');
    expect(pill).toBeGreaterThan(0);
    expect(button).toBeGreaterThan(pill);
    // The card lists every entry whatever Entries shown says: it is not named, and it is drawn outside the pill.
    expect(card).toBeGreaterThan(button);
    expect(dock.slice(card)).not.toContain("data-mini-region=");
  });

  it("hands the map to the SDK in the bar view, after it is drawn, and is harmless without pointing", () => {
    const stop = vi.fn();
    const parts = vi.fn(() => stop);
    watchPointParts({ parts })();
    expect(parts).toHaveBeenCalledWith(ISLAND_POINT_PARTS);
    expect(stop).toHaveBeenCalled();
    expect(() => watchPointParts(undefined)()).not.toThrow();
    expect(() => watchPointParts({})()).not.toThrow();
    const drawn = boot.indexOf("render(<Bar settings={settings} />, root);");
    const named = boot.indexOf("watchPointParts();");
    expect(drawn).toBeGreaterThan(0);
    expect(named).toBeGreaterThan(drawn);
    // Only the bar view (the island in the top bar) names parts; the Island's pane view names none.
    expect(named).toBeLessThan(boot.indexOf("} else render(<Home"));
  });
});
