// @vitest-environment node
// "Change it by pointing" inside the Canvas: the part map names only regions the UI really marks, each tied to a row of the
// Canvas's own settings that shapes it, and `watchPointParts` hands it to the SDK (and does nothing where the SDK has no
// pointing). Each row is real: the Canvas reads it to show what the part holds.
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { isPointPartId, parsePointPartDef, POINT_PART_ROWS_MAX } from "@mini/types/pointParts";
import { CANVAS_POINT_PARTS, watchPointParts } from "../src/pointParts";
import { tagBotsOn } from "../src/boardBots";
import { reviewRoundOn } from "../src/review";

const src = join(__dirname, "..", "src");
const ui = readdirSync(src).filter((f) => f.endsWith(".tsx")).map((f) => readFileSync(join(src, f), "utf8")).join("\n");
const manifest = JSON.parse(readFileSync(join(__dirname, "..", "manifest.json"), "utf8")) as { settings?: { key: string }[] };

describe("the Canvas's part map", () => {
  it("names regions the UI marks, with valid entries tied to a row of the Canvas's own settings", () => {
    const keys = new Set((manifest.settings ?? []).map((s) => s.key));
    expect(Object.keys(CANVAS_POINT_PARTS)).toEqual(["feedback", "inspect"]);
    for (const [id, def] of Object.entries(CANVAS_POINT_PARTS)) {
      expect(isPointPartId(id)).toBe(true);
      expect(ui).toContain(`data-mini-region="${id}"`);
      expect(parsePointPartDef(def)).toEqual(def);
      expect(def.row && keys.has(def.row)).toBe(true);
      // A part may name a few more rows; each is a real setting too, and the shared check keeps them all.
      for (const r of def.rows ?? []) expect(keys.has(r), r).toBe(true);
      expect(1 + (def.rows?.length ?? 0)).toBeLessThanOrEqual(POINT_PART_ROWS_MAX);
    }
  });

  it("maps each part to a switch the Canvas reads", () => {
    expect(CANVAS_POINT_PARTS.feedback?.row).toBe("labsTagBots");
    expect(CANVAS_POINT_PARTS.inspect?.row).toBe("labsReviewRound");
    expect([tagBotsOn({}), tagBotsOn({ labsTagBots: true })]).toEqual([false, true]);
    expect([reviewRoundOn({}), reviewRoundOn({ labsReviewRound: true })]).toEqual([false, true]);
  });

  it("hands the map to the SDK, and is harmless without pointing", () => {
    const stop = vi.fn();
    const parts = vi.fn(() => stop);
    watchPointParts({ parts })();
    expect(parts).toHaveBeenCalledWith(CANVAS_POINT_PARTS);
    expect(stop).toHaveBeenCalled();
    expect(() => watchPointParts(undefined)()).not.toThrow();
  });
});
